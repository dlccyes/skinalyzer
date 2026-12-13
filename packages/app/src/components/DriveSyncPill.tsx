import { useSyncExternalStore } from "react";
import { backupToDrive, getDriveSyncState, subscribeDriveSync } from "../data/drive";

export function DriveSyncPill() {
  const sync = useSyncExternalStore(subscribeDriveSync, getDriveSyncState, getDriveSyncState);

  if (sync.status === "disconnected" || sync.status === "synced") {
    return null;
  }

  if (sync.status === "backing_up") {
    return (
      <span className="sync-pill sync-pill-active" role="status" aria-live="polite" title="Backing up to Google Drive">
        ☁️ Syncing…
      </span>
    );
  }

  const triggerSync = () => {
    void backupToDrive().catch(() => undefined);
  };

  if (sync.status === "pending") {
    return (
      <button
        type="button"
        className="sync-pill sync-pill-pending"
        onClick={triggerSync}
        title="Auto-backup scheduled, click to back up now"
      >
        ☁️ Auto-sync…
      </button>
    );
  }

  if (sync.status === "error") {
    return (
      <button
        type="button"
        className="sync-pill sync-pill-error"
        onClick={triggerSync}
        title={sync.error ? `Auto-backup failed: ${sync.error} (click to retry)` : "Auto-backup failed (click to retry)"}
      >
        ☁️ Retry sync
      </button>
    );
  }

  return (
    <button
      type="button"
      className="sync-pill sync-pill-action"
      onClick={triggerSync}
      title="Unsaved changes: click to back up to Google Drive"
    >
      ☁️ Sync pending
    </button>
  );
}
