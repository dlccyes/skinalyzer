import type { Fix, SkiSession } from "../types";
import { formatResortName, normalizeResortName } from "../resorts";
import {
  TRAIL_ANALYSIS_VERSION,
  type DifficultyBreakdownItem,
  type GeoBbox,
  type LiftTrailMatch,
  type MatchedTrailSegment,
  type NamedLiftStat,
  type NamedTrailStat,
  type OsmLiftWay,
  type OsmResortArea,
  type OsmTrailWay,
  type ResortShare,
  type ResortTrailMap,
  type RunTrailMatch,
  type SessionTrailAnalysis,
  type TrailDifficulty,
} from "./types";

const DIFFICULTY_ORDER: TrailDifficulty[] = ["easy", "intermediate", "advanced", "expert", "unmapped"];
const GAP_BREAK_SEC = 30;
const MOVING_SPEED_MS = 1.0;
const LIFT_MAX_AVG_DIST_M = 75;
const TRAIL_STRICT_DIST_M = 55;
const TRAIL_SOFT_BOWL_DIST_M = 90;
const UNMAPPED_LABEL = "Unmapped";

export const DIFFICULTY_META: Record<
  TrailDifficulty,
  { label: string; shortLabel: string; symbol: string; color: string }
> = {
  easy: { label: "Easy (Green)", shortLabel: "Green", symbol: "●", color: "#22c55e" },
  intermediate: { label: "Intermediate (Blue)", shortLabel: "Blue", symbol: "■", color: "#3b82f6" },
  advanced: { label: "Advanced (Black)", shortLabel: "Black", symbol: "◆", color: "#05070b" },
  expert: { label: "Expert (Double Black)", shortLabel: "Double Black", symbol: "◆◆", color: "#05070b" },
  unmapped: { label: "Unmapped", shortLabel: "Unmapped", symbol: "◌", color: "#64748b" },
};

export function normalizeOsmDifficulty(raw?: string | null): TrailDifficulty {
  if (!raw) return "unmapped";
  const v = raw.trim().toLowerCase();
  if (v === "novice" || v === "easy") return "easy";
  if (v === "intermediate") return "intermediate";
  if (v === "advanced") return "advanced";
  if (v === "expert" || v === "freeride" || v === "extreme") return "expert";
  return "unmapped";
}

/** Compute bounding box of fixes with optional padding in degrees (default ~1.5 km). */
export function computeTrackBbox(fixes: Fix[], padDeg = 0.015): GeoBbox | null {
  if (fixes.length === 0) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const f of fixes) {
    if (f.lat < minLat) minLat = f.lat;
    if (f.lat > maxLat) maxLat = f.lat;
    if (f.lon < minLon) minLon = f.lon;
    if (f.lon > maxLon) maxLon = f.lon;
  }
  if (!Number.isFinite(minLat)) return null;
  // Quantize outward to 0.01 deg so nearby ski days at the same resort share one cached bbox
  const qDown = (x: number) => Math.floor(x * 100) / 100;
  const qUp = (x: number) => Math.ceil(x * 100) / 100;
  return [
    qDown(minLat - padDeg),
    qDown(minLon - padDeg),
    qUp(maxLat + padDeg),
    qUp(maxLon + padDeg),
  ];
}

export function bboxContains(outer: GeoBbox, inner: GeoBbox): boolean {
  return (
    outer[0] <= inner[0] &&
    outer[1] <= inner[1] &&
    outer[2] >= inner[2] &&
    outer[3] >= inner[3]
  );
}

/** Build Overpass QL query for ski pistes, aerialway lifts, and resort boundaries in a bbox. */
export function buildOverpassTrailQuery(bbox: GeoBbox): string {
  const b = `${bbox[0].toFixed(4)},${bbox[1].toFixed(4)},${bbox[2].toFixed(4)},${bbox[3].toFixed(4)}`;
  return (
    `[out:json][timeout:25];(` +
    `way["piste:type"="downhill"](${b});` +
    `way["aerialway"~"chair_lift|gondola|cable_car|mixed_lift|drag_lift|t-bar|j-bar|platter|rope_tow|magic_carpet|funicular"](${b});` +
    `way["landuse"="winter_sports"](${b});` +
    `relation["landuse"="winter_sports"](${b});` +
    `);out body geom;`
  );
}

interface OverpassMember {
  type?: string;
  role?: string;
  geometry?: { lat: number; lon: number }[];
}

interface OverpassElement {
  type?: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  members?: OverpassMember[];
}

