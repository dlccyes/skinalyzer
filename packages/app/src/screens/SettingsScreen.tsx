import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { formatActivityLabel, getSnowDisplay, getWeatherDisplay } from "@skinalyzer/core";
import {
  addActivityOption,
  addGearOption,
  addResortOption,
  addSnowOption,
  addWeatherOption,
  clearAllData,
  getResolvedActivities,
  getResolvedGears,
  getResolvedSnowOptions,
  getResolvedWeatherOptions,
  getSettings,
  onDbChanged,
  removeActivityOption,
  removeGearOption,
  removeResortOption,
  removeSnowOption,
  removeWeatherOption,
  renameActivityOption,
  renameGearOption,
  renameResortOption,
  renameSnowOption,
  renameWeatherOption,
  saveSettings,
} from "../data/db";
import { recalcAll } from "../data/recalc";
import { exportBackup, importBackup } from "../data/backup";
import {
  backupToGitHub,
  connectGitHub,
  DEFAULT_GITHUB_BRANCH,
  DEFAULT_GITHUB_REPO,
  disconnectGitHub,
  getGitHubSyncState,
  pullFromGitHub,
  restoreFromGitHub,
  subscribeGitHubSync,
  type GitHubProgress,
} from "../data/github";
import { checkForAppUpdate } from "../data/updater";
import { PullToRefresh } from "../components/PullToRefresh";
import { getPlatform } from "../platform";
import type { Settings } from "../data/model";

function githubProgressLabel(p: GitHubProgress): string {
  if (p.stage === "connecting") return "Connecting…";
  if (p.stage === "preparing") return "Preparing…";
  if (p.stage === "uploading") return `Uploading… ${p.done}/${p.total}`;
  if (p.stage === "committing") return "Committing…";
  if (p.stage === "downloading") return "Downloading…";
  if (p.stage === "importing") return `Importing… ${p.done}/${p.total}`;
  return "Working…";
}

type OptionCategory = "resorts" | "activities" | "gears" | "weather" | "snow";

const OPTION_TABS: { id: OptionCategory; label: string; singular: string; placeholder: string }[] = [
  { id: "resorts", label: "Resorts", singular: "resort", placeholder: "New resort name…" },
  { id: "activities", label: "Activity", singular: "activity", placeholder: "New activity (e.g. telemark)…" },
  { id: "gears", label: "Gear", singular: "gear", placeholder: "New gear (e.g. Salomon QST 100)…" },
  { id: "weather", label: "Weather", singular: "weather tag", placeholder: "New weather option…" },
  { id: "snow", label: "Snow", singular: "snow condition", placeholder: "New snow option…" },
];

