import { useSyncExternalStore } from "react";
import { backupToDrive, getDriveSyncState, subscribeDriveSync } from "../data/drive";
import { backupToGitHub, getGitHubSyncState, subscribeGitHubSync } from "../data/github";

export function DriveSyncPill() {
  const drive = useSyncExternalStore(subscribeDriveSync, getDriveSyncState, getDriveSyncState);
  const github = useSyncExternalStore(subscribeGitHubSync, getGitHubSyncState, getGitHubSyncState);

  const isBackingUp = drive.status === "backing_up" || github.status === "backing_up";
  if (isBackingUp) {
    return (
      <span className="sync-pill sync-pill-active" role="status" aria-live="polite" title="Backing up">
        ☁️ Syncing…
      </span>
    );
  }

  const triggerSync = () => {
    if (github.status === "pending" || github.status === "error") {
      void backupToGitHub().catch(() => undefined);
    }
    if (drive.status === "pending" || drive.status === "needs_auth" || drive.status === "error") {
      void backupToDrive().catch(() => undefined);
    }
  };

  if (drive.status === "error" || github.status === "error") {
    const errors = [
      github.status === "error" && github.error ? `GitHub: ${github.error}` : null,
      drive.status === "error" && drive.error ? `Drive: ${drive.error}` : null,
    ].filter(Boolean);
    return (
      <button
        type="button"
        className="sync-pill sync-pill-error"
        onClick={triggerSync}
        title={errors.length ? `Backup failed (${errors.join("; ")}) - click to retry` : "Backup failed - click to retry"}
      >
        ☁️ Retry sync
      </button>
    );
  }

  if (drive.status === "pending" || github.status === "pending") {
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

  if (drive.status === "needs_auth") {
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

  return null;
}
