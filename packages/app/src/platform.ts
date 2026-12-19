import type { ActivityType, Fix, UnitSystem } from "@skinalyzer/core";

export interface StorageAdapter {
  readRaw(): Promise<string | null>;
  writeRaw(json: string): Promise<void>;
  /** Shared browser storage can reconcile another tab's writes in one transaction. */
  updateRaw?(update: (current: string | null) => string): Promise<void>;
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

export interface PickedTrackFile {
  name: string;
  text: string;
}

export interface UpdateCheckResult {
  available: boolean;
  mode: "ota" | "apk";
  currentBuild: number;
  latestBuild: number;
  notes?: string;
  commit?: string;
  bundleUrl?: string;
  apkUrl?: string;
}

export interface UpdateProgress {
  stage: "downloading" | "extracting" | "installing";
  percent: number;
}

export interface UpdaterAdapter {
  getCurrentBuild(): Promise<{ build: number; nativeVersion: number; isOta: boolean }>;
  checkForUpdate(): Promise<UpdateCheckResult>;
  installUpdate(info: UpdateCheckResult, onProgress?: (p: UpdateProgress) => void): Promise<void>;
  notifyAppReady?(): Promise<void>;
}

export interface LiveTrackerStatus {
  active: boolean;
  paused: boolean;
  startedAt: number;
  pausedDurationMs: number;
  activity: ActivityType;
  gear: string;
  units: UnitSystem;
  fixCount: number;
  barometerActive: boolean;
  providerEnabled?: boolean;
  hasUnfinishedTrack: boolean;
  lastAccuracy?: number;
  lastFix?: Fix;
}

export interface LiveTrackerPermissions {
  location: string;
  notifications: string;
}

export interface LiveTrackerStartOptions {
  activity: ActivityType;
  gear?: string;
  units: UnitSystem;
}

export interface LiveTrackerFixEvent {
  fix: Fix;
  fixCount: number;
  barometerActive: boolean;
}

export interface LiveTrackerGpsStatusEvent {
  accuracyH: number;
  hasLock: boolean;
  providerEnabled: boolean;
}

export interface LiveTrackerAdapter {
  /** True when backed by a native foreground service that survives screen-off. */
  isBackgroundCapable: boolean;
  checkPermissions(): Promise<LiveTrackerPermissions>;
  requestPermissions(): Promise<LiveTrackerPermissions>;
  getBatteryOptimizationStatus?(): Promise<{ ignoring: boolean }>;
  requestIgnoreBatteryOptimizations?(): Promise<void>;
  start(opts: LiveTrackerStartOptions): Promise<LiveTrackerStatus>;
  pause(): Promise<LiveTrackerStatus>;
  resume(): Promise<LiveTrackerStatus>;
  stop(): Promise<LiveTrackerStatus>;
  getStatus(): Promise<LiveTrackerStatus>;
  getFixes(sinceIndex?: number): Promise<{ fixes: Fix[]; totalCount: number }>;
  updateNotification?(opts: { title: string; text: string }): Promise<void>;
  clearSession(): Promise<void>;
  subscribe(handlers: {
    onFix?: (ev: LiveTrackerFixEvent) => void;
    onGpsStatus?: (ev: LiveTrackerGpsStatusEvent) => void;
    onStateChange?: (status: LiveTrackerStatus) => void;
  }): () => void;
}

export interface Platform {
  storage: StorageAdapter;
  tracks: TrackAdapter;
  secrets?: SecretAdapter;
  updater?: UpdaterAdapter;
  tracker?: LiveTrackerAdapter;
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

export const DEFAULT_UPDATE_MANIFEST_URL =
  "https://github.com/dlccyes/skinalyzer/releases/download/android-latest/latest.json";

let current: Platform | null = null;

export function initPlatform(p: Platform): void {
  current = { ...p, apkUrl: p.apkUrl || DEFAULT_APK_URL };
}

export function getPlatform(): Platform {
  if (!current) throw new Error("Platform not initialized - call initPlatform() first.");
  return current;
}
