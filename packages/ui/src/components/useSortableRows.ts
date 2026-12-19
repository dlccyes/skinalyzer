import { useViewState } from "../useViewState";
import { useMemo } from "react";

type Dir = "asc" | "desc";

interface Column<T> {
  key: string;
  accessor: (row: T) => number | string | null | undefined;
}

export function useSortableRows<T>(rows: T[], columns: Column<T>[], table?: string) {
  const [sortKey, setSortKey] = useViewState<string | null>(table && table + ".sortKey", null);
  const [sortDir, setSortDir] = useViewState<Dir>(table && table + ".sortDir", "asc");

  const colMap = useMemo(
    () => Object.fromEntries(columns.map((c) => [c.key, c.accessor])),
    [columns],
  );

  const sorted = useMemo(() => {
    if (!sortKey || !colMap[sortKey]) return rows;
    const acc = colMap[sortKey];
    return [...rows].sort((a, b) => {
      const av = acc(a) ?? "";
      const bv = acc(b) ?? "";
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [rows, sortKey, sortDir, colMap]);

  function toggle(key: string) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  function indicator(key: string) {
    if (sortKey !== key) return "";
    return sortDir === "asc" ? " ▲" : " ▼";
  }

  return { sorted, sortKey, sortDir, toggle, indicator };
}
