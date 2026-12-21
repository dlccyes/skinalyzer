import "leaflet/dist/leaflet.css";
import "@skinalyzer/ui/styles.css";
import "@skinalyzer/app/shell.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App as CapApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import {
  AppRoot,
  DEFAULT_APK_URL,
  DEFAULT_UPDATE_MANIFEST_URL,
  initPlatform,
  maybeGitHubAutoBackup,
  type UpdateCheckResult,
  type UpdateProgress,
} from "@skinalyzer/app";
import { mobileStorage } from "./platform/storage";
import { mobileTracks } from "./platform/tracks";
import { mobilePickBackupFile, mobilePickTrackFiles, mobileSaveBackupFile } from "./platform/files";
import { createMobileLiveTracker } from "./platform/tracker";

interface AppUpdaterNativePlugin {
  getInstalledInfo(): Promise<{ build: number; nativeVersion: number; isOta: boolean }>;
  notifyAppReady(): Promise<void>;
  checkUpdate(opts: { manifestUrl: string }): Promise<UpdateCheckResult>;
  applyOtaUpdate(opts: { url: string; build: number }): Promise<void>;
  downloadAndInstallApk(opts: { url: string }): Promise<void>;
  addListener(
    eventName: "updateProgress",
    listenerFunc: (p: UpdateProgress) => void,
  ): Promise<PluginListenerHandle>;
}

const AppUpdater = registerPlugin<AppUpdaterNativePlugin>("AppUpdater");
const isNative = Capacitor.isNativePlatform();

initPlatform({
  storage: mobileStorage,
  tracks: mobileTracks,
  secrets: {
    get: async (key) => (await Preferences.get({ key })).value,
    set: async (key, value) => { await Preferences.set({ key, value }); },
    remove: async (key) => { await Preferences.remove({ key }); },
  },
  updater: isNative
    ? {
        getCurrentBuild: () => AppUpdater.getInstalledInfo(),
        notifyAppReady: () => AppUpdater.notifyAppReady(),
        checkForUpdate: () => {
          const base =
            (import.meta.env.VITE_UPDATE_MANIFEST_URL as string | undefined) ||
            DEFAULT_UPDATE_MANIFEST_URL;
          const sep = base.includes("?") ? "&" : "?";
          return AppUpdater.checkUpdate({
            manifestUrl: `${base}${sep}t=${Date.now()}`,
          });
        },
        installUpdate: async (info, onProgress) => {
          const handle = onProgress
            ? await AppUpdater.addListener("updateProgress", onProgress)
            : null;
          try {
            if (info.mode === "ota" && info.bundleUrl) {
              await AppUpdater.applyOtaUpdate({ url: info.bundleUrl, build: info.latestBuild });
            } else {
              const apk = info.apkUrl || DEFAULT_APK_URL;
              await AppUpdater.downloadAndInstallApk({ url: apk });
            }
          } finally {
            await handle?.remove();
          }
        },
      }
    : undefined,
  pickTrackFiles: mobilePickTrackFiles,
  saveBackupFile: mobileSaveBackupFile,
  pickBackupFile: mobilePickBackupFile,
  openExternal: (url) => Browser.open({ url }),
  tracker: createMobileLiveTracker(),
  apkUrl: import.meta.env.VITE_APK_URL as string | undefined,
  isNative,
});

CapApp.addListener("backButton", ({ canGoBack }) => {
  if (canGoBack) {
    window.history.back();
  } else {
    CapApp.exitApp();
  }
});

CapApp.addListener("appStateChange", () => {
  void maybeGitHubAutoBackup();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot />
  </StrictMode>,
);
