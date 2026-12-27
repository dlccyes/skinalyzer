import assert from "node:assert/strict";
import { initPlatform, type Platform } from "../src/platform";
import { addSnowOption, loadDb, saveSettings, updateSession } from "../src/data/db";
import { backupToGitHub, maybeGitHubAutoBackup, pullFromGitHub } from "../src/data/github";
import { moveOption } from "../src/data/options";
import { mergeEdits } from "../src/data/mergeEdits";

const aliases = (resortAliases: Record<string, string>) => ({ settings: { resortAliases }, sessions: [] });
const original = aliases({ a: "1", b: "2" });
const reordered = aliases({ b: "2", a: "1" });
const edited = aliases({ a: "3", b: "2" });
assert.deepEqual(mergeEdits(original, reordered, edited), edited);
assert.deepEqual(mergeEdits(original, reordered, aliases({ b: "2" })), aliases({ b: "2" }));
for (const local of [edited, aliases({ a: "1" }), aliases({ a: "1", b: "2", c: "3" })]) {
  assert.deepEqual(mergeEdits(original, local, reordered), local);
}
const columns = [{ id: "note" as const, visible: true }, { id: "snow" as const, visible: false }];
const layout = { settings: { columns }, sessions: [] };
const sameLayout = { settings: { columns: columns.map(({ id, visible }) => ({ visible, id })) }, sessions: [] };
const moved = { settings: { columns: [...columns].reverse() }, sessions: [] };
assert.deepEqual(mergeEdits(layout, sameLayout, moved), moved);
assert.deepEqual(mergeEdits(layout, moved, sameLayout), moved);
console.log("Alias and column key order preserves concurrent edits, deletions and array order: PASS");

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
await saveSettings(original.settings);
const concurrent = JSON.parse(stored);
concurrent.settings.resortAliases.a = "3";
stored = JSON.stringify(concurrent);
await saveSettings(reordered.settings, { markDirty: true });
assert.deepEqual(JSON.parse(stored).settings.resortAliases, edited.settings.resortAliases);
console.log("A stale tab saving reordered aliases keeps the stored edit: PASS");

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

// Verify GitHub API fetches disable HTTP caching, refuse to reconcile backwards against a superseded SHA,
// and serialize concurrent auto-backup triggers (e.g. Android appStateChange + visibilitychange).
let commitCount = 0;
let writeRequests = 0;
let sawNoStoreOnRef = false;
let staleHead = "sha-0";
let returnStaleRef = false;
const commits = new Map<string, typeof uploaded>();
doc.settings.github = { connected: true, repo: "test/ski", branch: "main", lastSyncedSha: "sha-0" };
commits.set("sha-0", { ...base, sessions: [{ id: "one", manual: true, note: "Original" }] });

globalThis.fetch = async (url, init) => {
  const path = String(url).split("/repos/test/ski/")[1];
  const method = init?.method ?? "GET";
  if (method !== "GET") writeRequests++;
  if (method === "GET" && path === "git/ref/heads/main") {
    if (init?.cache === "no-store") sawNoStoreOnRef = true;
    return Response.json({ object: { sha: returnStaleRef ? "sha-0" : staleHead } });
  }
  if (method === "GET" && path?.startsWith("git/commits/")) {
    return Response.json({ tree: { sha: `tree-${path.split("/")[2]}` } });
  }
  if (method === "GET" && path?.startsWith("git/trees/")) {
    const sha = path.replace("git/trees/tree-", "").replace("?recursive=1", "");
    return Response.json({ tree: [{ type: "blob", path: "index.json", sha: `blob-${sha}` }] });
  }
  if (method === "GET" && path?.startsWith("contents/index.json?ref=")) {
    const sha = path.split("ref=")[1];
    return Response.json(commits.get(sha));
  }
  if (method === "GET" && path?.startsWith("git/blobs/blob-")) {
    const sha = path.replace("git/blobs/blob-", "");
    return Response.json(commits.get(sha));
  }
  if (method === "POST" && path === "git/blobs") {
    await new Promise((r) => setTimeout(r, 20));
    uploaded = JSON.parse(JSON.parse(String(init?.body)).content);
    return Response.json({ sha: "new-blob" });
  }
  if (method === "POST" && path === "git/trees") return Response.json({ sha: "new-tree" });
  if (method === "POST" && path === "git/commits") {
    commitCount++;
    const nextSha = `sha-${commitCount}`;
    commits.set(nextSha, structuredClone(uploaded));
    return Response.json({ sha: nextSha });
  }
  if (method === "PATCH" && path === "git/refs/heads/main") {
    staleHead = JSON.parse(String(init?.body)).sha;
    return Response.json({});
  }
  throw new Error(method + " " + path);
};

await updateSession("one", { weather: ["cloudy"], snow: ["hardpack"] });
await Promise.all([maybeGitHubAutoBackup(), maybeGitHubAutoBackup(), backupToGitHub()]);
assert.equal(sawNoStoreOnRef, true, "Expected cache: no-store on git/ref/heads/main");
assert.equal(commitCount, 1, `Expected concurrent triggers to collapse into 1 commit, got ${commitCount}`);