function stitchOuterRings(members: OverpassMember[]): [number, number][][] {
  const segs: [number, number][][] = [];
  for (const m of members) {
    if ((m.role === "outer" || !m.role) && m.geometry && m.geometry.length >= 2) {
      segs.push(m.geometry.map((p) => [p.lat, p.lon]));
    }
  }
  const rings: [number, number][][] = [];
  const used = new Uint8Array(segs.length);
  const samePt = (a: [number, number], b: [number, number]) =>
    Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;

  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const ring = [...segs[i]];
    let changed = true;
    while (changed && !samePt(ring[0], ring[ring.length - 1])) {
      changed = false;
      const tail = ring[ring.length - 1];
      for (let j = 0; j < segs.length; j++) {
        if (used[j]) continue;
        const s = segs[j];
        if (samePt(s[0], tail)) {
          ring.push(...s.slice(1));
          used[j] = 1;
          changed = true;
          break;
        } else if (samePt(s[s.length - 1], tail)) {
          ring.push(...s.slice(0, -1).reverse());
          used[j] = 1;
          changed = true;
          break;
        }
      }
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

export function parseOverpassTrailMap(
  json: { elements?: OverpassElement[] },
  bbox: GeoBbox,
  fetchedAt = Date.now(),
): ResortTrailMap {
  const trails: OsmTrailWay[] = [];
  const lifts: OsmLiftWay[] = [];
  const resorts: OsmResortArea[] = [];

  for (const el of json.elements ?? []) {
    const tags = el.tags ?? {};
    const name = (tags.name ?? tags["piste:name"] ?? "").trim();

    if (tags.landuse === "winter_sports" && name) {
      if (el.type === "relation" && el.members) {
        const rings = stitchOuterRings(el.members);
        if (rings.length > 0) resorts.push({ id: el.id, name, rings });
      } else if (el.geometry && el.geometry.length >= 3) {
        resorts.push({
          id: el.id,
          name,
          rings: [el.geometry.map((p) => [p.lat, p.lon])],
        });
      }
      continue;
    }

    const geom = el.geometry;
    if (!geom || geom.length < 2) continue;
    const coords: [number, number][] = geom.map((p) => [p.lat, p.lon]);

    if (tags.aerialway && name) {
      lifts.push({
        id: el.id,
        name,
        aerialway: tags.aerialway,
        coords,
      });
    } else if (tags["piste:type"] === "downhill") {
      trails.push({
        id: el.id,
        name,
        difficulty: normalizeOsmDifficulty(tags["piste:difficulty"]),
        coords,
      });
    }
  }

  return { bbox, fetchedAt, trails, lifts, resorts };
}

function pointToSegmentDistM(
  lat: number,
  lon: number,
  a: [number, number],
  b: [number, number],
  cosLat: number,
): number {
  const mPerDegLat = 111320;
  const mPerDegLon = 111320 * cosLat;
  const ax = (a[1] - lon) * mPerDegLon;
  const ay = (a[0] - lat) * mPerDegLat;
  const bx = (b[1] - lon) * mPerDegLon;
  const by = (b[0] - lat) * mPerDegLat;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 1e-6) {
    t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  }
  return Math.hypot(ax + t * dx, ay + t * dy);
}

function pointToPolylineDistM(lat: number, lon: number, coords: [number, number][]): number {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (let i = 0; i < coords.length - 1; i++) {
    const d = pointToSegmentDistM(lat, lon, coords[i], coords[i + 1], cosLat);
    if (d < best) best = d;
  }
  return best;
}

interface IndexedTrail {
  trail: OsmTrailWay;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

function indexTrails(trails: OsmTrailWay[]): IndexedTrail[] {
  return trails.map((trail) => {
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (const [lat, lon] of trail.coords) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }
    return { trail, minLat, maxLat, minLon, maxLon };
  });
}

function findNearestTrail(
  lat: number,
  lon: number,
  indexed: IndexedTrail[],
): { trail: OsmTrailWay; dist: number } | null {
  const latPad = 0.001; // ~111 m
  const lonPad = 0.0014;
  let bestNamed: { trail: OsmTrailWay; dist: number } | null = null;
  let bestAny: { trail: OsmTrailWay; dist: number } | null = null;

  for (const item of indexed) {
    if (
      lat < item.minLat - latPad ||
      lat > item.maxLat + latPad ||
      lon < item.minLon - lonPad ||
      lon > item.maxLon + lonPad
    ) {
      continue;
    }
    const dist = pointToPolylineDistM(lat, lon, item.trail.coords);
    if (dist <= TRAIL_SOFT_BOWL_DIST_M) {
      if (!bestAny || dist < bestAny.dist) {
        bestAny = { trail: item.trail, dist };
      }
      if (item.trail.name && (!bestNamed || dist < bestNamed.dist)) {
        bestNamed = { trail: item.trail, dist };
      }
    }
  }

  // Prefer a named trail if within strict distance and within 15 m of any unnamed connector
  if (bestNamed && bestNamed.dist <= TRAIL_STRICT_DIST_M) {
    if (!bestAny || bestNamed.dist <= bestAny.dist + 15) return bestNamed;
  }
  if (bestAny && bestAny.dist <= TRAIL_STRICT_DIST_M) return bestAny;
  // Soft bowl/glade fallback up to 90 m
  return bestNamed ?? bestAny;
}

/**
 * Match a ski session's runs and lifts against an OSM ResortTrailMap.
 * Difficulty breakdown and top trails are strictly weighted by moving skiing time
 * (never naive trail-instance counts).
 */
export function matchSessionToTrailMap(
  session: SkiSession,
  map: ResortTrailMap,
): SessionTrailAnalysis {
  const { fixes, derived, runs, lifts } = session;
  const indexedTrails = indexTrails(map.trails);
  const split = computeResortBreakdown(session, map.resorts);
  const resolvedResort = split?.resolved ?? null;

  const majorityResortInRange = (startIdx: number, endIdx: number): string | undefined => {
    if (!resolvedResort) return undefined;
    const counts = new Map<string, number>();
    let best: string | undefined;
    let bestCount = 0;
    const lo = Math.max(0, startIdx);
    const hi = Math.min(resolvedResort.length - 1, endIdx);
    for (let i = lo; i <= hi; i++) {
      const r = resolvedResort[i];
      if (!r) continue;
      const c = (counts.get(r) ?? 0) + 1;
      counts.set(r, c);
      if (c > bestCount) {
        best = r;
        bestCount = c;
      }
    }
    return best;
  };

  // 1. Match lifts
  const liftMatches: Record<number, LiftTrailMatch> = {};
  const liftStatMap = new Map<string, NamedLiftStat>();
  for (const l of lifts) {
    const midIdx = Math.floor((l.startIdx + l.endIdx) / 2);
    const sampleIdxs = [
      l.startIdx,
      Math.floor((l.startIdx + midIdx) / 2),
      midIdx,
      Math.floor((midIdx + l.endIdx) / 2),
      l.endIdx,
    ];
    let bestLift: OsmLiftWay | null = null;
    let bestAvgDist = LIFT_MAX_AVG_DIST_M;
    for (const lw of map.lifts) {
      let sumDist = 0;
      for (const idx of sampleIdxs) {
        const fx = fixes[idx];
        sumDist += pointToPolylineDistM(fx.lat, fx.lon, lw.coords);
      }
      const avgDist = sumDist / sampleIdxs.length;
      if (avgDist < bestAvgDist) {
        bestAvgDist = avgDist;
        bestLift = lw;
      }
    }
    if (bestLift) {
      const liftResort = majorityResortInRange(l.startIdx, l.endIdx);
      liftMatches[l.index] = {
        liftIndex: l.index,
        name: bestLift.name,
        aerialway: bestLift.aerialway,
        ...(liftResort ? { resort: liftResort } : {}),
      };
      const liftKey = liftResort ? `${bestLift.name}|${liftResort}` : bestLift.name;
      const cur = liftStatMap.get(liftKey) ?? {
        name: bestLift.name,
        ...(liftResort ? { resort: liftResort } : {}),
        aerialway: bestLift.aerialway,
        rides: 0,
        timeSec: 0,
        verticalGainM: 0,
      };
      cur.rides += 1;
      cur.timeSec += l.duration;
      cur.verticalGainM += l.verticalGain;
      liftStatMap.set(liftKey, cur);
    }
  }

  // 2. Match runs (time-weighted by moving skiing time)
  const diffTotals = new Map<TrailDifficulty, { timeSec: number; distanceM: number; verticalDropM: number }>();
  const perResortDiff = new Map<string, Map<TrailDifficulty, { timeSec: number; distanceM: number; verticalDropM: number }>>();
  const perResortMoving = new Map<string, number>();
  const globalTrailStats = new Map<string, NamedTrailStat>();
  const runMatches: Record<number, RunTrailMatch> = {};
  let totalSkiMovingTimeSec = 0;
  let totalMatchedTimeSec = 0;

  for (const r of runs) {
    // Check if run has moving fixes (fallback to all fixes inside run if sparse)
    let hasMoving = false;
    for (let k = r.startIdx + 1; k <= r.endIdx; k++) {
      if (derived.dt[k] <= GAP_BREAK_SEC && derived.speed[k] >= MOVING_SPEED_MS) {
        hasMoving = true;
        break;
      }
    }

    const perTrail = new Map<
      string,
      {
        name: string;
        resort?: string;
        difficulty: TrailDifficulty;
        timeSec: number;
        distanceM: number;
        verticalDropM: number;
        maxSpeed: number;
        maxPitchDeg: number;
        startTime: number;
        fixRanges: [number, number][];
        firstOrder: number;
      }
    >();
    let order = 0;
    let runTimeTotal = 0;

    for (let k = r.startIdx + 1; k <= r.endIdx; k++) {
      const dt = derived.dt[k];
      if (dt > GAP_BREAK_SEC) continue;
      if (hasMoving && derived.speed[k] < MOVING_SPEED_MS) continue;

      const fx = fixes[k];
      const dist = Math.max(0, derived.cumDist[k] - derived.cumDist[k - 1]);
      const drop = Math.max(0, derived.smoothAlt[k - 1] - derived.smoothAlt[k]);
      const hit = findNearestTrail(fx.lat, fx.lon, indexedTrails);

      const difficulty: TrailDifficulty = hit ? hit.trail.difficulty : "unmapped";
      const name = hit ? (hit.trail.name || `Unnamed ${DIFFICULTY_META[difficulty].shortLabel}`) : UNMAPPED_LABEL;
      const fixRes = resolvedResort?.[k] || undefined;

      totalSkiMovingTimeSec += dt;
      runTimeTotal += dt;
      if (hit) totalMatchedTimeSec += dt;

      const dAcc = diffTotals.get(difficulty) ?? { timeSec: 0, distanceM: 0, verticalDropM: 0 };
      dAcc.timeSec += dt;
      dAcc.distanceM += dist;
      dAcc.verticalDropM += drop;
      diffTotals.set(difficulty, dAcc);

      if (fixRes) {
        perResortMoving.set(fixRes, (perResortMoving.get(fixRes) ?? 0) + dt);
        let rDiff = perResortDiff.get(fixRes);
        if (!rDiff) {
          rDiff = new Map();
          perResortDiff.set(fixRes, rDiff);
        }
        const rdAcc = rDiff.get(difficulty) ?? { timeSec: 0, distanceM: 0, verticalDropM: 0 };
        rdAcc.timeSec += dt;
        rdAcc.distanceM += dist;
        rdAcc.verticalDropM += drop;
        rDiff.set(difficulty, rdAcc);
      }

      const key = fixRes ? `${name}|${difficulty}|${fixRes}` : `${name}|${difficulty}`;
      let tAcc = perTrail.get(key);
      if (!tAcc) {
        tAcc = {
          name,
          ...(fixRes ? { resort: fixRes } : {}),
          difficulty,
          timeSec: 0,
          distanceM: 0,
          verticalDropM: 0,
          maxSpeed: 0,
          maxPitchDeg: 0,
          startTime: fixes[k - 1].time,
          fixRanges: [[k - 1, k]],
          firstOrder: order++,
        };
        perTrail.set(key, tAcc);
      } else {
        const lastRange = tAcc.fixRanges[tAcc.fixRanges.length - 1];
        if (k - 1 <= lastRange[1] + 3) {
          lastRange[1] = k;
        } else {
          tAcc.fixRanges.push([k - 1, k]);
        }
      }
      tAcc.timeSec += dt;
      tAcc.distanceM += dist;
      tAcc.verticalDropM += drop;
      if (derived.speed[k] > tAcc.maxSpeed) tAcc.maxSpeed = derived.speed[k];
      const pitch = Math.min(r.maxPitchDeg, Math.max(0, derived.slopeDeg[k]));
      if (pitch > tAcc.maxPitchDeg) tAcc.maxPitchDeg = pitch;
    }

    const allRunTrails = [...perTrail.values()];
    // Filter out tiny <8s edge brushes unless it's a substantial share (>=12%) of the run
    const significant = allRunTrails
      .filter((t) => t.timeSec >= 8 || (runTimeTotal > 0 && t.timeSec >= runTimeTotal * 0.12))
      .sort((a, b) => a.firstOrder - b.firstOrder);

    const effective = significant.length > 0 ? significant : allRunTrails.sort((a, b) => b.timeSec - a.timeSec).slice(0, 1);

    // Pick primary trail (prefer longest named trail unless unmapped dominates >= 70%)
    const namedOnly = effective.filter((t) => t.name !== UNMAPPED_LABEL);
    const unmappedTime = effective
      .filter((t) => t.name === UNMAPPED_LABEL)
      .reduce((s, t) => s + t.timeSec, 0);
    const primaryPool =
      namedOnly.length > 0 && (runTimeTotal === 0 || unmappedTime / runTimeTotal < 0.7)
        ? namedOnly
        : effective;
    const primary = [...primaryPool].sort((a, b) => b.timeSec - a.timeSec)[0];
    const runResort = majorityResortInRange(r.startIdx, r.endIdx);

    if (primary) {
      const trailSegs: MatchedTrailSegment[] = effective.map((t) => ({
        name: t.name,
        difficulty: t.difficulty,
        timeSec: t.timeSec,
        distanceM: t.distanceM,
        verticalDropM: t.verticalDropM,
        maxSpeed: t.maxSpeed,
        maxPitchDeg: t.maxPitchDeg,
        startTime: t.startTime,
        fixRanges: t.fixRanges,
        ...(t.resort ? { resort: t.resort } : {}),
      }));
      runMatches[r.index] = {
        runIndex: r.index,
        primaryName: primary.name,
        primaryDifficulty: primary.difficulty,
        trails: trailSegs,
        ...(runResort ? { resort: runResort } : {}),
      };
    }

    // Accumulate global named trail stats (count 1 visit per run for significant trails)
    for (const t of allRunTrails) {
      if (t.name === UNMAPPED_LABEL) continue;
      const key = t.resort ? `${t.name}|${t.difficulty}|${t.resort}` : `${t.name}|${t.difficulty}`;
      const g = globalTrailStats.get(key) ?? {
        name: t.name,
        ...(t.resort ? { resort: t.resort } : {}),
        difficulty: t.difficulty,
        timeSec: 0,
        visits: 0,
        days: 1,
        distanceM: 0,
        verticalDropM: 0,
        maxSpeed: 0,
        maxPitchDeg: 0,
        lastSkied: session.stats.start,
      };
      g.timeSec += t.timeSec;
      g.distanceM += t.distanceM;
      g.verticalDropM += t.verticalDropM;
      if (t.maxSpeed > (g.maxSpeed ?? 0)) g.maxSpeed = t.maxSpeed;
      if (t.maxPitchDeg > (g.maxPitchDeg ?? 0)) g.maxPitchDeg = t.maxPitchDeg;
      if (t.timeSec >= 8 || (runTimeTotal > 0 && t.timeSec >= runTimeTotal * 0.12)) {
        g.visits += 1;
      }
      globalTrailStats.set(key, g);
    }
  }

  // Build ordered time-weighted difficulty breakdown
  const buildDiffList = (
    totals: Map<TrailDifficulty, { timeSec: number; distanceM: number; verticalDropM: number }>,
    movingSec: number,
  ): DifficultyBreakdownItem[] => {
    const out: DifficultyBreakdownItem[] = [];
    for (const diff of DIFFICULTY_ORDER) {
      const acc = totals.get(diff);
      if (!acc || acc.timeSec <= 0) continue;
      out.push({
        difficulty: diff,
        timeSec: acc.timeSec,
        fraction: movingSec > 0 ? acc.timeSec / movingSec : 0,
        distanceM: acc.distanceM,
        verticalDropM: acc.verticalDropM,
      });
    }
    return out;
  };

  const difficultyBreakdown = buildDiffList(diffTotals, totalSkiMovingTimeSec);

  if (split) {
    for (const sh of split.resortBreakdown) {
      const rDiff = perResortDiff.get(sh.resort);
      const rMoving = perResortMoving.get(sh.resort) ?? 0;
      if (rDiff && rMoving > 0) {
        sh.difficultyBreakdown = buildDiffList(rDiff, rMoving);
      }
    }
  }

  const topTrails = [...globalTrailStats.values()]
    .filter((t) => t.timeSec >= 8)
    .sort((a, b) => b.timeSec - a.timeSec);

  const topLifts = [...liftStatMap.values()].sort(
    (a, b) => b.rides - a.rides || b.timeSec - a.timeSec,
  );

  return {
    version: TRAIL_ANALYSIS_VERSION,
    runs: runMatches,
    lifts: liftMatches,
    difficultyBreakdown,
    topTrails,
    topLifts,
    totalMatchedTimeSec,
    totalSkiMovingTimeSec,
    ...(split ? { resortBreakdown: split.resortBreakdown } : {}),
  };
}

function pointInRing(lat: number, lon: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0], xi = ring[i][1];
    const yj = ring[j][0], xj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-18) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

