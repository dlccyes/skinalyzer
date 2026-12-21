import assert from "node:assert/strict";
import { initPlatform, type Platform } from "../src/platform";
import { addSnowOption, loadDb, saveSettings, updateSession } from "../src/data/db";
import { backupToGitHub, pullFromGitHub } from "../src/data/github";
import { moveOption } from "../src/data/options";

const base = {
  format: "skinalyzer-github-backup",
  settings: { snowOptions: ["packed_pow", "icy", "slush"], weatherOptions: ["sun", "wind"] },
  sessions: [{ id: "one", manual: true, snow: ["packed_pow"], note: "Original" }],
  tracks: {},
};
const oldColumns = ["resort", "note", "startTime"].map(id => ({ id, visible: true }));
let stored = JSON.stringify({ ...base, settings: { ...base.settings, columns: oldColumns }, schemaVersion: 4 });
initPlatform({
  storage: {
    readRaw: async () => stored,
    writeRaw: async raw => { stored = raw; },
    updateRaw: async update => { stored = update(stored); },
  },
  secrets: { get: async () => "mock" },
} as Platform);

const doc = await loadDb();
assert.deepEqual(doc.settings.columns.slice(0, 4), [
  oldColumns[0], { id: "record", visible: true }, oldColumns[1], oldColumns[2],
]);
await saveSettings({ columns: doc.settings.columns.map(c => c.id === "record" ? { ...c, visible: false } : c) });
assert.deepEqual(doc.settings.columns.filter(c => c.id === "record"), [{ id: "record", visible: false }]);
console.log("Existing column order gains Record before Note and respects hiding it: PASS");
const staleOptions = [...doc.settings.snowOptions!];
const tab = JSON.parse(stored);
tab.settings.snowOptions = ["icy", "slush"];
delete tab.sessions[0].snow;
stored = JSON.stringify(tab);
await saveSettings({ columns: [{ id: "snow", visible: true }] });
assert.deepEqual(doc.settings.snowOptions, ["icy", "slush"]);
assert.equal(doc.sessions[0].snow, undefined);
await saveSettings({ units: "metric", snowOptions: staleOptions });
assert.deepEqual(doc.settings.snowOptions, ["icy", "slush"]);
await moveOption("snow", staleOptions, 2, -1);
assert.deepEqual(JSON.parse(stored).settings.snowOptions, ["slush", "icy"]);
console.log("A stale tab cannot undo a tag deletion with a column change or reorder: PASS");

// Simulate a second device with unsynced edits, then a branch move during upload.
doc.settings.github = { connected: true, repo: "test/ski", branch: "main", lastSyncedSha: "base" };
doc.settings.snowOptions = ["packed_pow", "slush", "icy", "custom"];
doc.sessions[0].snow = ["packed_pow"];
await updateSession("one", { note: "Edited here" });
const remote = {
  ...base,
  settings: { ...base.settings, snowOptions: ["icy", "slush"] },
  sessions: [{ id: "one", manual: true, note: "Original" }, { id: "two", manual: true }],
};
let head = "remote";
let uploaded;
let race = false;
globalThis.fetch = async (url, init) => {
  const path = String(url).split("/repos/test/ski/")[1];
  const method = init?.method ?? "GET";
  if (method === "GET") {
    if (path === "git/ref/heads/main") return Response.json({ object: { sha: head } });
    if (path === "git/commits/" + head) return Response.json({ tree: { sha: "tree" } });
    if (path === "git/trees/tree?recursive=1") {
      return Response.json({ tree: [{ type: "blob", path: "index.json", sha: "index" }] });
    }
    if (path === "contents/index.json?ref=base") return Response.json(base);
    if (path === "contents/index.json?ref=saved") return Response.json(uploaded);
    if (path === "git/blobs/index") return Response.json(remote);
  }
  if (method === "POST" && path === "git/blobs") {
    uploaded = JSON.parse(JSON.parse(String(init?.body)).content);
    return Response.json({ sha: "blob" });
  }
  if (method === "POST" && path === "git/trees") return Response.json({ sha: "tree" });
  if (method === "POST" && path === "git/commits") return Response.json({ sha: "saved" });
  if (method === "PATCH" && path === "git/refs/heads/main") {
    if (race) {
      race = false;
      head = "newer";
      Object.assign(remote, structuredClone(uploaded));
      remote.settings.snowOptions = ["slush", "custom"];
      return Response.json({}, { status: 422 });
    }
    head = "saved";
    return Response.json({});
  }
  throw new Error(method + " " + path);
};
await pullFromGitHub();
assert.deepEqual(uploaded.settings.snowOptions, ["slush", "icy", "custom"]);
assert.equal(uploaded.sessions[0].snow, undefined);
assert.equal(uploaded.sessions[0].note, "Edited here");
assert.equal(uploaded.sessions[1].id, "two");
assert.equal(uploaded.settings.github, undefined);
race = true;
await backupToGitHub();
assert.deepEqual(uploaded.settings.snowOptions, ["slush", "custom"]);
assert.deepEqual(doc.settings.snowOptions, ["slush", "custom"]);
console.log("Pending sync and concurrent upload preserve remote deletions and local edits: PASS");

// Simulate Android writeRaw-only storage where an earlier save resolves slower than a later edit.
let writeCount = 0;
initPlatform({
  storage: {
    readRaw: async () => stored,
    writeRaw: async (raw) => {
      const n = ++writeCount;
      await new Promise((r) => setTimeout(r, n === 1 ? 40 : 5));
      stored = raw;
    },
  },
  secrets: { get: async () => "mock" },
} as Platform);

await Promise.all([
  addSnowOption("Dust on Crust"),
  updateSession("one", { snow: ["Dust on Crust"], weather: ["bluebird"] }),
]);
const persisted = JSON.parse(stored);
assert.ok(persisted.settings.snowOptions.includes("Dust on Crust"));
assert.deepEqual(persisted.sessions.find((s: { id: string }) => s.id === "one")?.snow, ["Dust on Crust"]);
assert.deepEqual(persisted.sessions.find((s: { id: string }) => s.id === "one")?.weather, ["bluebird"]);
console.log("Serialized writeRaw queue prevents slower earlier saves from overwriting newer edits: PASS");
