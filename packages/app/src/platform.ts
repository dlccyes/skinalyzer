export interface StorageAdapter {
  readRaw(): Promise<string | null>;
  writeRaw(json: string): Promise<void>;
}

export interface TrackAdapter {
  saveTrack(id: string, ext: string, text: string): Promise<string>;
  readTrack(ref: string): Promise<string>;
  deleteTrack(ref: string): Promise<void>;
  clearAll(): Promise<void>;
}

export interface PickedTrackFile {
  name: string;
  text: string;
}

export interface Platform {
  storage: StorageAdapter;
  tracks: TrackAdapter;
  pickTrackFiles(): Promise<PickedTrackFile[]>;
  saveBackupFile(name: string, json: string): Promise<void>;
  pickBackupFile(): Promise<string | null>;
  loadSampleTrack?(): Promise<PickedTrackFile>;
}

let current: Platform | null = null;

export function initPlatform(p: Platform): void {
  current = p;
}

export function getPlatform(): Platform {
  if (!current) throw new Error("Platform not initialized — call initPlatform() first.");
  return current;
}
