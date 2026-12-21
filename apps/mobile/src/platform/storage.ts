import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { StorageAdapter } from "@skinalyzer/app";

const DB_PATH = "skinalyzer-db.json";
const DB_TMP_PATH = "skinalyzer-db.json.tmp";
const isNative = Capacitor.isNativePlatform();

let writeQueue: Promise<void> = Promise.resolve();

export const mobileStorage: StorageAdapter = {
  readRaw: async () => {
    await writeQueue.catch(() => undefined);
    if (isNative) {
      try {
        const result = await Filesystem.readFile({
          path: DB_PATH,
          directory: Directory.Data,
          encoding: Encoding.UTF8,
        });
        return result.data as string;
      } catch {
        return null;
      }
    }
    return localStorage.getItem("skinalyzer-db");
  },

  writeRaw: (json) => {
    const next = writeQueue
      .catch(() => undefined)
      .then(async () => {
        if (isNative) {
          try {
            await Filesystem.writeFile({
              path: DB_TMP_PATH,
              data: json,
              directory: Directory.Data,
              encoding: Encoding.UTF8,
            });
            await Filesystem.rename({
              from: DB_TMP_PATH,
              to: DB_PATH,
              directory: Directory.Data,
              toDirectory: Directory.Data,
            });
          } catch {
            await Filesystem.writeFile({
              path: DB_PATH,
              data: json,
              directory: Directory.Data,
              encoding: Encoding.UTF8,
            });
          }
        } else {
          localStorage.setItem("skinalyzer-db", json);
        }
      });
    writeQueue = next;
    return next;
  },
};
