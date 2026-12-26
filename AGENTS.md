# Skinalyzer

For all app work, including maintenance, read and apply the current shared [`build-app` skill](https://github.com/dlccyes/agens/blob/master/neocortex/skills/build-app/SKILL.md).

- Keep session summary fields, table column display options, and filters on the same field set: whenever adding or changing session fields/metrics, update `ALL_FIELDS`, `FIELD_TYPES`, and `FIELD_LABELS` in `packages/app/src/data/model.ts` alongside `SessionsTable`, `FilterBar` / `makeFilterFn`, and `ColumnConfigSheet` so every session field is selectable as a column and filter.
