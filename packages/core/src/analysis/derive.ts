import type { Derived, Fix } from "../types";
import { bearing, haversine } from "./geo";

const RAD_TO_DEG = 180 / Math.PI;
const GAP_BREAK_SEC = 30;
const DIST_GAP_SEC = 60;
const MAX_PLAUSIBLE_SPEED_MS = 55; // ~198 km/h
const ALT_MEDIAN_HALF_SEC = 3; // ±3 s symmetric median removes 1-2 s GPS/baro spikes with zero drift
const ALT_AVG_HALF_SEC = 1; // ±1 s light polish after median
const VERT_SPEED_PHASE_HALF_SEC = 4; // ±4 s regression keeps run/lift/hike phase detection steady
const VERT_SPEED_3D_HALF_SEC = 2; // ±2 s regression tracks brief steep bursts into flat runouts for 3D speed

function computeVerticalSpeedSlope(
  t: number[],
  dt: number[],
  smoothAlt: number[],
  halfSec: number,
): number[] {
  const n = t.length;
  const out = new Array<number>(n);
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < n; i++) {
    while (lo < i && t[i] - t[lo] > halfSec) lo++;
    if (hi < i) hi = i;
    while (hi + 1 < n && t[hi + 1] - t[i] <= halfSec) hi++;

    let a = i;
    while (a > lo && dt[a] <= GAP_BREAK_SEC) a--;
    let b = i;
    while (b < hi && dt[b + 1] <= GAP_BREAK_SEC) b++;

    // For sparse tracks (e.g. Slopes sampling slow lifts every 6-10 s), the window
    // contains only 1 point; expand to immediate contiguous neighbor(s) so slope isn't zeroed.
    if (b - a + 1 < 2) {
      if (a > 0 && dt[a] <= GAP_BREAK_SEC) a--;
      if (b + 1 < n && dt[b + 1] <= GAP_BREAK_SEC) b++;
    }

    const count = b - a + 1;
    if (count < 2) {
      out[i] = 0;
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
    out[i] = Math.abs(denom) > 1e-9 ? (count * sxy - sx * sy) / denom : 0;
  }
  return out;
}

export interface DeriveOptions {
  /**
   * Set true when the GPX `<speed>` tag already reports 3D slope speed
   * (e.g. Slopes exports) instead of 2D horizontal GPS Doppler speed,
   * so we don't apply `hypot(speed, verticalSpeed)` a second time.
   */
  speedIs3D?: boolean;
}

