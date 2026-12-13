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

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const GOOGLE_CLIENT_ID =
  (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ??
  "9736763852-1v516roq6lmohpj8o2vgenn616i3c8gq.apps.googleusercontent.com";
const GIS_SCRIPT_URL = "https://accounts.google.com/gsi/client";
const TOKEN_KEY = "skinalyzer.googleDriveToken";

interface StoredToken {
  accessToken: string;
  expiresAt: number;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}

interface TokenClientError {
  type?: string;
  message?: string;
}

type TokenClient = {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
  callback?: (response: TokenResponse) => void;
  error_callback?: (error: TokenClientError) => void;
};

type GoogleIdentity = {
  accounts: {
    oauth2: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (response: TokenResponse) => void;
        error_callback?: (error: TokenClientError) => void;
      }) => TokenClient;
    };
  };
};

declare global {
  interface Window {
    google?: GoogleIdentity;
  }
}

let tokenClient: TokenClient | null = null;
let scriptPromise: Promise<void> | null = null;

function readStoredToken(): StoredToken | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const token = JSON.parse(raw) as StoredToken;
    if (token.expiresAt > Date.now() + 60_000) return token;
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    return null;
  } catch {
    return null;
  }
}

function storeToken(accessToken: string, expiresIn = 3600): void {
  const payload = JSON.stringify({ accessToken, expiresAt: Date.now() + expiresIn * 1000 });
  try {
    localStorage.setItem(TOKEN_KEY, payload);
  } catch {
    sessionStorage.setItem(TOKEN_KEY, payload);
  }
}

function clearStoredToken(): void {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

function loadGoogleIdentity(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Google sign-in script failed to load")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Google sign-in script failed to load"));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

async function requestTokenInteractive(prompt: string): Promise<string> {
  if (!GOOGLE_CLIENT_ID) {
    throw new Error("Google Drive is not configured. Set VITE_GOOGLE_CLIENT_ID to a Web OAuth client ID.");
  }
  await loadGoogleIdentity();
  if (!window.google) throw new Error("Google sign-in is not available");

  return new Promise((resolve, reject) => {
    tokenClient =
      tokenClient ??
      window.google!.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: DRIVE_SCOPE,
        callback: () => undefined,
        error_callback: () => undefined,
      });
    tokenClient.callback = (response) => {
      if (response.error || !response.access_token) {
        reject(new Error(response.error || "Google Drive authorization failed"));
        return;
      }
      storeToken(response.access_token, response.expires_in);
      resolve(response.access_token);
    };
    tokenClient.error_callback = (err) => {
      if (err.type === "popup_closed") {
        reject(new Error("Google sign-in canceled"));
      } else if (err.type === "popup_failed_to_open") {
        reject(new Error("Popup blocked: allow popups and try again"));
      } else {
        reject(new Error(err.message || err.type || "Google Drive authorization failed"));
      }
    };
    tokenClient.requestAccessToken({ prompt });
  });
}

async function getToken(prompt = ""): Promise<string> {
  const stored = readStoredToken();
  if (stored) return stored.accessToken;
  try {
    return await requestTokenInteractive(prompt);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (prompt === "" && /consent_required|interaction_required|login_required/i.test(msg)) {
      return requestTokenInteractive("consent");
    }
    throw err;
  }
}

function isTokenRejected(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b401\b/.test(msg);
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

export const webDrive: DriveAdapter = {
  connect: async () => {
    clearStoredToken();
    await requestTokenInteractive("consent");
    const settings = await getSettings();
    settings.drive = { connected: true, connectedAt: Date.now() };
    await saveSettings(settings);
  },

  disconnect: async () => {
    clearStoredToken();
    const settings = await getSettings();
    settings.drive = { connected: false };
    await saveSettings(settings);
  },

  canBackupSilently: () => readStoredToken() !== null,

  backupNow: async (onProgress?: (p: DriveProgress) => void) => {
    onProgress?.({ stage: "authorizing" });
    const token = await getToken("");
    try {
      await uploadWithToken(token, onProgress);
    } catch (err) {
      if (isTokenRejected(err)) {
        clearStoredToken();
        onProgress?.({ stage: "authorizing" });
        const freshToken = await requestTokenInteractive("");
        await uploadWithToken(freshToken, onProgress);
        return;
      }
      throw err;
    }
  },

  backupSilently: async () => {
    const stored = readStoredToken();
    if (!stored) return "needs_auth";
    try {
      await uploadWithToken(stored.accessToken);
      return "uploaded";
    } catch (err) {
      if (isTokenRejected(err)) {
        clearStoredToken();
        return "needs_auth";
      }
      throw err;
    }
  },

  restore: async (mode, onProgress?: (p: DriveProgress) => void) => {
    const download = async (token: string) => {
      onProgress?.({ stage: "downloading" });
      const fileId = await findBackupFile(token);
      if (!fileId) throw new Error("No backup found in Google Drive");
      return downloadFromDrive(token, fileId);
    };
    onProgress?.({ stage: "authorizing" });
    const token = await getToken("");
    let json: string;
    try {
      json = await download(token);
    } catch (err) {
      if (isTokenRejected(err)) {
        clearStoredToken();
        onProgress?.({ stage: "authorizing" });
        const freshToken = await requestTokenInteractive("");
        json = await download(freshToken);
      } else {
        throw err;
      }
    }
    return importBackup(
      json,
      mode,
      (done, total) => onProgress?.({ stage: "importing", done, total }),
      { fromDrive: true },
    );
  },

  maybeAutoBackup: async () => {
    try {
      await webDrive.backupSilently();
    } catch {
      // Non-fatal
    }
  },
};
