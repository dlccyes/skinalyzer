import assert from "node:assert/strict";
import {
  formatResortSplit,
  formatSnowList,
  formatWeatherList,
  isUsStateLocation,
  resolveResortLocation,
  resolveSessionResortShares,
} from "@skinalyzer/core";
import { initPlatform, type Platform } from "../src/platform";
import { groupBreakdown, UNKNOWN_KEY } from "../src/data/breakdown";
import { applyFilters, personalBests, withRecords } from "../src/data/filter";
import { loadDb, saveDb } from "../src/data/db";
import { moveOption, optionActions, optionId, removalImpact } from "../src/data/options";
import {
  compareResortRatings,
  computeResortRatingSummary,
  RESORT_RATING_CATEGORIES,
  sanitizeResortRating,
} from "../src/data/resortRatings";

let stored = JSON.stringify({
  schemaVersion: 4,
  settings: {
    resorts: ["A", "B"], gears: ["Skis", "Board"], boots: ["Alpine", "Touring"], activities: ["ski", "snowboard"],
    weatherOptions: ["fog", "cold"], snowOptions: ["spring", "icy"],
    filters: [{ field: "weather", op: "equals", value: "foggy" }],
  },
  sessions: [
    { weather: ["fog", "cold"], snow: ["spring"], activity: "ski", totalVerticalDrop: 250 },
    { weather: ["fog"], weatherMeta: { source: "notes" }, activity: "ski", totalVerticalDrop: 500 },
  ],
});
initPlatform({
  storage: {
    readRaw: async () => stored,
    writeRaw: async (json: string) => { stored = json; },
  },
} as Platform);

const doc = await loadDb();
const { sessions, settings } = doc;
assert.deepEqual(settings.weatherOptions, ["foggy", "cold"]);
assert.deepEqual(settings.snowOptions, ["slush", "icy"]);
for (const [field, key] of [
  ["resort", "resorts"], ["gear", "gears"], ["boots", "boots"], ["activity", "activities"],
  ["snow", "snowOptions"], ["weather", "weatherOptions"],
] as const) {
  const items = settings[key]!;
  await moveOption(field, items, 1, -1);
  await saveDb(doc);
  assert.deepEqual(JSON.parse(stored).settings[key], [...items].reverse());
}
await optionActions.gear.add("Boots");
assert.deepEqual(settings.gears, ["Board", "Skis", "Boots"]);
await optionActions.boots.add("Rossignol Alltrack Pro 90 GW");
assert.deepEqual(settings.boots, ["Touring", "Alpine", "Rossignol Alltrack Pro 90 GW"]);
assert.match(removalImpact("activity", "ski", settings.activities!), /2 saved ski days to Snowboard/);
assert.match(removalImpact("weather", "foggy", settings.weatherOptions!), /2 saved ski days/);

for (const text of ["🌁 Foggy", "Foggy", "🌫️ Mist", "🌫️ Foggy", "fog"]) {
  const id = optionId("weather", text);
  await optionActions.weather.rename(sessions[1].weather![0], id);
  assert.equal(formatWeatherList(sessions[1].weather), text);
  assert.equal(settings.filters[0].value, id);
  assert.equal(applyFilters(sessions, settings.filters).length, 2);
}
const weather = groupBreakdown(sessions, "vertical", "weather");
assert.deepEqual(weather.map((row) => [row.label, row.value]), [["fog", 750], ["🥶 Cold", 250]]);
const snow = groupBreakdown(sessions, "days", "snow");
assert.deepEqual(snow.map((row) => [row.label, row.value]), [["☀️ Slush", 1], ["Unknown", 1]]);
await optionActions.weather.remove(sessions[1].weather![0]);
assert.deepEqual(settings.filters, []);
assert.deepEqual(sessions[0].weather, ["cold"]);
assert.equal(sessions[1].weather, undefined);
assert.equal(sessions[1].weatherMeta, undefined);
assert.equal(formatSnowList(sessions[0].snow), "☀️ Slush");
for (const id of settings.weatherOptions!) await optionActions.weather.remove(id);
assert.deepEqual(JSON.parse(stored).settings.weatherOptions, []);
console.log("Option order, emoji edits, deletion, filters and overlapping dashboard tags: PASS");

