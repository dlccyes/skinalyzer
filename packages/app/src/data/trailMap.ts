import {
  bboxContains,
  buildOverpassTrailQuery,
  computeTrackBbox,
  matchSessionToTrailMap,
  parseGPX,
  parseOverpassTrailMap,
  TRAIL_ANALYSIS_VERSION,
  type GeoBbox,
  type ResortTrailMap,
  type SessionTrailAnalysis,
  type SkiSession,
} from "@skinalyzer/core";
import { getSettings, updateSession } from "./db";
import { analyzeWithSettings } from "./analyze";
import { readTrack } from "./trackStore";
import type { SkiSessionRecord } from "./model";

const DB_NAME = "skinalyzer-trail-maps";
const DB_VERSION = 1;
const STORE_NAME = "maps";
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MIRROR_TIMEOUT_MS = 8_000;

const PRIMARY_MIRRORS = [
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
];
const FALLBACK_MIRRORS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

interface StoredTrailMap extends ResortTrailMap {
  key: string;
}

const memCache: StoredTrailMap[] = [];
const inFlight = new Map<string, Promise<ResortTrailMap | null>>();

function bboxKey(b: GeoBbox): string {
  return b.map((n) => n.toFixed(2)).join(",");
}

function openTrailDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function findCachedMap(needed: GeoBbox): Promise<ResortTrailMap | null> {
  const now = Date.now();
  for (const m of memCache) {
    if (now - m.fetchedAt < CACHE_TTL_MS && Array.isArray(m.resorts) && bboxContains(m.bbox, needed)) {
      return m;
    }
  }
  const db = await openTrailDb();
  if (!db) return null;
  const all = await new Promise<StoredTrailMap[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredTrailMap[]) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
  for (const m of all) {
    if (now - m.fetchedAt < CACHE_TTL_MS && Array.isArray(m.resorts) && bboxContains(m.bbox, needed)) {
      if (!memCache.some((x) => x.key === m.key)) memCache.push(m);
      return m;
    }
  }
  return null;
}

async function storeCachedMap(map: ResortTrailMap): Promise<void> {
  const entry: StoredTrailMap = { ...map, key: bboxKey(map.bbox) };
  const idx = memCache.findIndex((x) => x.key === entry.key);
  if (idx >= 0) memCache[idx] = entry;
  else memCache.push(entry);

  const db = await openTrailDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function fetchSingleMirror(
  url: string,
  body: string,
  bbox: GeoBbox,
  signal: AbortSignal,
): Promise<ResortTrailMap> {
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
    signal,
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const text = await resp.text();
  if (!text.trim().startsWith("{")) throw new Error("Non-JSON response");
  const json = JSON.parse(text);
  if (!json || !Array.isArray(json.elements)) throw new Error("Invalid Overpass JSON");
  return parseOverpassTrailMap(json, bbox, Date.now());
}

/** Race primary mirrors in parallel so a stalled mirror never blocks for 15s. */
async function raceMirrors(mirrors: string[], body: string, bbox: GeoBbox): Promise<ResortTrailMap | null> {
  const controllers = mirrors.map(() => new AbortController());
  const timers = controllers.map((c) => setTimeout(() => c.abort(), MIRROR_TIMEOUT_MS));

  return new Promise<ResortTrailMap | null>((resolve) => {
    let remaining = mirrors.length;
    let settled = false;

    const cleanup = () => {
      for (const t of timers) clearTimeout(t);
      for (const c of controllers) c.abort();
    };

    mirrors.forEach((url, idx) => {
      fetchSingleMirror(url, body, bbox, controllers[idx].signal)
        .then((map) => {
          if (!settled) {
            settled = true;
            cleanup();
            resolve(map);
          }
        })
        .catch(() => {
          remaining--;
          if (remaining === 0 && !settled) {
            settled = true;
            cleanup();
            resolve(null);
          }
        });
    });
  });
}

async function fetchFromOverpass(bbox: GeoBbox): Promise<ResortTrailMap | null> {
  const body = "data=" + encodeURIComponent(buildOverpassTrailQuery(bbox));
  const primary = await raceMirrors(PRIMARY_MIRRORS, body, bbox);
  if (primary) return primary;
  return raceMirrors(FALLBACK_MIRRORS, body, bbox);
}

/** Check only local IndexedDB/memory cache (0 network calls). */
export async function loadCachedTrailMapForSession(
  session: SkiSession,
): Promise<ResortTrailMap | null> {
  const tightBbox = computeTrackBbox(session.fixes, 0.002);
  if (!tightBbox) return null;
  return findCachedMap(tightBbox);
}

/**
 * Load (from IndexedDB cache or parallel Overpass mirrors) the OSM ski trails & lifts
 * covering `session.fixes`. Returns null if offline or all mirrors failed.
 */
export async function loadTrailMapForSession(
  session: SkiSession,
  forceRefresh = false,
): Promise<ResortTrailMap | null> {
  const tightBbox = computeTrackBbox(session.fixes, 0.002);
  const fetchBbox = computeTrackBbox(session.fixes, 0.015);
  if (!tightBbox || !fetchBbox) return null;

  if (!forceRefresh) {
    const cached = await findCachedMap(tightBbox);
    if (cached) return cached;
  }

  const key = bboxKey(fetchBbox);
  const existing = inFlight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const fetched = await fetchFromOverpass(fetchBbox);
      if (fetched) {
        await storeCachedMap(fetched);
      }
      return fetched;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, promise);
  return promise;
}

/** Compute trail analysis for an already-analyzed session and persist it onto the record (syncs to GitHub). */
export async function computeAndPersistSessionTrails(
  sessionId: string,
  session: SkiSession,
  forceRefresh = false,
): Promise<SessionTrailAnalysis | null> {
  if (session.runs.length === 0 && session.lifts.length === 0) return null;
  const map = await loadTrailMapForSession(session, forceRefresh);
  if (!map || (map.trails.length === 0 && map.lifts.length === 0)) return null;
  const analysis = matchSessionToTrailMap(session, map);
  await updateSession(sessionId, { trailAnalysis: analysis });
  return analysis;
}

export function needsTrailBackfill(rec: SkiSessionRecord): boolean {
  if (rec.manual || !rec.trackRef) return false;
  if (!rec.trailAnalysis) return true;
  const v = rec.trailAnalysis.version ?? 1;
  if (v < 5) return true;
  if (v < TRAIL_ANALYSIS_VERSION && (rec.trailAnalysis.resortBreakdown?.length ?? 0) >= 2) return true;
  return false;
}

/**
 * Backfill or upgrade saved `trailAnalysis` for non-manual sessions (persists to DB & GitHub).
 * Reuses cached resort trail maps so multiple days at the same resort only hit Overpass once.
 */
export async function backfillMissingTrailAnalyses(
  records: SkiSessionRecord[],
  onProgress?: (done: number, total: number) => void,
): Promise<{ matched: number; failed: number }> {
  const targets = records.filter(needsTrailBackfill);
  if (targets.length === 0) return { matched: 0, failed: 0 };

  const settings = await getSettings();
  let matched = 0;
  let failed = 0;

  for (let i = 0; i < targets.length; i++) {
    const rec = targets[i];
    try {
      const text = await readTrack(rec.trackRef);
      const parsed = parseGPX(text, rec.fileName ?? "session.gpx");
      const analysed = await analyzeWithSettings(parsed, settings);
      const result = await computeAndPersistSessionTrails(rec.id, analysed, false);
      if (result) matched++;
      else failed++;
    } catch {
      failed++;
    }
    onProgress?.(i + 1, targets.length);
  }

  return { matched, failed };
}
