import { useLayoutEffect, useState } from "react";

const controls = new Map<string, unknown>();

export function useViewState<T>(name: string | undefined, initial: T) {
  // Capture the hash route on mount. The URL can already point at the
  // destination while the previous screen is finishing its last render.
  const [key] = useState(() => name && ((window.location.hash.split("?")[0] || "#/") + ":" + name));
  const state = useState<T>(() => key && controls.has(key) ? controls.get(key) as T : initial);
  const [value] = state;
  useLayoutEffect(() => { if (key) controls.set(key, value); }, [key, value]);
  return state;
}