const missingSnow = { field: "snow", op: "isUnknown", value: "" } as const;
assert.equal(snow[1].key, UNKNOWN_KEY);
assert.deepEqual(applyFilters(sessions, [missingSnow]), [sessions[1]]);
assert.equal(applyFilters(sessions, [{ ...missingSnow, op: "equals" }]).length, 2);
const days = [
  ...Array.from({ length: 10 }, (_, i) => ({ ...sessions[0], gear: String(i) })),
  { ...sessions[1], gear: "Unknown", snow: [] },
  { ...sessions[1], gear: " " },
];
const gear = groupBreakdown(days, "days", "gear");
assert.equal(gear.find((entry) => entry.key === UNKNOWN_KEY)?.value, 1);
assert.equal(gear.find((entry) => entry.label === "Other")?.value, 3);
assert.equal(applyFilters(days, [missingSnow]).length, 2);
assert.deepEqual(applyFilters(days, [missingSnow, { ...missingSnow, field: "gear" }]), [days[11]]);
console.log("Unknown filters, blank values and Other totals: PASS");

const mixed = [
  { ...sessions[0], trackRef: "track-1", trackName: "Morning laps", fileName: "Tahoe.gpx" },
  { ...sessions[1], trackRef: "", manual: true },
];
assert.deepEqual(applyFilters(mixed, [{ field: "trackRef", op: "hasTrack", value: "" }]), [mixed[0]]);
assert.deepEqual(applyFilters(mixed, [{ field: "trackRef", op: "noTrack", value: "" }, missingSnow]), [mixed[1]]);
for (const value of ["tahoe", "LAPS"]) {
  assert.deepEqual(applyFilters(mixed, [{ field: "trackRef", op: "contains", value }]), [mixed[0]]);
}
assert.deepEqual(applyFilters(mixed, []), mixed);

const track = (startTime: number, maxSpeed: number, maxPitchDeg: number) =>
  ({ ...sessions[0], id: String(startTime), startTime, maxSpeed, maxPitchDeg, totalVerticalDrop: 0 });
const jan1 = track(1, 52, 12);
const jan2 = track(2, 53, 14);
const older = { ...track(0, 50, 13), resort: "Another resort" };
const log = [track(4, 40, 15), track(3, 53, 14), jan2, jan1, older];
const rows = withRecords(log);
assert.deepEqual(rows.map(r => r.record), ["pitch", "", "speed, pitch", "speed", "speed, pitch"]);
assert.deepEqual(rows.map(r => r.id), ["4", "3", "2", "1", "0"]);
assert.ok(log.every(r => !("record" in r)));
assert.deepEqual(applyFilters(rows, [{ field: "record", op: "contains", value: "Pitch" }]).map(r => r.id),
  ["4", "2", "0"]);
assert.equal(withRecords([jan1, jan2])[0].record, "speed, pitch");
assert.equal(withRecords([jan1, jan2, older])[0].record, "speed");
assert.equal(withRecords([jan1, { ...older, maxSpeed: 55 }])[0].record, "");
assert.deepEqual(withRecords([{ ...older, isDemo: true }, track(1, 0, 0), track(2, 20, 0)])
  .map(r => r.record), ["", "", "speed"]);
