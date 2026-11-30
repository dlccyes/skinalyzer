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
  const cumDist = new Array<number>(n);
  const rawSpeed = new Array<number>(n);
  const brg = new Array<number>(n);

  const t0 = fixes[0].time;
  t[0] = 0;
  dt[0] = 0;
  smoothAlt[0] = fixes[0].alt;
  cumDist[0] = 0;
  rawSpeed[0] = fixes[0].speed != null ? Math.min(fixes[0].speed, MAX_PLAUSIBLE_SPEED_MS) : 0;

  // Build timing, distance, raw speed, and despiked altitude
  for (let i = 1; i < n; i++) {
    t[i] = (fixes[i].time - t0) / 1000;
    const deltaT = (fixes[i].time - fixes[i - 1].time) / 1000;
    dt[i] = Math.max(deltaT, 0.001);

    const d = haversine(fixes[i - 1].lat, fixes[i - 1].lon, fixes[i].lat, fixes[i].lon);
    if (deltaT > DIST_GAP_SEC) {
      cumDist[i] = cumDist[i - 1];
      rawSpeed[i] = 0;
    } else {
      cumDist[i] = cumDist[i - 1] + d;
      const calcSpeed = d / dt[i];
      const devSpeed = fixes[i].speed;
      // Prefer device speed when available (Slopes provides Doppler GPS speed)
      const chosen = devSpeed != null && Number.isFinite(devSpeed) ? devSpeed : calcSpeed;
      rawSpeed[i] = Math.min(Math.max(chosen, 0), MAX_PLAUSIBLE_SPEED_MS);
    }

    // Despike impossible vertical jumps (e.g. sudden datum shift or 1-fix alt spike)
    const rawDAlt = fixes[i].alt - fixes[i - 1].alt;
    const altStepRate = Math.abs(rawDAlt) / Math.max(dt[i], 1);
    if (deltaT <= GAP_BREAK_SEC && altStepRate > MAX_PLAUSIBLE_VERT_RATE) {
      // Carry previous altitude forward when a sudden vertical step occurs
      smoothAlt[i] = smoothAlt[i - 1];
    } else {
      smoothAlt[i] = smoothAlt[i - 1] + (fixes[i].alt - fixes[i - 1].alt);
    }
  }

  // Re-anchor smoothAlt median to raw alt median if there was no huge datum shift,
  // or keep relative elevation shifts clean while staying grounded near start alt.
  for (let i = 0; i < n - 1; i++) {
    brg[i] = bearing(fixes[i].lat, fixes[i].lon, fixes[i + 1].lat, fixes[i + 1].lon);
  }
  brg[n - 1] = brg[n - 2] ?? 0;

  // Gap-aware moving average for speed (±2 s)
  const speed = new Array<number>(n);
  {
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < n; i++) {
      while (lo < i && t[i] - t[lo] > 2) lo++;
      if (hi < i) hi = i;
      while (hi + 1 < n && t[hi + 1] - t[i] <= 2) hi++;

      let a = i;
      while (a > lo && dt[a] <= GAP_BREAK_SEC) a--;
      let b = i;
      while (b < hi && dt[b + 1] <= GAP_BREAK_SEC) b++;

      let sum = 0;
      for (let j = a; j <= b; j++) sum += rawSpeed[j];
      speed[i] = sum / (b - a + 1);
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

  // Instantaneous downhill slope angle in degrees (+ = downhill)
  const slopeDeg = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const hs = speed[i];
    if (hs < 1.2) {
      slopeDeg[i] = 0;
    } else {
      const deg = Math.atan2(-verticalSpeed[i], hs) * RAD_TO_DEG;
      slopeDeg[i] = Math.max(-60, Math.min(60, deg));
    }
  }

  return { t, dt, smoothAlt, cumDist, speed, verticalSpeed, slopeDeg, bearing: brg };
}
