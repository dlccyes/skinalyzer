import { getPlatform } from "../platform";
import { loadDb, onDbDirty, refreshSharedDb, saveDb } from "./db";
import { mergeEdits } from "./mergeEdits";
import { stripDemoSessionsFromDoc } from "./demo";
import { readTrack, saveTrack } from "./trackStore";
import { ANALYSIS_VERSION, migrateLegacySettings, type DbDocument, type Settings, type SkiSessionRecord } from "./model";

export const DEFAULT_GITHUB_REPO = "dlccyes/skinalyzer-data";
export const DEFAULT_GITHUB_BRANCH = "main";
const TOKEN_KEY = "skinalyzer.githubToken";
const GH_API = "https://api.github.com";
const AUTO_BACKUP_DEBOUNCE_MS = 2_500;
const BLOB_CONCURRENCY = 4;

export type GitHubProgress =
  | { stage: "connecting" }
  | { stage: "preparing" }
  | { stage: "uploading"; done: number; total: number }
  | { stage: "committing" }
  | { stage: "downloading"; done?: number; total?: number }
  | { stage: "importing"; done: number; total: number };

export type GitHubSyncStatus =
  | "disconnected"
  | "synced"
  | "pending"
  | "backing_up"
  | "pulling"
  | "error";

export interface GitHubSyncState {
  status: GitHubSyncStatus;
  lastBackupAt?: number;
  error?: string;
}

interface GitHubBackupIndex {
  format: "skinalyzer-github-backup";
  version: 1;
  exportedAt: number;
  app: { name: "Skinalyzer"; analysisVersion: number };
  settings: Partial<Settings>;
  sessions: SkiSessionRecord[];
  tracks: Record<string, { ext: string; path: string }>;
}

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha?: string | null;
}

let state: GitHubSyncState = { status: "disconnected" };
const listeners = new Set<() => void>();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
let activeSync: Promise<void> | null = null;
// Track commit SHAs this session has already advanced past so a stale/cached ref can never reconcile backwards.
const supersededShas = new Set<string>();

function emit(next: GitHubSyncState): void {
  if (
    state.status === next.status &&
    state.lastBackupAt === next.lastBackupAt &&
    state.error === next.error
  ) {
    return;
  }
  state = next;
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Non-fatal
    }
  }
}

export function getGitHubSyncState(): GitHubSyncState {
  return state;
}