console.log("Personal records use prior sessions across resorts, independent of import order and filters: PASS");
const vertical = [0, 1500, 1400, 1700, 1700].map((totalVerticalDrop, i) => ({
  ...track(i, 0, 0), totalVerticalDrop, totalVerticalGain: 3000 - i,
}));
assert.deepEqual(withRecords(vertical).map(r => r.record), ["", "vert", "", "vert", ""]);
assert.deepEqual(personalBests(vertical).map(b => [b.label, b.track.id, b.value]), [["vert", "3", 1700]]);
const runRecords = [
  { ...track(1, 0, 0), skiDistance: 5000, totalVerticalDrop: 1200, longestRunDist: 1800, longestRunVert: 420 },
  { ...track(2, 0, 0), skiDistance: 4000, totalVerticalDrop: 1000, longestRunDist: 2400, longestRunVert: 380 },
  { ...track(3, 0, 0), skiDistance: 4500, totalVerticalDrop: 1100, longestRunDist: 2100, longestRunVert: 550 },
  { ...track(4, 0, 0), skiDistance: 4500, totalVerticalDrop: 1100, longestRunDist: 2400, longestRunVert: 550 },
];
assert.deepEqual(withRecords(runRecords).map(r => r.record), [
  "run dist, run vert, dist, vert",
  "run dist",
  "run vert",
  "",
]);
assert.deepEqual(personalBests(runRecords).map(b => [b.label, b.track.id, b.value]), [
  ["run dist", "2", 2400],
  ["run vert", "3", 550],
  ["dist", "1", 5000],
  ["vert", "1", 1200],
]);
const terrainDay = (day: number, timeSkiing: number, skiDistance: number, black: number, db: number) => ({
  ...track(day, 0, 0), timeSkiing, skiDistance,
  trailAnalysis: {
    runs: {}, lifts: {}, topTrails: [], topLifts: [],
    totalMatchedTimeSec: black + db, totalSkiMovingTimeSec: black + db,
    difficultyBreakdown: (["advanced", "expert"] as const).map((difficulty, i) => ({
      difficulty, timeSec: i ? db : black, fraction: 0, verticalDropM: 0, distanceM: 0,
    })).filter(d => d.timeSec > 0),
  },
});
const terrain = [
  terrainDay(1, 1000, 2000, 100, 100),
  terrainDay(2, 900, 2500, 300, 0),
  terrainDay(3, 1200, 1800, 0, 200),
  terrainDay(4, 1200, 2500, 100, 200),
  { ...track(5, 0, 0), timeSkiing: 1300, skiDistance: 0 },
];
assert.deepEqual(withRecords(terrain).map(r => r.record),
  ["ski time, dist, black/DB time, DB time", "dist, black/DB time", "ski time, DB time", "", "ski time"]);
// More elapsed time alone must never earn a ski time record.
const elapsed = [
  { ...track(1, 0, 0), totalDuration: 6000, timeSkiing: 3000 },
  { ...track(2, 0, 0), totalDuration: 8000, timeSkiing: 2000 },
  { ...track(3, 0, 0), totalDuration: 9000, timeSkiing: 0 },
];
assert.deepEqual(withRecords(elapsed).map(r => r.record), ["ski time", "", ""]);
assert.deepEqual(personalBests(elapsed).map(b => [b.track.id, b.value]), [["1", 3000]]);
console.log("Ski time, ski distance, combined black and double black records advance independently: PASS");
// A later track on the same date can beat the earlier one without erasing its records.
const morning = { ...terrainDay(Date.UTC(2025, 11, 6, 11), 4200, 5000, 60, 0), maxSpeed: 13, maxPitchDeg: 32 };
const afternoon = { ...terrainDay(Date.UTC(2025, 11, 6, 15), 5500, 11700, 80, 290), maxSpeed: 16, maxPitchDeg: 34 };
assert.deepEqual(withRecords([afternoon, morning]).map(r => r.record), [
  "speed, pitch, ski time, dist, black/DB time, DB time",
  "speed, pitch, ski time, dist, black/DB time",
]);
assert.deepEqual(personalBests([afternoon, morning, { ...afternoon, id: "tie", startTime: afternoon.startTime + 1 }])
  .map(b => [b.track.id, b.value]), [16, 34, 5500, 11700, 370, 290].map(v => [afternoon.id, v]));