export function SettingsScreen() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recalcProgress, setRecalcProgress] = useState<string | null>(null);
  const [githubProgress, setGithubProgress] = useState<GitHubProgress | null>(null);
  const [ghRepo, setGhRepo] = useState(DEFAULT_GITHUB_REPO);
  const [ghBranch, setGhBranch] = useState(DEFAULT_GITHUB_BRANCH);
  const [ghToken, setGhToken] = useState("");
  const [optTab, setOptTab] = useState<OptionCategory>("resorts");
  const [newOptionName, setNewOptionName] = useState("");
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editValue, setEditValue] = useState("");
  const [currentBuild, setCurrentBuild] = useState<{ build: number; isOta: boolean } | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const githubSync = useSyncExternalStore(subscribeGitHubSync, getGitHubSyncState, getGitHubSyncState);

  const loadSettings = () => {
    getSettings().then((s) => {
      setSettings(s);
      if (s.github?.repo) setGhRepo(s.github.repo);
      if (s.github?.branch) setGhBranch(s.github.branch);
    });
  };

  useEffect(() => {
    loadSettings();
    const unsub = onDbChanged(() => {
      loadSettings();
    });
    const updater = getPlatform().updater;
    if (updater) {
      void updater.getCurrentBuild().then((b) => setCurrentBuild(b)).catch(() => undefined);
    }
    return unsub;
  }, []);

  const persist = async (next: Settings) => {
    setSettings(next);
    await saveSettings(next, { markDirty: true });
  };

  const toast = (msg: string) => {
    setStatus(msg);
    setTimeout(() => setStatus(null), 3500);
  };

  const doRecalc = async () => {
    setBusy(true);
    setRecalcProgress("Starting…");
    try {
      const { updated, failed } = await recalcAll((done, total) => {
        setRecalcProgress(`${done} / ${total}`);
      });
      setRecalcProgress(null);
      toast(`Recalculated ${updated} ski day${updated === 1 ? "" : "s"}${failed ? ` (${failed} failed)` : ""}`);
    } catch (err) {
      setRecalcProgress(null);
      toast(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const recalcTimer = useRef<number | null>(null);
  const persistAndRecalc = (next: Settings) => {
    void persist(next);
    if (recalcTimer.current != null) clearTimeout(recalcTimer.current);
    recalcTimer.current = window.setTimeout(() => {
      recalcTimer.current = null;
      void doRecalc();
    }, 800);
  };

  useEffect(() => () => {
    if (recalcTimer.current != null) clearTimeout(recalcTimer.current);
  }, []);

  const handleExport = async () => {
    setBusy(true);
    try {
      await exportBackup();
      toast("Backup saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    const json = await getPlatform().pickBackupFile();
    if (!json) return;
    setBusy(true);
    try {
      const { imported, skipped } = await importBackup(json, "merge");
      const fresh = await getSettings();
      setSettings(fresh);
      toast(`Imported ${imported} ski days, skipped ${skipped}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(false);
    }
  };

  const activeOptionItems = (): string[] => {
    if (!settings) return [];
    if (optTab === "resorts") return settings.resorts;
    if (optTab === "activities") return getResolvedActivities(settings);
    if (optTab === "gears") return getResolvedGears(settings);
    if (optTab === "weather") return getResolvedWeatherOptions(settings);
    return getResolvedSnowOptions(settings);
  };

  const formatOptionItem = (item: string): string => {
    if (optTab === "activities") return formatActivityLabel(item);
    if (optTab === "weather") {
      const m = getWeatherDisplay(item);
      return m.icon ? `${m.icon} ${m.label}` : m.label;
    }
    if (optTab === "snow") {
      const m = getSnowDisplay(item);
      return m.icon ? `${m.icon} ${m.label}` : m.label;
    }
    return item;
  };

  const editDisplayValue = (item: string): string => {
    if (optTab === "weather") return getWeatherDisplay(item).label;
    if (optTab === "snow") return getSnowDisplay(item).label;
    return item;
  };

  const handleAddOption = async () => {
    const name = newOptionName.trim();
    if (!name || !settings) return;
    if (optTab === "resorts") {
      const updated = await addResortOption(name);
      setSettings({ ...settings, resorts: updated });
    } else if (optTab === "activities") {
      const updated = await addActivityOption(name);
      setSettings({ ...settings, activities: updated });
    } else if (optTab === "gears") {
      const updated = await addGearOption(name);
      setSettings({ ...settings, gears: updated });
    } else if (optTab === "weather") {
      const updated = await addWeatherOption(name);
      setSettings({ ...settings, weatherOptions: updated });
    } else {
      const updated = await addSnowOption(name);
      setSettings({ ...settings, snowOptions: updated });
    }
    setNewOptionName("");
  };

  const handleRenameOption = async (oldItem: string) => {
    const trimmed = editValue.trim();
    setEditingIdx(null);
    if (!trimmed || !settings || trimmed === oldItem || trimmed === editDisplayValue(oldItem)) return;
    if (optTab === "resorts") {
      const updated = await renameResortOption(oldItem, trimmed);
      setSettings({ ...settings, resorts: updated });
    } else if (optTab === "activities") {
      const updated = await renameActivityOption(oldItem, trimmed);
      setSettings({ ...settings, activities: updated });
    } else if (optTab === "gears") {
      const updated = await renameGearOption(oldItem, trimmed);
      setSettings({ ...settings, gears: updated });
    } else if (optTab === "weather") {
      const updated = await renameWeatherOption(oldItem, trimmed);
      setSettings({ ...settings, weatherOptions: updated });
    } else {
      const updated = await renameSnowOption(oldItem, trimmed);
      setSettings({ ...settings, snowOptions: updated });
    }
  };

  const handleRemoveOption = async (item: string) => {
    if (!settings) return;
    const label = formatOptionItem(item);
    const meta = OPTION_TABS.find((t) => t.id === optTab)!;
    if (!confirm(`Remove ${meta.singular} "${label}"? It will be cleared from matching ski days.`)) return;
    if (optTab === "resorts") {
      const updated = await removeResortOption(item);
      setSettings({ ...settings, resorts: updated });
    } else if (optTab === "activities") {
      const updated = await removeActivityOption(item);
      setSettings({ ...settings, activities: updated });
    } else if (optTab === "gears") {
      const updated = await removeGearOption(item);
      setSettings({ ...settings, gears: updated });
    } else if (optTab === "weather") {
      const updated = await removeWeatherOption(item);
      setSettings({ ...settings, weatherOptions: updated });
    } else {
      const updated = await removeSnowOption(item);
      setSettings({ ...settings, snowOptions: updated });
    }
  };

  const handleClearAll = async () => {
    if (!confirm("Remove ALL ski days and reset settings? This cannot be undone.")) return;
    await clearAllData();
    const fresh = await getSettings();
    setSettings(fresh);
    toast("All data removed");
  };

  const run = async (fn: () => Promise<void>, success: string) => {
    setBusy(true);
    try {
      await fn();
      if (success) toast(success);
    } catch (err) {
      setGithubProgress(null);
      toast(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const handleCheckUpdate = async () => {
    const updater = getPlatform().updater;
    if (!updater) return;
    setCheckingUpdate(true);
    try {
      const res = await checkForAppUpdate(true);
      if (res && !res.available) {
        toast(`Up to date (Build #${res.currentBuild})`);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Update check failed");
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleRefresh = async () => {
    void checkForAppUpdate(true).catch(() => undefined);
    if (getGitHubSyncState().status !== "disconnected") {
      try {
        const res = await pullFromGitHub();
        loadSettings();
        toast(res.message);
      } catch (err) {
        toast(err instanceof Error ? err.message : "GitHub pull failed");
      }
    } else {
      loadSettings();
      toast("Refreshed");
    }
  };

  if (!settings) return <div className="screen"><div className="loading">Loading…</div></div>;

  const githubConnected = settings.github?.connected ?? false;
  const githubLastBackupAt = githubSync.lastBackupAt ?? settings.github?.lastBackupAt;
  const apkUrl = getPlatform().apkUrl;
  const updater = getPlatform().updater;

  return (
    <div className="screen">
      <header className="app-header">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate("/")}>← Back</button>
        <span className="app-title">Settings</span>
      </header>

      <PullToRefresh
        onRefresh={handleRefresh}
        pullLabel={githubConnected ? "Pull down to sync" : "Pull down to refresh"}
        releaseLabel={githubConnected ? "Release to sync" : "Release to refresh"}
        refreshingLabel={githubConnected ? "Syncing…" : "Refreshing…"}
      >
        <div className="settings-body" style={{ maxWidth: 680, width: "100%", margin: "0 auto", overflow: "visible" }}>
          {status && <div className="status-toast">{status}</div>}

        <section className="settings-section">
          <h3>Units</h3>
          <div className="unit-toggle">
            {(["imperial", "metric"] as const).map((sys) => (
              <button
                key={sys}
                type="button"
                className={settings.units === sys ? "active" : ""}
                onClick={() => persist({ ...settings, units: sys })}
              >
                {sys === "imperial" ? "Imperial (ft / mi / mph)" : "Metric (m / km / km/h)"}
              </button>
            ))}
          </div>
        </section>

        <section className="settings-section">
          <h3>Date format</h3>
          <div className="unit-toggle">
            <button
              type="button"
              className={settings.dateFormat === "ymd" ? "active" : ""}
              onClick={() => persist({ ...settings, dateFormat: "ymd" })}
            >
              YYYY-MM-DD
            </button>
            <button
              type="button"
              className={settings.dateFormat === "dmy" ? "active" : ""}
              onClick={() => persist({ ...settings, dateFormat: "dmy" })}
            >
              DD.MM.YYYY
            </button>
          </div>
        </section>

        <section className="settings-section">
          <h3>Run &amp; lift detection</h3>
          <div className="settings-field-row">
            <label htmlFor="min-run-vert">Minimum run vertical drop</label>
            <div className="settings-input-group">
              <input
                id="min-run-vert"
                type="number"
                min={10}
                max={300}
                step={5}
                value={settings.minRunVertM}
                onChange={(e) => {
                  const n = Math.round(Number(e.target.value));
                  if (Number.isFinite(n)) persistAndRecalc({ ...settings, minRunVertM: Math.max(10, Math.min(300, n)) });
                }}
              />
              <span className="settings-input-unit">m</span>
            </div>
          </div>

          <div className="settings-field-row">
            <label htmlFor="run-bridge">Max mid-run pause (split longer breaks)</label>
            <div className="settings-input-group">
              <input
                id="run-bridge"
                type="number"
                min={0}
                max={3600}
                step={30}
                value={settings.runBridgeGapSec}
                onChange={(e) => {
                  const n = Math.round(Number(e.target.value));
                  if (Number.isFinite(n)) persistAndRecalc({ ...settings, runBridgeGapSec: Math.max(0, Math.min(3600, n)) });
                }}
              />
              <span className="settings-input-unit">s</span>
            </div>
          </div>

          <div className="settings-field-row">
            <label htmlFor="min-lift-vert">Minimum lift vertical gain</label>
            <div className="settings-input-group">
              <input
                id="min-lift-vert"
                type="number"
                min={10}
                max={300}
                step={5}
                value={settings.minLiftVertM}
                onChange={(e) => {
                  const n = Math.round(Number(e.target.value));
                  if (Number.isFinite(n)) persistAndRecalc({ ...settings, minLiftVertM: Math.max(10, Math.min(300, n)) });
                }}
              />
              <span className="settings-input-unit">m</span>
            </div>
          </div>

          <div className="settings-field-row">
            <label htmlFor="lift-bridge">Lift stoppage bridge gap</label>
            <div className="settings-input-group">
              <input
                id="lift-bridge"
                type="number"
                min={0}
                max={300}
                step={10}
                value={settings.liftBridgeGapSec}
                onChange={(e) => {
                  const n = Math.round(Number(e.target.value));
                  if (Number.isFinite(n)) persistAndRecalc({ ...settings, liftBridgeGapSec: Math.max(0, Math.min(300, n)) });
                }}
              />
              <span className="settings-input-unit">s</span>
            </div>
          </div>

          <p className="settings-note">
            Mid-run pauses shorter than this limit (default 600s / 10 min, without riding a lift) stay in one run while moving time excludes the pause.
            Longer mid-mountain lodge breaks become Stops and are excluded from runs and lifts.
          </p>
        </section>

        <section className="settings-section">
          <h3>Manage options</h3>
          <div className="metric-pills options-tabs" role="tablist" aria-label="Option categories">
            {OPTION_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={optTab === t.id}
                className={`metric-pill${optTab === t.id ? " active" : ""}`}
                onClick={() => {
                  setOptTab(t.id);
                  setEditingIdx(null);
                  setNewOptionName("");
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
          {(() => {
            const items = activeOptionItems();
            const tabMeta = OPTION_TABS.find((t) => t.id === optTab)!;
            return (
              <>
                <div className="sites-list">
                  {items.length === 0 && (
                    <p className="settings-note">No {tabMeta.label.toLowerCase()} options yet.</p>
                  )}
                  {items.map((item, i) => (
                    <div key={item} className="site-list-row">
                      {editingIdx === i ? (
                        <input
                          className="site-edit-input"
                          autoFocus
                          value={editValue}
                          onChange={(e) => setEditValue(e.target.value)}
                          onBlur={() => void handleRenameOption(item)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void handleRenameOption(item);
                            if (e.key === "Escape") setEditingIdx(null);
                          }}
                        />
                      ) : (
                        <span className="site-list-name">{formatOptionItem(item)}</span>
                      )}
                      <div className="site-list-actions">
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          onClick={() => {
                            setEditingIdx(i);
                            setEditValue(editDisplayValue(item));
                          }}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          style={{ color: "var(--clr-danger)" }}
                          onClick={() => void handleRemoveOption(item)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="site-add-row">
                  <input
                    className="site-add-input"
                    placeholder={tabMeta.placeholder}
                    value={newOptionName}
                    onChange={(e) => setNewOptionName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") void handleAddOption(); }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleAddOption()}
                    disabled={!newOptionName.trim()}
                  >
                    Add
                  </button>
                </div>
              </>
            );
          })()}
        </section>

        <section className="settings-section">
          <h3>Local backup</h3>
          <div className="settings-row">
            <button type="button" className="btn" onClick={handleExport} disabled={busy}>
              Export backup (JSON)
            </button>
            <button type="button" className="btn btn-ghost" onClick={handleImport} disabled={busy}>
              Import backup
            </button>
          </div>
        </section>

        <section className="settings-section">
          <h3>GitHub backup</h3>
          {!githubConnected ? (
            <div className="github-form">
              <div className="github-form-row">
                <input
                  className="site-add-input"
                  type="text"
                  placeholder="owner/repo (e.g. dlccyes/skinalyzer-data)"
                  value={ghRepo}
                  onChange={(e) => setGhRepo(e.target.value)}
                  disabled={busy}
                />
                <input
                  className="site-add-input github-branch-input"
                  type="text"
                  placeholder="main"
                  value={ghBranch}
                  onChange={(e) => setGhBranch(e.target.value)}
                  disabled={busy}
                />
              </div>
              <div className="github-form-row">
                <input
                  className="site-add-input"
                  type="password"
                  autoComplete="off"
                  placeholder="Fine-grained PAT (Contents: Read and write)"
                  value={ghToken}
                  onChange={(e) => setGhToken(e.target.value)}
                  disabled={busy}
                />
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !ghRepo.trim() || !ghToken.trim()}
                  onClick={() =>
                    run(async () => {
                      await connectGitHub(ghRepo, ghBranch, ghToken);
                      setGhToken("");
                      const s = await getSettings();
                      setSettings({ ...s });
                    }, "Connected to GitHub")
                  }
                >
                  Connect GitHub
                </button>
              </div>
              <p className="settings-note">
                Create a{" "}
                <a
                  href="https://github.com/settings/personal-access-tokens/new"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    if (getPlatform().isNative) {
                      e.preventDefault();
                      void getPlatform().openExternal("https://github.com/settings/personal-access-tokens/new");
                    }
                  }}
                >
                  fine-grained PAT
                </a>{" "}
                scoped only to your private backup repo with Contents: Read and write. The token stays on this device and is never included in backups.
              </p>
            </div>
          ) : (
            <>
              <p className="settings-note">
                Repo: <code>{settings.github?.repo}</code> ({settings.github?.branch || DEFAULT_GITHUB_BRANCH})
              </p>
              <div className="settings-row">
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await backupToGitHub((p) => setGithubProgress(p));
                      setGithubProgress(null);
                      const s = await getSettings();
                      setSettings({ ...s });
                    }, "Backup pushed to GitHub")
                  }
                >
                  {githubProgress && githubProgress.stage !== "downloading" && githubProgress.stage !== "importing"
                    ? githubProgressLabel(githubProgress)
                    : "Back up now"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={async () => {
                    const mode = confirm("Replace all local data with GitHub backup? (Cancel to merge)") ? "replace" : "merge";
                    await run(async () => {
                      const { imported, skipped } = await restoreFromGitHub(mode, (p) => setGithubProgress(p));
                      setGithubProgress(null);
                      const s = await getSettings();
                      setSettings({ ...s });
                      toast(`Restored: ${imported} imported, ${skipped} skipped`);
                    }, "");
                  }}
                >
                  {githubProgress && (githubProgress.stage === "downloading" || githubProgress.stage === "importing")
                    ? githubProgressLabel(githubProgress)
                    : "Import backup from GitHub"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await disconnectGitHub();
                      const s = await getSettings();
                      setSettings({ ...s });
                    }, "Disconnected GitHub")
                  }
                >
                  Disconnect
                </button>
              </div>
              {githubLastBackupAt && (
                <p className="settings-note">
                  Last backup: {new Date(githubLastBackupAt).toLocaleString()}
                  {githubSync.status === "synced" && " · Up to date"}
                  {githubSync.status === "pending" && " · Auto-backup scheduled…"}
                  {githubSync.status === "backing_up" && " · Backing up…"}
                  {githubSync.status === "pulling" && " · Pulling…"}
                  {githubSync.status === "error" && ` · Auto-backup failed${githubSync.error ? ` (${githubSync.error})` : ""}`}
                </p>
              )}
              {!githubLastBackupAt && (
                <p className="settings-note">
                  {githubSync.status === "pending" && "Auto-backup scheduled…"}
                  {githubSync.status === "backing_up" && "Backing up…"}
                  {githubSync.status === "pulling" && "Pulling…"}
                  {githubSync.status === "error" && `Auto-backup failed${githubSync.error ? `: ${githubSync.error}` : ""}`}
                </p>
              )}
              <p className="settings-note">
                Changes push silently after edits on both web and Android. Pull down on the list or Settings screen to sync from GitHub.
              </p>
            </>
          )}
        </section>

        {(updater || apkUrl) && (
          <section className="settings-section">
            <div className="section-head">
              <h3>Android App &amp; Updates</h3>
              {currentBuild && (
                <span className="build-badge">
                  Build #{currentBuild.build}
                  {currentBuild.isOta ? " (OTA)" : ""}
                </span>
              )}
            </div>
            <div className="settings-row">
              {updater && (
                <button
                  type="button"
                  className="btn"
                  disabled={checkingUpdate || busy}
                  onClick={() => void handleCheckUpdate()}
                >
                  {checkingUpdate ? "Checking…" : "Check for Updates"}
                </button>
              )}
              {apkUrl && (
                <a
                  className={updater ? "btn btn-ghost" : "btn"}
                  href={apkUrl}
                  download
                  style={{ textDecoration: "none" }}
                  onClick={(e) => {
                    const p = getPlatform();
                    if (p.isNative) {
                      e.preventDefault();
                      void p.openExternal(apkUrl);
                    }
                  }}
                >
                  {updater ? "Download APK manually" : "📲 Download Android app"}
                </a>
              )}
            </div>
            <p className="settings-note">
              {updater
                ? "Updates install in-app automatically (instant OTA for UI updates, or in-app APK install for native updates)."
                : "Enable \"Install unknown apps\" for your browser to sideload. Future updates install directly inside the Android app."}
            </p>
          </section>
        )}

        <section className="settings-section">
          <h3>Maintenance</h3>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={doRecalc}>
            {recalcProgress ? `Recalculating… ${recalcProgress}` : "Recalculate all sessions"}
          </button>
          <p className="settings-note">
            Re-runs ski analysis on all stored GPX tracks using current thresholds while keeping your resorts, gear, weather, snow, and notes.
          </p>
        </section>

        <section className="settings-section">
          <h3>Data</h3>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ color: "var(--clr-danger)", borderColor: "var(--clr-danger)" }}
            disabled={busy}
            onClick={handleClearAll}
          >
            Remove all data
          </button>
          <p className="settings-note">Clears all stored ski days, GPX tracks, and settings in this browser.</p>
        </section>

        <section className="settings-section">
          <h3>About</h3>
          <p className="settings-note">
            Skinalyzer · pure-frontend ski &amp; snowboard GPX analyzer, logbook, and multi-day heatmap.
          </p>
        </section>
        </div>
      </PullToRefresh>
    </div>
  );
}
