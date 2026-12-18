import type { Derived, Fix } from "../types";
import { bearing, haversine } from "./geo";

const RAD_TO_DEG = 180 / Math.PI;
const GAP_BREAK_SEC = 30;
const DIST_GAP_SEC = 60;
const MAX_PLAUSIBLE_SPEED_MS = 55; // ~198 km/h
const MAX_PLAUSIBLE_VERT_RATE = 30; // m/s (~108 km/h vertical; eliminates GPS/baro datum jumps)

export function computeDerived(fixes: Fix[]): Derived {
  const n = fixes.length;
  const t = new Array<number>(n);
  const dt = new Array<number>(n);
  const smoothAlt = new Array<number>(n);
  const stepDist2D = new Array<number>(n);
  const rawHorizSpeed = new Array<number>(n);
  const brg = new Array<number>(n);

  const t0 = fixes[0].time;
  t[0] = 0;
  dt[0] = 0;
  smoothAlt[0] = fixes[0].alt;
  stepDist2D[0] = 0;
  rawHorizSpeed[0] = fixes[0].speed != null ? Math.min(fixes[0].speed, MAX_PLAUSIBLE_SPEED_MS) : 0;

  // Build timing, 2D step distance, raw horizontal speed, and despiked altitude
  for (let i = 1; i < n; i++) {
    t[i] = (fixes[i].time - t0) / 1000;
    const deltaT = (fixes[i].time - fixes[i - 1].time) / 1000;
    dt[i] = Math.max(deltaT, 0.001);

    const d = haversine(fixes[i - 1].lat, fixes[i - 1].lon, fixes[i].lat, fixes[i].lon);
    if (deltaT > DIST_GAP_SEC) {
      stepDist2D[i] = 0;
      rawHorizSpeed[i] = 0;
    } else {
      stepDist2D[i] = d;
      const calcSpeed = d / dt[i];
      const devSpeed = fixes[i].speed;
      // Prefer device Doppler speed when available, but fall back to position-derived
      // speed when the device reports ~0 m/s while clearly moving (e.g. Android Fused/weak GPS).
      const useDev =
        devSpeed != null &&
        Number.isFinite(devSpeed) &&
        (devSpeed > 0.2 || calcSpeed < 1.2);
      const chosen = useDev ? devSpeed : calcSpeed;
      rawHorizSpeed[i] = Math.min(Math.max(chosen, 0), MAX_PLAUSIBLE_SPEED_MS);
    }

    // Despike impossible vertical jumps (e.g. sudden datum shift or 1-fix alt spike)
    const rawDAlt = fixes[i].alt - fixes[i - 1].alt;
    const altStepRate = Math.abs(rawDAlt) / Math.max(dt[i], 1);
    if (deltaT <= GAP_BREAK_SEC && altStepRate > MAX_PLAUSIBLE_VERT_RATE) {
      smoothAlt[i] = smoothAlt[i - 1];
    } else {
      smoothAlt[i] = smoothAlt[i - 1] + rawDAlt;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    brg[i] = bearing(fixes[i].lat, fixes[i].lon, fixes[i + 1].lat, fixes[i + 1].lon);
  }
  brg[n - 1] = brg[n - 2] ?? 0;

  // Single short (±1 s) gap-aware spike filter for horizontal speed
  const horizSpeed = new Array<number>(n);
  {
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < n; i++) {
      while (lo < i && t[i] - t[lo] > 1) lo++;
      if (hi < i) hi = i;
      while (hi + 1 < n && t[hi + 1] - t[i] <= 1) hi++;

      let a = i;
      while (a > lo && dt[a] <= GAP_BREAK_SEC) a--;
      let b = i;
      while (b < hi && dt[b + 1] <= GAP_BREAK_SEC) b++;

      let sum = 0;
      for (let j = a; j <= b; j++) sum += rawHorizSpeed[j];
      horizSpeed[i] = sum / (b - a + 1);
    }
  }

  // Gap-aware linear regression slope of smoothAlt over ±4 s for verticalSpeed
  const verticalSpeed = new Array<number>(n);
  {
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < n; i++) {
      while (lo < i && t[i] - t[lo] > 4) lo++;
      if (hi < i) hi = i;
      while (hi + 1 < n && t[hi + 1] - t[i] <= 4) hi++;

      let a = i;
      while (a > lo && dt[a] <= GAP_BREAK_SEC) a--;
      let b = i;
      while (b < hi && dt[b + 1] <= GAP_BREAK_SEC) b++;

      const count = b - a + 1;
      if (count < 2) {
        verticalSpeed[i] = 0;
        continue;
      }
      const tRef = t[a];
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let j = a; j <= b; j++) {
        const x = t[j] - tRef;
        const y = smoothAlt[j];
        sx += x;
        sy += y;
        sxx += x * x;
        sxy += x * y;
      }
      const denom = count * sxx - sx * sx;
      verticalSpeed[i] = Math.abs(denom) > 1e-9 ? (count * sxy - sx * sy) / denom : 0;
    }
  }

  // Smoothed 3D slope speed (sqrt(v_horiz^2 + v_vert^2)) and 3D slope cumulative distance
  const speed = new Array<number>(n);
  const cumDist = new Array<number>(n);
  const slopeDeg = new Array<number>(n);
  cumDist[0] = 0;

  for (let i = 0; i < n; i++) {
    const hs = horizSpeed[i];
    const vs = verticalSpeed[i];
    speed[i] = hs >= 0.5 ? Math.min(Math.hypot(hs, vs), MAX_PLAUSIBLE_SPEED_MS) : hs;

    if (i > 0) {
      const d2 = stepDist2D[i];
      if (d2 <= 0) {
        cumDist[i] = cumDist[i - 1];
      } else if (dt[i] <= GAP_BREAK_SEC && hs >= 0.5) {
        const dzSmooth = vs * dt[i];
        cumDist[i] = cumDist[i - 1] + Math.hypot(d2, dzSmooth);
      } else {
        cumDist[i] = cumDist[i - 1] + d2;
      }
    }

    if (hs < 1.2) {
      slopeDeg[i] = 0;
    } else {
      const deg = Math.atan2(-vs, hs) * RAD_TO_DEG;
      slopeDeg[i] = Math.max(-60, Math.min(60, deg));
    }
  }

  return { t, dt, smoothAlt, cumDist, speed, verticalSpeed, slopeDeg, bearing: brg };
}