assert.deepEqual(personalBests([{ ...afternoon, isDemo: true }, track(1, 0, 0)]), []);
assert.deepEqual(personalBests(terrain).map(b => [b.label, b.track.id]),
  [["ski time", "5"], ["dist", "2"], ["black/DB time", "2"], ["DB time", "3"]]);
const terrainRows = withRecords(terrain);
assert.deepEqual(terrainRows.map(r => [r.blackDbTime, r.doubleBlackTime]), [
  [200, 100], [300, 0], [200, 200], [300, 200], [0, 0],
]);
assert.deepEqual(
  applyFilters(terrainRows, [{ field: "blackDbTime", op: "gte", value: 250 }]).map(r => r.id),
  ["2", "4"],
);
assert.deepEqual(
  applyFilters(terrainRows, [{ field: "doubleBlackTime", op: "gte", value: 150 }]).map(r => r.id),
  ["3", "4"],
);
console.log("GPS availability, track search and reset: PASS");

const steepDay = { ...sessions[0], id: "steep", totalVerticalDrop: 1000, skiDistance: 2000 };
const mellowDay = { ...sessions[0], id: "mellow", totalVerticalDrop: 200, skiDistance: 2000 };
const pitchRows = withRecords([steepDay, mellowDay]);
assert.ok(Math.abs(pitchRows[0].avgPitchDeg - 30) < 0.01, `Expected 30 deg, got ${pitchRows[0].avgPitchDeg}`);
assert.ok(pitchRows[1].avgPitchDeg > 5.7 && pitchRows[1].avgPitchDeg < 5.8);
assert.deepEqual(
  applyFilters([steepDay, mellowDay], [{ field: "avgPitchDeg", op: "gte", value: 20 }]).map((s) => s.id),
  ["steep"],
);
console.log("Session avgPitchDeg derivation and filtering: PASS");

// Resort rating weights, Airtable formula fidelity, sanitization, and sorting
{
  const weightSum = RESORT_RATING_CATEGORIES.reduce((s, c) => s + c.weight, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-9, `Expected weights to sum to 1, got ${weightSum}`);

  const l3v = computeResortRatingSummary({
    personal: 9.5,
    scores: {
      scenery: 10, steeps: 9, trees: 9, terrainVariety: 6, snowQuality: 9, effectiveSize: 10,
      navigation: 7, lifts: 10, crowds: 5, lodges: 10, village: 10, town: 10,
    },
  });
  assert.equal(l3v.weightedAverage?.toFixed(1), "8.8");
  assert.equal(l3v.average?.toFixed(1), "8.8");
  assert.equal(l3v.filledCount, 12);
  assert.equal(l3v.totalCount, 12);

  const partial = computeResortRatingSummary({
    scores: { steeps: 10, crowds: 1, lodges: 5, village: 8, town: 7 },
  });
  // 0.20*10 + 0.07*1 + 0.01*5 + 0.01*8 + 0.02*7 = 2.34 -> 2.3
  assert.equal(partial.weightedAverage?.toFixed(1), "2.3");
  assert.equal(partial.average?.toFixed(1), "6.2");
  assert.equal(partial.filledCount, 5);
  assert.equal(partial.personal, null);

  const withZero = computeResortRatingSummary({
    personal: 7.5,
    scores: {
      scenery: 7, steeps: 9, trees: 8, terrainVariety: 7, snowQuality: 6, effectiveSize: 6,
      navigation: 7, lifts: 4, crowds: 9, lodges: 3, village: 3, town: 0,
    },
  });
  // 7*0.30 + 9*0.20 + 8*0.05 + 7*0.10 + 6*0.08 + 6*0.08 + 7*0.05 + 4*0.03 + 9*0.07 + 3*0.01 + 3*0.01 + 0*0.02 = 7.12
  assert.equal(withZero.weightedAverage?.toFixed(1), "7.1");
  assert.equal(withZero.average?.toFixed(1), "5.8");
  assert.equal(withZero.filledCount, 12);

  // Legacy expertTerrain migrates cleanly into steeps (leaving trees blank).
  assert.deepEqual(
    sanitizeResortRating({ personal: 9, scores: { expertTerrain: 10, crowds: 5 } as Record<string, number> }),
    { personal: 9, scores: { steeps: 10, crowds: 5 } },
  );

  const empty = computeResortRatingSummary(undefined);
  assert.equal(empty.weightedAverage, null);
  assert.equal(empty.average, null);
  assert.equal(empty.hasAny, false);

  assert.equal(sanitizeResortRating({ scores: {} }), undefined);
  assert.deepEqual(
    sanitizeResortRating({ personal: 11.44, scores: { scenery: -2, town: 0, lifts: 7.6 } }),
    { personal: 10, scores: { scenery: 0, lifts: 8, town: 0 } },
  );

  assert.ok(compareResortRatings(l3v, withZero) < 0);
  assert.ok(compareResortRatings(partial, empty) < 0);
  console.log("Resort rating weighted formula, partial scores, sanitization and sort: PASS");
}