export function subscribeGitHubSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function getToken(): Promise<string | null> {
  const secrets = getPlatform().secrets;
  if (secrets) return secrets.get(TOKEN_KEY);
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

async function setToken(token: string): Promise<void> {
  const secrets = getPlatform().secrets;
  if (secrets) {
    await secrets.set(TOKEN_KEY, token);
    return;
  }
  localStorage.setItem(TOKEN_KEY, token);
}

async function clearToken(): Promise<void> {
  const secrets = getPlatform().secrets;
  if (secrets) {
    await secrets.remove(TOKEN_KEY);
    return;
  }
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function normalizeGitHubRepo(input: string): string {
  const cleaned = input
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
  const parts = cleaned.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error("Repository must be in owner/repo format (e.g. dlccyes/skinalyzer-data)");
  }
  return `${parts[0]}/${parts[1]}`;
}

function ghHeaders(token: string, accept = "application/vnd.github+json"): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

async function ghJson<T>(
  url: string,
  token: string,
  init?: RequestInit,
): Promise<{ status: number; data: T }> {
  const res = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: {
      ...ghHeaders(token),
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  if (!res.ok) {
    let detail = "";
    try {
      const errBody = (await res.json()) as { message?: string };
      if (errBody?.message) detail = `: ${errBody.message}`;
    } catch {
      // ignore
    }
    const err = new Error(`GitHub API ${res.status}${detail}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

async function ghRawBlob(repo: string, sha: string, token: string): Promise<string> {
  const res = await fetch(`${GH_API}/repos/${repo}/git/blobs/${sha}`, {
    cache: "no-store",
    headers: ghHeaders(token, "application/vnd.github.raw"),
  });
  if (!res.ok) throw new Error(`GitHub download failed (${res.status})`);
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    const text = await res.text();
    try {
      const parsed = JSON.parse(text) as { content?: string; encoding?: string };
      if (parsed.encoding === "base64" && typeof parsed.content === "string") {
        return decodeBase64Utf8(parsed.content);
      }
    } catch {
      // Fall through: raw JSON file (like index.json)
    }
    return text;
  }
  return res.text();
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

export function hasPendingGitHubBackup(doc: DbDocument): boolean {
  if (!doc.settings.github?.connected) return false;
  if (!doc.sessions.some((s) => !s.isDemo)) return false;
  const baseline = Math.max(
    doc.settings.github.lastBackupAt ?? 0,
    doc.settings.github.connectedAt ?? 0,
  );
  return (doc.settings.lastModifiedAt ?? 0) > baseline;
}

function clearDebounce(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

async function getBranchHeadSha(
  repo: string,
  branch: string,
  token: string,
): Promise<string | null> {
  try {
    const { data: ref } = await ghJson<{ object: { sha: string } }>(
      `${GH_API}/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
      token,
    );
    return ref.object.sha;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404 || status === 409) return null;
    throw err;
  }
}

async function getBranchHead(
  repo: string,
  branch: string,
  token: string,
): Promise<{ commitSha: string; treeSha: string; tree: TreeEntry[] } | null> {
  try {
    const { data: ref } = await ghJson<{ object: { sha: string } }>(
      `${GH_API}/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
      token,
    );
    const commitSha = ref.object.sha;
    const { data: commit } = await ghJson<{ tree: { sha: string } }>(
      `${GH_API}/repos/${repo}/git/commits/${commitSha}`,
      token,
    );
    const treeSha = commit.tree.sha;
    const { data: treeData } = await ghJson<{ tree: TreeEntry[] }>(
      `${GH_API}/repos/${repo}/git/trees/${treeSha}?recursive=1`,
      token,
    );
    return { commitSha, treeSha, tree: treeData.tree ?? [] };
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404 || status === 409) return null;
    throw err;
  }
}

function trackFileChanged(local: SkiSessionRecord, remote: SkiSessionRecord): boolean {
  return (
    !remote.manual &&
    (local.startTime !== remote.startTime ||
      local.totalDuration !== remote.totalDuration ||
      local.maxAlt !== remote.maxAlt ||
      local.minAlt !== remote.minAlt)
  );
}

// A device can have pending edits while another has already pushed a deletion.
// Compare both to the last synced version before creating the replacement index.
async function reconcileBackup(
  doc: DbDocument, repo: string, token: string, lastSha: string,
  head: { commitSha: string; tree: TreeEntry[] },
) {
  const indexSha = head.tree.find(entry => entry.path === "index.json")?.sha;
  if (!indexSha) throw new Error("Missing remote backup index");
  const [base, latest] = await Promise.all([
    ghJson<GitHubBackupIndex>(`${GH_API}/repos/${repo}/contents/index.json?ref=${lastSha}`, token, {
      headers: { Accept: "application/vnd.github.raw+json" },
    }).then(response => response.data),
    ghRawBlob(repo, indexSha, token).then(raw => JSON.parse(raw) as GitHubBackupIndex),
  ]);
  if (base.format !== "skinalyzer-github-backup" || latest.format !== base.format) {
    throw new Error("Invalid backup index");
  }
  const local = new Map(doc.sessions.map(day => [day.id, day]));
  const previous = new Set(base.sessions.map(day => day.id));
  const refreshedTrackRefs = new Map<string, string>();
  await runPool(latest.sessions, BLOB_CONCURRENCY, async day => {
    const existing = local.get(day.id);
    if (day.manual) return;
    const isNewRemote = !existing && !previous.has(day.id);
    const isEditedRemoteTrack = Boolean(existing && trackFileChanged(existing, day));
    if (!isNewRemote && !isEditedRemoteTrack) return;
    const track = latest.tracks[day.id];
    const sha = head.tree.find(entry => entry.path === track?.path)?.sha;
    if (!track || !sha) throw new Error("Missing track in remote backup");
    const ref = await saveTrack(day.id, track.ext, await ghRawBlob(repo, sha, token));
    day.trackRef = ref;
    refreshedTrackRefs.set(day.id, ref);
  });
  const merged = mergeEdits(base, doc, latest);
  for (const day of merged.sessions) {
    const refreshed = refreshedTrackRefs.get(day.id);
    if (refreshed) {
      day.trackRef = refreshed;
    } else {
      const existing = local.get(day.id);
      if (existing) day.trackRef = existing.trackRef;
    }
  }
  doc.sessions = merged.sessions;
  doc.settings = { ...doc.settings, ...merged.settings };
  doc.settings.github = { ...doc.settings.github!, lastSyncedSha: head.commitSha };
  // Do not mark dirty here: we are already inside performGitHubBackup about to upload this merged doc.
  await saveDb(doc, { markDirty: false });
}

async function performGitHubBackup(onProgress?: (p: GitHubProgress) => void, retry = true): Promise<void> {
  const doc = await refreshSharedDb();
  const cfg = doc.settings.github;
  if (!cfg?.connected || !cfg.repo) {
    throw new Error("GitHub backup is not connected");
  }
  const token = await getToken();
  if (!token) {
    throw new Error("GitHub token missing: reconnect in Settings");
  }

  const repo = cfg.repo;
  const branch = cfg.branch || DEFAULT_GITHUB_BRANCH;
  onProgress?.({ stage: "preparing" });
  let head = await getBranchHead(repo, branch, token);
  if (head && cfg.lastSyncedSha && cfg.lastSyncedSha !== head.commitSha) {
    if (supersededShas.has(head.commitSha)) {
      throw new Error("GitHub returned a stale branch ref; retry sync in a moment");
    }
    await reconcileBackup(doc, repo, token, cfg.lastSyncedSha, head);
  }
  const uploadStart = Date.now();

  // Strip sync/device metadata from exported settings so secrets/sync state stay per-device.
  const {
    github: _g,
    lastModifiedAt: _lm,
    demoSeeded: _ds,
    demoVersion: _dv,
    ...cleanSettings
  } = doc.settings;

  const realSessions = doc.sessions.filter((s) => !s.isDemo);
  const localTracks: Array<{ id: string; ext: string; path: string; trackRef: string }> = [];
  const trackIndex: Record<string, { ext: string; path: string }> = {};

  for (const rec of realSessions) {
    if (!rec.manual && rec.trackRef) {
      const ext = (rec.trackRef.split(".").pop() ?? "gpx").toLowerCase();
      const path = `tracks/${rec.id}.${ext}`;
      localTracks.push({ id: rec.id, ext, path, trackRef: rec.trackRef });
      trackIndex[rec.id] = { ext, path };
    }
  }

  const indexPayload: GitHubBackupIndex = {
    format: "skinalyzer-github-backup",
    version: 1,
    exportedAt: Date.now(),
    app: { name: "Skinalyzer", analysisVersion: ANALYSIS_VERSION },
    settings: cleanSettings,
    sessions: realSessions,
    tracks: trackIndex,
  };
  const indexJson = JSON.stringify(indexPayload, null, 2);

  // Bootstrap empty repositories.
  if (!head) {
    await ghJson(
      `${GH_API}/repos/${repo}/contents/index.json`,
      token,
      {
        method: "PUT",
        body: JSON.stringify({
          message: "Initialize Skinalyzer backup",
          content: encodeBase64Utf8(indexJson),
          branch,
        }),
      },
    );
    head = await getBranchHead(repo, branch, token);
    if (!head) throw new Error(`Could not read branch '${branch}' after initialization`);
  }

  const existingTrackPaths = new Set(
    head.tree
      .filter((e) => e.type === "blob" && e.path.startsWith("tracks/"))
      .map((e) => e.path),
  );
  const localTrackPaths = new Set(localTracks.map((t) => t.path));

  const tracksToUpload = localTracks.filter((t) => !existingTrackPaths.has(t.path));
  const tracksToDelete = [...existingTrackPaths].filter((p) => !localTrackPaths.has(p));

  const totalUploads = tracksToUpload.length + 1; // +1 for index.json
  let uploadedCount = 0;
  onProgress?.({ stage: "uploading", done: 0, total: totalUploads });

  // Upload blobs only for new tracks
  const uploadedTrackEntries: TreeEntry[] = [];
  if (tracksToUpload.length > 0) {
    const entries = await runPool(tracksToUpload, BLOB_CONCURRENCY, async (item) => {
      let text = "";
      try {
        text = await readTrack(item.trackRef);
      } catch {
        return null;
      }
      if (!text) return null;
      const { data: blob } = await ghJson<{ sha: string }>(
        `${GH_API}/repos/${repo}/git/blobs`,
        token,
        {
          method: "POST",
          body: JSON.stringify({ content: text, encoding: "utf-8" }),
        },
      );
      uploadedCount++;
      onProgress?.({ stage: "uploading", done: uploadedCount, total: totalUploads });
      return {
        path: item.path,
        mode: "100644",
        type: "blob",
        sha: blob.sha,
      } satisfies TreeEntry;
    });
    for (const e of entries) {
      if (e) uploadedTrackEntries.push(e);
    }
  }

  // Upload index.json blob
  const { data: indexBlob } = await ghJson<{ sha: string }>(
    `${GH_API}/repos/${repo}/git/blobs`,
    token,
    {
      method: "POST",
      body: JSON.stringify({ content: indexJson, encoding: "utf-8" }),
    },
  );
  uploadedCount++;
  onProgress?.({ stage: "uploading", done: uploadedCount, total: totalUploads });

  const commitTree = async (baseHead: { commitSha: string; treeSha: string }) => {
    onProgress?.({ stage: "committing" });
    const treeEntries: TreeEntry[] = [
      { path: "index.json", mode: "100644", type: "blob", sha: indexBlob.sha },
      ...uploadedTrackEntries,
      ...tracksToDelete.map(
        (path): TreeEntry => ({ path, mode: "100644", type: "blob", sha: null }),
      ),
    ];
    const { data: newTree } = await ghJson<{ sha: string }>(
      `${GH_API}/repos/${repo}/git/trees`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ base_tree: baseHead.treeSha, tree: treeEntries }),
      },
    );

    const parts: string[] = [`${realSessions.length} ski days`];
    if (uploadedTrackEntries.length > 0) parts.push(`+${uploadedTrackEntries.length} tracks`);
    if (tracksToDelete.length > 0) parts.push(`-${tracksToDelete.length} tracks`);

    const { data: newCommit } = await ghJson<{ sha: string }>(
      `${GH_API}/repos/${repo}/git/commits`,
      token,
      {
        method: "POST",
        body: JSON.stringify({
          message: `Backup: ${parts.join(", ")}`,
          tree: newTree.sha,
          parents: [baseHead.commitSha],
        }),
      },
    );

    await ghJson(
      `${GH_API}/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify({ sha: newCommit.sha, force: false }),
      },
    );
    if (baseHead.commitSha && baseHead.commitSha !== newCommit.sha) {
      supersededShas.add(baseHead.commitSha);
    }
    return newCommit.sha;
  };

  let committedSha: string;
  try {
    committedSha = await commitTree(head);
  } catch (err) {
    // Rebuild the payload against the new head. Never re-use the stale blob.
    if (retry && (err as { status?: number }).status === 422) {
      return performGitHubBackup(onProgress, false);
    }
    throw err;
  }

  const freshDoc = await loadDb();
  if (freshDoc.settings.github) {
    const editedDuringUpload = (freshDoc.settings.lastModifiedAt ?? 0) > uploadStart;
    freshDoc.settings.github = {
      ...freshDoc.settings.github,
      lastBackupAt: editedDuringUpload ? uploadStart : Date.now(),
      lastSyncedSha: committedSha,
    };
    await saveDb(freshDoc);
  }
}

