import type { StorageAdapter } from "@skinalyzer/app";
import { idbGet, idbSet, idbUpdate, STORES } from "./idb";

const DB_KEY = "skinalyzer-db";

export const webStorage: StorageAdapter = {
  readRaw: async () => idbGet(STORES.meta, DB_KEY),
  updateRaw: (update) => idbUpdate(STORES.meta, DB_KEY, update),
  writeRaw: async (json) => idbSet(STORES.meta, DB_KEY, json),
};