interface IndexedResortArea {
  resort: string;
  rings: [number, number][][];
  bbox: GeoBbox;
}

function indexResortAreas(areas?: OsmResortArea[]): IndexedResortArea[] {
  if (!areas || areas.length === 0) return [];
  const indexed: IndexedResortArea[] = [];
  for (const area of areas) {
    const resort = normalizeResortName(area.name);
    if (!resort || area.rings.length === 0) continue;
    let minLat = Infinity, minLon = Infinity, maxLat = -Infinity, maxLon = -Infinity;
    for (const ring of area.rings) {
      for (const [lat, lon] of ring) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
      }
    }
    if (!Number.isFinite(minLat)) continue;
    indexed.push({ resort, rings: area.rings, bbox: [minLat, minLon, maxLat, maxLon] });
  }
  return indexed;
}

function findResortAt(lat: number, lon: number, areas: IndexedResortArea[]): string | null {
  for (const a of areas) {
    if (lat < a.bbox[0] || lat > a.bbox[2] || lon < a.bbox[1] || lon > a.bbox[3]) continue;
    for (const ring of a.rings) {
      if (pointInRing(lat, lon, ring)) return a.resort;
    }
  }
  return null;
}

/**
 * Compute per-resort time/vertical/distance/run/lift split when a session crosses
 * 2+ distinct areas across OSM landuse=winter_sports resort boundaries (e.g. Alta + Snowbird)
 * or a resort + meaningful out-of-bounds skiing/hiking ("Backcountry", e.g. 2/28 Kirkwood).
 */
