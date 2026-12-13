import { getPlatform, type DriveProgress } from "../platform";
import { loadDb, onDbDirty } from "./db";
import type { DbDocument } from "./model";

export type { DriveProgress };

export type DriveSyncStatus =
  | "disconnected"
  | "synced"
  | "pending"
  | "backing_up"
  | "needs_auth"
  | "error";

export interface DriveSyncState {
  status: DriveSyncStatus;
  lastBackupAt?: number;
  error?: string;
}

const AUTO_BACKUP_DEBOUNCE_MS = 8_000;

let state: DriveSyncState = { status: "disconnected" };
const listeners = new Set<() => void>();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;

function emit(next: DriveSyncState): void {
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

export function getDriveSyncState(): DriveSyncState {
  return state;
}

export function subscribeDriveSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function hasPendingBackup(doc: DbDocument): boolean {
  if (!doc.settings.drive?.connected) return false;
  if (doc.sessions.length === 0) return false;
  const baseline = Math.max(doc.settings.lastBackupAt ?? 0, doc.settings.drive.connectedAt ?? 0);
  return (doc.settings.lastModifiedAt ?? 0) > baseline;
}

function clearDebounce(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

async function runSilentBackup(): Promise<void> {
  if (inFlight) return;
  const doc = await loadDb();
  if (!doc.settings.drive?.connected) {
    emit({ status: "disconnected" });
    return;
  }
  if (!hasPendingBackup(doc)) {
    emit({ status: "synced", lastBackupAt: doc.settings.lastBackupAt });
    return;
  }
  if (!getPlatform().drive.canBackupSilently()) {
    emit({ status: "needs_auth", lastBackupAt: doc.settings.lastBackupAt });
    return;
  }

  inFlight = true;
  emit({ status: "backing_up", lastBackupAt: doc.settings.lastBackupAt });
  try {
    const result = await getPlatform().drive.backupSilently();
    const fresh = await loadDb();
    if (!fresh.settings.drive?.connected) {
      emit({ status: "disconnected" });
      return;
    }
    if (result === "needs_auth") {
      emit({ status: "needs_auth", lastBackupAt: fresh.settings.lastBackupAt });
      return;
    }
    if (hasPendingBackup(fresh)) {
      // Another edit happened while this upload was in flight — schedule one more pass.
      inFlight = false;
      await scheduleAutoBackup();
      return;
    }
    emit({ status: "synced", lastBackupAt: fresh.settings.lastBackupAt });
  } catch (err) {
    const fresh = await loadDb();
    emit({
      status: "error",
      lastBackupAt: fresh.settings.lastBackupAt,
      error: err instanceof Error ? err.message : "Auto-backup failed",
    });
  } finally {
    inFlight = false;
  }
}

export async function scheduleAutoBackup(): Promise<void> {
  clearDebounce();
  const doc = await loadDb();
  if (!doc.settings.drive?.connected) {
    emit({ status: "disconnected" });
    return;
  }
  if (!hasPendingBackup(doc)) {
    emit({ status: "synced", lastBackupAt: doc.settings.lastBackupAt });
    return;
  }
  if (inFlight) return;

  if (!getPlatform().drive.canBackupSilently()) {
    emit({ status: "needs_auth", lastBackupAt: doc.settings.lastBackupAt });
    return;
  }

  emit({ status: "pending", lastBackupAt: doc.settings.lastBackupAt });
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void runSilentBackup();
  }, AUTO_BACKUP_DEBOUNCE_MS);
}

export async function maybeAutoBackup(): Promise<void> {
  const doc = await loadDb();
  if (!doc.settings.drive?.connected) {
    emit({ status: "disconnected" });
    return;
  }
  if (!hasPendingBackup(doc)) {
    emit({ status: "synced", lastBackupAt: doc.settings.lastBackupAt });
    return;
  }
  if (inFlight) return;
  if (!getPlatform().drive.canBackupSilently()) {
    emit({ status: "needs_auth", lastBackupAt: doc.settings.lastBackupAt });
    return;
  }
  clearDebounce();
  await runSilentBackup();
}

export function initAutoBackup(): () => void {
  const unsubDirty = onDbDirty(() => {
    void scheduleAutoBackup();
  });

  const onOnline = () => {
    void maybeAutoBackup();
  };

  const onVisibility = () => {
    if (typeof document !== "undefined" && !document.hidden) {
      void maybeAutoBackup();
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }

  void loadDb().then(() => maybeAutoBackup());

  return () => {
    unsubDirty();
    clearDebounce();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", onOnline);
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}

export async function connectDrive(): Promise<void> {
  await getPlatform().drive.connect();
  const doc = await loadDb();
  emit({
    status: hasPendingBackup(doc)
      ? getPlatform().drive.canBackupSilently()
        ? "pending"
        : "needs_auth"
      : "synced",
    lastBackupAt: doc.settings.lastBackupAt,
  });
}

export async function disconnectDrive(): Promise<void> {
  clearDebounce();
  await getPlatform().drive.disconnect();
  emit({ status: "disconnected" });
}

export async function backupToDrive(onProgress?: (p: DriveProgress) => void): Promise<void> {
  clearDebounce();
  const before = await loadDb();
  inFlight = true;
  emit({ status: "backing_up", lastBackupAt: before.settings.lastBackupAt });
  try {
    await getPlatform().drive.backupNow(onProgress);
    const fresh = await loadDb();
    if (hasPendingBackup(fresh)) {
      inFlight = false;
      await scheduleAutoBackup();
      return;
    }
    emit({ status: "synced", lastBackupAt: fresh.settings.lastBackupAt });
  } catch (err) {
    const fresh = await loadDb();
    const msg = err instanceof Error ? err.message : "Backup failed";
    if (fresh.settings.drive?.connected && hasPendingBackup(fresh)) {
      emit({
        status: getPlatform().drive.canBackupSilently() ? "error" : "needs_auth",
        lastBackupAt: fresh.settings.lastBackupAt,
        error: msg,
      });
    } else if (!fresh.settings.drive?.connected) {
      emit({ status: "disconnected" });
    } else {
      emit({ status: "synced", lastBackupAt: fresh.settings.lastBackupAt });
    }
    throw err;
  } finally {
    inFlight = false;
  }
}

export async function restoreFromDrive(
  mode: "merge" | "replace",
  onProgress?: (p: DriveProgress) => void,
): Promise<{ imported: number; skipped: number }> {
  clearDebounce();
  const res = await getPlatform().drive.restore(mode, onProgress);
  const fresh = await loadDb();
  if (fresh.settings.drive?.connected) {
    emit({
      status: hasPendingBackup(fresh)
        ? getPlatform().drive.canBackupSilently()
          ? "pending"
          : "needs_auth"
        : "synced",
      lastBackupAt: fresh.settings.lastBackupAt,
    });
  }
  return res;
}
