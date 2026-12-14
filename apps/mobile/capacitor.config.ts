import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "net.approximator.skinalyzer",
  appName: "Skinalyzer",
  webDir: "dist",
  android: {
    allowMixedContent: true,
  },
};

export default config;
