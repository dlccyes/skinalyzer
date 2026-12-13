export { AppRoot } from "./AppRoot";
export { initPlatform, getPlatform, DEFAULT_APK_URL } from "./platform";
export type {
  Platform,
  StorageAdapter,
  SecretAdapter,
  TrackAdapter,
  DriveAdapter,
  DriveProgress,
  PickedTrackFile,
} from "./platform";
export { createBackupJson, importBackup } from "./data/backup";
export { getSettings, saveSettings } from "./data/db";
export {
  getDriveSyncState,
  subscribeDriveSync,
  type DriveSyncState,
  type DriveSyncStatus,
} from "./data/drive";
export {
  DEFAULT_GITHUB_REPO,
  DEFAULT_GITHUB_BRANCH,
  getGitHubSyncState,
  subscribeGitHubSync,
  connectGitHub,
  disconnectGitHub,
  backupToGitHub,
  restoreFromGitHub,
  type GitHubProgress,
  type GitHubSyncState,
  type GitHubSyncStatus,
} from "./data/github";
export { findBackupFile, uploadToDrive, downloadFromDrive, BACKUP_FILE_NAME } from "./data/drive-rest";
export * from "./data/model";