async function runSilentGitHubBackup(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  let reschedule = false;
  const run = (async () => {
    try {
      const doc = await loadDb();
      if (!doc.settings.github?.connected) {
        emit({ status: "disconnected" });
        return;
      }
      if (!hasPendingGitHubBackup(doc)) {
        emit({ status: "synced", lastBackupAt: doc.settings.github.lastBackupAt });
        return;
      }
      const token = await getToken();
      if (!token) {
        emit({
          status: "error",
          lastBackupAt: doc.settings.github.lastBackupAt,
          error: "GitHub token missing: reconnect in Settings",
        });
        return;
      }

      emit({ status: "backing_up", lastBackupAt: doc.settings.github.lastBackupAt });
      await performGitHubBackup();
      const fresh = await loadDb();
      if (!fresh.settings.github?.connected) {
        emit({ status: "disconnected" });
        return;
      }
      if (hasPendingGitHubBackup(fresh)) {
        reschedule = true;
        return;
      }
      emit({ status: "synced", lastBackupAt: fresh.settings.github.lastBackupAt });
    } catch (err) {
      const fresh = await loadDb();
      emit({
        status: "error",
        lastBackupAt: fresh.settings.github?.lastBackupAt,
        error: err instanceof Error ? err.message : "GitHub auto-backup failed",
      });
    } finally {
      inFlight = false;
      activeSync = null;
    }
  })();
  activeSync = run;
  await run;
  if (reschedule) {
    await scheduleGitHubAutoBackup();
  }
}

