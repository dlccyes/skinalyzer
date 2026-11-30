import type { TrackAdapter } from "@skinalyzer/app";
import { idbClear, idbDelete, idbGet, idbSet, STORES } from "./idb";

export const webTracks: TrackAdapter = {
  saveTrack: async (id, ext, text) => {
    const ref = `tracks/${id}.${ext}`;
    await idbSet(STORES.tracks, ref, text);
    return ref;
  },
  readTrack: async (ref) => {
    const stored = await idbGet(STORES.tracks, ref);
    if (stored != null) return stored;
    throw new Error(`Track not found: ${ref}`);
  },
  deleteTrack: async (ref) => {
    await idbDelete(STORES.tracks, ref);
  },
  clearAll: async () => {
    await idbClear(STORES.tracks);
  },
};
