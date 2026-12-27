import type { AnalyzeOptions, Derived, Fix, HikePhase, LiftPhase, Phase, RunPhase, StopPhase } from "../types";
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
const MIN_LIFT_SPEED_MS = 0.8;
const MAX_LIFT_VARIO_MS = 7.0; // even the fastest aerial trams climb <= ~5 m/s; rejects +1000 m GPS altitude jumps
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

/**
 * Trim flat leading/trailing noise tails from merged lift or run spans.
 * Prevents a brief GPS wobble in a lift corral or lodge doorway from pulling
 * a long flat pause into the start/end of an adjacent lift or run.
 */
function trimEdgeTails(
  spans: [number, number][],
  labels: RawLabel[],
  d: Derived,
  kind: "lift" | "run",
  minGapSec: number,
  maxTailVertM: number,
  minRemainingVertM: number,
  requireStationary = false,
): [number, number][] {
  const vert = (a: number, b: number) =>
    kind === "lift" ? d.smoothAlt[b] - d.smoothAlt[a] : d.smoothAlt[a] - d.smoothAlt[b];

  const gapQualifies = (k: number, j: number): boolean => {
    const gapDur = d.t[j] - d.t[k];
    if (gapDur < minGapSec) return false;
    if (!requireStationary) return true;
    // For lifts, only trim flat stationary corral waits (not moving gentle slow-chair starts)
    let idleSec = 0;
    for (let m = k; m <= j; m++) {
      if (labels[m] === "idle") {
        idleSec += m > k ? Math.min(d.dt[m], GAP_BREAK_SEC) : 1;
      }
    }
    return idleSec >= minGapSec;
  };

  return spans.map(([origS, origE]) => {
    let s = origS;
    let e = origE;

    let changed = true;
    while (changed) {
      changed = false;
      let k = s;
      while (k < e) {
        if (labels[k] !== kind) {
          let j = k;
          while (j + 1 <= e && labels[j + 1] !== kind) j++;
          const nextStart = j + 1;
          if (nextStart <= e && gapQualifies(k, j)) {
            if (vert(s, nextStart) < maxTailVertM && vert(nextStart, e) >= minRemainingVertM) {
              s = nextStart;
              changed = true;
              break;
            }
          }
          k = j + 1;
        } else {
          k++;
        }
      }
    }

    changed = true;
    while (changed) {
      changed = false;
      let k = e;
      while (k > s) {
        if (labels[k] !== kind) {
          let j = k;
          while (j - 1 >= s && labels[j - 1] !== kind) j--;
          const prevEnd = j - 1;
          if (prevEnd >= s && gapQualifies(j, k)) {
            if (vert(prevEnd, e) < maxTailVertM && vert(s, prevEnd) >= minRemainingVertM) {
              e = prevEnd;
              changed = true;
              break;
            }
          }
          k = j - 1;
        } else {
          k--;
        }
      }
    }

    return [s, e];
  });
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

/**
 * Compute geometric maximum slope angle (degrees) over a sliding horizontal distance
 * window (`minHorizM`, default 15 m / ~50 ft) inside `[startIdx, endIdx]`.
 * Uses a monotonic altitude envelope (`monoAlt`: running min for runs, running max for lifts)
 * plus a straight-line displacement floor (`>= 0.5 * minHorizM`) to reduce stationary
 * jitter. Sustained altitude errors can still inflate the result.
 */
function maxGeometricPitchDeg(
  fixes: Fix[],
  d: Derived,
  startIdx: number,
  endIdx: number,
  sign: 1 | -1, // 1 for downhill run (startAlt - endAlt), -1 for uphill lift (endAlt - startAlt)
  minHorizM = 15,
): number {
  const len = endIdx - startIdx + 1;
  if (len < 2) return 0;

  const cum2D = new Float64Array(len);
  const monoAlt = new Float64Array(len);
  const segId = new Int32Array(len);
  monoAlt[0] = d.smoothAlt[startIdx];
  let curSeg = 0;
  for (let k = 1; k < len; k++) {
    const idx = startIdx + k;
    const alt = d.smoothAlt[idx];
    // Break contiguous segments across >30 s GPS dropouts AND skip the first re-acquisition
    // step immediately after a dropout, whose altitude is often stale by 20-30 m.
    if (d.dt[idx] > GAP_BREAK_SEC || (k >= 2 && d.dt[idx - 1] > GAP_BREAK_SEC)) {
      curSeg++;
      cum2D[k] = cum2D[k - 1];
      monoAlt[k] = alt;
    } else {
      monoAlt[k] = sign === 1 ? Math.min(monoAlt[k - 1], alt) : Math.max(monoAlt[k - 1], alt);
      cum2D[k] = cum2D[k - 1] + haversine(fixes[idx - 1].lat, fixes[idx - 1].lon, fixes[idx].lat, fixes[idx].lon);
    }
    segId[k] = curSeg;
  }

  let best = 0;
  let j = 0;
  for (let i = 0; i < len; i++) {
    if (j < i) j = i;
    while (j + 1 < len && segId[j + 1] === segId[i] && (cum2D[j] - cum2D[i]) < minHorizM) {
      j++;
    }
    if (segId[j] !== segId[i]) continue;
    const dh = cum2D[j] - cum2D[i];
    const dtSpan = d.t[startIdx + j] - d.t[startIdx + i];
    if (dh >= minHorizM && dtSpan > 0 && dtSpan <= 180) {
      const straight = haversine(
        fixes[startIdx + i].lat,
        fixes[startIdx + i].lon,
        fixes[startIdx + j].lat,
        fixes[startIdx + j].lon,
      );
      if (straight < minHorizM * 0.5) continue;
      const dz = sign === 1 ? monoAlt[i] - monoAlt[j] : monoAlt[j] - monoAlt[i];
      if (dz > 0) {
        const deg = Math.atan2(dz, dh) * (180 / Math.PI);
        if (deg > best) best = deg;
      }
    }
  }
  return best;
}

export interface DetectedPhases {
  runs: RunPhase[];
  lifts: LiftPhase[];
  hikes: HikePhase[];
  stops: StopPhase[];
  phases: Phase[];
  fixPhase: ("run" | "lift" | "hike" | "idle")[];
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
      d.verticalSpeed[i] <= MAX_LIFT_VARIO_MS &&
      d.speed[i] >= MIN_LIFT_SPEED_MS &&
      d.speed[i] <= MAX_LIFT_SPEED_MS
    ) {
      labels[i] = "lift";
    } else {
      labels[i] = "flat";
    }
  }

  // Detect lifts first so runs stay unified across mid-run stops unless separated by a lift/climb
  const rawLifts = trimEdgeTails(
    extractMergedLiftSegments(labels, d, cfg.liftBridgeGapSec),
    labels,
    d,
    "lift",
    20,
    10,
    cfg.minLiftVertM,
    true,
  );
  const lifts: LiftPhase[] = [];
  for (const [s, e] of rawLifts) {
    const duration = d.t[e] - d.t[s];
    const startAlt = d.smoothAlt[s];
    const endAlt = d.smoothAlt[e];
    const verticalGain = endAlt - startAlt;
    const distance = d.cumDist[e] - d.cumDist[s];
    const avgSpeed = duration > 0 ? distance / duration : 0;
    const climbRate = duration > 0 ? verticalGain / duration : 0;
    if (duration < 30 || verticalGain < cfg.minLiftVertM || avgSpeed > MAX_LIFT_SPEED_MS || climbRate > MAX_LIFT_VARIO_MS) continue;

    const avgPitchDeg = Math.asin(Math.min(1, verticalGain / Math.max(distance, verticalGain, 1))) * (180 / Math.PI);
    // Reject fast shallow road/parking-lot drives (no chairlift/gondola climbs >30 km/h at <6 deg)
    if (avgPitchDeg < 6.0 && avgSpeed > 8.5) continue;
    const maxPitchDeg = Math.max(avgPitchDeg, maxGeometricPitchDeg(fixes, d, s, e, -1, 15));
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

  const rawRuns = trimEdgeTails(
    extractMergedRunSegments(labels, d, lifts, cfg.runBridgeGapSec, cfg.minLiftVertM),
    labels,
    d,
    "run",
    cfg.minStopDurationSec,
    15,
    cfg.minRunVertM,
  );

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
      const slowSteepDescent = d.speed[s - 1] >= 0.4 && d.verticalSpeed[s - 1] < -0.25;
      if (d.speed[s - 1] < cfg.stopSpeedMs && !slowSteepDescent) break;
      if (d.verticalSpeed[s - 1] > 0.15) break;
      if (d.smoothAlt[s - 1] < d.smoothAlt[s] - 5) break;
      s--;
    }

    while (e + 1 < nextStart && !isLiftIdx[e + 1]) {
      if (d.dt[e + 1] > GAP_BREAK_SEC) break;
      const slowSteepDescent = d.speed[e + 1] >= 0.4 && d.verticalSpeed[e + 1] < -0.25;
      if (d.speed[e + 1] < cfg.stopSpeedMs && !slowSteepDescent) break;
      if (d.verticalSpeed[e + 1] > 0.15) break;
      if (d.smoothAlt[e + 1] > d.smoothAlt[e] + 5) break;
      e++;
    }

    rawRuns[rIdx] = [s, e];
  }

  const buildRunPhase = (s: number, e: number, index: number, enforceFilters: boolean): RunPhase | null => {
    const duration = d.t[e] - d.t[s];
    const startAlt = d.smoothAlt[s];
    const endAlt = d.smoothAlt[e];
    const verticalDrop = Math.max(0, startAlt - endAlt);
    if (enforceFilters && (duration < 15 || verticalDrop < cfg.minRunVertM)) return null;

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
    if (enforceFilters && distance < 40) return null;
    if (movingDuration < 10) movingDuration = duration;
    const avgSpeed = distance / movingDuration;
    if (enforceFilters && avgSpeed > MAX_RUN_AVG_SPEED_MS) return null;

    // d.speed already carries a ±1 s spike filter, so its peak captures real bursts without 1-fix glitches
    const maxSpeed = Math.max(avgSpeed, peakSpeed);
    // distance is 3D slope distance (hypotenuse), so sin(pitch) = verticalDrop / distance
    const avgPitchDeg = Math.asin(Math.min(1, verticalDrop / Math.max(distance, verticalDrop, 1))) * (180 / Math.PI);
    const maxPitchDeg = Math.max(avgPitchDeg, maxGeometricPitchDeg(fixes, d, s, e, 1, 15));

    // Reject highway/vehicle driving recorded when the tracker wasn't stopped:
    // road descents combine shallow pitch with high sustained speed.
    if (enforceFilters && ((avgPitchDeg < 4.5 && avgSpeed > 13.5) || (maxPitchDeg < 6.5 && avgSpeed > 16.0))) {
      return null;
    }

    const straightDistance = haversine(fixes[s].lat, fixes[s].lon, fixes[e].lat, fixes[e].lon);
    const brg = bearing(fixes[s].lat, fixes[s].lon, fixes[e].lat, fixes[e].lon);

    return {
      kind: "run",
      index,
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
    };
  };

  const validRunSpans: [number, number][] = [];
  for (const [s, e] of rawRuns) {
    if (buildRunPhase(s, e, validRunSpans.length + 1, true)) {
      validRunSpans.push([s, e]);
    }
  }

  // Partition the active range into runs, lifts, hikes and stops without losing time.
  // Short transitions touching a run snap onto that run where possible.
  type ActiveSeg = { kind: "run" | "lift"; s: number; e: number };
  const activeSegs: ActiveSeg[] = [
    ...validRunSpans.map(([s, e]): ActiveSeg => ({ kind: "run", s, e })),
    ...lifts.map((l): ActiveSeg => ({ kind: "lift", s: l.startIdx, e: l.endIdx })),
  ].sort((a, b) => a.s - b.s);

  const stops: StopPhase[] = [];
  const hikes: HikePhase[] = [];
  const makeStop = (sIdx: number, eIdx: number): StopPhase => {
    let altSum = 0;
    for (let m = sIdx; m <= eIdx; m++) altSum += d.smoothAlt[m];
    const avgAlt = altSum / (eIdx - sIdx + 1);
    return {
      kind: "stop",
      index: stops.length + 1,
      startIdx: sIdx,
      endIdx: eIdx,
      startTime: fixes[sIdx].time,
      endTime: fixes[eIdx].time,
      duration: d.t[eIdx] - d.t[sIdx],
      startAlt: d.smoothAlt[sIdx],
      endAlt: d.smoothAlt[eIdx],
      distance: d.cumDist[eIdx] - d.cumDist[sIdx],
      straightDistance: haversine(fixes[sIdx].lat, fixes[sIdx].lon, fixes[eIdx].lat, fixes[eIdx].lon),
      avgAlt,
    };
  };

  const minHikeGain = 25;
  const minHikeDisplacement = 40;
  const minHikeSpeed = 0.2;
  const maxHikeSpeed = 1.6;
  const minHikePitch = 5.5;
  const hikePitch = (gain: number, distance: number) =>
    Math.asin(Math.min(1, gain / Math.max(distance, gain, 1))) / DEG_TO_RAD;

  // Evaluate the strongest climb in one uninterrupted recording. A rejected
  // climb must not suppress other climbs between the same two runs or lifts.
  const findClimb = (sIdx: number, eIdx: number) => {
    if (eIdx <= sIdx) return null;
    let bestGain = 0;
    let bestS = sIdx;
    let bestE = sIdx;
    let minA = d.smoothAlt[sIdx];
    let minIdx = sIdx;
    for (let k = sIdx + 1; k <= eIdx; k++) {
      const a = d.smoothAlt[k];
      if (a < minA) {
        minA = a;
        minIdx = k;
      } else if (a - minA > bestGain) {
        bestGain = a - minA;
        bestS = minIdx;
        bestE = k;
      }
    }

    if (bestGain < minHikeGain) return null;

    // A slow skin track may gain less than 0.5 m on every fix. Trim only
    // stationary edges, so higher sampling rates don't erase the whole climb.
    const stationary = (k: number) =>
      d.smoothAlt[k] - d.smoothAlt[k - 1] <= 0.5 &&
      d.cumDist[k] - d.cumDist[k - 1] < minHikeSpeed * d.dt[k];
    while (bestS < bestE && stationary(bestS + 1)) bestS++;
    while (bestE > bestS && stationary(bestE)) bestE--;

    const cDur = d.t[bestE] - d.t[bestS];
    const cGain = d.smoothAlt[bestE] - d.smoothAlt[bestS];
    const cDist = d.cumDist[bestE] - d.cumDist[bestS];
    const cStraight = haversine(fixes[bestS].lat, fixes[bestS].lon, fixes[bestE].lat, fixes[bestE].lon);
    const cSpeed = cDur > 0 ? cDist / cDur : 0;
    const cRate = cDur > 0 ? cGain / cDur : 0;
    const cPitch = hikePitch(cGain, cDist);

    // A short rope tow may never sustain a lift label for the minimum
    // lift gain, even when its average speed and ascent rate are lift-like.
    if (cSpeed >= MIN_LIFT_SPEED_MS && cRate > LIFT_VARIO_THRESHOLD) return null;
    const plausible =
      cGain >= minHikeGain &&
      cDur >= 120 &&
      cStraight >= minHikeDisplacement &&
      cDist >= cStraight * 0.7 &&
      cSpeed >= minHikeSpeed &&
      cSpeed <= maxHikeSpeed &&
      cRate >= 0.04 &&
      cRate <= 0.35 &&
      cPitch <= 45;

    if (!plausible) return null;
    return { start: bestS, end: bestE, gain: cGain, distance: cDist, pitch: cPitch };
  };

  // Follow walking pace out from a confirmed climb, in either direction.
  // Require actual displacement in each window so standing GPS jitter and
  // pauses cannot connect an unrelated walk to the climb.
  const traverseEdge = (from: number, limit: number): number => {
    const step = from < limit ? 1 : -1;
    let edge = from;
    scan: while (edge !== limit) {
      let k = edge;
      while (k !== limit && Math.abs(d.t[k] - d.t[edge]) < GAP_BREAK_SEC) {
        if (d.dt[Math.max(k, k + step)] > GAP_BREAK_SEC) break scan;
        k += step;
      }
      const seconds = Math.abs(d.t[k] - d.t[edge]);
      const distance = Math.abs(d.cumDist[k] - d.cumDist[edge]);
      const progress = haversine(fixes[k].lat, fixes[k].lon, fixes[edge].lat, fixes[edge].lon);
      if (seconds <= 0 || progress < minHikeSpeed * seconds || distance > maxHikeSpeed * seconds) break;
      if (Math.abs(d.smoothAlt[k] - d.smoothAlt[edge]) > LIFT_VARIO_THRESHOLD * seconds) break;
      edge = k;
    }
    const displacement = haversine(fixes[from].lat, fixes[from].lon, fixes[edge].lat, fixes[edge].lon);
    return displacement >= minHikeDisplacement ? edge : from;
  };

  const pushHike = (hS: number, hE: number, hGain: number) => {
    const hDur = d.t[hE] - d.t[hS];
    const hStartAlt = d.smoothAlt[hS];
    const hEndAlt = d.smoothAlt[hE];
    const hDist = d.cumDist[hE] - d.cumDist[hS];
    const hStraight = haversine(fixes[hS].lat, fixes[hS].lon, fixes[hE].lat, fixes[hE].lon);
    const hAvgSpeed = hDur > 0 ? hDist / hDur : 0;
    const hClimbRate = hDur > 0 ? hGain / hDur : 0;
    const hAvgPitch = hikePitch(hGain, hDist);
    const hMaxPitch = Math.max(hAvgPitch, maxGeometricPitchDeg(fixes, d, hS, hE, -1, 15));

    hikes.push({
      kind: "hike",
      index: hikes.length + 1,
      startIdx: hS,
      endIdx: hE,
      startTime: fixes[hS].time,
      endTime: fixes[hE].time,
      duration: hDur,
      startAlt: hStartAlt,
      endAlt: hEndAlt,
      verticalGain: hGain,
      distance: hDist,
      straightDistance: hStraight,
      avgSpeed: hAvgSpeed,
      climbRate: hClimbRate,
      avgPitchDeg: hAvgPitch,
      maxPitchDeg: hMaxPitch,
    });
  };

  const pushGapPhases = (sIdx: number, eIdx: number) => {
    const minFlatTraverseDur = 120;
    const minFlatTraverseStraight = 150;
    const minFlatTraverseSpeed = 0.25;
    const flatTraverseBridgeSec = 180;

    // Detect long sustained walking-speed flat/gentle traverses inside idle gaps
    // (e.g. ridge traverses like Alpine High Traverse) without capturing lift queues,
    // stationary GPS jitter, short base-area walks, rope tows, or fast glides/shuttles.
    const pushFlatTraversesOrStops = (subS: number, subE: number) => {
      if (subE <= subS) return;
      const len = subE - subS + 1;
      const isWalk = new Uint8Array(len);
      for (let i = subS; i < subE; i++) {
        let j = i;
        let dropout = false;
        while (j < subE && d.t[j] - d.t[i] < GAP_BREAK_SEC) {
          if (d.dt[j + 1] > GAP_BREAK_SEC) {
            dropout = true;
            break;
          }
          j++;
        }
        if (dropout) continue;
        const dt = d.t[j] - d.t[i];
        if (dt < 15) continue;
        const dist = d.cumDist[j] - d.cumDist[i];
        const progress = haversine(fixes[i].lat, fixes[i].lon, fixes[j].lat, fixes[j].lon);
        const dAlt = d.smoothAlt[j] - d.smoothAlt[i];
        if (
          progress >= minFlatTraverseSpeed * dt &&
          dist <= maxHikeSpeed * dt &&
          Math.abs(dAlt) <= LIFT_VARIO_THRESHOLD * dt
        ) {
          for (let k = i; k <= j; k++) isWalk[k - subS] = 1;
        }
      }

      const rawWalks: [number, number][] = [];
      for (let k = 0; k < len; ) {
        if (!isWalk[k]) { k++; continue; }
        let m = k;
        while (m + 1 < len && isWalk[m + 1]) m++;
        rawWalks.push([subS + k, subS + m]);
        k = m + 1;
      }

      const mergedWalks: [number, number][] = [];
      for (const [a, b] of rawWalks) {
        if (mergedWalks.length > 0) {
          const prev = mergedWalks[mergedWalks.length - 1];
          const gapT = d.t[a] - d.t[prev[1]];
          let hasDropout = false;
          for (let k = prev[1] + 1; k <= a; k++) {
            if (d.dt[k] > UNRECORDED_LIFT_GAP_SEC) {
              hasDropout = true;
              break;
            }
          }
          if (!hasDropout && gapT <= flatTraverseBridgeSec) {
            prev[1] = b;
            continue;
          }
        }
        mergedWalks.push([a, b]);
      }

      let cur = subS;
      for (const [rawS, rawE] of mergedWalks) {
        let wS = rawS;
        const wE = rawE;
        const dur = d.t[wE] - d.t[wS];
        const dist = d.cumDist[wE] - d.cumDist[wS];
        const straight = haversine(fixes[wS].lat, fixes[wS].lon, fixes[wE].lat, fixes[wE].lon);
        const avgSpeed = dur > 0 ? dist / dur : 0;
        let maxClimb = 0;
        let runMin = d.smoothAlt[wS];
        for (let k = wS + 1; k <= wE; k++) {
          const a = d.smoothAlt[k];
          if (a < runMin) runMin = a;
          else if (a - runMin > maxClimb) maxClimb = a - runMin;
        }
        const netClimb = Math.max(0, d.smoothAlt[wE] - d.smoothAlt[wS]);
        const climbRate = dur > 0 ? netClimb / dur : 0;
        if (avgSpeed >= MIN_LIFT_SPEED_MS && climbRate > LIFT_VARIO_THRESHOLD) continue;
        if (
          dur < minFlatTraverseDur ||
          straight < minFlatTraverseStraight ||
          dist < straight * 0.7 ||
          straight < dist * 0.5 ||
          avgSpeed < minFlatTraverseSpeed ||
          avgSpeed > maxHikeSpeed
        ) {
          continue;
        }
        // Snap tiny chair-unload micro-gaps (< 20s, no GPS dropout) at the start
        // of the gap into the traverse to avoid noisy 10-second idle stops.
        if (cur === subS && subS === sIdx && wS > cur && d.t[wS] - d.t[cur] < 20) {
          let hasGap = false;
          for (let k = cur + 1; k <= wS; k++) {
            if (d.dt[k] > UNRECORDED_LIFT_GAP_SEC) { hasGap = true; break; }
          }
          if (!hasGap) wS = cur;
        }
        if (cur < wS) stops.push(makeStop(cur, wS));
        pushHike(wS, wE, maxClimb);
        cur = wE;
      }
      if (cur < subE) stops.push(makeStop(cur, subE));
    };

    const climbs = [];
    let start = sIdx;
    for (let k = sIdx + 1; k <= eIdx + 1; k++) {
      if (k <= eIdx && d.dt[k] <= UNRECORDED_LIFT_GAP_SEC) continue;
      const end = k - 1;
      const climb = findClimb(start, end);
      if (climb) {
        climbs.push({ ...climb, blockStart: start, blockEnd: end });
      }
      start = k;
    }

    let cursor = sIdx;
    for (let i = 0; i < climbs.length; i++) {
      const leg = climbs[i];
      if (leg.pitch < minHikePitch) {
        // Accept a gradual traverse only between two independently qualifying
        // climbs. Check their combined pitch without crediting unrecorded gain.
        const prev = climbs[i - 1];
        const next = climbs[i + 1];
        if (!prev || !next || prev.pitch < minHikePitch || next.pitch < minHikePitch) continue;
        if (d.smoothAlt[leg.start] < d.smoothAlt[prev.start] || d.smoothAlt[next.start] < d.smoothAlt[leg.start]) continue;
        const gain = prev.gain + leg.gain + next.gain;
        const distance = prev.distance + leg.distance + next.distance;
        if (hikePitch(gain, distance) < minHikePitch) continue;
      }
      // Keep the existing short transitions at the outer edges. Measure gain
      // before adding a traverse so a dip on the way out can't erase the climb.
      const start = leg.blockStart === sIdx && d.t[leg.start] - d.t[sIdx] < cfg.minStopDurationSec ? sIdx : leg.start;
      const end = leg.blockEnd === eIdx && d.t[eIdx] - d.t[leg.end] < cfg.minStopDurationSec ? eIdx : leg.end;
      const hS = traverseEdge(start, leg.blockStart);
      const hE = traverseEdge(end, leg.blockEnd);
      if (cursor < hS) pushFlatTraversesOrStops(cursor, hS);
      pushHike(hS, hE, Math.max(0, d.smoothAlt[end] - d.smoothAlt[start]));
      cursor = hE;
    }
    if (cursor < eIdx) pushFlatTraversesOrStops(cursor, eIdx);
  };

  // Also detect qualifying uphill hikes/skin-ups BEFORE a leading downhill run
  // (e.g. dawn-patrol inbound skinning or a backcountry tour's opening climb).
  // Require the first active segment to be a run (so a slow chairlift lead-in
  // before Lift #1 is never misclassified as a hike), split across GPS dropouts
  // (>3 min) OR sustained stationary stops (>=5 min, e.g. snow pits / lessons
  // during a backcountry tour), and require at least one steep (>= minHikePitch)
  // leading climb before admitting any gentler uphill approach leg (>= 2.5 deg).
  let leadingRangeStart: number | null = null;
  if (activeSegs.length > 0 && activeSegs[0].kind === "run" && activeSegs[0].s > 0) {
    const firstActive = activeSegs[0].s;
    const minLeadStopSplitSec = 360;
    const leadStationarySpeedMs = 0.25;
    const minApproachPitchDeg = 2.5;

    // Identify sustained stationary pauses (>= 10 min standing still < 0.25 m/s,
    // < 10 m alt change) inside [0, firstActive] so long mid-tour stops (e.g.
    // snow pits / avalanche course lessons) don't dilute climb rate below 0.04 m/s.
    const leadBlocks: [number, number][] = [];
    let segStart = 0;
    const flushSubBlocks = (from: number, to: number) => {
      if (to <= from) return;
      let curStart = from;
      let k = from;
      while (k <= to) {
        if (d.speed[k] < leadStationarySpeedMs) {
          let sEnd = k;
          let minA = d.smoothAlt[k];
          let maxA = d.smoothAlt[k];
          while (sEnd + 1 <= to && d.speed[sEnd + 1] < leadStationarySpeedMs) {
            sEnd++;
            const a = d.smoothAlt[sEnd];
            if (a < minA) minA = a;
            if (a > maxA) maxA = a;
          }
          if (d.t[sEnd] - d.t[k] >= minLeadStopSplitSec && maxA - minA < 10) {
            if (k > curStart) leadBlocks.push([curStart, k]);
            curStart = sEnd;
            k = sEnd + 1;
            continue;
          }
          k = sEnd + 1;
        } else {
          k++;
        }
      }
      if (curStart < to) leadBlocks.push([curStart, to]);
    };

    for (let k = 1; k <= firstActive + 1; k++) {
      if (k <= firstActive && d.dt[k] <= 180) continue;
      flushSubBlocks(segStart, k - 1);
      segStart = k;
    }

    const rawLeadClimbs = [];
    for (const [bStart, bEnd] of leadBlocks) {
      const climb = findClimb(bStart, bEnd);
      if (climb && climb.pitch >= minApproachPitchDeg) {
        rawLeadClimbs.push({ ...climb, blockStart: bStart, blockEnd: bEnd });
      }
    }
    const hasSteepLeadClimb = rawLeadClimbs.some((c) => c.pitch >= minHikePitch);
    const leadClimbs = hasSteepLeadClimb ? rawLeadClimbs : [];
    if (leadClimbs.length > 0) {
      let cursor = -1;
      for (const leg of leadClimbs) {
        const end =
          leg.blockEnd === firstActive && d.t[firstActive] - d.t[leg.end] < cfg.minStopDurationSec
            ? firstActive
            : leg.end;
        const hS = traverseEdge(leg.start, leg.blockStart);
        const hE = traverseEdge(end, leg.blockEnd);
        if (leadingRangeStart === null) {
          leadingRangeStart = hS;
        } else if (cursor >= 0 && cursor < hS) {
          stops.push(makeStop(cursor, hS));
        }
        pushHike(hS, hE, Math.max(0, d.smoothAlt[end] - d.smoothAlt[leg.start]));
        cursor = hE;
      }
      if (cursor >= 0 && cursor < firstActive) {
        stops.push(makeStop(cursor, firstActive));
      }
    }
  }

  for (let i = 1; i < activeSegs.length; i++) {
    const prev = activeSegs[i - 1];
    const cur = activeSegs[i];
    if (cur.s <= prev.e) continue;
    const gapDur = d.t[cur.s] - d.t[prev.e];
    if (gapDur < cfg.minStopDurationSec) {
      if (prev.kind === "run" && d.smoothAlt[prev.s] - d.smoothAlt[cur.s] >= cfg.minRunVertM) {
        prev.e = cur.s;
      } else if (cur.kind === "run" && d.smoothAlt[prev.e] - d.smoothAlt[cur.e] >= cfg.minRunVertM) {
        cur.s = prev.e;
      } else if (gapDur > 0) {
        pushGapPhases(prev.e, cur.s);
      }
    } else {
      pushGapPhases(prev.e, cur.s);
    }
  }

  const runs: RunPhase[] = [];
  for (const seg of activeSegs) {
    if (seg.kind !== "run") continue;
    const run = buildRunPhase(seg.s, seg.e, runs.length + 1, false);
    if (run) runs.push(run);
  }

  // Build per-fix phase map (runs take precedence over lifts/hikes on boundary ties)
  const fixPhase: ("run" | "lift" | "hike" | "idle")[] = new Array(n).fill("idle");
  for (const h of hikes) {
    for (let k = h.startIdx; k <= h.endIdx; k++) fixPhase[k] = "hike";
  }
  for (const l of lifts) {
    for (let k = l.startIdx; k <= l.endIdx; k++) fixPhase[k] = "lift";
  }
  for (const r of runs) {
    for (let k = r.startIdx; k <= r.endIdx; k++) fixPhase[k] = "run";
  }

  // Determine active session range (first leading hike or run/lift start to last run/lift end)
  const rangeStart = leadingRangeStart ?? (activeSegs.length > 0 ? activeSegs[0].s : 0);
  const rangeEnd = activeSegs.length > 0 ? activeSegs[activeSegs.length - 1].e : n - 1;

  const phases: Phase[] = [...runs, ...lifts, ...hikes, ...stops].sort((a, b) => a.startIdx - b.startIdx);

  return {
    runs,
    lifts,
    hikes,
    stops,
    phases,
    fixPhase,
    range: [rangeStart, rangeEnd],
  };
}
