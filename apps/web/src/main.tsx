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
import { createWebLiveTracker } from "./platform/tracker";

initPlatform({
  storage: webStorage,
  tracks: webTracks,
  tracker: createWebLiveTracker(),
  pickTrackFiles: webPickTrackFiles,
  saveBackupFile: webSaveBackupFile,
  pickBackupFile: webPickBackupFile,
  openExternal: (url) => {
    window.open(url, "_blank", "noopener,noreferrer");
    return Promise.resolve();
  },
  apkUrl: import.meta.env.VITE_APK_URL as string | undefined,
  loadSampleTrack: webLoadSampleTrack,
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot />
  </StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("./sw.js").catch(() => undefined);
  });
}
