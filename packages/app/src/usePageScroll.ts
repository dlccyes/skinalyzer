import { useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

// In-memory navigation state stays out of settings and device backups.
const positions = new Map<string, { top: number; tables: number[] }>();
export { useViewState } from "@skinalyzer/ui";

export function usePageScroll(ready: boolean) {
  const { pathname } = useLocation();
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const body = ref.current;
    if (!ready || !body) return;
    const tables = () => Array.from(body.querySelectorAll<HTMLElement>(".flights-table-wrap, .table-scroll"));
    const saved = positions.get(pathname);
    // The section bar and async track panels can change the scroll range
    // just after mount. Retry a clamped position until the user takes over.
    let stop = () => {};
    if (saved) {
      const restore = () => {
        body.scrollTop = saved.top;
        tables().forEach((table, i) => { table.scrollLeft = saved.tables[i] ?? 0; });
        if (Math.abs(body.scrollTop - saved.top) < 1) stop();
      };
      const observer = new ResizeObserver(restore);
      const cancel = new AbortController();
      const timeout = window.setTimeout(() => stop(), 2000);
      stop = () => {
        observer.disconnect();
        cancel.abort();
        window.clearTimeout(timeout);
      };
      for (const event of ["pointerdown", "wheel", "keydown"]) {
        window.addEventListener(event, stop, { capture: true, passive: true, signal: cancel.signal });
      }
      observer.observe(body);
      for (const child of body.children) observer.observe(child);
      restore();
    }
    return () => {
      stop();
      positions.set(pathname, {
        top: body.scrollTop,
        tables: tables().map(table => table.scrollLeft),
      });
    };
  }, [pathname, ready]);

  return ref;
}
