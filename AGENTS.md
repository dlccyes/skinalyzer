# Skinalyzer

For all app work, including maintenance, read and apply the current shared [`build-app` skill](https://github.com/dlccyes/agens/blob/master/neocortex/skills/build-app/SKILL.md).

- Keep session summary fields, table column display options, and filters on the same field set: whenever adding or changing session fields/metrics, update `ALL_FIELDS`, `FIELD_TYPES`, and `FIELD_LABELS` in `packages/app/src/data/model.ts` alongside `SessionsTable`, `FilterBar` / `makeFilterFn`, and `ColumnConfigSheet` so every session field is selectable as a column and filter.
- Before assigning or backfilling weather/snow tags in `skinalyzer-data`, check the user's configured `settings.weatherOptions` and `settings.snowOptions` in `index.json` rather than assuming code defaults (e.g., `partly_cloudy` and `packed_pow` were removed by the user).
- For weather/snow backfills in Skinalyzer, derive conditions strictly from Derrick's `ndoli` vault notes (`weatherMeta: { source: "notes" }` only, leaving unmentioned days/fields blank) rather than Open-Meteo archive data unless explicitly requested.
