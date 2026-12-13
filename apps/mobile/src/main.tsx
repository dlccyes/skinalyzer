import "leaflet/dist/leaflet.css";
import "@skinalyzer/ui/styles.css";
import "@skinalyzer/app/shell.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App as CapApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { AppRoot, initPlatform } from "@skinalyzer/app";
import { mobileStorage } from "./platform/storage";
import { mobileTracks } from "./platform/tracks";
import { mobilePickBackupFile, mobilePickTrackFiles, mobileSaveBackupFile } from "./platform/files";
import { mobileDrive } from "./platform/drive";

const APK_URL =
  (import.meta.env.VITE_APK_URL as string | undefined) ??
  "https://github.com/dlccyes/skinalyzer/releases/download/android-latest/app-debug.apk";

initPlatform({
  storage: mobileStorage,
  tracks: mobileTracks,
  drive: mobileDrive,
  pickTrackFiles: mobilePickTrackFiles,
  saveBackupFile: mobileSaveBackupFile,
  pickBackupFile: mobilePickBackupFile,
  openExternal: (url) => Browser.open({ url }),
  apkUrl: APK_URL,
  isNative: true,
});

CapApp.addListener("backButton", ({ canGoBack }) => {
  if (canGoBack) {
    window.history.back();
  } else {
    CapApp.exitApp();
  }
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot />
  </StrictMode>,
);
