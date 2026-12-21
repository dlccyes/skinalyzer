import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createHashRouter, RouterProvider } from "react-router-dom";
import { SessionsListScreen } from "./screens/SessionsListScreen";
import { SessionDetailScreen } from "./screens/SessionDetailScreen";
import { RecordsScreen } from "./screens/RecordsScreen";
import { ResortsScreen } from "./screens/ResortsScreen";
import { ResortDetailScreen } from "./screens/ResortDetailScreen";
import { TrailsScreen } from "./screens/TrailsScreen";
import { TrailDetailScreen } from "./screens/TrailDetailScreen";
import { HeatmapScreen } from "./screens/HeatmapScreen";
import { LiveTrackScreen } from "./screens/LiveTrackScreen";
import { ManualSessionScreen } from "./screens/ManualSessionScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { UpdateModal } from "./components/UpdateModal";
import { refreshSharedDb } from "./data/db";
import { initGitHubAutoBackup } from "./data/github";
import {
  checkForAppUpdate,
  dismissAppUpdate,
  getUpdateModalInfo,
  subscribeUpdateModal,
} from "./data/updater";
import { getPlatform } from "./platform";

export function AppRoot() {
  const updateInfo = useSyncExternalStore(
    subscribeUpdateModal,
    getUpdateModalInfo,
    getUpdateModalInfo,
  );

  useEffect(() => {
    const stopGitHub = initGitHubAutoBackup();
    void getPlatform().updater?.notifyAppReady?.();

    const timer = window.setTimeout(() => {
      void checkForAppUpdate(false);
    }, 1500);

    const onVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        void refreshSharedDb();
        void checkForAppUpdate(false);
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }

    return () => {
      stopGitHub();
      window.clearTimeout(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, []);

  const router = useMemo(
    () =>
      createHashRouter([
        { path: "/", element: <SessionsListScreen /> },
        { path: "/resorts", element: <ResortsScreen /> },
        { path: "/resorts/:name", element: <ResortDetailScreen /> },
        { path: "/trails", element: <TrailsScreen /> },
        { path: "/trails/:name", element: <TrailDetailScreen /> },
        { path: "/records", element: <RecordsScreen /> },
        { path: "/live", element: <LiveTrackScreen /> },
        { path: "/heatmap", element: <HeatmapScreen /> },
        { path: "/session/new", element: <ManualSessionScreen /> },
        { path: "/session/:id", element: <SessionDetailScreen /> },
        { path: "/session/:id/edit", element: <ManualSessionScreen /> },
        { path: "/settings", element: <SettingsScreen /> },
      ]),
    [],
  );

  return (
    <ErrorBoundary>
      <RouterProvider router={router} />
      {updateInfo && <UpdateModal info={updateInfo} onClose={dismissAppUpdate} />}
    </ErrorBoundary>
  );
}
