import { GoogleAuth } from "@codetrix-studio/capacitor-google-auth";
import type { DriveAdapter, DriveProgress } from "@skinalyzer/app";
import {
  createBackupJson,
  downloadFromDrive,
  findBackupFile,
  getSettings,
  importBackup,
  saveSettings,
  uploadToDrive,
} from "@skinalyzer/app";

async function getToken(): Promise<string> {
  const auth = await GoogleAuth.refresh();
  return auth.accessToken;
}

export const mobileDrive: DriveAdapter = {
  connect: async () => {
    await GoogleAuth.initialize();
    await GoogleAuth.signIn();
    const settings = await getSettings();
    settings.drive = { connected: true };
    await saveSettings(settings);
  },

  disconnect: async () => {
    await GoogleAuth.signOut();
    const settings = await getSettings();
    settings.drive = { connected: false };
    await saveSettings(settings);
  },

  backupNow: async (onProgress?: (p: DriveProgress) => void) => {
    onProgress?.({ stage: "preparing" });
    const token = await getToken();
    const json = await createBackupJson((done, total) =>
      onProgress?.({ stage: "importing", done, total }),
    );
    onProgress?.({ stage: "uploading" });
    const existingId = await findBackupFile(token);
    await uploadToDrive(token, json, existingId);
    const settings = await getSettings();
    settings.lastBackupAt = Date.now();
    await saveSettings(settings);
  },

  restore: async (mode, onProgress?: (p: DriveProgress) => void) => {
    onProgress?.({ stage: "downloading" });
    const token = await getToken();
    const fileId = await findBackupFile(token);
    if (!fileId) throw new Error("No backup found in Google Drive");
    const json = await downloadFromDrive(token, fileId);
    return importBackup(json, mode, (done, total) =>
      onProgress?.({ stage: "importing", done, total }),
    );
  },

  maybeAutoBackup: async () => {
    const settings = await getSettings();
    if (!settings.drive?.connected) return;
    const elapsed = Date.now() - (settings.lastBackupAt ?? 0);
    if (elapsed < 24 * 60 * 60 * 1000) return;
    try {
      await mobileDrive.backupNow();
    } catch {
      // Non-fatal
    }
  },
};