export function computeDerived(fixes: Fix[], opts?: DeriveOptions): Derived {
  const speedIs3D = Boolean(opts?.speedIs3D);
  const n = fixes.length;
  const t = new Array<number>(n);
  const dt = new Array<number>(n);
  const medAlt = new Array<number>(n);
  const smoothAlt = new Array<number>(n);
  const stepDist2D = new Array<number>(n);
  const rawHorizSpeed = new Array<number>(n);
  const usedDevSpeed = new Uint8Array(n);
  const brg = new Array<number>(n);

  const t0 = fixes[0].time;
  t[0] = 0;
  dt[0] = 0;
  stepDist2D[0] = 0;
  if (fixes[0].speed != null && Number.isFinite(fixes[0].speed)) {
    rawHorizSpeed[0] = Math.min(Math.max(fixes[0].speed, 0), MAX_PLAUSIBLE_SPEED_MS);
    usedDevSpeed[0] = 1;
  } else {
    rawHorizSpeed[0] = 0;
  }

  // Build timing, 2D step distance, and raw speed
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
      if (useDev) usedDevSpeed[i] = 1;
      const chosen = useDev ? devSpeed : calcSpeed;
      rawHorizSpeed[i] = Math.min(Math.max(chosen, 0), MAX_PLAUSIBLE_SPEED_MS);
    }
  }

  // Balanced symmetric ±3 s median despikes GPS/baro glitches without asymmetric ramp bias
  // when dt is irregular (e.g. 1 s -> 10 s), and always uses at least a 3-point median on
  // contiguous interior fixes so isolated 1-fix spikes on sparse tracks are also removed.
  {
    const win: number[] = [];
    for (let i = 0; i < n; i++) {
      let left = 0;
      while (i - left - 1 >= 0 && t[i] - t[i - left - 1] <= ALT_MEDIAN_HALF_SEC && dt[i - left] <= GAP_BREAK_SEC) {
        left++;
      }
      let right = 0;
      while (i + right + 1 < n && t[i + right + 1] - t[i] <= ALT_MEDIAN_HALF_SEC && dt[i + right + 1] <= GAP_BREAK_SEC) {
        right++;
      }
      const half = Math.min(left, right);
      if (half > 0) {
        win.length = 0;
        for (let j = i - half; j <= i + half; j++) win.push(fixes[j].alt);
        win.sort((x, y) => x - y);
        medAlt[i] = win[win.length >> 1];
      } else if (i > 0 && i + 1 < n && dt[i] <= GAP_BREAK_SEC && dt[i + 1] <= GAP_BREAK_SEC) {
        // Sparse point with no ±3 s symmetric neighbors: replace blatant single-fix spikes
        // (>12 m outside neighbors' altitude bracket) via time-weighted linear interpolation.
        const aPrev = fixes[i - 1].alt;
        const aCur = fixes[i].alt;
        const aNext = fixes[i + 1].alt;
        const loAlt = Math.min(aPrev, aNext);
        const hiAlt = Math.max(aPrev, aNext);
        if (aCur < loAlt - 12 || aCur > hiAlt + 12) {
          const span = t[i + 1] - t[i - 1];
          const frac = span > 1e-6 ? (t[i] - t[i - 1]) / span : 0.5;
          medAlt[i] = aPrev + (aNext - aPrev) * frac;
        } else {
          medAlt[i] = aCur;
        }
      } else {
        medAlt[i] = fixes[i].alt;
      }
    }
  }

  // Light balanced ±1 s average to smooth small residual quantization jitter
  {
    for (let i = 0; i < n; i++) {
      let left = 0;
      while (i - left - 1 >= 0 && t[i] - t[i - left - 1] <= ALT_AVG_HALF_SEC && dt[i - left] <= GAP_BREAK_SEC) {
        left++;
      }
      let right = 0;
      while (i + right + 1 < n && t[i + right + 1] - t[i] <= ALT_AVG_HALF_SEC && dt[i + right + 1] <= GAP_BREAK_SEC) {
        right++;
      }
      const half = Math.min(left, right);

      let sum = 0;
      for (let j = i - half; j <= i + half; j++) sum += medAlt[j];
      smoothAlt[i] = sum / (2 * half + 1);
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

  // Gap-aware linear regression slopes of smoothAlt:
  // - ±4 s for phase classification, pitch, and 3D distance (avoids noisy run/lift splits)
  // - ±2 s for 3D slope speed reconstruction (preserves short steep bursts before flat runouts)
  const verticalSpeed = computeVerticalSpeedSlope(t, dt, smoothAlt, VERT_SPEED_PHASE_HALF_SEC);
  const speedVerticalSpeed = computeVerticalSpeedSlope(t, dt, smoothAlt, VERT_SPEED_3D_HALF_SEC);

  // Smoothed 3D slope speed (sqrt(v_horiz^2 + v_vert^2)) and 3D slope cumulative distance
  const speed = new Array<number>(n);
  const cumDist = new Array<number>(n);
  const slopeDeg = new Array<number>(n);
  cumDist[0] = 0;

  for (let i = 0; i < n; i++) {
    const rawSpd = horizSpeed[i];
    const vs = verticalSpeed[i];
    let hs: number;
    if (speedIs3D && usedDevSpeed[i] === 1) {
      // Tag already carries 3D slope speed: use directly and recover 2D horizontal speed for pitch
      speed[i] = Math.min(rawSpd, MAX_PLAUSIBLE_SPEED_MS);
      hs = Math.sqrt(Math.max(0, rawSpd * rawSpd - vs * vs));
    } else {
      hs = rawSpd;
      const vsSpd = speedVerticalSpeed[i];
      // Ignore corrupt verticalSpeed spikes (e.g. a +1000 m GPS altitude re-lock jump where
      // |vs| > 25 m/s or steeper than 60 deg) so they never inflate 3D speed or distance.
      const vsPlausible = Math.abs(vsSpd) <= 25 && Math.abs(vsSpd) <= hs * 1.75 ? vsSpd : 0;
      speed[i] = hs >= 0.5 ? Math.min(Math.hypot(hs, vsPlausible), MAX_PLAUSIBLE_SPEED_MS) : hs;
    }

    if (i > 0) {
      const d2 = stepDist2D[i];
      if (d2 <= 0) {
        cumDist[i] = cumDist[i - 1];
      } else if (dt[i] <= GAP_BREAK_SEC && hs >= 0.5) {
        const vsPlausible = Math.abs(vs) <= 25 && Math.abs(vs) <= hs * 1.75 ? vs : 0;
        const dzSmooth = vsPlausible * dt[i];
        cumDist[i] = cumDist[i - 1] + Math.hypot(d2, dzSmooth);
      } else {
        cumDist[i] = cumDist[i - 1] + d2;
      }
    }

    if (hs < 1.2) {
      slopeDeg[i] = 0;
    } else {
      slopeDeg[i] = Math.atan2(-vs, hs) * RAD_TO_DEG;
    }
  }

  return { t, dt, smoothAlt, cumDist, speed, verticalSpeed, slopeDeg, bearing: brg };
}
