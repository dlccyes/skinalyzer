import type { AnalyzeOptions, Derived, Fix, LiftPhase, Phase, RunPhase, StopPhase } from "../types";
import { bearing, haversine } from "./geo";

export const DEFAULT_ANALYZE_OPTIONS: Required<AnalyzeOptions> = {
  minRunVertM: 30,
  minLiftVertM: 30,
  /** Max mid-run pause (s) bridged into one run (default 10 min; longer lodge breaks split into a stop). */
  runBridgeGapSec: 600,
  liftBridgeGapSec: 90,
  stopSpeedMs: 1.0,
  minStopDurationSec: 120,
};

const GAP_BREAK_SEC = 30;
const UNRECORDED_LIFT_GAP_SEC = 60;
const RUN_VARIO_THRESHOLD = -0.15;
const RUN_MIN_SPEED_MS = 1.2;
const MIN_SKI_PITCH_DEG = 1.5;
const MAX_SKI_PITCH_DEG = 52;
const LIFT_VARIO_THRESHOLD = 0.25;
const MAX_LIFT_SPEED_MS = 15.0; // ~54 km/h (covers express chairs, gondolas, and fast aerial trams)
const MAX_RUN_AVG_SPEED_MS = 40.0; // ~144 km/h (filters out highway drives)
const OPPOSITE_EXCURSION_M = 20;
const DEG_TO_RAD = Math.PI / 180;

type RawLabel = "run" | "lift" | "idle" | "flat";

function extractRawSpans(labels: RawLabel[], kind: "run" | "lift"): [number, number][] {
  const n = labels.length;
  const raw: [number, number][] = [];
  let i = 0;
  while (i < n) {
    if (labels[i] !== kind) { i++; continue; }
    let j = i;
    while (j + 1 < n && labels[j + 1] === kind) j++;
    raw.push([i, j]);
    i = j + 1;
  }
  return raw;
}

function extractMergedLiftSegments(
  labels: RawLabel[],
  d: Derived,
  bridgeGapSec: number,
): [number, number][] {
  const raw = extractRawSpans(labels, "lift");
  const merged: [number, number][] = [];
  for (const [s, e] of raw) {
    if (merged.length > 0) {
      const prev = merged[merged.length - 1];
      const pe = prev[1];
      const gapT = d.t[s] - d.t[pe];
      if (gapT <= bridgeGapSec) {
        const netAltDelta = d.smoothAlt[s] - d.smoothAlt[pe];
        let oppositeMove = netAltDelta < -15;

        if (!oppositeMove) {
          let runMax = d.smoothAlt[pe];
          let maxDrop = 0;
          for (let k = pe; k <= s; k++) {
            const a = d.smoothAlt[k];
            if (a > runMax) runMax = a;
            if (runMax - a > maxDrop) maxDrop = runMax - a;
          }
          if (maxDrop > OPPOSITE_EXCURSION_M) oppositeMove = true;
        }

        if (!oppositeMove) {
          prev[1] = e;
          continue;
        }
      }
    }
    merged.push([s, e]);
  }
  return merged;
}

function extractMergedRunSegments(
  labels: RawLabel[],
  d: Derived,
  lifts: LiftPhase[],
  bridgeGapSec: number,
  minLiftVertM: number,
): [number, number][] {
  const raw = extractRawSpans(labels, "run");
  const merged: [number, number][] = [];

  for (const [s, e] of raw) {
    if (merged.length > 0) {
      const prev = merged[merged.length - 1];
      const pe = prev[1];
      const gapT = d.t[s] - d.t[pe];

      // bridgeGapSec <= 0 means unlimited (strictly lift-bounded runs: at most one run between two lifts)
      const withinTime = bridgeGapSec <= 0 || gapT <= bridgeGapSec;
      if (withinTime) {
        const liftBetween = lifts.some((l) => l.startIdx < s && l.endIdx > pe);

        // Only split without a detected lift if an actual GPS recording dropout (>60s)
        // hid a lift ride (net altitude gain >= minLiftVertM across the gap).
        let unrecordedLiftGap = false;
        if (!liftBetween && d.smoothAlt[s] - d.smoothAlt[pe] >= minLiftVertM) {
          for (let k = pe + 1; k <= s; k++) {
            if (d.dt[k] > UNRECORDED_LIFT_GAP_SEC) {
              unrecordedLiftGap = true;
              break;
            }
          }
        }

        if (!liftBetween && !unrecordedLiftGap) {
          prev[1] = e;
          continue;
        }
      }
    }
    merged.push([s, e]);
  }
  return merged;
}

