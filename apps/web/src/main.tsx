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

initPlatform({
  storage: webStorage,
  tracks: webTracks,
  pickTrackFiles: webPickTrackFiles,
  saveBackupFile: webSaveBackupFile,
  pickBackupFile: webPickBackupFile,
  loadSampleTrack: webLoadSampleTrack,
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot />
  </StrictMode>,
);
