import type { Derived, Fix, HikePhase, LiftPhase, RunPhase, SkiStats, StopPhase } from "../types";

/**
 * Distance-weighted average pitch angle in degrees.
 * Distance is 3D slope distance (hypotenuse), so sin(pitch) = verticalDrop / distance.
 */
export function computeAvgPitchDeg(verticalDropM: number, distanceM: number): number {
  if (verticalDropM <= 0 || distanceM <= 0) return 0;
  return Math.asin(Math.min(1, verticalDropM / Math.max(distanceM, verticalDropM, 1))) * (180 / Math.PI);
}

export function computeStats(
  fixes: Fix[],
  d: Derived,
  range: [number, number],
  runs: RunPhase[],
  lifts: LiftPhase[],
  hikes: HikePhase[],
  stops: StopPhase[],
): SkiStats {
  const [startIdx, endIdx] = range;
  const start = fixes[startIdx].time;
  const end = fixes[endIdx].time;
  const totalDuration = Math.max(0, d.t[endIdx] - d.t[startIdx]);

  const timeSkiing = runs.reduce((s, r) => s + r.duration, 0);
  const timeOnLift = lifts.reduce((s, l) => s + l.duration, 0);
  const timeHiking = hikes.reduce((s, h) => s + h.duration, 0);
  const timeIdle =
    runs.length > 0 || lifts.length > 0 || hikes.length > 0 || stops.length > 0
      ? stops.reduce((s, st) => s + st.duration, 0)
      : totalDuration;

  const totalVerticalDrop = runs.reduce((s, r) => s + r.verticalDrop, 0);
  const totalVerticalGain = lifts.reduce((s, l) => s + l.verticalGain, 0);
  const hikeVerticalGain = hikes.reduce((s, h) => s + h.verticalGain, 0);

  const skiDistance = runs.reduce((s, r) => s + r.distance, 0);
  const liftDistance = lifts.reduce((s, l) => s + l.distance, 0);
  const hikeDistance = hikes.reduce((s, h) => s + h.distance, 0);
  const totalDistance = skiDistance + liftDistance + hikeDistance;

  let maxAlt = -Infinity;
  let minAlt = Infinity;
  for (let i = startIdx; i <= endIdx; i++) {
    const a = d.smoothAlt[i];
    if (a > maxAlt) maxAlt = a;
    if (a < minAlt) minAlt = a;
  }
  if (!Number.isFinite(maxAlt)) { maxAlt = 0; minAlt = 0; }

  const maxSpeed = runs.reduce((m, r) => Math.max(m, r.maxSpeed), 0);
  const totalMovingSkiTime = runs.reduce((s, r) => s + r.movingDuration, 0);
  const avgSkiSpeed = totalMovingSkiTime > 0 ? skiDistance / totalMovingSkiTime : 0;
  const avgPitchDeg = computeAvgPitchDeg(totalVerticalDrop, skiDistance);
  const maxPitchDeg = runs.reduce((m, r) => Math.max(m, r.maxPitchDeg), 0);
  const longestRunVert = runs.reduce((m, r) => Math.max(m, r.verticalDrop), 0);
  const longestRunDist = runs.reduce((m, r) => Math.max(m, r.distance), 0);

  return {
    start,
    end,
    totalDuration,
    timeSkiing,
    timeOnLift,
    timeHiking,
    timeIdle,
    runCount: runs.length,
    liftCount: lifts.length,
    hikeCount: hikes.length,
    stopCount: stops.length,
    totalVerticalDrop,
    totalVerticalGain,
    hikeVerticalGain,
    skiDistance,
    liftDistance,
    hikeDistance,
    totalDistance,
    maxAlt,
    minAlt,
    verticalSpan: Math.max(0, maxAlt - minAlt),
    maxSpeed,
    avgSkiSpeed,
    avgPitchDeg,
    maxPitchDeg,
    longestRunVert,
    longestRunDist,
  };
}
