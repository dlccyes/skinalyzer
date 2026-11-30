import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "leaflet/dist/leaflet.css";
import "@skinalyzer/ui/styles.css";
import "@skinalyzer/app/shell.css";
import { AppRoot, initPlatform } from "@skinalyzer/app";
import { webStorage } from "./platform/storage";
import { webTracks } from "./platform/tracks";
import {
  webLoadSampleTrack,
  webPickBackupFile,
  webPickTrackFiles,
  webSaveBackupFile,
} from "./platform/files";
import { webDrive } from "./platform/drive";

const APK_URL =
  (import.meta.env.VITE_APK_URL as string | undefined) ??
  "https://github.com/dlccyes/skinalyzer/releases/download/android-latest/app-debug.apk";

initPlatform({
  storage: webStorage,
  tracks: webTracks,
  drive: webDrive,
  pickTrackFiles: webPickTrackFiles,
  saveBackupFile: webSaveBackupFile,
  pickBackupFile: webPickBackupFile,
  openExternal: (url) => {
    window.open(url, "_blank", "noopener,noreferrer");
    return Promise.resolve();
  },
  apkUrl: APK_URL,
  loadSampleTrack: webLoadSampleTrack,
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot />
  </StrictMode>,
);
