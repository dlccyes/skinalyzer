# ⛷️ Skinalyzer

A **pure-frontend** ski and snowboard GPX track analyzer, personal logbook,
multi-day heatmap, and Capacitor Android app, modeled after
[Paranalyzer](https://github.com/dlccyes/paranalyzer) and
[ski-heatmap](https://github.com/dlccyes/ski-heatmap). Drop in your per-day (or
multi-day) `.gpx` exports from **Slopes** or **Ski Tracks** and inspect runs,
lifts, speeds, pitch angles, elevation profiles, and combined resort heatmaps
right in your browser or Android phone.

## Features

- **Slopes & Ski Tracks GPX support**: parses single-day files (including
  `gpxtpx:speed`, `course`, and explicit timezones) as well as multi-track
  season exports (split into individual ski days), with automatic resort
  matching and ski / snowboard / backcountry tagging.
- **Automatic run, lift & break detection**: segments each day into downhill
  **Runs** (vertical drop, distance, moving time, avg/max speed, avg/max pitch,
  aspect), uphill **Lifts** (vertical gain, duration, climb speed), and notable
  **Stops & Breaks**, with highway-driving rejection and tunable thresholds in
  Settings.
- **Interactive ski map**: Leaflet map with **OpenTopoMap**, **OpenStreetMap**,
  and **Esri Satellite** base layers plus an **OpenSnowMap ski runs overlay**
  toggle, and **Speed / Runs & Lifts / Heatmap** display modes.
- **Zoomable elevation profile**: responsive SVG profile with wheel and pinch
  zoom, draggable scope minimap, phase strip, hover readout, and click-to-select.
- **Multi-day ski heatmap** (`/heatmap`): overlay filtered ski days on one
  heatmap with **Downhill only** (detected runs), **Opacity** and **Intensity**
  sliders, **Topo / Street / Satellite / White** base layers, **OpenSnowMap**
  pistes overlay, and per-day toggles.
- **Logbook, backups & Android app**: sortable table with sticky totals footer,
  drag-to-reorder columns, multi-rule filters, cross-filtering Time & Resort
  donut charts, manual ski day logging, local JSON backup/restore, **Google
  Drive** (`appDataFolder`) backup/restore, and a **Capacitor Android APK**
  built automatically in GitHub Actions.

## Getting started

```bash
npm install
npm run dev          # http://localhost:5173
npm run typecheck    # TypeScript check across all workspaces
npm test             # Run core GPX parser & ski analysis checks
npm run build:web    # Static bundle in apps/web/dist/
npm run build:mobile # Capacitor mobile bundle in apps/mobile/dist/
```

## Google Drive OAuth

Google Drive backup uses the app-private Drive `appDataFolder` scope:

- **Android** client for package `net.approximator.skinalyzer` + signing-key SHA-1
  (configure `androidClientId` in `apps/mobile/capacitor.config.ts`).
- **Web application** client for `https://skinalyzer.approximator.net` and local
  dev origins (pass as `VITE_GOOGLE_CLIENT_ID`).

## Deployment

- **`test.yml`**: runs on every push / PR to `main` (install, typecheck, core
  tests, web build).
- **`gh-deploy.yml`**: runs after `Test` succeeds on `main` and publishes
  `apps/web/dist` to `gh-pages` with `CNAME` **`skinalyzer.approximator.net`**.
- **`android.yml`**: runs on `main` (or manual dispatch), syncs Capacitor,
  builds `app-debug.apk`, and updates the rolling `android-latest` GitHub
  Release.

One-time setup for custom domain:

1. **GitHub Settings -> Pages -> Source**: Deploy from branch `gh-pages` / `root`.
2. **DNS (`approximator.net`)**: add CNAME `skinalyzer` -> `dlccyes.github.io`.
3. Enable **Enforce HTTPS** once the certificate is provisioned.
