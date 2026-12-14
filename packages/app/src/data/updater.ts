import { getPlatform, type UpdateCheckResult } from "../platform";

let pendingUpdate: UpdateCheckResult | null = null;
let dismissedBuild = 0;
let lastCheckAt = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Non-fatal
    }
  }
}

export function getUpdateModalInfo(): UpdateCheckResult | null {
  return pendingUpdate;
}

export function subscribeUpdateModal(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function offerAppUpdate(info: UpdateCheckResult): void {
  pendingUpdate = info;
  emit();
}

export function dismissAppUpdate(): void {
  if (pendingUpdate) {
    dismissedBuild = Math.max(dismissedBuild, pendingUpdate.latestBuild);
  }
  pendingUpdate = null;
  emit();
}

export async function checkForAppUpdate(force = false): Promise<UpdateCheckResult | null> {
  const updater = getPlatform().updater;
  if (!updater) return null;
  const now = Date.now();
  if (!force && now - lastCheckAt < 5 * 60_000) return null;
  lastCheckAt = now;
  try {
    const res = await updater.checkForUpdate();
    if (res.available && (force || res.latestBuild > dismissedBuild)) {
      pendingUpdate = res;
      emit();
    }
    return res;
  } catch (err) {
    if (force) throw err;
    return null;
  }
}