function computeResortBreakdown(
  session: SkiSession,
  rawAreas?: OsmResortArea[],
): { resortBreakdown: ResortShare[]; resolved: string[] } | undefined {
  const areas = indexResortAreas(rawAreas);
  if (areas.length === 0) return undefined;

  const { fixes, derived, fixPhase, runs, lifts } = session;
  const n = fixes.length;
  if (n < 2) return undefined;

  // Pass 1: classify each fix against OSM resort polygons
  const fixResort: (string | null)[] = new Array(n).fill(null);
  const rawTime = new Map<string, number>();
  let totalValidTime = 0;
  let oobTime = 0;
  let oobActiveTime = 0;
  let oobVerticalM = 0;

  for (let i = 0; i < n; i++) {
    const r = findResortAt(fixes[i].lat, fixes[i].lon, areas);
    fixResort[i] = r;
    if (i > 0) {
      const dt = derived.dt[i];
      if (dt > 0 && dt <= 60) {
        totalValidTime += dt;
        if (r) {
          rawTime.set(r, (rawTime.get(r) ?? 0) + dt);
        } else {
          oobTime += dt;
          if (fixPhase[i] === "run" || fixPhase[i] === "hike") {
            oobActiveTime += dt;
            const dz = Math.abs(derived.smoothAlt[i] - derived.smoothAlt[i - 1]);
            if (dz > 0 && dz < 50) oobVerticalM += dz;
          }
        }
      }
    }
  }

  if (totalValidTime <= 0) return undefined;

  // Qualify resorts with >= 2% of valid time and >= 120s
  const qualifying = new Set<string>();
  for (const [resort, t] of rawTime) {
    if (t >= 120 && t / totalValidTime >= 0.02) {
      qualifying.add(resort);
    }
  }

  // Out-of-bounds fixes resolve to "Backcountry" only when at least 1 resort was visited
  // AND there is substantial active skiing/hiking outside OSM boundaries (>= 15% of session,
  // >= 3 min active skiing/hiking, and >= 150 m of vertical drop/gain). Tighter guards avoid
  // false Backcountry splits from sloppy OSM resort polygon edges, village ski-outs, or base runs.
  const includeBackcountry =
    qualifying.size >= 1 &&
    oobActiveTime >= 180 &&
    oobTime / totalValidTime >= 0.15 &&
    oobVerticalM >= 150;
  if (includeBackcountry) {
    qualifying.add("Backcountry");
  }
  if (qualifying.size < 2) return undefined;

  // Pass 2: resolve each fix to a qualifying area
  const resolved: string[] = new Array(n).fill("");
  let lastKnown = "";
  for (let i = 0; i < n; i++) {
    const r = fixResort[i];
    if (r && qualifying.has(r)) {
      lastKnown = r;
      resolved[i] = r;
    } else if (!r && includeBackcountry) {
      lastKnown = "Backcountry";
      resolved[i] = "Backcountry";
    } else if (lastKnown) {
      resolved[i] = lastKnown;
    }
  }
  let nextKnown = "";
  for (let i = n - 1; i >= 0; i--) {
    if (resolved[i]) {
      nextKnown = resolved[i];
    } else if (nextKnown) {
      resolved[i] = nextKnown;
    }
  }

  // Pass 3: accumulate elapsed duration, ski time, lift time, vertical drop, and ski distance per resort
  const accMap = new Map<string, ResortShare>();
  const getAcc = (resort: string): ResortShare => {
    let cur = accMap.get(resort);
    if (!cur) {
      cur = {
        resort,
        fraction: 0,
        durationSec: 0,
        skiTimeSec: 0,
        liftTimeSec: 0,
        verticalDropM: 0,
        skiDistanceM: 0,
        runs: 0,
        lifts: 0,
      };
      accMap.set(resort, cur);
    }
    return cur;
  };

  let totalDur = 0;
  for (let i = 1; i < n; i++) {
    const resort = resolved[i];
    if (!resort) continue;
    const acc = getAcc(resort);
    if (!acc.fixRanges) {
      acc.fixRanges = [[i - 1, i]];
    } else {
      const last = acc.fixRanges[acc.fixRanges.length - 1];
      if (i - 1 <= last[1] + 3) {
        last[1] = i;
      } else {
        acc.fixRanges.push([i - 1, i]);
      }
    }
    const dt = derived.dt[i];
    if (dt <= 0) continue;
    acc.durationSec += dt;
    totalDur += dt;
    const phase = fixPhase[i];
    if (phase === "run") {
      acc.skiTimeSec += dt;
      const drop = derived.smoothAlt[i - 1] - derived.smoothAlt[i];
      if (drop > 0) acc.verticalDropM += drop;
      const dist = derived.cumDist[i] - derived.cumDist[i - 1];
      if (dist > 0) acc.skiDistanceM += dist;
    } else if (phase === "lift") {
      acc.liftTimeSec += dt;
    }
  }

  const majorityResort = (startIdx: number, endIdx: number): string | null => {
    const counts = new Map<string, number>();
    let best: string | null = null;
    let bestCount = 0;
    for (let i = Math.max(0, startIdx); i <= Math.min(n - 1, endIdx); i++) {
      const r = resolved[i];
      if (!r) continue;
      const c = (counts.get(r) ?? 0) + 1;
      counts.set(r, c);
      if (c > bestCount) {
        best = r;
        bestCount = c;
      }
    }
    return best;
  };

  for (const run of runs) {
    const r = majorityResort(run.startIdx, run.endIdx);
    if (r) getAcc(r).runs += 1;
  }
  for (const lift of lifts) {
    const r = majorityResort(lift.startIdx, lift.endIdx);
    if (r) getAcc(r).lifts += 1;
  }

  if (totalDur <= 0) return undefined;
  const list = [...accMap.values()].filter((s) => s.durationSec > 0);
  if (list.length < 2) return undefined;
  for (const s of list) {
    s.fraction = s.durationSec / totalDur;
  }
  list.sort((a, b) => b.fraction - a.fraction);
  return { resortBreakdown: list, resolved };
}

