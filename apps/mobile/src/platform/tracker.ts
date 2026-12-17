import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { Fix } from "@skinalyzer/core";
import type {
  LiveTrackerAdapter,
  LiveTrackerFixEvent,
  LiveTrackerGpsStatusEvent,
  LiveTrackerPermissions,
  LiveTrackerStartOptions,
  LiveTrackerStatus,
} from "@skinalyzer/app";

interface LiveTrackerNativePlugin {
  checkTrackingPermissions(): Promise<LiveTrackerPermissions>;
  requestTrackingPermissions(): Promise<LiveTrackerPermissions>;
  getBatteryOptimizationStatus(): Promise<{ ignoring: boolean }>;
  requestIgnoreBatteryOptimizations(): Promise<void>;
  start(opts: LiveTrackerStartOptions): Promise<LiveTrackerStatus>;
  pause(): Promise<LiveTrackerStatus>;
  resume(): Promise<LiveTrackerStatus>;
  stop(): Promise<LiveTrackerStatus>;
  getStatus(): Promise<LiveTrackerStatus>;
  getFixes(opts: { sinceIndex?: number }): Promise<{ fixes: Fix[]; totalCount: number }>;
  updateNotification(opts: { title: string; text: string }): Promise<void>;
  clearSession(): Promise<void>;
  addListener(
    eventName: "fix",
    listenerFunc: (ev: LiveTrackerFixEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "gpsStatus",
    listenerFunc: (ev: LiveTrackerGpsStatusEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "stateChange",
    listenerFunc: (ev: LiveTrackerStatus) => void,
  ): Promise<PluginListenerHandle>;
}

const LiveTrackerNative = registerPlugin<LiveTrackerNativePlugin>("LiveTracker");

export function createMobileLiveTracker(): LiveTrackerAdapter | undefined {
  if (!Capacitor.isNativePlatform()) {
    return undefined;
  }

  return {
    isBackgroundCapable: true,
    checkPermissions: () => LiveTrackerNative.checkTrackingPermissions(),
    requestPermissions: () => LiveTrackerNative.requestTrackingPermissions(),
    getBatteryOptimizationStatus: () => LiveTrackerNative.getBatteryOptimizationStatus(),
    requestIgnoreBatteryOptimizations: () => LiveTrackerNative.requestIgnoreBatteryOptimizations(),
    start: (opts) => LiveTrackerNative.start(opts),
    pause: () => LiveTrackerNative.pause(),
    resume: () => LiveTrackerNative.resume(),
    stop: () => LiveTrackerNative.stop(),
    getStatus: () => LiveTrackerNative.getStatus(),
    getFixes: (sinceIndex = 0) => LiveTrackerNative.getFixes({ sinceIndex }),
    updateNotification: (opts) => LiveTrackerNative.updateNotification(opts),
    clearSession: () => LiveTrackerNative.clearSession(),
    subscribe(handlers) {
      let disposed = false;
      const handles: PluginListenerHandle[] = [];

      const register = async () => {
        if (handlers.onFix) {
          const h = await LiveTrackerNative.addListener("fix", handlers.onFix);
          if (disposed) await h.remove();
          else handles.push(h);
        }
        if (handlers.onGpsStatus) {
          const h = await LiveTrackerNative.addListener("gpsStatus", handlers.onGpsStatus);
          if (disposed) await h.remove();
          else handles.push(h);
        }
        if (handlers.onStateChange) {
          const h = await LiveTrackerNative.addListener("stateChange", handlers.onStateChange);
          if (disposed) await h.remove();
          else handles.push(h);
        }
      };

      void register();

      return () => {
        disposed = true;
        for (const h of handles) {
          void h.remove();
        }
      };
    },
  };
}