/** Sustained maximum value over a sliding window of `windowSec` inside [startIdx, endIdx]. */
function sustainedMax(
  d: Derived,
  arr: number[],
  startIdx: number,
  endIdx: number,
  windowSec: number,
): number {
  let best = 0;
  let j = startIdx;
  let sum = 0;
  let count = 0;
  for (let i = startIdx; i <= endIdx; i++) {
    if (j < i) { j = i; sum = 0; count = 0; }
    while (j <= endIdx && d.t[j] - d.t[i] < windowSec) {
      if (j > i && d.dt[j] > GAP_BREAK_SEC) break;
      sum += arr[j];
      count++;
      j++;
    }
    if (count > 0) {
      const avg = sum / count;
      if (avg > best) best = avg;
    }
    if (count > 0) {
      sum -= arr[i];
      count--;
    }
  }
  return best;
}

export interface DetectedPhases {
  runs: RunPhase[];
  lifts: LiftPhase[];
  stops: StopPhase[];
  phases: Phase[];
  fixPhase: ("run" | "lift" | "idle")[];
  range: [number, number];
}

export function detectPhases(
  fixes: Fix[],
  d: Derived,
  opts?: AnalyzeOptions,
): DetectedPhases {
  const cfg = { ...DEFAULT_ANALYZE_OPTIONS, ...opts };
  const n = fixes.length;

  const labels: RawLabel[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const horizSpeed = d.speed[i] * Math.cos(d.slopeDeg[i] * DEG_TO_RAD);
    if (d.dt[i] > GAP_BREAK_SEC || d.speed[i] < cfg.stopSpeedMs) {
      labels[i] = "idle";
    } else if (
      d.verticalSpeed[i] < RUN_VARIO_THRESHOLD &&
      horizSpeed >= RUN_MIN_SPEED_MS &&
      d.slopeDeg[i] >= MIN_SKI_PITCH_DEG &&
      d.slopeDeg[i] <= MAX_SKI_PITCH_DEG
    ) {
      labels[i] = "run";
    } else if (
      d.verticalSpeed[i] > LIFT_VARIO_THRESHOLD &&
      d.speed[i] >= 0.8 &&
      d.speed[i] <= MAX_LIFT_SPEED_MS
    ) {
      labels[i] = "lift";
    } else {
      labels[i] = "flat";
    }
  }

  // Detect lifts first so runs stay unified across mid-run stops unless separated by a lift/climb
  const rawLifts = extractMergedLiftSegments(labels, d, cfg.liftBridgeGapSec);
  const uphillPitch = d.slopeDeg.map((deg) => Math.max(0, -deg));
  const lifts: LiftPhase[] = [];
  for (const [s, e] of rawLifts) {
    const duration = d.t[e] - d.t[s];
    const startAlt = d.smoothAlt[s];
    const endAlt = d.smoothAlt[e];
    const verticalGain = endAlt - startAlt;
    const distance = d.cumDist[e] - d.cumDist[s];
    const avgSpeed = duration > 0 ? distance / duration : 0;
    if (duration < 30 || verticalGain < cfg.minLiftVertM || avgSpeed > MAX_LIFT_SPEED_MS) continue;

    const avgPitchDeg = Math.asin(Math.min(1, verticalGain / Math.max(distance, verticalGain, 1))) * (180 / Math.PI);
    const maxPitchDeg = Math.max(avgPitchDeg, sustainedMax(d, uphillPitch, s, e, 5));
    const straightDistance = haversine(fixes[s].lat, fixes[s].lon, fixes[e].lat, fixes[e].lon);
    lifts.push({
      kind: "lift",
      index: lifts.length + 1,
      startIdx: s,
      endIdx: e,
      startTime: fixes[s].time,
      endTime: fixes[e].time,
      duration,
      startAlt,
      endAlt,
      verticalGain,
      distance,
      straightDistance,
      avgSpeed,
      climbRate: duration > 0 ? verticalGain / duration : 0,
      avgPitchDeg,
      maxPitchDeg,
    });
  }

  const rawRuns = extractMergedRunSegments(labels, d, lifts, cfg.runBridgeGapSec, cfg.minLiftVertM);

  // Mark lift indices so run boundary expansion never encroaches on a lift
  const isLiftIdx = new Uint8Array(n);
  for (const l of lifts) {
    for (let k = l.startIdx; k <= l.endIdx; k++) isLiftIdx[k] = 1;
  }

  // Expand each run outward over contiguous moving gentle/flat ski lead-ins and runouts
  // (e.g. catwalks from lift top or gentle runouts to the lift queue) without crossing lifts or stops.
  for (let rIdx = 0; rIdx < rawRuns.length; rIdx++) {
    let [s, e] = rawRuns[rIdx];
    const prevEnd = rIdx > 0 ? rawRuns[rIdx - 1][1] : -1;
    const nextStart = rIdx + 1 < rawRuns.length ? rawRuns[rIdx + 1][0] : n;

    while (s > prevEnd + 1 && !isLiftIdx[s - 1]) {
      if (d.dt[s] > GAP_BREAK_SEC) break;
      if (d.speed[s - 1] < cfg.stopSpeedMs) break;
      if (d.verticalSpeed[s - 1] > 0.15) break;
      if (d.smoothAlt[s - 1] < d.smoothAlt[s] - 5) break;
      s--;
    }

    while (e + 1 < nextStart && !isLiftIdx[e + 1]) {
      if (d.dt[e + 1] > GAP_BREAK_SEC) break;
      if (d.speed[e + 1] < cfg.stopSpeedMs) break;
      if (d.verticalSpeed[e + 1] > 0.15) break;
      if (d.smoothAlt[e + 1] > d.smoothAlt[e] + 5) break;
      e++;
    }

    rawRuns[rIdx] = [s, e];
  }

  const runs: RunPhase[] = [];
  for (const [s, e] of rawRuns) {
    const duration = d.t[e] - d.t[s];
    const startAlt = d.smoothAlt[s];
    const endAlt = d.smoothAlt[e];
    const verticalDrop = startAlt - endAlt;
    if (duration < 15 || verticalDrop < cfg.minRunVertM) continue;

    let movingDuration = 0;
    let movingDistance = 0;
    let maxAlt = -Infinity;
    let minAlt = Infinity;
    let peakSpeed = 0;
    for (let k = s; k <= e; k++) {
      const a = d.smoothAlt[k];
      if (a > maxAlt) maxAlt = a;
      if (a < minAlt) minAlt = a;
      if (d.speed[k] > peakSpeed) peakSpeed = d.speed[k];
      if (k > s && d.dt[k] <= GAP_BREAK_SEC && d.speed[k] >= cfg.stopSpeedMs) {
        movingDuration += d.dt[k];
        movingDistance += d.cumDist[k] - d.cumDist[k - 1];
      }
    }
    const distance = movingDistance > 0 ? movingDistance : d.cumDist[e] - d.cumDist[s];
    if (distance < 40) continue;
    if (movingDuration < 10) movingDuration = duration;
    const avgSpeed = distance / movingDuration;
    if (avgSpeed > MAX_RUN_AVG_SPEED_MS) continue;

    // d.speed already carries a ±1 s spike filter, so its peak captures real bursts without 1-fix glitches
    const maxSpeed = Math.max(avgSpeed, peakSpeed);
    // distance is 3D slope distance (hypotenuse), so sin(pitch) = verticalDrop / distance
    const avgPitchDeg = Math.asin(Math.min(1, verticalDrop / Math.max(distance, verticalDrop, 1))) * (180 / Math.PI);
    const maxPitchDeg = Math.max(avgPitchDeg, sustainedMax(d, d.slopeDeg, s, e, 5));

    // Reject highway/vehicle driving recorded when the tracker wasn't stopped:
    // road descents combine shallow pitch with high sustained speed.
    if ((avgPitchDeg < 4.5 && avgSpeed > 13.5) || (maxPitchDeg < 6.5 && avgSpeed > 16.0)) {
      continue;
    }

    const straightDistance = haversine(fixes[s].lat, fixes[s].lon, fixes[e].lat, fixes[e].lon);
    const brg = bearing(fixes[s].lat, fixes[s].lon, fixes[e].lat, fixes[e].lon);

    runs.push({
      kind: "run",
      index: runs.length + 1,
      startIdx: s,
      endIdx: e,
      startTime: fixes[s].time,
      endTime: fixes[e].time,
      duration,
      movingDuration,
      startAlt,
      endAlt,
      verticalDrop,
      maxAlt,
      minAlt,
      distance,
      straightDistance,
      avgSpeed,
      maxSpeed,
      avgPitchDeg,
      maxPitchDeg,
      bearing: brg,
    });
  }

  // Build per-fix phase map (runs take precedence over lifts on boundary ties)
  const fixPhase: ("run" | "lift" | "idle")[] = new Array(n).fill("idle");
  for (const l of lifts) {
    for (let k = l.startIdx; k <= l.endIdx; k++) fixPhase[k] = "lift";
  }
  for (const r of runs) {
    for (let k = r.startIdx; k <= r.endIdx; k++) fixPhase[k] = "run";
  }

  // Determine active session range (first run/lift start to last run/lift end)
  const activeBounds: [number, number][] = [
    ...runs.map((r): [number, number] => [r.startIdx, r.endIdx]),
    ...lifts.map((l): [number, number] => [l.startIdx, l.endIdx]),
  ];
  let rangeStart = 0;
  let rangeEnd = n - 1;
  if (activeBounds.length > 0) {
    rangeStart = Math.min(...activeBounds.map((b) => b[0]));
    rangeEnd = Math.max(...activeBounds.map((b) => b[1]));
  }

  // Detect notable stops/breaks strictly inside the active session range
  const stops: StopPhase[] = [];
  let k = rangeStart;
  while (k <= rangeEnd) {
    if (fixPhase[k] !== "idle") { k++; continue; }
    let j = k;
    while (j + 1 <= rangeEnd && fixPhase[j + 1] === "idle") j++;
    const sIdx = Math.max(rangeStart, k - 1);
    const eIdx = Math.min(rangeEnd, j + 1);
    const duration = d.t[eIdx] - d.t[sIdx];
    if (duration >= cfg.minStopDurationSec) {
      let altSum = 0;
      for (let m = k; m <= j; m++) altSum += d.smoothAlt[m];
      const avgAlt = altSum / (j - k + 1);
      stops.push({
        kind: "stop",
        index: stops.length + 1,
        startIdx: sIdx,
        endIdx: eIdx,
        startTime: fixes[sIdx].time,
        endTime: fixes[eIdx].time,
        duration,
        startAlt: d.smoothAlt[sIdx],
        endAlt: d.smoothAlt[eIdx],
        distance: d.cumDist[eIdx] - d.cumDist[sIdx],
        straightDistance: haversine(fixes[sIdx].lat, fixes[sIdx].lon, fixes[eIdx].lat, fixes[eIdx].lon),
        avgAlt,
      });
    }
    k = j + 1;
  }

  const phases: Phase[] = [...runs, ...lifts, ...stops].sort((a, b) => a.startIdx - b.startIdx);

  return {
    runs,
    lifts,
    stops,
    phases,
    fixPhase,
    range: [rangeStart, rangeEnd],
  };
}
