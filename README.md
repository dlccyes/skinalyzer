# ⛷️ Skinalyzer

A **pure-frontend** ski and snowboard GPX track analyzer, personal logbook, and
multi-day heatmap — inspired by [Paranalyzer](https://github.com/dlccyes/paranalyzer)
and [ski-heatmap](https://github.com/dlccyes/ski-heatmap). Drop in your per-day
(or multi-day) `.gpx` exports from **Slopes** or **Ski Tracks** and inspect
runs, lifts, speeds, pitch angles, elevation profiles, and combined resort
heatmaps right in your browser. No backend, no upload — everything stays in
IndexedDB on your device.

## Features

- **Slopes & Ski Tracks GPX support** — parses single-day files (including
  `gpxtpx:speed` / `course` extensions and explicit timezones) as well as
  multi-track season exports (automatically split into individual ski days),
  with automatic resort matching and ski/snowboard/backcountry tagging.
- **Automatic run, lift & break detection** — segments each day into downhill
  **Runs** (vertical drop, distance, moving time, avg/max speed, avg/max pitch,
  aspect), uphill **Lifts** (vertical gain, duration, climb speed), and notable
  **Stops & Breaks**, with configurable thresholds in Settings.
- **Interactive ski map** — Leaflet map with **OpenTopoMap**, **OpenStreetMap**,
  and **Esri Satellite** base layers plus an **OpenSnowMap ski pistes overlay**
  toggle. Switch between **Speed**, **Runs / Lifts**, and **Heatmap** views,
  with click-to-zoom from any run/lift row and live crosshair sync.
- **Zoomable elevation profile** — interactive SVG profile with wheel & pinch
  zoom, draggable Premiere-style scope minimap, phase strip, hover readout, and
  click-to-select.
- **Multi-day ski heatmap** (`/heatmap`) — overlay all filtered ski days on one
  heatmap with **Downhill only** (detected ski runs), **Opacity** and
  **Intensity** controls, **Topo / Street / Satellite / White** base layers,
  **OpenSnowMap** ski runs overlay, and per-day checkboxes.
- **Logbook & cross-filtering dashboard** — sortable table with sticky totals
  footer, drag-to-reorder column visibility, multi-rule filter bar, interactive
  **Time breakdown** and **Resort breakdown** donut charts (Vertical / Days /
  Distance / Time), manual ski day logging, and JSON backup export/import.
- **Imperial ⇄ Metric** toggle (`ft / mi / mph` ⇄ `m / km / km/h`).

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173
npm run typecheck  # TypeScript check across all workspaces
npm test           # Run core GPX parser & ski analysis checks
npm run build:web  # Static bundle in apps/web/dist/
```

## Workspace layout

| Package | Responsibility |
|---------|----------------|
| `packages/core` | Pure-TS GPX parser (Slopes, Ski Tracks, multi-track), resort detector, ski run/lift/stop analysis, stats, unit formatters, color scales |
| `packages/ui` | Shared React components: `SummaryPanel`, `SkiMap`, `ElevationProfile`, `RunsTable`, `LiftsTable`, `StopsTable`, `MultiDayHeatmap`, donut charts |
| `packages/app` | Logbook shell: `SessionsListScreen`, `SessionDetailScreen`, `HeatmapScreen`, `ManualSessionScreen`, `SettingsScreen`, IndexedDB data layer |
| `apps/web` | Vite web entrypoint, IndexedDB storage adapters, sample GPX track |