// Now simulate a stale proxy returning sha-0 even though we already advanced to sha-1:
// local weather/snow edits must NOT be overwritten or reconciled backwards.
returnStaleRef = true;
await updateSession("one", { weather: ["bluebird"], snow: ["pow"] });
await assert.rejects(() => backupToGitHub(), /stale branch ref/i);
assert.deepEqual(doc.sessions.find((s) => s.id === "one")?.weather, ["bluebird"]);
assert.deepEqual(doc.sessions.find((s) => s.id === "one")?.snow, ["pow"]);
assert.equal(doc.settings.github?.lastSyncedSha, "sha-1");
console.log("No-store ref fetch, stale-SHA guard, and synchronous sync lock preserve edits: PASS");

// Only the property order differs, both in a local patch and in the remote index.
returnStaleRef = false;
doc.settings.resortAliases = original.settings.resortAliases;
doc.sessions[0].weatherMeta = { source: "manual", tempMaxC: 2 };
doc.settings.lastModifiedAt = 1;
doc.settings.github!.lastBackupAt = 2;
const writesBefore = writeRequests;
await saveSettings(reordered.settings, { markDirty: true });
await updateSession(doc.sessions[0].id, { weatherMeta: { tempMaxC: 2, source: "manual" } });
await maybeGitHubAutoBackup();
assert.equal(writeRequests, writesBefore);

for (const previousSha of [undefined, "sha-1"]) {
  doc.settings.github!.lastSyncedSha = previousSha;
  staleHead = previousSha ? "fast-forward" : "first-pull";
  const sessions = previousSha
    ? structuredClone(doc.sessions)
    : doc.sessions.map(day => Object.fromEntries(Object.entries(day).reverse()));
  if (previousSha) sessions[0].weatherMeta = { source: "manual", tempMaxC: 2 };
  commits.set(staleHead, { ...base, sessions, exportedAt: Date.now() });
  assert.equal((await pullFromGitHub()).changed, false);
  assert.equal(doc.settings.github!.lastSyncedSha, staleHead);
  assert.equal(writeRequests, writesBefore);
}
staleHead = "edited-weather";
const changed = structuredClone(commits.get("fast-forward"));
changed.sessions[0].weatherMeta.tempMaxC = 3;
commits.set(staleHead, changed);
assert.equal((await pullFromGitHub()).changed, true);
assert.equal(doc.sessions[0].weatherMeta?.tempMaxC, 3);
assert.equal(writeRequests, writesBefore);
console.log("Reordered keys cause no backup writes or false updates on first pull and fast-forward: PASS");

// Concurrent edits to different resorts' ratings merge without overwriting each other.
{
  const rBase = { settings: { resortRatings: { Heavenly: { personal: 8, scores: { scenery: 10 } } } }, sessions: [] };
  const rLocal = {
    settings: {
      resortRatings: {
        Heavenly: { personal: 8, scores: { scenery: 10 } },
        Snowbird: { personal: 9.0, scores: { steeps: 10, trees: 7 } },
      },
    },
    sessions: [],
  };
  const rRemote = {
    settings: {
      resortRatings: {
        Heavenly: { personal: 8.5, scores: { scenery: 10 } },
        "Palisades Tahoe": { scores: { steeps: 10 } },
      },
    },
    sessions: [],
  };
  const rMerged = mergeEdits(rBase, rLocal, rRemote);
  assert.deepEqual(rMerged.settings.resortRatings, {
    Heavenly: { personal: 8.5, scores: { scenery: 10 } },
    "Palisades Tahoe": { scores: { steeps: 10 } },
    Snowbird: { personal: 9.0, scores: { steeps: 10, trees: 7 } },
  });
  await saveSettings({ resortRatings: rLocal.settings.resortRatings }, { markDirty: true });
  assert.deepEqual(JSON.parse(stored).settings.resortRatings, rLocal.settings.resortRatings);
  console.log("Resort ratings saveSettings persistence and concurrent per-resort merge: PASS");

  // Concurrent edits to different resorts' location overrides merge cleanly.
  const lBase = { settings: { resortLocations: { Backcountry: "California" } }, sessions: [] };
  const lLocal = {
    settings: { resortLocations: { Backcountry: "California", "Mystery Hill": "Colorado" } },
    sessions: [],
  };
  const lRemote = {
    settings: { resortLocations: { Backcountry: "Utah", "Local Bowl": "Canada" } },
    sessions: [],
  };
  const lMerged = mergeEdits(lBase, lLocal, lRemote);
  assert.deepEqual(lMerged.settings.resortLocations, {
    Backcountry: "Utah",
    "Local Bowl": "Canada",
    "Mystery Hill": "Colorado",
  });
  await saveSettings({ resortLocations: lLocal.settings.resortLocations }, { markDirty: true });
  assert.deepEqual(JSON.parse(stored).settings.resortLocations, lLocal.settings.resortLocations);
  console.log("Resort locations saveSettings persistence and concurrent per-resort merge: PASS");
}
