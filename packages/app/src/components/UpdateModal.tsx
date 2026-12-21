import { useState } from "react";
import { maybeGitHubAutoBackup } from "../data/github";
import { getPlatform, type UpdateCheckResult, type UpdateProgress } from "../platform";

interface UpdateModalProps {
  info: UpdateCheckResult;
  onClose: () => void;
}

export function UpdateModal({ info, onClose }: UpdateModalProps) {
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleInstall = async () => {
    const updater = getPlatform().updater;
    if (!updater) return;
    setError(null);
    setInstalling(true);
    setProgress({ stage: "downloading", percent: 0 });
    try {
      await maybeGitHubAutoBackup().catch(() => undefined);
      await updater.installUpdate(info, (p) => setProgress(p));
      if (info.mode === "apk") {
        setInstalling(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
      setInstalling(false);
      setProgress(null);
    }
  };

  const progressLabel = () => {
    if (!progress) return "Preparing…";
    if (progress.stage === "downloading") return `Downloading… ${progress.percent}%`;
    if (progress.stage === "extracting") return "Unpacking update…";
    return info.mode === "ota" ? "Relaunching app…" : "Opening installer…";
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !installing) onClose();
      }}
    >
      <div className="modal-sheet update-dialog" role="dialog" aria-modal="true" aria-label="Update available">
        <div className="modal-header">
          <div className="modal-header-left">
            <span className="update-icon-badge" aria-hidden="true">
              {info.mode === "ota" ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
                  <path d="M19 17l.9 2.1L22 20l-2.1.9L19 23l-.9-2.1L16 20l2.1-.9L19 17z" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3v12" />
                  <path d="M7 10l5 5 5-5" />
                  <path d="M5 20h14" />
                </svg>
              )}
            </span>
            <div>
              <h3>Update Available</h3>
              <p className="muted-sm">
                Build #{info.currentBuild} → <strong>#{info.latestBuild}</strong>
                {info.commit ? ` (${info.commit.slice(0, 7)})` : ""}
              </p>
            </div>
          </div>
          {!installing && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Later">
              ✕
            </button>
          )}
        </div>

        <div className="modal-body">
          <div className="update-mode-pill">
            {info.mode === "ota"
              ? "Instant in-app update · relaunches automatically"
              : "Full Android APK update · downloads in-app"}
          </div>

          {info.notes && <p className="update-notes">{info.notes}</p>}

          {error && <div className="alert-error">{error}</div>}

          {installing && (
            <div className="update-progress-wrap">
              <div className="update-progress-top">
                <span>{progressLabel()}</span>
                <span className="mono">{progress?.percent ?? 0}%</span>
              </div>
              <div className="update-progress-track">
                <div
                  className="update-progress-fill"
                  style={{ width: `${Math.max(4, progress?.percent ?? 0)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={installing}>
            Later
          </button>
          <button
            type="button"
            className="btn"
            style={{ flex: 1 }}
            onClick={() => void handleInstall()}
            disabled={installing}
          >
            {installing ? "Updating…" : "Update Now"}
          </button>
        </div>
      </div>
    </div>
  );
}
