import { useSyncExternalStore } from "react";
import {
  backupToGitHub,
  getGitHubSyncState,
  pullFromGitHub,
  subscribeGitHubSync,
} from "../data/github";

function SyncIcon({ spinning }: { spinning?: boolean }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={spinning ? "spin-icon" : ""}
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

export function DriveSyncPill() {
  const github = useSyncExternalStore(subscribeGitHubSync, getGitHubSyncState, getGitHubSyncState);

  if (github.status === "disconnected") return null;

  if (github.status === "pulling" || github.status === "backing_up") {
    const label = github.status === "pulling" ? "Pulling…" : "Syncing…";
    return (
      <span className="sync-pill sync-pill-active" role="status" aria-live="polite" title={label}>
        <SyncIcon spinning /> {label}
      </span>
    );
  }

  if (github.status === "error") {
    return (
      <button
        type="button"
        className="sync-pill sync-pill-error"
        onClick={() => void backupToGitHub().catch(() => undefined)}
        title={github.error ? `GitHub sync failed (${github.error}) - click to retry` : "GitHub sync failed - click to retry"}
      >
        <SyncIcon /> Retry sync
      </button>
    );
  }

  if (github.status === "pending") {
    return (
      <button
        type="button"
        className="sync-pill sync-pill-pending"
        onClick={() => void backupToGitHub().catch(() => undefined)}
        title="Auto-backup scheduled, click to push now"
      >
        <SyncIcon /> Auto-sync…
      </button>
    );
  }

  return (
    <button
      type="button"
      className="sync-pill sync-pill-idle"
      onClick={() => void pullFromGitHub().catch(() => undefined)}
      title="Pull latest from GitHub"
    >
      <SyncIcon /> Sync
    </button>
  );
}