export async function scheduleGitHubAutoBackup(): Promise<void> {
  clearDebounce();
  const doc = await loadDb();
  if (!doc.settings.github?.connected) {
    emit({ status: "disconnected" });
    return;
  }
  if (!hasPendingGitHubBackup(doc)) {
    emit({ status: "synced", lastBackupAt: doc.settings.github.lastBackupAt });
    return;
  }
  if (inFlight) return;

  emit({ status: "pending", lastBackupAt: doc.settings.github.lastBackupAt });
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void runSilentGitHubBackup();
  }, AUTO_BACKUP_DEBOUNCE_MS);
}

export async function maybeGitHubAutoBackup(): Promise<void> {
  const doc = await loadDb();
  if (!doc.settings.github?.connected) {
    emit({ status: "disconnected" });
    return;
  }
  if (!hasPendingGitHubBackup(doc)) {
    emit({ status: "synced", lastBackupAt: doc.settings.github.lastBackupAt });
    return;
  }
  if (inFlight) return;
  clearDebounce();
  await runSilentGitHubBackup();
}

export function initGitHubAutoBackup(): () => void {
  const unsubDirty = onDbDirty(() => {
    void scheduleGitHubAutoBackup();
  });

  const onOnline = () => {
    void maybeGitHubAutoBackup();
  };

  const onVisibility = () => {
    if (typeof document !== "undefined") {
      void maybeGitHubAutoBackup();
    }
  };

  const onPageHide = () => {
    void maybeGitHubAutoBackup();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", onPageHide);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }

  void loadDb().then(() => maybeGitHubAutoBackup());

  return () => {
    unsubDirty();
    clearDebounce();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", onPageHide);
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}

export async function connectGitHub(
  repoInput: string,
  branchInput: string,
  tokenInput: string,
): Promise<void> {
  const repo = normalizeGitHubRepo(repoInput);
  const branch = branchInput.trim() || DEFAULT_GITHUB_BRANCH;
  const token = tokenInput.trim();
  if (!token) throw new Error("Personal access token is required");

  const { data } = await ghJson<{
    full_name: string;
    permissions?: { push?: boolean };
  }>(`${GH_API}/repos/${repo}`, token);

  if (data.permissions && data.permissions.push === false) {
    throw new Error("Token needs Contents: Read and write permission on this repository");
  }

  await setToken(token);
  const doc = await loadDb();
  const sameRepo = doc.settings.github?.repo === data.full_name && doc.settings.github.branch === branch;
  doc.settings.github = {
    connected: true,
    repo: data.full_name,
    branch,
    connectedAt: Date.now(),
    lastSyncedSha: sameRepo ? doc.settings.github?.lastSyncedSha : undefined,
    lastBackupAt: sameRepo ? doc.settings.github?.lastBackupAt : undefined,
  };
  await saveDb(doc);
  emit({ status: "synced", lastBackupAt: doc.settings.github.lastBackupAt });
}

export async function disconnectGitHub(): Promise<void> {
  clearDebounce();
  await clearToken();
  const doc = await loadDb();
  doc.settings.github = {
    connected: false,
    repo: doc.settings.github?.repo ?? DEFAULT_GITHUB_REPO,
    branch: doc.settings.github?.branch ?? DEFAULT_GITHUB_BRANCH,
    lastBackupAt: doc.settings.github?.lastBackupAt,
    lastSyncedSha: doc.settings.github?.lastSyncedSha,
  };
  await saveDb(doc);
  emit({ status: "disconnected" });
}

export async function backupToGitHub(onProgress?: (p: GitHubProgress) => void): Promise<void> {
  clearDebounce();
  if (inFlight && activeSync) {
    await activeSync.catch(() => undefined);
    const after = await loadDb();
    if (!hasPendingGitHubBackup(after) && state.status === "synced") return;
  }
  if (inFlight) return;
  inFlight = true;
  let reschedule = false;
  const run = (async () => {
    try {
      const before = await loadDb();
      emit({ status: "backing_up", lastBackupAt: before.settings.github?.lastBackupAt });
      await performGitHubBackup(onProgress);
      const fresh = await loadDb();
      if (hasPendingGitHubBackup(fresh)) {
        reschedule = true;
        return;
      }
      emit({ status: "synced", lastBackupAt: fresh.settings.github?.lastBackupAt });
    } catch (err) {
      const fresh = await loadDb();
      const msg = err instanceof Error ? err.message : "GitHub backup failed";
      if (fresh.settings.github?.connected) {
        emit({
          status: "error",
          lastBackupAt: fresh.settings.github.lastBackupAt,
          error: msg,
        });
      } else {
        emit({ status: "disconnected" });
      }
      throw err;
    } finally {
      inFlight = false;
      activeSync = null;
    }
  })();
  activeSync = run;
  await run;
  if (reschedule) {
    await scheduleGitHubAutoBackup();
  }
}

export async function restoreFromGitHub(
  mode: "merge" | "replace",
  onProgress?: (p: GitHubProgress) => void,
): Promise<{ imported: number; skipped: number }> {
  clearDebounce();
  const doc = await loadDb();
  const cfg = doc.settings.github;
  if (!cfg?.connected || !cfg.repo) {
    throw new Error("GitHub backup is not connected");
  }
  const token = await getToken();
  if (!token) {
    throw new Error("GitHub token missing: reconnect in Settings");
  }

  const repo = cfg.repo;
  const branch = cfg.branch || DEFAULT_GITHUB_BRANCH;
  onProgress?.({ stage: "downloading" });

  const head = await getBranchHead(repo, branch, token);
  if (!head) throw new Error(`Branch '${branch}' not found in ${repo}`);

  const treeByPath = new Map<string, string>();
  for (const e of head.tree) {
    if (e.type === "blob" && e.sha) treeByPath.set(e.path, e.sha);
  }

  const indexSha = treeByPath.get("index.json");
  if (!indexSha) throw new Error("No Skinalyzer backup (index.json) found in this repository");

  const indexRaw = await ghRawBlob(repo, indexSha, token);
  const index = JSON.parse(indexRaw) as GitHubBackupIndex;
  if (index.format !== "skinalyzer-github-backup") {
    throw new Error("Repository index.json is not a Skinalyzer backup");
  }

  const prevGithub = doc.settings.github;
  const prevLastModifiedAt = doc.settings.lastModifiedAt;

  if (mode === "replace") {
    await stripDemoSessionsFromDoc(doc);
    doc.sessions = [];
  } else {
    await stripDemoSessionsFromDoc(doc);
  }
  doc.settings.demoSeeded = true;

  const existingIds = new Set(doc.sessions.map((s) => s.id));
  const toImport: SkiSessionRecord[] = [];
  let skipped = 0;

  for (const rec of index.sessions) {
    if (mode === "merge" && existingIds.has(rec.id)) {
      skipped++;
    } else {
      toImport.push(rec);
    }
  }

  let done = 0;
  const total = toImport.length;
  onProgress?.({ stage: "importing", done: 0, total });

  const importedRecs = await runPool(toImport, BLOB_CONCURRENCY, async (rec) => {
    if (rec.manual) {
      done++;
      onProgress?.({ stage: "importing", done, total });
      return { ...rec, trackRef: "" };
    }
    const meta = index.tracks?.[rec.id];
    const ext = meta?.ext ?? (rec.trackRef.split(".").pop() || "gpx");
    const path = meta?.path ?? `tracks/${rec.id}.${ext}`;
    const blobSha = treeByPath.get(path);
    let trackRef = "";
    if (blobSha) {
      const text = await ghRawBlob(repo, blobSha, token);
      trackRef = await saveTrack(rec.id, ext, text);
    }
    done++;
    onProgress?.({ stage: "importing", done, total });
    return { ...rec, trackRef };
  });

  for (const rec of importedRecs) {
    doc.sessions.push(rec);
  }

  if (index.settings) {
    const merged: Settings = {
      ...doc.settings,
      ...index.settings,
      github: prevGithub,
      lastModifiedAt: prevLastModifiedAt,
      demoSeeded: true,
    };
    doc.settings = migrateLegacySettings(merged, index.app?.analysisVersion ?? 0);
  }

  if (doc.settings.github) {
    const now = Date.now();
    doc.settings.github = {
      ...doc.settings.github,
      lastSyncedSha: head.commitSha,
      ...(mode === "replace" ? { lastBackupAt: now } : {}),
    };
    if (mode === "replace") {
      doc.settings.lastModifiedAt = now;
    }
  }

  await saveDb(doc, { markDirty: false });
  emit({ status: "synced", lastBackupAt: doc.settings.github?.lastBackupAt });

  return { imported: importedRecs.length, skipped };
}

export async function pullFromGitHub(): Promise<{ changed: boolean; message: string }> {
  if (inFlight) {
    return { changed: false, message: "Sync already in progress" };
  }
  clearDebounce();
  inFlight = true;

  let res: { changed: boolean; message: string } = { changed: false, message: "Already up to date" };
  let thrown: unknown = null;
  const run = (async () => {
    try {
      const doc = await refreshSharedDb();
      const cfg = doc.settings.github;
      if (!cfg?.connected || !cfg.repo) {
        throw new Error("GitHub backup is not connected");
      }
      const token = await getToken();
      if (!token) {
        throw new Error("GitHub token missing: reconnect in Settings");
      }

      emit({ status: "pulling", lastBackupAt: cfg.lastBackupAt });

      const repo = cfg.repo;
      const branch = cfg.branch || DEFAULT_GITHUB_BRANCH;

      const localPending = hasPendingGitHubBackup(doc);
      const remoteHeadSha = await getBranchHeadSha(repo, branch, token);

      if (!remoteHeadSha) {
        if (localPending) {
          await performGitHubBackup();
          const fresh = await loadDb();
          emit({ status: "synced", lastBackupAt: fresh.settings.github?.lastBackupAt });
          res = { changed: true, message: "Pushed local backup to GitHub" };
          return;
        }
        emit({ status: "synced", lastBackupAt: cfg.lastBackupAt });
        res = { changed: false, message: "Remote backup is empty" };
        return;
      }

      if (cfg.lastSyncedSha && remoteHeadSha !== cfg.lastSyncedSha && supersededShas.has(remoteHeadSha)) {
        throw new Error("GitHub returned a stale branch ref; try again in a moment");
      }

      if (cfg.lastSyncedSha && localPending && remoteHeadSha !== cfg.lastSyncedSha) {
        await performGitHubBackup();
        emit({ status: "synced", lastBackupAt: doc.settings.github?.lastBackupAt });
        res = { changed: true, message: "Merged remote changes and pushed local edits" };
        return;
      }

      if (cfg.lastSyncedSha && remoteHeadSha === cfg.lastSyncedSha) {
        if (localPending) {
          await performGitHubBackup();
          const fresh = await loadDb();
          emit({ status: "synced", lastBackupAt: fresh.settings.github?.lastBackupAt });
          res = { changed: true, message: "Pushed local changes to GitHub" };
          return;
        }
        emit({ status: "synced", lastBackupAt: cfg.lastBackupAt });
        res = { changed: false, message: "Already up to date" };
        return;
      }

      const head = await getBranchHead(repo, branch, token);
      if (!head) {
        emit({ status: "synced", lastBackupAt: cfg.lastBackupAt });
        res = { changed: false, message: "Remote branch not found" };
        return;
      }

      const treeByPath = new Map<string, string>();
      for (const e of head.tree) {
        if (e.type === "blob" && e.sha) treeByPath.set(e.path, e.sha);
      }

      const indexSha = treeByPath.get("index.json");
      if (!indexSha) {
        if (localPending) {
          await performGitHubBackup();
          const fresh = await loadDb();
          emit({ status: "synced", lastBackupAt: fresh.settings.github?.lastBackupAt });
          res = { changed: true, message: "Pushed local backup to GitHub" };
          return;
        }
        emit({ status: "synced", lastBackupAt: cfg.lastBackupAt });
        res = { changed: false, message: "No backup found in repository" };
        return;
      }

      const indexRaw = await ghRawBlob(repo, indexSha, token);
      const index = JSON.parse(indexRaw) as GitHubBackupIndex;
      if (index.format !== "skinalyzer-github-backup") {
        throw new Error("Repository index.json is not a Skinalyzer backup");
      }

      await stripDemoSessionsFromDoc(doc);
      doc.settings.demoSeeded = true;

      const localById = new Map(doc.sessions.map((s) => [s.id, s]));
      const cleanFastForward = Boolean(cfg.lastSyncedSha) && !localPending;
      const remoteNewer = (index.exportedAt ?? 0) > (doc.settings.lastModifiedAt ?? 0);

      const downloadTrackFor = async (rec: SkiSessionRecord): Promise<string> => {
        if (rec.manual) return "";
        const meta = index.tracks?.[rec.id];
        const ext = meta?.ext ?? (rec.trackRef.split(".").pop() || "gpx");
        const path = meta?.path ?? `tracks/${rec.id}.${ext}`;
        const blobSha = treeByPath.get(path);
        if (!blobSha) return "";
        const text = await ghRawBlob(repo, blobSha, token);
        return saveTrack(rec.id, ext, text);
      };

      let added = 0;
      let updated = 0;
      let removed = 0;

      if (cleanFastForward) {
        const remoteIds = new Set(index.sessions.map((s) => s.id));
        for (const local of doc.sessions) {
          if (!remoteIds.has(local.id)) removed++;
        }

        const nextSessions = await runPool(index.sessions, BLOB_CONCURRENCY, async (rec) => {
          const existing = localById.get(rec.id);
          if (!existing) {
            added++;
            const trackRef = await downloadTrackFor(rec);
            return { ...rec, trackRef };
          }
          const trackRef =
            !existing.trackRef || trackFileChanged(existing, rec)
              ? await downloadTrackFor(rec)
              : existing.trackRef;
          const { trackRef: _a, ...prevMeta } = existing;
          const { trackRef: _b, ...nextMeta } = rec;
          if (JSON.stringify(prevMeta) !== JSON.stringify(nextMeta)) {
            updated++;
          }
          return { ...rec, trackRef };
        });

        if (hasPendingGitHubBackup(doc)) {
          // The user edited the day or its options while tracks were downloading.
          await performGitHubBackup();
          emit({ status: "synced", lastBackupAt: doc.settings.github?.lastBackupAt });
          res = { changed: true, message: "Synced edits made during download" };
          return;
        }
        doc.sessions = nextSessions;
      } else {
        const missingRemote = index.sessions.filter((r) => !localById.has(r.id));
        const downloaded = await runPool(missingRemote, BLOB_CONCURRENCY, async (rec) => {
          const trackRef = await downloadTrackFor(rec);
          return { ...rec, trackRef };
        });
        for (const rec of downloaded) {
          doc.sessions.push(rec);
          added++;
        }
        const stillClean = !localPending && !hasPendingGitHubBackup(doc);
        if (stillClean && remoteNewer) {
          const remoteById = new Map(index.sessions.map((s) => [s.id, s]));
          doc.sessions = await runPool(doc.sessions, BLOB_CONCURRENCY, async (local) => {
            const remote = remoteById.get(local.id);
            if (!remote) return local;
            const { trackRef: _a, ...prevMeta } = local;
            const { trackRef: _b, ...nextMeta } = remote;
            if (JSON.stringify(prevMeta) !== JSON.stringify(nextMeta)) {
              updated++;
              const trackRef =
                !local.trackRef || trackFileChanged(local, remote)
                  ? await downloadTrackFor(remote)
                  : local.trackRef;
              return { ...remote, trackRef };
            }
            return local;
          });
        }
      }

      const prevGithub = doc.settings.github;
      const prevLastModifiedAt = doc.settings.lastModifiedAt;
      const pendingNow = localPending || hasPendingGitHubBackup(doc);
      const now = Date.now();
      if (index.settings && (cleanFastForward || (!pendingNow && remoteNewer))) {
        const merged: Settings = {
          ...doc.settings,
          ...index.settings,
          github: prevGithub,
          lastModifiedAt: Math.min(Math.max(prevLastModifiedAt ?? 0, index.exportedAt ?? 0), now),
          demoSeeded: true,
        };
        doc.settings = migrateLegacySettings(merged, index.app?.analysisVersion ?? 0);
      }

      const syncedAt = Math.max(prevGithub?.lastBackupAt ?? 0, Math.min(index.exportedAt ?? now, now));
      doc.settings.github = {
        ...prevGithub!,
        lastBackupAt: syncedAt,
        lastSyncedSha: head.commitSha,
      };

      await saveDb(doc, { markDirty: false });

      let pushed = false;
      if (pendingNow) {
        await performGitHubBackup();
        pushed = true;
      }

      const fresh = await loadDb();
      emit({ status: "synced", lastBackupAt: fresh.settings.github?.lastBackupAt });

      const parts: string[] = [];
      if (added > 0) parts.push(`+${added} ski day${added === 1 ? "" : "s"}`);
      if (updated > 0) parts.push(`${updated} updated`);
      if (removed > 0) parts.push(`-${removed} removed`);
      if (pushed) parts.push("pushed local edits");

      if (parts.length === 0) {
        res = { changed: false, message: "Already up to date" };
        return;
      }
      res = { changed: true, message: `Synced: ${parts.join(", ")}` };
    } catch (err) {
      thrown = err;
      const fresh = await loadDb();
      const msg = err instanceof Error ? err.message : "GitHub pull failed";
      if (fresh.settings.github?.connected) {
        emit({
          status: "error",
          lastBackupAt: fresh.settings.github.lastBackupAt,
          error: msg,
        });
      } else {
        emit({ status: "disconnected" });
      }
    } finally {
      inFlight = false;
      activeSync = null;
    }
  })();
  activeSync = run;
  await run;
  if (thrown) throw thrown;
  return res;
}
