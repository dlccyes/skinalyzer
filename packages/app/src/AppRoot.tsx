import { useEffect, useMemo } from "react";
import { createHashRouter, RouterProvider } from "react-router-dom";
import { SessionsListScreen } from "./screens/SessionsListScreen";
import { SessionDetailScreen } from "./screens/SessionDetailScreen";
import { HeatmapScreen } from "./screens/HeatmapScreen";
import { ManualSessionScreen } from "./screens/ManualSessionScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { initAutoBackup } from "./data/drive";

export function AppRoot() {
  useEffect(() => initAutoBackup(), []);

  const router = useMemo(
    () =>
      createHashRouter([
        { path: "/", element: <SessionsListScreen /> },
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
    </ErrorBoundary>
  );
}