// Multi-resort split: each resort counts as a full day while vertical/distance/time split cleanly.
{
  const splitDay = {
    ...sessions[0],
    id: "altabird",
    resort: "Snowbird",
    totalVerticalDrop: 4000,
    skiDistance: 20000,
    totalDuration: 10000,
    timeSkiing: 4000,
    timeOnLift: 3000,
    timeIdle: 3000,
    trailAnalysis: {
      version: 5,
      runs: {},
      lifts: {},
      difficultyBreakdown: [],
      topTrails: [],
      topLifts: [],
      totalMatchedTimeSec: 0,
      totalSkiMovingTimeSec: 0,
      resortBreakdown: [
        {
          resort: "Snowbird",
          fraction: 0.82,
          durationSec: 8200,
          skiTimeSec: 3200,
          liftTimeSec: 2500,
          verticalDropM: 3000,
          skiDistanceM: 15000,
          runs: 10,
          lifts: 8,
        },
        {
          resort: "Alta",
          fraction: 0.18,
          durationSec: 1800,
          skiTimeSec: 800,
          liftTimeSec: 500,
          verticalDropM: 1000,
          skiDistanceM: 5000,
          runs: 3,
          lifts: 2,
        },
      ],
    },
  };
  const daysBreakdown = groupBreakdown([splitDay], "days", "resort");
  assert.deepEqual(
    daysBreakdown.map((e) => [e.label, e.value]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    [["Alta", 1], ["Snowbird", 1]],
  );
  const vertBreakdown = groupBreakdown([splitDay], "vertical", "resort");
  assert.deepEqual(
    vertBreakdown.map((e) => [e.label, e.value]),
    [["Snowbird", 3000], ["Alta", 1000]],
  );
  assert.equal(applyFilters([splitDay], [{ field: "resort", op: "equals", value: "Alta" }]).length, 1);
  assert.equal(applyFilters([splitDay], [{ field: "resort", op: "equals", value: "Snowbird" }]).length, 1);

  // Manual multi-resort override (e.g. Kirkwood 60% / Backcountry 40%) overrides auto trailAnalysis.resortBreakdown
  const manualOverride = {
    ...splitDay,
    resort: "Kirkwood",
    resortSplits: [
      { resort: "Kirkwood", fraction: 0.6 },
      { resort: "out of bounds", fraction: 0.4 },
    ],
  };
  const manualShares = resolveSessionResortShares(manualOverride);
  assert.ok(manualShares && manualShares.length === 2);
  assert.equal(manualShares[0].resort, "Kirkwood");
  assert.equal(manualShares[1].resort, "Backcountry");
  assert.equal(formatResortSplit(manualOverride.resort, manualShares), "Kirkwood 60% / Backcountry 40%");
  const manualVert = groupBreakdown([manualOverride], "vertical", "resort");
  assert.deepEqual(
    manualVert.map((e) => [e.label, Math.round(e.value)]),
    [["Kirkwood", 2400], ["Backcountry", 1600]],
  );
  assert.equal(applyFilters([manualOverride], [{ field: "resort", op: "equals", value: "Backcountry" }]).length, 1);
  assert.equal(applyFilters([manualOverride], [{ field: "resort", op: "equals", value: "Alta" }]).length, 0);

  // Explicit single-resort manual override (`resortSplits: []`) suppresses auto OSM multi-resort split
  const manualSingle = { ...splitDay, resort: "Snowbird", resortSplits: [] };
  assert.equal(resolveSessionResortShares(manualSingle), null);
  assert.equal(formatResortSplit(manualSingle.resort, resolveSessionResortShares(manualSingle)), "Snowbird");
  assert.deepEqual(
    groupBreakdown([manualSingle], "vertical", "resort").map((e) => [e.label, e.value]),
    [["Snowbird", 4000]],
  );
  assert.equal(applyFilters([manualSingle], [{ field: "resort", op: "equals", value: "Alta" }]).length, 0);
  console.log("Multi-resort split breakdown, manual override, single-resort override & Backcountry test: PASS");

  // Resort location resolution (US state or country) and location breakdown aggregation
  assert.equal(resolveResortLocation("Heavenly"), "California");
  assert.equal(resolveResortLocation("Kirkwood Sidecountry"), "California");
  assert.equal(resolveResortLocation("Alta"), "Utah");
  assert.equal(resolveResortLocation("Whistler"), "Canada");
  assert.equal(resolveResortLocation("Les 3 Vallees"), "France");
  assert.equal(resolveResortLocation("Zermatt"), "Switzerland");
  assert.equal(resolveResortLocation("Naeba / Kagura"), "Japan");
  assert.equal(resolveResortLocation("Cairngorm Mountain"), "United Kingdom");
  assert.equal(resolveResortLocation("Coronet Peak"), "New Zealand");
  assert.equal(resolveResortLocation("Backcountry"), "");
  assert.equal(resolveResortLocation("Backcountry", { Backcountry: "California" }), "California");
  assert.equal(isUsStateLocation("California"), true);
  assert.equal(isUsStateLocation("Utah"), true);
  assert.equal(isUsStateLocation("Canada"), false);

  const locSessions = [
    splitDay, // Snowbird 82% / Alta 18% -> both Utah (1 day in Utah, 4000 vert, 2 distinct resorts)
    { ...sessions[0], id: "ca1", resort: "Heavenly", totalVerticalDrop: 3500 },
    { ...sessions[0], id: "ca2", resort: "Kirkwood", totalVerticalDrop: 2500 },
    { ...sessions[0], id: "fr1", resort: "Les Trois Vallées", totalVerticalDrop: 5000 },
    { ...sessions[0], id: "unk1", resort: "Mystery Hill", totalVerticalDrop: 1000 },
  ];
  assert.deepEqual(
    groupBreakdown(locSessions, "days", "location").map((e) => [e.label, e.value]),
    [["California", 2], ["France", 1], ["Utah", 1], ["Unknown", 1]],
  );
  assert.deepEqual(
    groupBreakdown(locSessions, "vertical", "location").map((e) => [e.label, e.value]),
    [["California", 6000], ["France", 5000], ["Utah", 4000], ["Unknown", 1000]],
  );
  assert.deepEqual(
    groupBreakdown(locSessions, "resorts", "location").map((e) => [e.label, e.value]),
    [["California", 2], ["Utah", 2], ["France", 1], ["Unknown", 1]],
  );
  assert.deepEqual(
    groupBreakdown(locSessions, "days", "location", undefined, { "Mystery Hill": "Colorado" }).map((e) => [e.label, e.value]),
    [["California", 2], ["Colorado", 1], ["France", 1], ["Utah", 1]],
  );
  console.log("Resort location resolution (US state/country) and location breakdown test: PASS");
}
