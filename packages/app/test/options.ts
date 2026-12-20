import assert from "node:assert/strict";
import { formatSnowList, formatWeatherList } from "@skinalyzer/core";
import { initPlatform, type Platform } from "../src/platform";
import { groupBreakdown, UNKNOWN_KEY } from "../src/data/breakdown";
import { applyFilters, withRecords } from "../src/data/filter";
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

const track = (startTime: number, maxSpeed: number, maxPitchDeg: number) =>
  ({ ...sessions[0], id: String(startTime), startTime, maxSpeed, maxPitchDeg });
const jan1 = track(1, 52, 12);
const jan2 = track(2, 53, 14);
const older = { ...track(0, 50, 13), resort: "Another resort" };
const log = [track(4, 40, 15), track(3, 53, 14), jan2, jan1, older];
const rows = withRecords(log);
assert.deepEqual(rows.map(r => r.record), ["pitch", "", "speed, pitch", "speed", "speed, pitch"]);
assert.deepEqual(rows.map(r => r.id), ["4", "3", "2", "1", "0"]);
assert.ok(log.every(r => !("record" in r)));
assert.deepEqual(applyFilters(rows, [{ field: "record", op: "contains", value: "Pitch" }]).map(r => r.id),
  ["4", "2", "0"]);
assert.equal(withRecords([jan1, jan2])[0].record, "speed, pitch");
assert.equal(withRecords([jan1, jan2, older])[0].record, "speed");
assert.equal(withRecords([jan1, { ...older, maxSpeed: 55 }])[0].record, "");
assert.deepEqual(withRecords([{ ...older, isDemo: true }, track(1, 0, 0), track(2, 20, 0)])
  .map(r => r.record), ["", "", "speed"]);
console.log("Personal records use prior sessions across resorts, independent of import order and filters: PASS");
const terrainDay = (day: number, totalDuration: number, skiDistance: number, black: number, db: number) => ({
  ...track(day, 0, 0), totalDuration, skiDistance,
  trailAnalysis: {
    runs: {}, lifts: {}, topTrails: [], topLifts: [],
    totalMatchedTimeSec: black + db, totalSkiMovingTimeSec: black + db,
    difficultyBreakdown: (["advanced", "expert"] as const).map((difficulty, i) => ({
      difficulty, timeSec: i ? db : black, fraction: 0, verticalDropM: 0, distanceM: 0,
    })).filter(d => d.timeSec > 0),
  },
});
const terrain = [
  terrainDay(1, 1000, 2000, 100, 100),
  terrainDay(2, 900, 2500, 300, 0),
  terrainDay(3, 1200, 1800, 0, 200),
  terrainDay(4, 1200, 2500, 100, 200),
  { ...track(5, 0, 0), totalDuration: 1300, skiDistance: 0 },
];
assert.deepEqual(withRecords(terrain).map(r => r.record),
  ["time, dist, black/DB time, DB time", "dist, black/DB time", "time, DB time", "", "time"]);
console.log("Session time, ski distance, combined black and double black records advance independently: PASS");
console.log("GPS availability, track search and reset: PASS");
