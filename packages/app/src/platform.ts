export interface StorageAdapter {
  readRaw(): Promise<string | null>;
  writeRaw(json: string): Promise<void>;
}

export interface SecretAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface TrackAdapter {
  saveTrack(id: string, ext: string, text: string): Promise<string>;
  readTrack(ref: string): Promise<string>;
  deleteTrack(ref: string): Promise<void>;
  clearAll(): Promise<void>;
}

export type DriveProgress =
  | { stage: "authorizing" }
  | { stage: "preparing" }
  | { stage: "uploading" }
  | { stage: "downloading" }
  | { stage: "importing"; done: number; total: number };

export interface DriveAdapter {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  backupNow(onProgress?: (p: DriveProgress) => void): Promise<void>;
  /**
   * Silent background backup that never opens an interactive login/consent popup.
   * Returns "uploaded" on success or "needs_auth" if no silent token is available.
   */
  backupSilently(): Promise<"uploaded" | "needs_auth">;
  /**
   * Returns true if the platform currently has a silent credential available
   * (Android Google Play Services always can; Web only while its cached 1h token is valid).
   */
  canBackupSilently(): boolean;
  restore(
    mode: "merge" | "replace",
    onProgress?: (p: DriveProgress) => void,
  ): Promise<{ imported: number; skipped: number }>;
  maybeAutoBackup(): Promise<void>;
}

export interface PickedTrackFile {
  name: string;
  text: string;
}

export interface Platform {
  storage: StorageAdapter;
  tracks: TrackAdapter;
  drive: DriveAdapter;
  secrets?: SecretAdapter;
  pickTrackFiles(): Promise<PickedTrackFile[]>;
  saveBackupFile(name: string, json: string): Promise<void>;
  pickBackupFile(): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  apkUrl?: string;
  isNative?: boolean;
  loadSampleTrack?(): Promise<PickedTrackFile>;
}

export const DEFAULT_APK_URL =
  "https://github.com/dlccyes/skinalyzer/releases/download/android-latest/skinalyzer.apk";

let current: Platform | null = null;

export function initPlatform(p: Platform): void {
  current = { ...p, apkUrl: p.apkUrl || DEFAULT_APK_URL };
}

export function getPlatform(): Platform {
  if (!current) throw new Error("Platform not initialized — call initPlatform() first.");
  return current;
}
