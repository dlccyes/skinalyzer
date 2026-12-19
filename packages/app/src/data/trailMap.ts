import {
  bboxContains,
  buildOverpassTrailQuery,
  computeTrackBbox,
  parseOverpassTrailMap,
  type GeoBbox,
  type ResortTrailMap,
  type SkiSession,
} from "@skinalyzer/core";

const DB_NAME = "skinalyzer-trail-maps";
const DB_VERSION = 1;
const STORE_NAME = "maps";
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MIRROR_TIMEOUT_MS = 15_000;

const OVERPASS_MIRRORS = [
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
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
  // 1. Check in-memory cache first
  for (const m of memCache) {
    if (now - m.fetchedAt < CACHE_TTL_MS && bboxContains(m.bbox, needed)) {
      return m;
    }
  }
  // 2. Check IndexedDB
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
    if (now - m.fetchedAt < CACHE_TTL_MS && bboxContains(m.bbox, needed)) {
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

async function fetchFromOverpass(bbox: GeoBbox): Promise<ResortTrailMap | null> {
  const query = buildOverpassTrailQuery(bbox);
  const body = "data=" + encodeURIComponent(query);

  for (const url of OVERPASS_MIRRORS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MIRROR_TIMEOUT_MS);
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body,
        signal: controller.signal,
      });
      if (!resp.ok) continue;
      const text = await resp.text();
      if (!text.trim().startsWith("{")) continue;
      const json = JSON.parse(text);
      if (!json || !Array.isArray(json.elements)) continue;
      return parseOverpassTrailMap(json, bbox, Date.now());
    } catch {
      // Try next mirror
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Load (from IndexedDB cache or Overpass API) the OSM ski trails & lifts
 * covering `session.fixes`. Returns null if offline or all mirrors failed.
 */
export async function loadTrailMapForSession(
  session: SkiSession,
  forceRefresh = false,
): Promise<ResortTrailMap | null> {
  // Tight bbox of actual track fixes to check containment against cached resort maps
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
