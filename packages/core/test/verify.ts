import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  type Fix,
  buildTrackSegments,
  MAP_LIFT_COLOR,
  PHASE_COLORS,
  PITCH_LEGEND,
  pitchColor,
  aggregateTrailAnalyses,
  analyzeTrack,
  extractConditionsFromNote,
  formatResortName,
  formatResortSplit,
  inferWeatherAndSnow,
  lookupResortCoords,
  matchSessionToTrailMap,
  normalizeResortName,
  parseGPX,
  parseGPXTracks,
  parseOverpassTrailMap,
  serializeTrackGPX,
} from "../src/index";

function makeSyntheticSkiDay(): string {
  // 2 lifts up + 2 ski runs down at Palisades Tahoe (~1900m -> 2400m)
  const pts: string[] = [];
  let t = Date.parse("2026-11-29T09:30:00-08:00");
  const baseLat = 39.196;
  const baseLon = -120.236;
  let lat = baseLat;
  let lon = baseLon;
  let alt = 1900;

  const push = (dtSec: number, dLat: number, dLon: number, dAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    lon += dLon;
    alt += dAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  for (let lap = 0; lap < 2; lap++) {
    // Lift up: 300s, +500m, ~1.2km north
    for (let i = 0; i < 150; i++) push(2, 0.000072, 0.00001, 500 / 150);
    // Pause at summit: 20s
    for (let i = 0; i < 10; i++) push(2, 0, 0, 0);
    // Ski down: 140s, -500m, ~1.8km south with gentle S-turns
    for (let i = 0; i < 70; i++) {
      const sway = Math.sin(i * 0.6) * 0.00008;
      push(2, -0.000155, -0.00002 + sway, -500 / 70);
    }
    // Pause at base: 180s (lift queue)
    for (let i = 0; i < 90; i++) push(2, 0, 0, 0);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Slopes" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>Nov 29, 2026 - Palisades</name>
    <trkseg>
      ${pts.join("\n      ")}
    </trkseg>
  </trk>
</gpx>`;
}

// 1. Synthetic test (runs in CI without local Drive files)
{
  const gpx = makeSyntheticSkiDay();
  const parsed = parseGPX(gpx, "November 29 2026 - Palisades.gpx");
  assert.equal(parsed.meta.resort, "Palisades Tahoe");
  assert.equal(parsed.meta.creator, "Slopes");
  assert.equal(parsed.meta.tzOffsetMinutes, -480);
  assert.equal(parsed.meta.season, "2026-27");

  const session = analyzeTrack(parsed);
  assert.equal(session.runs.length, 2, `Expected 2 runs, got ${session.runs.length}`);
  assert.equal(session.lifts.length, 2, `Expected 2 lifts, got ${session.lifts.length}`);
  assert.ok(session.stats.totalVerticalDrop > 900 && session.stats.totalVerticalDrop < 1100);
  assert.ok(session.stats.totalVerticalGain > 900 && session.stats.totalVerticalGain < 1100);
  assert.ok(session.stats.maxSpeed > 8);
  assert.ok(session.stops.length >= 1);

  // Round-trip GPX serialization (also exercises live-tracking GPX export/import path)
  const roundTripped = parseGPXTracks(serializeTrackGPX(parsed), "roundtrip.gpx");
  assert.equal(roundTripped.length, 1);
  assert.equal(roundTripped[0].fixes.length, parsed.fixes.length);

  // Live-recorded fixes (with device Doppler speed & course) round-trip cleanly into GPX + RunPhase
  const liveFixes = parsed.fixes.map((f, idx) => ({
    ...f,
    speed: session.derived.speed[idx],
    course: session.derived.bearing[idx],
    accuracyH: 4.2,
  }));
  const liveGpx = serializeTrackGPX({
    meta: { ...parsed.meta, creator: "Skinalyzer" },
    fixes: liveFixes,
  });
  const liveParsed = parseGPX(liveGpx, "2026-11-29 - Palisades Tahoe.gpx");
  assert.equal(liveParsed.meta.creator, "Skinalyzer");
  assert.equal(liveParsed.fixes.length, liveFixes.length);
  assert.ok(liveParsed.fixes[10].speed != null && Number.isFinite(liveParsed.fixes[10].speed));
  const liveAnalysed = analyzeTrack(liveParsed);
  assert.equal(liveAnalysed.runs.length, 2);
  assert.ok(liveAnalysed.runs[0].endIdx > liveAnalysed.runs[0].startIdx);
  console.log("Synthetic ski day & live GPX round-trip test: PASS");
}

// 1b. Lift -> ski -> 5-min mid-run stop -> ski must stay ONE run (not split into 2)
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T10:00:00-08:00");
  let lat = 39.196;
  let lon = -120.236;
  let alt = 1900;
  const push = (dtSec: number, dLat: number, dLon: number, dAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    lon += dLon;
    alt += dAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Lift up: +500m
  for (let i = 0; i < 150; i++) push(2, 0.000072, 0.00001, 500 / 150);
  // Ski first half: -250m (70s)
  for (let i = 0; i < 35; i++) push(2, -0.000155, -0.00002, -250 / 35);
  // Mid-run stop: 5 minutes (300s) stationary
  for (let i = 0; i < 150; i++) push(2, 0, 0, 0);
  // Ski second half: -250m (70s)
  for (let i = 0; i < 35; i++) push(2, -0.000155, -0.00002, -250 / 35);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Skinalyzer" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Mid-run stop</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "mid-run-stop.gpx"));
  assert.equal(analysed.lifts.length, 1, `Expected 1 lift, got ${analysed.lifts.length}`);
  assert.equal(analysed.runs.length, 1, `Expected 1 run across 5-min mid-run stop, got ${analysed.runs.length}`);
  assert.ok(analysed.runs[0].verticalDrop > 470 && analysed.runs[0].verticalDrop < 530);
  assert.ok(analysed.runs[0].movingDuration < 200, `Expected movingDuration to exclude 300s pause, got ${analysed.runs[0].movingDuration}`);
  assert.ok(analysed.runs[0].duration >= 400);
  console.log("Mid-run stop stays 1 run test: PASS");
}

// 1c. Gentle catwalk lead-in and gentle green runout are included in the run (not left idle/grey)
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T11:00:00-08:00");
  let lat = 39.196;
  let lon = -120.236;
  let alt = 2000;
  const push = (dtSec: number, dLat: number, dLon: number, dAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    lon += dLon;
    alt += dAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Lift up: +300m
  for (let i = 0; i < 100; i++) push(2, 0.00007, 0.00001, 300 / 100);
  // Gentle catwalk lead-in: 40s, -8m (-0.20 m/s, ~4 m/s horizontal)
  for (let i = 0; i < 20; i++) push(2, -0.00007, 0, -8 / 20);
  // Main steep pitch: 60s, -220m
  for (let i = 0; i < 30; i++) push(2, -0.00015, 0, -220 / 30);
  // Gentle green runout: 60s, -10m (-0.17 m/s, ~3 m/s horizontal)
  for (let i = 0; i < 30; i++) push(2, -0.00006, 0, -10 / 30);
  // Flat glide to lift line: 30s, -2m (-0.07 m/s, ~2.5 m/s horizontal)
  for (let i = 0; i < 15; i++) push(2, -0.00005, 0, -2 / 15);
  // Stop in lift line: 60s
  for (let i = 0; i < 30; i++) push(2, 0, 0, 0);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Skinalyzer" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Gentle runout</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "gentle-runout.gpx"));
  assert.equal(analysed.runs.length, 1);
  // Full run should capture virtually the entire 240m drop including gentle catwalk and runout
  assert.ok(analysed.runs[0].verticalDrop >= 230, `Expected >=230m drop including gentle sections, got ${analysed.runs[0].verticalDrop}`);
  console.log("Gentle lead-in and runout included in run test: PASS");
}

// 1d. Mid-run altitude bounce (+45m up/down glitch) between 2 lifts must stay ONE run,
//     and stationary/slow-walking vertical bounces at base must NOT create fake runs
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T12:00:00-08:00");
  let lat = 39.196;
  let lon = -120.236;
  let alt = 2000;
  const push = (dtSec: number, dLat: number, dLon: number, dAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    lon += dLon;
    alt += dAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Lift 1: +400m
  for (let i = 0; i < 120; i++) push(2, 0.00007, 0.00001, 400 / 120);
  // Ski upper half: -200m
  for (let i = 0; i < 40; i++) push(2, -0.00015, 0, -200 / 40);
  // Brief +45m/-45m altitude glitch/roller while paused (NOT a lift)
  for (let i = 0; i < 10; i++) push(2, 0, 0, 4.5);
  for (let i = 0; i < 10; i++) push(2, 0, 0, -4.5);
  // Ski lower half: -200m
  for (let i = 0; i < 40; i++) push(2, -0.00015, 0, -200 / 40);
  // Slow walking at base (0.6 m/s) with wild +/-45m GPS altitude bounce (must NOT become a run)
  for (let i = 0; i < 15; i++) push(2, 0.00001, 0, 3.0);
  for (let i = 0; i < 15; i++) push(2, 0.00001, 0, -3.0);
  // Lift 2: +400m
  for (let i = 0; i < 120; i++) push(2, 0.00007, 0.00001, 400 / 120);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Skinalyzer" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Bounce test</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "bounce.gpx"));
  assert.equal(analysed.lifts.length, 2, `Expected 2 lifts, got ${analysed.lifts.length}`);
  assert.equal(analysed.runs.length, 1, `Expected 1 run between 2 lifts despite altitude bounce, got ${analysed.runs.length}`);
  console.log("Strict lift-bounded run & altitude bounce filter test: PASS");
}

// 1e. 1-hour mid-mountain lodge break is NOT counted in any run or lift (becomes a Stop)
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T11:30:00-08:00");
  let lat = 39.196;
  let lon = -120.236;
  let alt = 2000;
  const push = (dtSec: number, dLat: number, dLon: number, dAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    lon += dLon;
    alt += dAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Lift up: +500m
  for (let i = 0; i < 150; i++) push(2, 0.00007, 0.00001, 500 / 150);
  // Ski to mid-mountain lodge: -250m
  for (let i = 0; i < 40; i++) push(2, -0.00015, 0, -250 / 40);
  // 1-hour lunch in mid-mountain lodge (3600s stationary)
  for (let i = 0; i < 180; i++) push(20, 0, 0, 0);
  // Ski down from lodge to base: -250m
  for (let i = 0; i < 40; i++) push(2, -0.00015, 0, -250 / 40);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Skinalyzer" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Lodge break</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "lodge-break.gpx"));
  assert.equal(analysed.lifts.length, 1);
  assert.equal(analysed.runs.length, 2, `Expected 1-hour lodge break to separate runs, got ${analysed.runs.length}`);
  assert.equal(analysed.stops.length, 1, `Expected 1 lodge stop, got ${analysed.stops.length}`);
  assert.ok(analysed.stops[0].duration >= 3500, `Expected ~3600s lodge stop, got ${analysed.stops[0].duration}`);
  assert.ok(analysed.stats.timeIdle >= 3500);
  console.log("1-hour mid-mountain lodge break excluded from runs/lifts test: PASS");
}

// 1f. Bogus device speed=0 while moving (Android Fused/weak GPS) falls back to position speed,
//     and lifts compute valid avg/max climb pitch angles
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T13:00:00-08:00");
  let lat = 39.196;
  let lon = -120.236;
  let alt = 2000;
  const pushZeroSpd = (dtSec: number, dLat: number, dLon: number, dAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    lon += dLon;
    alt += dAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(
      `<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time>` +
      `<extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>0.000</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>`,
    );
  };

  for (let i = 0; i < 120; i++) pushZeroSpd(2, 0.00007, 0.00001, 400 / 120);
  for (let i = 0; i < 60; i++) pushZeroSpd(2, -0.00015, 0, -400 / 60);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Skinalyzer" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2"><trk><name>Zero speed fallback</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "zero-speed.gpx"));
  assert.equal(analysed.lifts.length, 1);
  assert.equal(analysed.runs.length, 1);
  assert.ok(analysed.lifts[0].avgPitchDeg > 10 && analysed.lifts[0].maxPitchDeg >= analysed.lifts[0].avgPitchDeg);
  assert.ok(analysed.runs[0].maxSpeed > 6);
  console.log("Zero device speed fallback & lift pitch test: PASS");
}

// 1g. Asymmetric 1-second altitude spikes (+36m then -30m) while stationary must NOT
//     ratchet smoothAlt downward (regression test for delta-integrator drift bug)
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T14:00:00-08:00");
  let lat = 39.196;
  let lon = -120.236;
  let alt = 2000;
  const push = (dtSec: number, dLat: number, dLon: number, nextAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    lon += dLon;
    alt = nextAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Lift up 2000 -> 2400
  for (let i = 1; i <= 120; i++) push(2, 0.00007, 0.00001, 2000 + (400 * i) / 120);
  // Stationary at 2400m with 6 asymmetric 1-second spikes (+36m up, -30m down)
  for (let i = 0; i < 60; i++) {
    const spiked = i % 10 === 5 ? 2436 : 2400;
    push(1, 0, 0, spiked);
  }
  // Ski down 2400 -> 2000
  for (let i = 1; i <= 60; i++) push(2, -0.00015, 0, 2400 - (400 * i) / 60);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Skinalyzer" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Asymmetric spikes</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "spikes.gpx"));
  const endAlt = analysed.derived.smoothAlt[analysed.derived.smoothAlt.length - 1];
  assert.ok(Math.abs(endAlt - 2000) < 5, `Expected no altitude integrator drift (~2000m), got ${endAlt.toFixed(1)}m`);
  assert.equal(analysed.lifts.length, 1);
  assert.equal(analysed.runs.length, 1);
  console.log("Median altitude despike (zero integrator drift) test: PASS");
}

// 1h. Sparse distance-based sampling on slow fixed-grip lifts (dt = 6-7 s > ±4 s regression window,
//     e.g. Slopes recording every ~10 m on slow chairs) must still compute non-zero verticalSpeed
//     and detect the lift instead of zeroing verticalSpeed and merging adjacent runs
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T15:00:00-08:00");
  let lat = 39.196;
  let lon = -120.236;
  let alt = 2000;
  const push = (dtSec: number, dLat: number, dLon: number, nextAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    lon += dLon;
    alt = nextAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Slow fixed-grip chairlift sampled every 7 s (~1.8 m/s horizontal, +0.55 m/s vertical, +300 m over ~9 min)
  for (let i = 1; i <= 78; i++) push(7, 0.00011, 0.00002, 2000 + (300 * i) / 78);
  // Ski run down sampled every 2 s (-300 m over ~2 min)
  for (let i = 1; i <= 60; i++) push(2, -0.00016, -0.00002, 2300 - (300 * i) / 60);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Slopes" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Sparse slow lift</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "sparse-lift.gpx"));
  assert.equal(analysed.lifts.length, 1, `Expected 1 sparse slow lift, got ${analysed.lifts.length}`);
  assert.equal(analysed.runs.length, 1, `Expected 1 ski run, got ${analysed.runs.length}`);
  assert.ok(analysed.derived.verticalSpeed[30] > 0.3, `Expected positive lift verticalSpeed, got ${analysed.derived.verticalSpeed[30]}`);
  console.log("Sparse 7s fixed-grip lift verticalSpeed test: PASS");
}

// 1i. Total ski/lift/stop time must equal the exact sum of runs/lifts/stops durations
//     and sum to totalDuration, while trimming flat lift-corral noise lead-ins
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T16:00:00-08:00");
  let lat = 39.196;
  let lon = -120.236;
  let alt = 2000;
  const push = (dtSec: number, dLat: number, dLon: number, nextAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    lon += dLon;
    alt = nextAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Run 1 down (2300 -> 2000)
  for (let i = 1; i <= 60; i++) push(2, -0.00016, 0, 2300 - (300 * i) / 60);
  // 2s altitude wobble in flat lift corral (+2m) followed by 60s flat waiting before boarding
  for (let i = 1; i <= 3; i++) push(1, 0.00002, 0, 2000 + i);
  for (let i = 1; i <= 60; i++) push(1, 0, 0, 2000);
  // Real Lift 1 up (2000 -> 2300 over 240s)
  for (let i = 1; i <= 120; i++) push(2, 0.00007, 0.00001, 2000 + (300 * i) / 120);
  // 4 min lunch/rest stop at summit (240s)
  for (let i = 1; i <= 120; i++) push(2, 0, 0, 2300);
  // Run 2 down (2300 -> 2000)
  for (let i = 1; i <= 60; i++) push(2, -0.00016, 0, 2300 - (300 * i) / 60);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Skinalyzer" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Partition &amp; corral trim</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "partition.gpx"));
  assert.equal(analysed.runs.length, 2);
  assert.equal(analysed.lifts.length, 1);
  assert.equal(analysed.stops.length, 1);
  // Lift should NOT include the 60s flat corral wait (~240s, not ~300s)
  assert.ok(analysed.lifts[0].duration < 260, `Expected flat corral lead-in trimmed, got lift dur ${analysed.lifts[0].duration}s`);
  const sumRuns = analysed.runs.reduce((s, r) => s + r.duration, 0);
  const sumLifts = analysed.lifts.reduce((s, l) => s + l.duration, 0);
  const sumStops = analysed.stops.reduce((s, st) => s + st.duration, 0);
  assert.equal(analysed.stats.timeSkiing, sumRuns);
  assert.equal(analysed.stats.timeOnLift, sumLifts);
  assert.equal(analysed.stats.timeIdle, sumStops);
  assert.ok(Math.abs((sumRuns + sumLifts + sumStops) - analysed.stats.totalDuration) < 1e-6);
  console.log("Exact segment duration sum & corral lead-in trim test: PASS");
}

// 1j. Slopes GPX `<speed>` tags already carry 3D slope speed: must NOT double-apply hypot(speed, vs)
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T17:00:00-08:00");
  let lat = 39.20;
  let lon = -120.24;
  let alt = 2600;
  const push = (dtSec: number, dLat: number, nextAlt: number, speed3D: number) => {
    t += dtSec * 1000;
    lat += dLat;
    alt = nextAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(
      `<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time>` +
      `<extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>${speed3D.toFixed(3)}</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>`,
    );
  };

  // Steep run: horiz ~20 m/s, vert -10 m/s -> true 3D speed = hypot(20, 10) = 22.36 m/s
  const true3D = Math.hypot(20, 10);
  for (let i = 1; i <= 30; i++) push(1, -0.00018, 2600 - 10 * i, true3D);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Slopes" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2"><trk><name>Slopes 3D speed</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "slopes-3d.gpx"));
  assert.equal(analysed.runs.length, 1);
  // Must stay ~22.36 m/s (NOT double-counted hypot(22.36, 10) = 24.49 m/s)
  assert.ok(
    Math.abs(analysed.stats.maxSpeed - true3D) < 0.5,
    `Expected Slopes 3D maxSpeed ~${true3D.toFixed(2)} m/s, got ${analysed.stats.maxSpeed.toFixed(2)} m/s`,
  );
  console.log("Slopes 3D speed tag (no double-counting) test: PASS");
}

// 1k. Gentle moving slow-chair start (1.8 m/s moving, low climb rate for 40 s before steeper climb)
//     must NOT be trimmed by trimEdgeTails (unlike flat stationary corral waits)
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T18:00:00-08:00");
  let lat = 39.196;
  let lon = -120.236;
  let alt = 2000;
  const push = (dtSec: number, dLat: number, nextAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    alt = nextAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Initial lift climb blip (+3 m over 6 s), then 40 s gentle moving chair section (1.8 m/s, +4 m total),
  // then 240 s steady climb (+250 m)
  for (let i = 1; i <= 6; i++) push(1, 0.000016, 2000 + 0.5 * i);
  for (let i = 1; i <= 40; i++) push(1, 0.000016, 2003 + 0.1 * i);
  for (let i = 1; i <= 240; i++) push(1, 0.000016, 2007 + (250 * i) / 240);
  // Ski down (-257 m)
  for (let i = 1; i <= 60; i++) push(2, -0.00014, 2257 - (257 * i) / 60);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Skinalyzer" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Slow chair start</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "slow-chair.gpx"));
  assert.equal(analysed.lifts.length, 1);
  assert.ok(analysed.lifts[0].duration >= 275, `Expected gentle moving chair start kept (>=275s), got ${analysed.lifts[0].duration}s`);
  console.log("Gentle moving slow-chair start preserved test: PASS");
}

// 1l. OSM trail & lift matching + strictly time-weighted difficulty breakdown
//     (3 trails in 1 run: 10 s easy + 120 s advanced + 10 s intermediate -> Black must be ~85.7%, NOT 33.3%)
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T19:00:00-08:00");
  let lat = 39.200;
  const lon = -120.270;
  let alt = 2300;
  const push = (dtSec: number, dLat: number, nextAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    alt = nextAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Lift up along lon=-120.270 from lat 39.200 -> 39.212 (+300 m over 240 s)
  for (let i = 1; i <= 120; i++) push(2, 0.0001, 2300 + (300 * i) / 120);
  // Single ski run back down 39.212 -> 39.198 across 3 sequential trails:
  //   Trail A (easy):         10 s (lat 39.212 -> 39.211)
  //   Trail B (advanced):    120 s (lat 39.211 -> 39.199)
  //   Trail C (intermediate): 10 s (lat 39.199 -> 39.198)
  for (let i = 1; i <= 10; i++) push(1, -0.0001, 2600 - 2 * i);
  for (let i = 1; i <= 120; i++) push(1, -0.0001, 2580 - (260 * i) / 120);
  for (let i = 1; i <= 10; i++) push(1, -0.0001, 2320 - 2 * i);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Skinalyzer" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Trail Match</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "trail-match.gpx"));
  const trailMap = parseOverpassTrailMap(
    {
      elements: [
        {
          id: 1,
          tags: { aerialway: "chair_lift", name: "Granite Chief" },
          geometry: [{ lat: 39.200, lon }, { lat: 39.212, lon }],
        },
        {
          id: 2,
          tags: { "piste:type": "downhill", "piste:difficulty": "easy", name: "Top Connector" },
          geometry: [{ lat: 39.212, lon }, { lat: 39.211, lon }],
        },
        {
          id: 3,
          tags: { "piste:type": "downhill", "piste:difficulty": "advanced", name: "Granite Glades" },
          geometry: [{ lat: 39.211, lon }, { lat: 39.199, lon }],
        },
        {
          id: 4,
          tags: { "piste:type": "downhill", "piste:difficulty": "intermediate", name: "Exit Run" },
          geometry: [{ lat: 39.199, lon }, { lat: 39.198, lon }],
        },
      ],
    },
    [39.19, -120.28, 39.22, -120.26],
  );
  const matched = matchSessionToTrailMap(analysed, trailMap);
  assert.equal(matched.lifts[1]?.name, "Granite Chief");
  assert.equal(matched.runs[1]?.primaryName, "Granite Glades");
  assert.equal(matched.runs[1]?.primaryDifficulty, "advanced");
  assert.equal(matched.runs[1]?.trails.length, 3);
  const gladesSeg = matched.runs[1]?.trails.find((t) => t.name === "Granite Glades");
  assert.ok(gladesSeg && (gladesSeg.maxSpeed ?? 0) > 8, "Expected v4 per-segment maxSpeed");
  assert.ok(gladesSeg && (gladesSeg.maxPitchDeg ?? 0) > 5, "Expected v4 per-segment maxPitchDeg");
  assert.ok(gladesSeg && (gladesSeg.startTime ?? 0) > 0, "Expected v4 per-segment startTime");
  assert.ok(gladesSeg && (gladesSeg.fixRanges?.length ?? 0) >= 1, "Expected v4 per-segment fixRanges");
  const adv = matched.difficultyBreakdown.find((b) => b.difficulty === "advanced");
  const easy = matched.difficultyBreakdown.find((b) => b.difficulty === "easy");
  assert.ok(adv && adv.fraction > 0.80, `Expected time-weighted Black > 80%, got ${adv?.fraction}`);
  assert.ok(easy && easy.fraction < 0.12, `Expected time-weighted Green < 12%, got ${easy?.fraction}`);
  const sumFrac = matched.difficultyBreakdown.reduce((s, b) => s + b.fraction, 0);
  assert.ok(Math.abs(sumFrac - 1) < 1e-6, `Expected difficulty fractions to sum to 1, got ${sumFrac}`);

  // Also test global multi-day time-weighted aggregation
  const globalAgg = aggregateTrailAnalyses([
    { resort: "Palisades Tahoe", trailAnalysis: matched },
    { resort: "Palisades Tahoe", trailAnalysis: matched },
  ]);
  assert.equal(globalAgg.topLifts[0]?.name, "Granite Chief");
  assert.equal(globalAgg.topLifts[0]?.rides, 2);
  assert.equal(globalAgg.topTrails[0]?.name, "Granite Glades");
  assert.equal(globalAgg.topTrails[0]?.baseName, "Granite Glades");
  assert.equal(globalAgg.topTrails[0]?.resort, "Palisades Tahoe");
  assert.equal(globalAgg.topTrails[0]?.visits, 2);
  assert.equal(globalAgg.topTrails[0]?.days, 2);
  assert.ok((globalAgg.topTrails[0]?.maxSpeed ?? 0) > 8, "Expected per-trail maxSpeed populated");
  assert.ok((globalAgg.topTrails[0]?.maxPitchDeg ?? 0) > 5, "Expected per-trail maxPitchDeg populated");
  const globalAdv = globalAgg.difficultyBreakdown.find((b) => b.difficulty === "advanced");
  assert.ok(globalAdv && Math.abs(globalAdv.fraction - adv.fraction) < 1e-6);
  assert.equal(normalizeResortName("Palisades"), "Palisades Tahoe");
  assert.equal(normalizeResortName("Squaw Valley"), "Palisades Tahoe");
  assert.equal(normalizeResortName("Whistler"), "Whistler Blackcomb");
  assert.equal(normalizeResortName("Les 3 Vallees"), "Les Trois Vallées");
  assert.equal(formatResortName("Palisades", { "Palisades Tahoe": "Palisades" }), "Palisades");
  assert.equal(formatResortName("Squaw Valley", { "Palisades Tahoe": "My Home Mtn" }), "My Home Mtn");
  console.log("OSM trail/lift matching, resort aliases & global difficulty test: PASS");
}

// 1m. Geometric maxPitchDeg must accurately report a 45° slope even when side-stepping slowly (~0.5 m/s)
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T20:00:00-08:00");
  let lat = 39.210;
  const lon = -120.270;
  let alt = 2600;
  const push = (dtSec: number, dLat: number, nextAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    alt = nextAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Slowly side-stepping a short 18 m 45° pitch: 0.5 m/s horizontal (~0.0000045 deg lat/s) & -0.5 m/s vertical for 36 s (18 m horiz, 18 m drop)
  for (let i = 1; i <= 36; i++) push(1, -0.0000045, 2600 - 0.5 * i);
  // Then ski normally down a 15° apron for 40 s (~8 m/s horiz, ~2.1 m/s vert)
  for (let i = 1; i <= 40; i++) push(1, -0.000072, 2582 - 2.1 * i);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Skinalyzer" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Slow 45 deg side-step</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "sidestep-45.gpx"));
  assert.equal(analysed.runs.length, 1);
  assert.ok(
    Math.abs(analysed.stats.maxPitchDeg - 45) < 2.0,
    `Expected slow 45° side-step maxPitchDeg ~45°, got ${analysed.stats.maxPitchDeg.toFixed(1)}°`,
  );
  console.log("Slow 45° side-step geometric maxPitchDeg test: PASS");
}

// A sustained 2:1 descent between shallower sections must retain its full pitch.
{
  const fixes: Fix[] = [];
  let lat = 39;
  let alt = 2600;
  for (let i = 0; i < 80; i++) {
    lat += (2 / 6371000) * (180 / Math.PI);
    alt -= i >= 30 && i < 50 ? 4 : 0.6;
    fixes.push({ lat, lon: -120, alt, time: i * 1000 });
  }
  const day = analyzeTrack({ meta: { source: "gpx" }, fixes });
  const expected = Math.atan2(4, 2) * 180 / Math.PI;
  assert.ok(Math.abs(day.derived.slopeDeg[40] - expected) < 0.01);
  assert.ok(Math.abs(day.stats.maxPitchDeg - expected) < 0.01);
  console.log("Point and run pitches above 60 degrees: PASS");
}

// 1n. Irregular dt (1 s -> 12 s), isolated sparse 1-fix -100 m spike, and post-35 s GPS dropout
//     re-acquisition jump must NOT create fake steep cliffs on a smooth 20° blue run
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T21:00:00-08:00");
  let lat = 39.210;
  const lon = -120.270;
  const push = (dtSec: number, dLat: number, nextAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${nextAlt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Steady ~20° slope: ~10 m/s horizontal (0.00009 deg lat/s), ~3.64 m/s vertical drop
  let alt = 2600;
  for (let i = 0; i < 20; i++) {
    alt -= 3.64;
    push(1, -0.00009, alt);
  }
  // Irregular dt=12s step (same 20° slope: 120m horiz, -43.7m alt) -> old asymmetric ±3s median faked ~50°
  alt -= 43.7;
  push(12, -0.00108, alt);
  // Sparse dt=8s with single-fix -100m altitude glitch, then dt=6s recovery
  const glitchBase = alt - 29.1;
  push(8, -0.00072, glitchBase - 100);
  alt = glitchBase - 21.8;
  push(6, -0.00054, alt);
  // 35s GPS dropout (brief tree/canyon shadow: -10m real drop) followed by a stale +30m altitude on the first re-acquired fix
  alt -= 10;
  push(35, -0.00025, alt + 30);
  alt -= 14.5;
  push(4, -0.00036, alt);
  // Finish smooth 20° run
  for (let i = 0; i < 25; i++) {
    alt -= 3.64;
    push(1, -0.00009, alt);
  }

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Ski Tracks" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Irregular dt &amp; spikes</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "irregular-dt.gpx"));
  assert.equal(analysed.runs.length, 1);
  assert.ok(
    analysed.stats.maxPitchDeg < 23,
    `Expected clean ~20° blue run maxPitchDeg < 23°, got ${analysed.stats.maxPitchDeg.toFixed(1)}°`,
  );
  console.log("Balanced median, sparse 1-fix despike & post-gap guard test: PASS");
}

// 1o. Huge +1000 m altitude re-lock jump during a slow traverse must NOT inflate maxSpeed to 198 km/h,
//     and a fast shallow parking-lot drive (>30 km/h at <6°) must NOT be detected as a lift
{
  const pts: string[] = [];
  let t = Date.parse("2026-12-18T22:00:00-08:00");
  let lat = 39.250;
  const lon = -120.145;
  let alt = 1030;
  const push = (dtSec: number, dLat: number, nextAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    alt = nextAlt;
    const d = new Date(t - 8 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-08:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Normal ski run (~10 m/s = 36 km/h) with a mid-run +1000 m altitude jump during a slow 5 m/s stretch
  for (let i = 0; i < 30; i++) push(2, -0.00018, 2500 - 5 * i);
  for (let i = 0; i < 6; i++) push(3, -0.00013, 1030 + i);
  for (let i = 0; i < 6; i++) push(3, -0.00013, 2040 + i);
  for (let i = 0; i < 30; i++) push(2, -0.00018, 2040 - 5 * i);
  // 70 s drive uphill on a 4.5° road at ~38 km/h (10.5 m/s, +58 m gain over ~735 m)
  for (let i = 1; i <= 35; i++) push(2, 0.00019, 1890 + (58 * i) / 35);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Slopes" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Alt jump &amp; road drive</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "alt-jump-road.gpx"));
  assert.ok(
    analysed.stats.maxSpeed * 3.6 < 55,
    `Expected maxSpeed < 55 km/h despite +1000m altitude jump, got ${(analysed.stats.maxSpeed * 3.6).toFixed(1)} km/h`,
  );
  assert.equal(analysed.lifts.length, 0, `Expected fast shallow road drive rejected as lift, got ${analysed.lifts.length}`);
  console.log("Vertical-glitch speed clamp & road-drive lift filter test: PASS");
}

// 1p. Dedicated Hike / Bootpack phase detects real ridge bootpacks (+100m at ~1.5 km/h)
//     while rejecting stationary lodge barometer drift (+30m over 30 min)
{
  const pts: string[] = [];
  let t = Date.parse("2026-02-21T10:00:00-07:00");
  let lat = 51.280;
  const lon = -117.070;
  let alt = 1300;
  const push = (dtSec: number, dLat: number, nextAlt: number) => {
    t += dtSec * 1000;
    lat += dLat;
    alt = nextAlt;
    const d = new Date(t - 7 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-07:00`;
    pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${alt.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  };

  // Gondola up: +900m over 600s (~5 m/s)
  for (let i = 1; i <= 200; i++) push(3, 0.00013, 1300 + (900 * i) / 200);
  // 15-min ridge bootpack: +100m over 900s, ~350m horizontal (~1.4 km/h, ~16 deg, 400 m/h)
  for (let i = 1; i <= 180; i++) push(5, 0.0000175, 2200 + (100 * i) / 180);
  // Ski down: -1000m over 300s
  for (let i = 1; i <= 150; i++) push(2, -0.00018, 2300 - (1000 * i) / 150);
  // 30-min lodge break with +30m barometric drift while stationary (must stay Stop, NOT Hike)
  for (let i = 1; i <= 180; i++) push(10, 0, 1300 + (30 * i) / 180);
  // Second lift up: +400m
  for (let i = 1; i <= 100; i++) push(3, 0.00013, 1330 + (400 * i) / 100);

  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Ski Tracks" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Kicking Horse bootpack</name><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
  const analysed = analyzeTrack(parseGPX(gpx, "bootpack.gpx"));
  assert.equal(analysed.hikes.length, 1, `Expected 1 ridge bootpack hike, got ${analysed.hikes.length}`);
  assert.ok(analysed.hikes[0].verticalGain >= 90 && analysed.hikes[0].verticalGain <= 110);
  assert.ok(analysed.stops.length >= 1, "Expected lodge break to remain a Stop");
  const sumAll =
    analysed.stats.timeSkiing +
    analysed.stats.timeOnLift +
    analysed.stats.timeHiking +
    analysed.stats.timeIdle;
  assert.ok(Math.abs(sumAll - analysed.stats.totalDuration) < 1e-6);
  console.log("Hike / bootpack detection & lodge drift rejection test: PASS");
}

// The map uses downhill pitch from the run chart, even when a run is selected.
{
  const day = analyzeTrack(parseGPX(makeSyntheticSkiDay()));
  const angles = [-3, 5, 10, 20, 30, 40];
  assert.deepEqual(angles.map(pitchColor), PITCH_LEGEND.map(b => b.color));
  day.derived.slopeDeg.splice(0, angles.length, ...angles);
  day.fixPhase.splice(0, 9, "run", "run", "run", "run", "run", "run", "lift", "hike", "idle");
  day.derived.dt[3] = 61;
  const lines = buildTrackSegments(day, "pitch", { startIdx: 0, endIdx: 8 });
  assert.deepEqual(lines.map(line => line.color), [
    ...PITCH_LEGEND.map(b => b.color), MAP_LIFT_COLOR, PHASE_COLORS.hike, PHASE_COLORS.idle,
  ]);
  assert.equal(lines[2].positions.length, 1, "No line across a GPS gap");
  assert.deepEqual(buildTrackSegments(day, "pitch", { startIdx: 3, endIdx: 5 }).map(line => line.color),
    angles.slice(3).map(pitchColor));
  console.log("Pitch colors, selection bounds and recording gaps: PASS");
}

// GPS pauses during a skin tour. The biggest gain can be too shallow on its own.
{
  type Leg = [seconds: number, metres: number, gain: number];
  function skinTour(legs: Leg[], withFlats = false) {
    const fixes: Fix[] = [];
    let time = Date.UTC(2026, 1, 28, 18);
    let lat = 38.7;
    let alt = 2800;
    const step = (seconds: number, metres: number, gain: number) => {
      time += seconds * 1000;
      lat += metres / 111_200;
      alt += gain;
      fixes.push({ time, lat, lon: -120, alt });
    };
    for (let i = 0; i < 100; i++) step(2, 15, -4);
    for (const [seconds, metres, gain] of legs) {
      step(90, 0, 0);
      if (withFlats) for (let i = 0; i < 60; i++) step(2, 1.5, 0);
      // Gentler approach followed by a steeper ramp.
      for (let i = 0; i < seconds; i += 2) {
        const weight = i < seconds / 2 ? 0.6 : 1.4;
        step(2, (2 * metres) / seconds, (2 * gain * weight) / seconds);
      }
      if (withFlats) {
        for (let i = 0; i < 150; i++) step(2, 2, -0.04);
        for (let i = 0; i < 120; i++) step(2, i % 2 ? -0.8 : 0.8, 0);
      }
    }
    step(90, 0, 0);
    for (let i = 0; i < 100; i++) step(2, 15, -4);
    return analyzeTrack({ meta: { source: "gpx" }, fixes });
  }

  const climb: Leg = [400, 200, 40];
  const traverse: Leg = [1200, 900, 72];
  const flatWalk: Leg = [480, 340, -6];
  const shortWalk: Leg = [140, 100, 0];
  const fastShuttle: Leg = [400, 1000, 0];
  assert.equal(skinTour([traverse]).hikes.length, 1, "A sustained walking traverse counts as a hike");
  assert.equal(skinTour([flatWalk]).hikes.length, 1, "A long flat walking traverse counts as a hike");
  assert.equal(skinTour([shortWalk]).hikes.length, 0, "A short base-area walk stays idle");
  assert.equal(skinTour([fastShuttle]).hikes.length, 0, "A fast flat glide/shuttle stays idle");
  // Meandering back-and-forth around a lodge or lift corral (low straightness ratio) stays idle.
  {
    const fixes: Fix[] = [];
    let time = Date.UTC(2026, 1, 28, 18);
    let lat = 38.7;
    let alt = 2800;
    const step = (seconds: number, metres: number, gain: number) => {
      time += seconds * 1000;
      lat += metres / 111_200;
      alt += gain;
      fixes.push({ time, lat, lon: -120, alt });
    };
    for (let i = 0; i < 100; i++) step(2, 15, -4);
    for (let lap = 0; lap < 3; lap++) {
      for (let i = 0; i < 40; i++) step(2, 1.8, 0);
      for (let i = 0; i < 20; i++) step(2, -1.5, 0);
    }
    for (let i = 0; i < 100; i++) step(2, 15, -4);
    const meander = analyzeTrack({ meta: { source: "gpx" }, fixes });
    assert.equal(meander.hikes.length, 0, "Meandering lodge/corral pacing stays idle");
  }
  assert.equal(skinTour([climb, shortWalk]).hikes.length, 1, "A rejected walk must not hide a climb");
  const crossing = skinTour([climb], true);
  assert.equal(crossing.hikes.length, 1);
  assert.ok(Math.abs(crossing.stats.timeHiking - 820) < 10, "Include both flat approaches and exclude GPS jitter");
  assert.ok(Math.abs(crossing.stats.hikeVerticalGain - 40) < 1, "A gentle dip must not erase the climb");
  assert.ok(Math.abs(crossing.stats.hikeDistance - 590) < 10);
  const tour = skinTour([climb, traverse, climb]);
  assert.deepEqual(tour.hikes.map(h => h.index), [1, 2, 3]);
  assert.equal(tour.runs.length, 2);
  assert.equal(tour.lifts.length, 0);
  assert.equal(tour.stats.timeHiking, 2000);
  assert.equal(tour.stops.length, 4);
  assert.ok(tour.stops.every(stop => stop.duration >= 90), "GPS pauses must not be charged to hikes");
  assert.equal(tour.stats.timeSkiing + tour.stats.timeHiking + tour.stats.timeIdle, tour.stats.totalDuration);
  for (let i = 1; i < tour.phases.length; i++) {
    assert.equal(tour.phases[i].startIdx, tour.phases[i - 1].endIdx);
  }
  assert.equal(skinTour([climb, [1200, 2400, 72], climb]).hikes.length, 2, "Faster-than-walking leg stays idle");
  // A rope tow can climb fast enough for a lift on average while its steep
  // section alone falls short of the minimum lift gain.
  assert.equal(skinTour([[140, 210, 38]]).hikes.length, 0, "A rope tow is not a hike");
  console.log("Interrupted skin tour, traverse and rope tow tests: PASS");
}

// A single point on a shared ridge should not override the rest of the ski day.
{
  const points = Array.from({ length: 9 }, (_, i) => {
    const [lat, lon] = i === 3 ? [40.598, -111.5832] : [40.6514, -111.508];
    return `<trkpt lat="${lat}" lon="${lon}"><ele>2500</ele><time>2026-01-31T17:00:0${i}Z</time></trkpt>`;
  });
  const gpx = `<gpx><trk><trkseg>${points.join("")}</trkseg></trk></gpx>`;
  assert.equal(parseGPX(gpx).meta.resort, "Park City");
  assert.equal(parseGPX(gpx, "2026-01-31 - Brighton.gpx").meta.resort, "Brighton");
}

// 1q. Multi-select Weather & Snow inference + note extraction & stripping + known resort coords
{
  const parsedNote = extractConditionsFromNote(
    "Lost 1 ski · Partner: Brian Weng · Weather: bluebird, windy · Snow: wet pow, low cover · Tags: dist record",
  );
  assert.equal(parsedNote.matchedAny, true);
  assert.deepEqual(parsedNote.weather, ["bluebird", "windy"]);
  assert.deepEqual(parsedNote.snow, ["wet_pow", "low_cover"]);
  assert.equal(parsedNote.cleanedNote, "Lost 1 ski · Partner: Brian Weng · Tags: dist record");

  const storm = inferWeatherAndSnow({
    weatherCodes: [73, 75, 73],
    tempMinC: -18,
    tempMaxC: -11,
    windMaxKmh: 40,
    snowfallDayCm: 16,
    snowfallPrev48hCm: 18,
    rainDayMm: 0,
  });
  assert.deepEqual(storm.weather, ["dumping", "windy", "cold"]);
  assert.deepEqual(storm.snow, ["fresh_pow"]);

  const coldDump = inferWeatherAndSnow({
    weatherCodes: [73, 61, 73],
    tempMinC: -1.6,
    tempMaxC: 1.1,
    windMaxKmh: 8,
    snowfallDayCm: 10,
    snowfallPrev48hCm: 25,
    rainDayMm: 4,
  });
  assert.ok(coldDump.weather.includes("snowing") && !coldDump.weather.includes("raining"));
  assert.deepEqual(coldDump.snow, ["pow"]);

  const spring = inferWeatherAndSnow({
    weatherCodes: [0, 0, 1],
    tempMinC: 2,
    tempMaxC: 9,
    windMaxKmh: 12,
    snowfallDayCm: 0,
    snowfallPrev48hCm: 0,
    rainDayMm: 0,
  });
  assert.deepEqual(spring.weather, ["bluebird", "warm"]);
  assert.deepEqual(spring.snow, ["slush"]);
  assert.ok(lookupResortCoords("Palisades") != null);
  assert.ok(lookupResortCoords("Whistler") != null);
  console.log("Multi-select weather/snow note parser & inference test: PASS");
}

// 1r. OSM resort boundary parsing, multi-resort percentage split, and single-resort + OOB handling
{
  const fixes: Fix[] = [];
  let t = Date.parse("2026-12-24T10:00:00-07:00");
  // 200 fixes (400s) inside Snowbird polygon (lat 40.56..40.59, lon -111.67..-111.645)
  for (let i = 0; i < 200; i++) {
    t += 2000;
    fixes.push({ time: t, lat: 40.575, lon: -111.655, alt: 3000 - i * 2 });
  }
  // 100 fixes (200s) inside Alta polygon (lat 40.56..40.59, lon -111.645..-111.61)
  for (let i = 0; i < 100; i++) {
    t += 2000;
    fixes.push({ time: t, lat: 40.575, lon: -111.630, alt: 2900 - i * 2 });
  }
  const session = analyzeTrack({ meta: { source: "gpx" }, fixes });
  const osmMap = parseOverpassTrailMap(
    {
      elements: [
        {
          type: "way",
          id: 1,
          tags: { landuse: "winter_sports", name: "Snowbird" },
          geometry: [
            { lat: 40.56, lon: -111.67 },
            { lat: 40.59, lon: -111.67 },
            { lat: 40.59, lon: -111.645 },
            { lat: 40.56, lon: -111.645 },
            { lat: 40.56, lon: -111.67 },
          ],
        },
        {
          type: "way",
          id: 2,
          tags: { landuse: "winter_sports", name: "Alta Ski Area" },
          geometry: [
            { lat: 40.56, lon: -111.645 },
            { lat: 40.59, lon: -111.645 },
            { lat: 40.59, lon: -111.61 },
            { lat: 40.56, lon: -111.61 },
            { lat: 40.56, lon: -111.645 },
          ],
        },
        {
          type: "way",
          id: 10,
          tags: { "piste:type": "downhill", "piste:difficulty": "advanced", name: "Chip's Run" },
          geometry: [
            { lat: 40.575, lon: -111.655 },
            { lat: 40.575, lon: -111.655 },
          ],
        },
        {
          type: "way",
          id: 11,
          tags: { "piste:type": "downhill", "piste:difficulty": "intermediate", name: "Main Street" },
          geometry: [
            { lat: 40.575, lon: -111.625 },
            { lat: 40.575, lon: -111.625 },
          ],
        },
      ],
    },
    [40.55, -111.68, 40.60, -111.60],
  );
  assert.equal(osmMap.resorts?.length, 2);
  const ta = matchSessionToTrailMap(session, osmMap);
  assert.equal(ta.resortBreakdown?.length, 2);
  assert.equal(ta.resortBreakdown![0].resort, "Snowbird");
  assert.equal(ta.resortBreakdown![1].resort, "Alta");
  assert.ok(ta.resortBreakdown![0].fixRanges && ta.resortBreakdown![0].fixRanges.length > 0);
  assert.ok(ta.resortBreakdown![1].fixRanges && ta.resortBreakdown![1].fixRanges.length > 0);
  assert.ok(Math.abs(ta.resortBreakdown![0].fraction - 2 / 3) < 0.02);
  assert.ok(Math.abs(ta.resortBreakdown![1].fraction - 1 / 3) < 0.02);
  assert.equal(formatResortSplit("Snowbird", ta.resortBreakdown), "Snowbird 67% / Alta 33%");
  assert.equal(
    formatResortSplit("Snowbird", ta.resortBreakdown, { Snowbird: "Bird" }),
    "Bird 67% / Alta 33%",
  );
  // Per-resort filtering must isolate Alta trails/lifts from Snowbird trails/lifts on split days.
  const altaOnly = aggregateTrailAnalyses(
    [{ trailAnalysis: ta, officialResort: "Snowbird" }],
    { filterResort: "Alta" },
  );
  assert.ok(altaOnly.topTrails.every((t) => t.resort === "Alta"), "Alta view must exclude Snowbird trails");
  const birdOnly = aggregateTrailAnalyses(
    [{ trailAnalysis: ta, officialResort: "Snowbird" }],
    { filterResort: "Snowbird" },
  );
  assert.ok(birdOnly.topTrails.every((t) => t.resort === "Snowbird"), "Snowbird view must exclude Alta trails");

  // Single resort + active out-of-bounds skiing resolves OOB to "Backcountry".
  const oobFixes: Fix[] = [];
  let t2 = Date.parse("2026-02-28T10:00:00-08:00");
  for (let i = 0; i < 150; i++) {
    t2 += 2000;
    oobFixes.push({ time: t2, lat: 40.575, lon: -111.655, alt: 3000 - i * 2 });
  }
  for (let i = 0; i < 100; i++) {
    t2 += 2000;
    oobFixes.push({ time: t2, lat: 40.520 - i * 0.0001, lon: -111.700, alt: 2700 - i * 2 }); // active OOB run
  }
  const oobTa = matchSessionToTrailMap(analyzeTrack({ meta: { source: "gpx" }, fixes: oobFixes }), osmMap);
  assert.equal(oobTa.resortBreakdown?.length, 2, "Active OOB skiing should split into resort + Backcountry");
  assert.equal(oobTa.resortBreakdown![0].resort, "Snowbird");
  assert.equal(oobTa.resortBreakdown![1].resort, "Backcountry");
  assert.equal(formatResortSplit("Snowbird", oobTa.resortBreakdown), "Snowbird 60% / Backcountry 40%");

  // Stationary parking-lot / village idle outside polygon must NOT trigger Backcountry.
  const lodgeFixes: Fix[] = [];
  let t3 = Date.parse("2026-02-28T10:00:00-08:00");
  for (let i = 0; i < 150; i++) {
    t3 += 2000;
    lodgeFixes.push({ time: t3, lat: 40.575, lon: -111.655, alt: 3000 - i * 2 });
  }
  for (let i = 0; i < 100; i++) {
    t3 += 2000;
    lodgeFixes.push({ time: t3, lat: 40.555, lon: -111.655, alt: 2700 }); // stationary idle outside boundary
  }
  const lodgeTa = matchSessionToTrailMap(analyzeTrack({ meta: { source: "gpx" }, fixes: lodgeFixes }), osmMap);
  assert.equal(lodgeTa.resortBreakdown, undefined, "Stationary idle outside polygon must stay single-resort");

  // Brief polygon-edge excursion (~5% of day) or shallow base run (<150m vert) must NOT trigger Backcountry.
  const edgeFixes: Fix[] = [];
  let t4 = Date.parse("2026-02-28T10:00:00-08:00");
  for (let i = 0; i < 400; i++) {
    t4 += 2000;
    edgeFixes.push({ time: t4, lat: 40.575, lon: -111.655, alt: 3000 - (i % 100) * 2 });
  }
  for (let i = 0; i < 20; i++) {
    t4 += 2000;
    edgeFixes.push({ time: t4, lat: 40.520 - i * 0.0001, lon: -111.700, alt: 2700 - i * 2 }); // ~5%, 40s, 40m drop
  }
  const edgeTa = matchSessionToTrailMap(analyzeTrack({ meta: { source: "gpx" }, fixes: edgeFixes }), osmMap);
  assert.equal(edgeTa.resortBreakdown, undefined, "Small polygon-edge excursion must stay single-resort");

  // OSM resort polygon name variants normalize cleanly so user aliases apply consistently.
  assert.equal(normalizeResortName("Northstar at Tahoe Resort"), "Northstar California");
  assert.equal(
    formatResortName("Northstar at Tahoe Resort", { "Northstar California": "Northstar" }),
    "Northstar",
  );
  assert.equal(normalizeResortName("Palisades Tahoe Olympic Valley"), "Palisades Tahoe");
  assert.equal(normalizeResortName("Palisades Tahoe Alpine Meadows"), "Palisades Tahoe");
  assert.equal(normalizeResortName("Kicking Horse Resort"), "Kicking Horse");
  assert.equal(normalizeResortName("Coronet Peak Ski Area"), "Coronet Peak");
  console.log("OSM resort boundary split & Backcountry OOB test: PASS");
}

// 1s. Leading skin-up / hike before the first run or lift (e.g. dawn-patrol inbound skinning)
{
  const fixes: Fix[] = [];
  let t = Date.parse("2026-03-01T06:40:00-08:00");
  let lat = 38.966;
  const lon = -119.89;
  // 2 min idle in parking lot (should be trimmed out of range)
  for (let i = 0; i < 60; i++) {
    t += 2000;
    fixes.push({ time: t, lat, lon, alt: 2185 });
  }
  // 30 min uphill skin-up (+250 m gain, ~0.7 m/s, ~11 deg pitch)
  for (let i = 0; i < 900; i++) {
    t += 2000;
    lat += 0.0000125; // ~1.39 m per 2s -> 0.70 m/s
    fixes.push({ time: t, lat, lon, alt: 2185 + (250 * (i + 1)) / 900 });
  }
  // 5 min transition stop at the top
  for (let i = 0; i < 150; i++) {
    t += 2000;
    fixes.push({ time: t, lat, lon, alt: 2435 });
  }
  // 3 min downhill ski run (-250 m drop)
  for (let i = 0; i < 90; i++) {
    t += 2000;
    lat -= 0.000125; // ~13.9 m per 2s -> ~7 m/s
    fixes.push({ time: t, lat, lon, alt: 2435 - (250 * (i + 1)) / 90 });
  }
  const s = analyzeTrack({ meta: { source: "gpx" }, fixes });
  assert.equal(s.hikes.length, 1, `Expected 1 leading hike, got ${s.hikes.length}`);
  assert.equal(s.runs.length, 1, `Expected 1 run, got ${s.runs.length}`);
  assert.ok(s.hikes[0].verticalGain >= 240 && s.hikes[0].verticalGain <= 260, `Expected ~250 m hike gain, got ${s.hikes[0].verticalGain}`);
  assert.equal(s.range[0], s.hikes[0].startIdx, "Session range should start at the leading hike");
  const sumPhases =
    s.stats.timeSkiing + s.stats.timeOnLift + s.stats.timeHiking + s.stats.timeIdle;
  assert.ok(Math.abs(sumPhases - s.stats.totalDuration) < 1e-6, "Phase durations must sum to totalDuration");
  console.log("Leading skin-up before Run #1 test: PASS");
}

// 1t. Leading backcountry tour with long stationary mid-climb stop (e.g. snow pit / lesson)
{
  const fixes: Fix[] = [];
  let t = Date.parse("2025-12-27T09:30:00-08:00");
  let lat = 39.345;
  const lon = -120.355;
  // Leg 1: 15 min approach climb (+75 m over 750 m, ~5.7 deg)
  for (let i = 0; i < 180; i++) {
    t += 5000;
    lat += 0.0000375;
    fixes.push({ time: t, lat, lon, alt: 2250 + (75 * (i + 1)) / 180 });
  }
  // 40 min stationary snow-pit / lesson stop
  for (let i = 0; i < 160; i++) {
    t += 15000;
    fixes.push({ time: t, lat, lon, alt: 2325 });
  }
  // Leg 2: 30 min steep skin-up (+250 m over 1300 m, ~11 deg)
  for (let i = 0; i < 360; i++) {
    t += 5000;
    lat += 0.0000325;
    fixes.push({ time: t, lat, lon, alt: 2325 + (250 * (i + 1)) / 360 });
  }
  // 15 min transition at top
  for (let i = 0; i < 60; i++) {
    t += 15000;
    fixes.push({ time: t, lat, lon, alt: 2575 });
  }
  // 4 min downhill descent (-275 m)
  for (let i = 0; i < 120; i++) {
    t += 2000;
    lat -= 0.0001;
    fixes.push({ time: t, lat, lon, alt: 2575 - (275 * (i + 1)) / 120 });
  }
  const s = analyzeTrack({ meta: { source: "gpx" }, fixes });
  assert.equal(s.hikes.length, 2, `Expected 2 leading hikes split by snow-pit stop, got ${s.hikes.length}`);
  assert.equal(s.runs.length, 1, `Expected 1 run, got ${s.runs.length}`);
  assert.ok(s.stats.hikeVerticalGain >= 310, `Expected >= 310 m total hike gain, got ${s.stats.hikeVerticalGain}`);
  const sumPhases = s.stats.timeSkiing + s.stats.timeOnLift + s.stats.timeHiking + s.stats.timeIdle;
  assert.ok(Math.abs(sumPhases - s.stats.totalDuration) < 1e-6, "Phase durations must sum to totalDuration");
  console.log("Leading backcountry tour with mid-climb stationary stop test: PASS");
}

// 1u. ±2 s speed vertical-velocity regression captures short steep bursts before a flat runout
//     while ±3 s median despiking still rejects isolated GPS altitude spikes.
{
  const buildBurst = (altSpike: number) => {
    const fixes: Fix[] = [];
    let t = Date.parse("2026-12-29T16:19:00-07:00");
    let lat = 40.63;
    const lon = -111.49;
    let alt = 2500;
    const push = (hs: number, dz: number, spike = 0) => {
      t += 1000;
      lat += hs / 111_200;
      alt += dz;
      fixes.push({ time: t, lat, lon, alt: alt + spike, speed: hs });
    };
    // 20 s moderate descent (-3 m/s @ 14 m/s horiz)
    for (let i = 0; i < 20; i++) push(14, -3);
    // 5 s short steep burst (-8 m/s @ 22 m/s horiz -> true 3D speed = hypot(22, 8) = 23.41 m/s)
    for (let i = 0; i < 5; i++) push(22, -8, i === 2 ? altSpike : 0);
    // 15 s flat runout (0 m/s vertical @ 12 m/s -> 4 m/s horiz)
    for (let i = 0; i < 15; i++) push(Math.max(4, 12 - i * 0.5), 0);
    return analyzeTrack({ meta: { source: "gpx", creator: "Skinalyzer" }, fixes });
  };

  const true3D = Math.hypot(22, 8); // 23.409 m/s
  const clean = buildBurst(0);
  assert.equal(clean.runs.length, 1, `Expected 1 run, got ${clean.runs.length}`);
  assert.ok(
    clean.stats.maxSpeed >= 23.1 && clean.stats.maxSpeed <= true3D + 0.05,
    `Expected clean ±2 s 3D peak speed near ${true3D.toFixed(2)} m/s, got ${clean.stats.maxSpeed.toFixed(2)} m/s`,
  );

  const spiked = buildBurst(-40);
  assert.equal(spiked.runs.length, 1, `Expected 1 run with spike, got ${spiked.runs.length}`);
  assert.ok(
    spiked.stats.maxSpeed >= 23.0 && spiked.stats.maxSpeed <= true3D + 0.6,
    `Expected -40 m single-fix spike to stay bounded near ${true3D.toFixed(2)} m/s, got ${spiked.stats.maxSpeed.toFixed(2)} m/s`,
  );
  console.log("±2 s 3D speed burst responsiveness & spike rejection test: PASS");
}

// 2. Sample GPX test if bundled sample exists
const samplePath = resolve(import.meta.dirname ?? ".", "../../../apps/web/public/sample-day.gpx");
if (existsSync(samplePath)) {
  const text = readFileSync(samplePath, "utf8");
  const parsed = parseGPX(text, "sample-day.gpx");
  const session = analyzeTrack(parsed);
  console.log(
    `Sample GPX (${parsed.meta.resort ?? "unknown"}): ${session.runs.length} runs, ${session.lifts.length} lifts, ` +
    `${session.hikes.length} hikes, ${Math.round(session.stats.totalVerticalDrop)} m drop, ` +
    `${(session.stats.skiDistance / 1000).toFixed(1)} km ski, max ${(session.stats.maxSpeed * 3.6).toFixed(1)} km/h`,
  );
  assert.ok(session.runs.length >= 1);
  assert.ok(session.lifts.length >= 1);
  const sumRuns = session.runs.reduce((s, r) => s + r.duration, 0);
  const sumLifts = session.lifts.reduce((s, l) => s + l.duration, 0);
  const sumHikes = session.hikes.reduce((s, h) => s + h.duration, 0);
  const sumStops = session.stops.reduce((s, st) => s + st.duration, 0);
  assert.equal(session.stats.timeSkiing, sumRuns);
  assert.equal(session.stats.timeOnLift, sumLifts);
  assert.equal(session.stats.timeHiking, sumHikes);
  assert.equal(session.stats.timeIdle, sumStops);
  assert.ok(Math.abs((sumRuns + sumLifts + sumHikes + sumStops) - session.stats.totalDuration) < 1e-6);
}