/**
 * Determine the primary resort name from OSM landuse=winter_sports boundaries for
 * Auto-calculate override. Resolves out-of-bounds tracks (0 resort hits) to "Backcountry".
 */
export function detectOsmPrimaryResort(session: SkiSession, map: ResortTrailMap): string {
  const areas = indexResortAreas(map.resorts);
  if (areas.length === 0) return "Backcountry";
  const { fixes, derived } = session;
  const rawTime = new Map<string, number>();
  let best: string | null = null;
  let bestTime = 0;
  for (let i = 1; i < fixes.length; i++) {
    const dt = derived.dt[i];
    if (dt <= 0 || dt > 60) continue;
    const r = findResortAt(fixes[i].lat, fixes[i].lon, areas);
    if (!r) continue;
    const next = (rawTime.get(r) ?? 0) + dt;
    rawTime.set(r, next);
    if (next > bestTime) {
      best = r;
      bestTime = next;
    }
  }
  return best && bestTime >= 60 ? best : "Backcountry";
}

/**
 * Aggregate per-session trail analyses across multiple ski days (e.g. a season or all-time).
 * Difficulty breakdown and top trails remain strictly weighted by total moving skiing time.
 */
export function aggregateTrailAnalyses(
  items: { trailAnalysis?: SessionTrailAnalysis; resort?: string; officialResort?: string; startTime?: number }[],
  opts?: { filterResort?: string; resortAliases?: Record<string, string> },
): SessionTrailAnalysis {
  const diffTotals = new Map<TrailDifficulty, { timeSec: number; distanceM: number; verticalDropM: number }>();
  const trailMap = new Map<string, NamedTrailStat>();
  const liftMap = new Map<string, NamedLiftStat>();
  let totalSkiMovingTimeSec = 0;
  let totalMatchedTimeSec = 0;
  const filterNorm = opts?.filterResort ? normalizeResortName(opts.filterResort) : "";

  for (const item of items) {
    const ta = item.trailAnalysis;
    if (!ta) continue;
    const isSplitDay = (ta.resortBreakdown?.length ?? 0) >= 2;
    const itemOfficial = item.officialResort
      ? normalizeResortName(item.officialResort)
      : item.resort
        ? normalizeResortName(item.resort)
        : "";

    if (filterNorm && isSplitDay) {
      const share = ta.resortBreakdown!.find((b) => normalizeResortName(b.resort) === filterNorm);
      if (share?.difficultyBreakdown) {
        for (const d of share.difficultyBreakdown) {
          totalSkiMovingTimeSec += d.timeSec;
          if (d.difficulty !== "unmapped") totalMatchedTimeSec += d.timeSec;
          const cur = diffTotals.get(d.difficulty) ?? { timeSec: 0, distanceM: 0, verticalDropM: 0 };
          cur.timeSec += d.timeSec;
          cur.distanceM += d.distanceM;
          cur.verticalDropM += d.verticalDropM;
          diffTotals.set(d.difficulty, cur);
        }
      } else if (!share && itemOfficial === filterNorm) {
        totalSkiMovingTimeSec += ta.totalSkiMovingTimeSec;
        totalMatchedTimeSec += ta.totalMatchedTimeSec;
        for (const d of ta.difficultyBreakdown) {
          const cur = diffTotals.get(d.difficulty) ?? { timeSec: 0, distanceM: 0, verticalDropM: 0 };
          cur.timeSec += d.timeSec;
          cur.distanceM += d.distanceM;
          cur.verticalDropM += d.verticalDropM;
          diffTotals.set(d.difficulty, cur);
        }
      }
    } else {
      totalSkiMovingTimeSec += ta.totalSkiMovingTimeSec;
      totalMatchedTimeSec += ta.totalMatchedTimeSec;

      for (const d of ta.difficultyBreakdown) {
        const cur = diffTotals.get(d.difficulty) ?? { timeSec: 0, distanceM: 0, verticalDropM: 0 };
        cur.timeSec += d.timeSec;
        cur.distanceM += d.distanceM;
        cur.verticalDropM += d.verticalDropM;
        diffTotals.set(d.difficulty, cur);
      }
    }

    for (const t of ta.topTrails) {
      const trailOfficial = t.resort ? normalizeResortName(t.resort) : itemOfficial;
      if (filterNorm) {
        if (t.resort) {
          if (trailOfficial !== filterNorm) continue;
        } else if (isSplitDay && itemOfficial && itemOfficial !== filterNorm) {
          continue;
        }
      }
      const displayRes = item.resort
        ? (trailOfficial ? formatResortName(trailOfficial, opts?.resortAliases) : item.resort)
        : undefined;
      const label = displayRes ? `${t.name} (${displayRes})` : t.name;
      const key = `${label}|${t.difficulty}`;
      const cur = trailMap.get(key) ?? {
        name: t.name,
        baseName: t.name,
        resort: trailOfficial || item.resort,
        difficulty: t.difficulty,
        timeSec: 0,
        visits: 0,
        days: 0,
        distanceM: 0,
        verticalDropM: 0,
        maxSpeed: 0,
        maxPitchDeg: 0,
        lastSkied: 0,
      };
      cur.timeSec += t.timeSec;
      cur.visits += t.visits;
      cur.days = (cur.days ?? 0) + (t.days ?? 1);
      cur.distanceM += t.distanceM;
      cur.verticalDropM += t.verticalDropM;
      if ((t.maxSpeed ?? 0) > (cur.maxSpeed ?? 0)) cur.maxSpeed = t.maxSpeed;
      if ((t.maxPitchDeg ?? 0) > (cur.maxPitchDeg ?? 0)) cur.maxPitchDeg = t.maxPitchDeg;
      const skiedAt = t.lastSkied ?? item.startTime ?? 0;
      if (skiedAt > (cur.lastSkied ?? 0)) cur.lastSkied = skiedAt;
      trailMap.set(key, cur);
    }

    for (const l of ta.topLifts) {
      const liftOfficial = l.resort ? normalizeResortName(l.resort) : itemOfficial;
      if (filterNorm) {
        if (l.resort) {
          if (liftOfficial !== filterNorm) continue;
        } else if (isSplitDay && itemOfficial && itemOfficial !== filterNorm) {
          continue;
        }
      }
      const displayRes = item.resort
        ? (liftOfficial ? formatResortName(liftOfficial, opts?.resortAliases) : item.resort)
        : undefined;
      const key = displayRes ? `${l.name}|${displayRes}` : l.name;
      const cur = liftMap.get(key) ?? {
        name: l.name,
        ...(liftOfficial ? { resort: liftOfficial } : {}),
        aerialway: l.aerialway,
        rides: 0,
        timeSec: 0,
        verticalGainM: 0,
      };
      cur.rides += l.rides;
      cur.timeSec += l.timeSec;
      cur.verticalGainM += l.verticalGainM;
      liftMap.set(key, cur);
    }
  }

  // Merge duplicate display names only if from the same resort; if multiple resorts share
  // an identical trail/lift name, keep resort suffix only on colliding names.
  const trailNameCounts = new Map<string, number>();
  for (const [key] of trailMap) {
    const base = key.split("|")[0].replace(/\s+\([^)]+\)$/, "");
    trailNameCounts.set(base, (trailNameCounts.get(base) ?? 0) + 1);
  }
  const topTrails: NamedTrailStat[] = [];
  for (const [key, stat] of trailMap) {
    const displayWithResort = key.split("|")[0];
    const base = stat.name;
    topTrails.push({
      ...stat,
      name: (trailNameCounts.get(base) ?? 0) > 1 ? displayWithResort : base,
    });
  }
  topTrails.sort((a, b) => b.timeSec - a.timeSec);

  const liftNameCounts = new Map<string, number>();
  for (const [key] of liftMap) {
    const base = key.split("|")[0];
    liftNameCounts.set(base, (liftNameCounts.get(base) ?? 0) + 1);
  }
  const topLifts: NamedLiftStat[] = [];
  for (const [key, stat] of liftMap) {
    const [base, resort] = key.split("|");
    topLifts.push({
      ...stat,
      name: resort && (liftNameCounts.get(base) ?? 0) > 1 ? `${base} (${resort})` : base,
    });
  }
  topLifts.sort((a, b) => b.rides - a.rides || b.timeSec - a.timeSec);

  const difficultyBreakdown: DifficultyBreakdownItem[] = [];
  for (const diff of DIFFICULTY_ORDER) {
    const acc = diffTotals.get(diff);
    if (!acc || acc.timeSec <= 0) continue;
    difficultyBreakdown.push({
      difficulty: diff,
      timeSec: acc.timeSec,
      fraction: totalSkiMovingTimeSec > 0 ? acc.timeSec / totalSkiMovingTimeSec : 0,
      distanceM: acc.distanceM,
      verticalDropM: acc.verticalDropM,
    });
  }

  return {
    runs: {},
    lifts: {},
    difficultyBreakdown,
    topTrails,
    topLifts,
    totalMatchedTimeSec,
    totalSkiMovingTimeSec,
  };
}
