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

let initialized = false;

async function ensureInitialized(): Promise<void> {
  if (initialized) return;
  await GoogleAuth.initialize();
  initialized = true;
}

async function getToken(): Promise<string> {
  await ensureInitialized();
  const auth = await GoogleAuth.refresh();
  return auth.accessToken;
}

async function uploadWithToken(
  token: string,
  onProgress?: (p: DriveProgress) => void,
): Promise<void> {
  const uploadStart = Date.now();
  onProgress?.({ stage: "preparing" });
  const json = await createBackupJson((done, total) =>
    onProgress?.({ stage: "importing", done, total }),
  );
  onProgress?.({ stage: "uploading" });
  const existingId = await findBackupFile(token);
  await uploadToDrive(token, json, existingId);
  const settings = await getSettings();
  const editedDuringUpload = (settings.lastModifiedAt ?? 0) > uploadStart;
  settings.lastBackupAt = editedDuringUpload ? uploadStart : Date.now();
  await saveSettings(settings);
}

function isAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /not logged in|401|403|unauthorized|invalid_grant/i.test(msg);
}

export const mobileDrive: DriveAdapter = {
  connect: async () => {
    await ensureInitialized();
    await GoogleAuth.signIn();
    const settings = await getSettings();
    settings.drive = { connected: true, connectedAt: Date.now() };
    await saveSettings(settings);
  },

  disconnect: async () => {
    await ensureInitialized();
    try {
      await GoogleAuth.signOut();
    } catch {
      // Ignore if already signed out at OS level
    }
    const settings = await getSettings();
    settings.drive = { connected: false };
    await saveSettings(settings);
  },

  canBackupSilently: () => true,

  backupNow: async (onProgress?: (p: DriveProgress) => void) => {
    onProgress?.({ stage: "authorizing" });
    let token: string;
    try {
      token = await getToken();
    } catch (err) {
      if (isAuthError(err)) {
        await ensureInitialized();
        const user = await GoogleAuth.signIn();
        token = user.authentication.accessToken;
      } else {
        throw err;
      }
    }
    await uploadWithToken(token, onProgress);
  },

  backupSilently: async () => {
    let token: string;
    try {
      token = await getToken();
    } catch (err) {
      if (isAuthError(err)) return "needs_auth";
      throw err;
    }
    try {
      await uploadWithToken(token);
      return "uploaded";
    } catch (err) {
      if (isAuthError(err)) return "needs_auth";
      throw err;
    }
  },

  restore: async (mode, onProgress?: (p: DriveProgress) => void) => {
    onProgress?.({ stage: "authorizing" });
    const token = await getToken();
    onProgress?.({ stage: "downloading" });
    const fileId = await findBackupFile(token);
    if (!fileId) throw new Error("No backup found in Google Drive");
    const json = await downloadFromDrive(token, fileId);
    return importBackup(
      json,
      mode,
      (done, total) => onProgress?.({ stage: "importing", done, total }),
      { fromDrive: true },
    );
  },

  maybeAutoBackup: async () => {
    try {
      await mobileDrive.backupSilently();
    } catch {
      // Non-fatal
    }
  },
};
