import type { CapacitorConfig } from "@capacitor/cli";

// Google Drive OAuth setup:
//   Enable the Google Drive API in your Google Cloud project.
//   Configure the OAuth consent screen with the drive.appdata scope.
//   Create an Android OAuth client for appId "net.approximator.skinalyzer" + signing-key SHA-1.
//   Set androidClientId below to that Android OAuth client ID.

const config: CapacitorConfig = {
  appId: "net.approximator.skinalyzer",
  appName: "Skinalyzer",
  webDir: "dist",
  android: {
    allowMixedContent: true,
  },
  plugins: {
    GoogleAuth: {
      scopes: ["profile", "email", "https://www.googleapis.com/auth/drive.appdata"],
      androidClientId: "",
      forceCodeForRefreshToken: false,
    },
  },
};

export default config;
