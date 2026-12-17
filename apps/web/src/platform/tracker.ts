import type { ActivityType, Fix, UnitSystem } from "@skinalyzer/core";
import type {
  LiveTrackerAdapter,
  LiveTrackerFixEvent,
  LiveTrackerGpsStatusEvent,
  LiveTrackerPermissions,
  LiveTrackerStartOptions,
  LiveTrackerStatus,
} from "@skinalyzer/app";

const FIXES_KEY = "skinalyzer.live.fixes";
const META_KEY = "skinalyzer.live.meta";
const MAX_RECORD_ACCURACY_M = 50;

interface StoredMeta {
  active: boolean;
  paused: boolean;
  startedAt: number;
  pausedDurationMs: number;
  pauseStartedAt: number;
  activity: ActivityType;
  gear: string;
  units: UnitSystem;
}

interface Handlers {
  onFix?: (ev: LiveTrackerFixEvent) => void;
  onGpsStatus?: (ev: LiveTrackerGpsStatusEvent) => void;
  onStateChange?: (status: LiveTrackerStatus) => void;
}

function readFixes(): Fix[] {
  try {
    const raw = localStorage.getItem(FIXES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFixes(fixes: Fix[]): void {
  try {
    localStorage.setItem(FIXES_KEY, JSON.stringify(fixes));
  } catch {
    // Ignore storage quota issues in web fallback
  }
}

function readMeta(): StoredMeta | null {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredMeta;
  } catch {
    return null;
  }
}

function writeMeta(meta: StoredMeta | null): void {
  try {
    if (!meta) localStorage.removeItem(META_KEY);
    else localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore
  }
}

export function createWebLiveTracker(): LiveTrackerAdapter {
  let watchId: number | null = null;
  let fixes: Fix[] = readFixes();
  let meta: StoredMeta = readMeta() ?? {
    active: false,
    paused: false,
    startedAt: 0,
    pausedDurationMs: 0,
    pauseStartedAt: 0,
    activity: "ski",
    gear: "",
    units: "imperial",
  };
  let lastAccuracy: number | undefined;
  const listeners = new Set<Handlers>();

  function getEffectivePausedMs(): number {
    if (meta.paused && meta.pauseStartedAt > 0) {
      return meta.pausedDurationMs + Math.max(0, Date.now() - meta.pauseStartedAt);
    }
    return meta.pausedDurationMs;
  }

  function buildStatus(): LiveTrackerStatus {
    return {
      active: meta.active && watchId !== null,
      paused: meta.paused,
      startedAt: meta.startedAt,
      pausedDurationMs: getEffectivePausedMs(),
      activity: meta.activity,
      gear: meta.gear,
      units: meta.units,
      fixCount: fixes.length,
      barometerActive: false,
      providerEnabled: typeof navigator !== "undefined" && "geolocation" in navigator,
      hasUnfinishedTrack: (meta.active && watchId !== null) || fixes.length > 0,
      lastAccuracy,
      lastFix: fixes.length > 0 ? fixes[fixes.length - 1] : undefined,
    };
  }

  function emitState(): void {
    const s = buildStatus();
    for (const h of listeners) h.onStateChange?.(s);
  }

  function startWatch(): void {
    if (watchId !== null || typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const c = pos.coords;
        const acc = Number.isFinite(c.accuracy) ? c.accuracy : 999;
        lastAccuracy = Math.round(acc * 10) / 10;
        const hasLock = acc <= MAX_RECORD_ACCURACY_M;
        for (const h of listeners) {
          h.onGpsStatus?.({ accuracyH: lastAccuracy, hasLock, providerEnabled: true });
        }
        if (!meta.active || meta.paused || !hasLock) return;

        const prevAlt = fixes.length > 0 ? fixes[fixes.length - 1].alt : 0;
        const fix: Fix = {
          time: pos.timestamp || Date.now(),
          lat: c.latitude,
          lon: c.longitude,
          alt: c.altitude != null && Number.isFinite(c.altitude) ? Math.round(c.altitude * 100) / 100 : prevAlt,
          speed: c.speed != null && Number.isFinite(c.speed) && c.speed >= 0
            ? Math.round(c.speed * 1000) / 1000
            : undefined,
          course: c.heading != null && Number.isFinite(c.heading) && c.heading >= 0
            ? Math.round(c.heading * 10) / 10
            : undefined,
          accuracyH: lastAccuracy,
        };
        fixes.push(fix);
        writeFixes(fixes);
        for (const h of listeners) {
          h.onFix?.({ fix, fixCount: fixes.length, barometerActive: false });
        }
      },
      () => {
        for (const h of listeners) {
          h.onGpsStatus?.({ accuracyH: lastAccuracy ?? 999, hasLock: false, providerEnabled: false });
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 },
    );
  }

  function stopWatch(): void {
    if (watchId !== null && typeof navigator !== "undefined" && "geolocation" in navigator) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
  }

  return {
    isBackgroundCapable: false,

    async checkPermissions(): Promise<LiveTrackerPermissions> {
      if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
        return { location: "denied", notifications: "granted" };
      }
      if ("permissions" in navigator && navigator.permissions?.query) {
        try {
          const st = await navigator.permissions.query({ name: "geolocation" });
          return { location: st.state, notifications: "granted" };
        } catch {
          // Fall through
        }
      }
      return { location: "prompt", notifications: "granted" };
    },

    async requestPermissions(): Promise<LiveTrackerPermissions> {
      if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
        return { location: "denied", notifications: "granted" };
      }
      return new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          () => resolve({ location: "granted", notifications: "granted" }),
          (err) => resolve({
            location: err.code === err.PERMISSION_DENIED ? "denied" : "granted",
            notifications: "granted",
          }),
          { enableHighAccuracy: true, timeout: 8000 },
        );
      });
    },

    async start(opts: LiveTrackerStartOptions): Promise<LiveTrackerStatus> {
      if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
        throw new Error("Geolocation is not supported in this browser.");
      }
      if (!meta.active && fixes.length === 0) {
        meta = {
          active: true,
          paused: false,
          startedAt: Date.now(),
          pausedDurationMs: 0,
          pauseStartedAt: 0,
          activity: opts.activity,
          gear: opts.gear ?? "",
          units: opts.units,
        };
      } else {
        meta = {
          ...meta,
          active: true,
          paused: false,
          pauseStartedAt: 0,
          startedAt: meta.startedAt || Date.now(),
          activity: opts.activity,
          gear: opts.gear ?? meta.gear,
          units: opts.units,
        };
      }
      writeMeta(meta);
      startWatch();
      emitState();
      return buildStatus();
    },

    async pause(): Promise<LiveTrackerStatus> {
      if (meta.active && !meta.paused) {
        meta.paused = true;
        meta.pauseStartedAt = Date.now();
        writeMeta(meta);
        emitState();
      }
      return buildStatus();
    },

    async resume(): Promise<LiveTrackerStatus> {
      if (meta.active && meta.paused) {
        if (meta.pauseStartedAt > 0) {
          meta.pausedDurationMs += Math.max(0, Date.now() - meta.pauseStartedAt);
          meta.pauseStartedAt = 0;
        }
        meta.paused = false;
        writeMeta(meta);
        startWatch();
        emitState();
      }
      return buildStatus();
    },

    async stop(): Promise<LiveTrackerStatus> {
      if (meta.paused && meta.pauseStartedAt > 0) {
        meta.pausedDurationMs += Math.max(0, Date.now() - meta.pauseStartedAt);
        meta.pauseStartedAt = 0;
      }
      meta.active = false;
      meta.paused = false;
      stopWatch();
      writeMeta(meta);
      emitState();
      return buildStatus();
    },

    async getStatus(): Promise<LiveTrackerStatus> {
      return buildStatus();
    },

    async getFixes(sinceIndex = 0): Promise<{ fixes: Fix[]; totalCount: number }> {
      return {
        fixes: fixes.slice(Math.max(0, sinceIndex)),
        totalCount: fixes.length,
      };
    },

    async clearSession(): Promise<void> {
      stopWatch();
      fixes = [];
      meta = {
        active: false,
        paused: false,
        startedAt: 0,
        pausedDurationMs: 0,
        pauseStartedAt: 0,
        activity: "ski",
        gear: "",
        units: "imperial",
      };
      writeFixes([]);
      writeMeta(null);
      emitState();
    },

    subscribe(handlers: Handlers): () => void {
      listeners.add(handlers);
      return () => {
        listeners.delete(handlers);
      };
    },
  };
}
