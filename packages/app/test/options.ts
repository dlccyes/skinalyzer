import assert from "node:assert/strict";
import { formatSnowList, formatWeatherList } from "@skinalyzer/core";
import { initPlatform, type Platform } from "../src/platform";
import { groupBreakdown, UNKNOWN_KEY } from "../src/data/breakdown";
import { applyFilters } from "../src/data/filter";
import { loadDb, saveDb } from "../src/data/db";
import { moveOption, optionActions, optionId, removalImpact } from "../src/data/options";

let stored = JSON.stringify({
  schemaVersion: 4,
  settings: {
    resorts: ["A", "B"], gears: ["Skis", "Board"], activities: ["ski", "snowboard"],
    weatherOptions: ["fog", "cold"], snowOptions: ["spring", "icy"],
    filters: [{ field: "weather", op: "equals", value: "foggy" }],
  },
  sessions: [
    { weather: ["fog", "cold"], snow: ["spring"], activity: "ski", totalVerticalDrop: 250 },
    { weather: ["fog"], weatherMeta: { source: "notes" }, activity: "ski", totalVerticalDrop: 500 },
  ],
});
initPlatform({
  storage: {
    readRaw: async () => stored,
    writeRaw: async (json: string) => { stored = json; },
  },
} as Platform);

const doc = await loadDb();
const { sessions, settings } = doc;
assert.deepEqual(settings.weatherOptions, ["foggy", "cold"]);
assert.deepEqual(settings.snowOptions, ["slush", "icy"]);
for (const [field, key] of [
  ["resort", "resorts"], ["gear", "gears"], ["activity", "activities"],
  ["snow", "snowOptions"], ["weather", "weatherOptions"],
] as const) {
  const items = settings[key]!;
  await moveOption(field, items, 1, -1);
  await saveDb(doc);
  assert.deepEqual(JSON.parse(stored).settings[key], [...items].reverse());
}
await optionActions.gear.add("Boots");
assert.deepEqual(settings.gears, ["Board", "Skis", "Boots"]);
assert.match(removalImpact("activity", "ski", settings.activities!), /2 saved ski days to Snowboard/);
assert.match(removalImpact("weather", "foggy", settings.weatherOptions!), /2 saved ski days/);

for (const text of ["🌁 Foggy", "Foggy", "🌫️ Mist", "🌫️ Foggy", "fog"]) {
  const id = optionId("weather", text);
  await optionActions.weather.rename(sessions[1].weather![0], id);
  assert.equal(formatWeatherList(sessions[1].weather), text);
  assert.equal(settings.filters[0].value, id);
  assert.equal(applyFilters(sessions, settings.filters).length, 2);
}
const weather = groupBreakdown(sessions, "vertical", "weather");
assert.deepEqual(weather.map((row) => [row.label, row.value]), [["fog", 750], ["🥶 Cold", 250]]);
const snow = groupBreakdown(sessions, "days", "snow");
assert.deepEqual(snow.map((row) => [row.label, row.value]), [["☀️ Slush", 1], ["Unknown", 1]]);
await optionActions.weather.remove(sessions[1].weather![0]);
assert.deepEqual(settings.filters, []);
assert.deepEqual(sessions[0].weather, ["cold"]);
assert.equal(sessions[1].weather, undefined);
assert.equal(sessions[1].weatherMeta, undefined);
assert.equal(formatSnowList(sessions[0].snow), "☀️ Slush");
for (const id of settings.weatherOptions!) await optionActions.weather.remove(id);
assert.deepEqual(JSON.parse(stored).settings.weatherOptions, []);
console.log("Option order, emoji edits, deletion, filters and overlapping dashboard tags: PASS");

const missingSnow = { field: "snow", op: "isUnknown", value: "" } as const;
assert.equal(snow[1].key, UNKNOWN_KEY);
assert.deepEqual(applyFilters(sessions, [missingSnow]), [sessions[1]]);
assert.equal(applyFilters(sessions, [{ ...missingSnow, op: "equals" }]).length, 2);
const days = [
  ...Array.from({ length: 10 }, (_, i) => ({ ...sessions[0], gear: String(i) })),
  { ...sessions[1], gear: "Unknown", snow: [] },
  { ...sessions[1], gear: " " },
];
const gear = groupBreakdown(days, "days", "gear");
assert.equal(gear.find((entry) => entry.key === UNKNOWN_KEY)?.value, 1);
assert.equal(gear.find((entry) => entry.label === "Other")?.value, 3);
assert.equal(applyFilters(days, [missingSnow]).length, 2);
assert.deepEqual(applyFilters(days, [missingSnow, { ...missingSnow, field: "gear" }]), [days[11]]);
console.log("Unknown filters, blank values and Other totals: PASS");

const mixed = [
  { ...sessions[0], trackRef: "track-1", trackName: "Morning laps", fileName: "Tahoe.gpx" },
  { ...sessions[1], trackRef: "", manual: true },
];
assert.deepEqual(applyFilters(mixed, [{ field: "trackRef", op: "hasTrack", value: "" }]), [mixed[0]]);
assert.deepEqual(applyFilters(mixed, [{ field: "trackRef", op: "noTrack", value: "" }, missingSnow]), [mixed[1]]);
for (const value of ["tahoe", "LAPS"]) {
  assert.deepEqual(applyFilters(mixed, [{ field: "trackRef", op: "contains", value }]), [mixed[0]]);
}
assert.deepEqual(applyFilters(mixed, []), mixed);
console.log("GPS availability, track search and reset: PASS");
