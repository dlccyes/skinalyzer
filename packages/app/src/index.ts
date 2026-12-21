export { AppRoot } from "./AppRoot";
export {
  initPlatform,
  getPlatform,
  DEFAULT_APK_URL,
  DEFAULT_UPDATE_MANIFEST_URL,
} from "./platform";
export type {
  Platform,
  StorageAdapter,
  SecretAdapter,
  TrackAdapter,
  UpdateCheckResult,
  UpdateProgress,
  UpdaterAdapter,
  LiveTrackerAdapter,
  LiveTrackerStatus,
  LiveTrackerPermissions,
  LiveTrackerStartOptions,
  LiveTrackerFixEvent,
  LiveTrackerGpsStatusEvent,
  PickedTrackFile,
} from "./platform";
export { createBackupJson, importBackup } from "./data/backup";
export { getSettings, saveSettings, onDbChanged } from "./data/db";
export {
  DEFAULT_GITHUB_REPO,
  DEFAULT_GITHUB_BRANCH,
  getGitHubSyncState,
  subscribeGitHubSync,
  connectGitHub,
  disconnectGitHub,
  backupToGitHub,
  maybeGitHubAutoBackup,
  pullFromGitHub,
  restoreFromGitHub,
  type GitHubProgress,
  type GitHubSyncState,
  type GitHubSyncStatus,
} from "./data/github";
export {
  checkForAppUpdate,
  offerAppUpdate,
  dismissAppUpdate,
  getUpdateModalInfo,
  subscribeUpdateModal,
} from "./data/updater";
export * from "./data/model";
