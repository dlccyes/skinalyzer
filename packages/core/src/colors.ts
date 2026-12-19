import type { Phase, SkiSession } from "./types";

export const PHASE_COLORS = {
  run: "#38bdf8",
  lift: "#f59e0b",
  hike: "#34d399",
  stop: "#94a3b8",
  idle: "#64748b",
} as const;

/** Deterministic colour palette for resort donuts (assigned by sorted resort name index). */
export const RESORT_PALETTE = [
  "#38bdf8", "#818cf8", "#34d399", "#fb923c",
  "#f472b6", "#facc15", "#22d3ee", "#a78bfa",
  "#4ade80", "#f87171", "#e879f9", "#60a5fa",
] as const;

export const RESORT_OTHER_COLOR = "#6b7488";

// Speed colour stops in m/s (0, 15, 30, 45, 60, 75+ km/h)
const SPEED_STOPS: { max: number; color: string }[] = [
  { max: 1.5, color: "#64748b" },  // stopped / walking (<5 km/h)
  { max: 5.5, color: "#38bdf8" },  // slow / lift (5-20 km/h)
  { max: 9.7, color: "#22c55e" },  // cruising (20-35 km/h)
  { max: 13.9, color: "#facc15" }, // brisk (35-50 km/h)
  { max: 18.1, color: "#f97316" }, // fast (50-65 km/h)
  { max: Infinity, color: "#ef4444" }, // charging (>65 km/h)
];

export function speedColor(ms: number): string {
  for (const stop of SPEED_STOPS) if (ms <= stop.max) return stop.color;
  return SPEED_STOPS[SPEED_STOPS.length - 1].color;
}

export const SPEED_LEGEND_METRIC = [
  { label: "<5", color: "#64748b" },
  { label: "5–20", color: "#38bdf8" },
  { label: "20–35", color: "#22c55e" },
  { label: "35–50", color: "#facc15" },
  { label: "50–65", color: "#f97316" },
  { label: ">65", color: "#ef4444" },
];

export const SPEED_LEGEND_IMPERIAL = [
  { label: "<3", color: "#64748b" },
  { label: "3–12", color: "#38bdf8" },
  { label: "12–22", color: "#22c55e" },
  { label: "22–31", color: "#facc15" },
  { label: "31–40", color: "#f97316" },
  { label: ">40", color: "#ef4444" },
];

// Downhill angles in degrees, matching the pitch trace in run details.
export const PITCH_LEGEND = [
  { below: 5, label: "<5°", color: "#94a3b8" },
  { below: 10, label: "5–10°", color: "#38bdf8" },
  { below: 20, label: "10–20°", color: "#22c55e" },
  { below: 30, label: "20–30°", color: "#facc15" },
  { below: 40, label: "30–40°", color: "#f97316" },
  { below: Infinity, label: "40°+", color: "#ef4444" },
] as const;

export function pitchColor(degrees: number): string {
  for (const band of PITCH_LEGEND) if (degrees < band.below) return band.color;
  return PHASE_COLORS.idle;
}

export const MAP_LIFT_COLOR = "#a855f7";

export interface ColoredSegment {
  color: string;
  phase: "run" | "lift" | "hike" | "idle";
  positions: [number, number][];
}

/** Build contiguous polyline segments coloured by speed, pitch or phase, breaking across recording gaps (>60s). */
export function buildTrackSegments(
  session: SkiSession,
  mode: "speed" | "pitch" | "phase",
  range?: Pick<Phase, "startIdx" | "endIdx">,
): ColoredSegment[] {
  const { fixes, derived, fixPhase } = session;
  const segments: ColoredSegment[] = [];
  let current: ColoredSegment | null = null;
  let currentColor = "";
  let currentPhase: "run" | "lift" | "hike" | "idle" = "idle";

  const last = range?.endIdx ?? fixes.length - 1;
  for (let i = range?.startIdx ?? 0; i <= last; i++) {
    const gap = i > 0 && derived.dt[i] > 60;
    const phase = fixPhase[i];
    let color: string;
    if (mode === "phase") color = PHASE_COLORS[phase];
    else if (phase === "lift") color = MAP_LIFT_COLOR;
    else if (phase === "hike") color = PHASE_COLORS.hike;
    else if (mode === "pitch") color = phase === "run" ? pitchColor(derived.slopeDeg[i]) : PHASE_COLORS.idle;
    else color = speedColor(derived.speed[i]);
    const pos: [number, number] = [fixes[i].lat, fixes[i].lon];

    if (gap) {
      current = { color, phase, positions: [pos] };
      segments.push(current);
      currentColor = color;
      currentPhase = phase;
    } else if (color !== currentColor || phase !== currentPhase || !current) {
      if (current) current.positions.push(pos);
      current = { color, phase, positions: [pos] };
      segments.push(current);
      currentColor = color;
      currentPhase = phase;
    } else {
      current.positions.push(pos);
    }
  }
  return segments;
}
