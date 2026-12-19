import { useMemo, useState } from "react";
import { formatResortName, normalizeResortName } from "@skinalyzer/core";
import { addResortOption } from "../data/db";

interface Props {
  value: string;
  resorts: string[];
  resortAliases?: Record<string, string>;
  onResortChange: (resort: string, updatedResorts: string[]) => void;
}

export function ResortSelect({ value, resorts, resortAliases, onResortChange }: Props) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  const canonicalValue = value ? normalizeResortName(value) : "";

  const options = useMemo(() => {
    const set = new Set<string>();
    for (const r of resorts) {
      const norm = normalizeResortName(r);
      if (norm) set.add(norm);
    }
    if (canonicalValue) set.add(canonicalValue);
    return [...set].sort((a, b) =>
      formatResortName(a, resortAliases).localeCompare(formatResortName(b, resortAliases)),
    );
  }, [resorts, canonicalValue, resortAliases]);

  const commitNew = async () => {
    const trimmed = normalizeResortName(draft.trim());
    setAdding(false);
    setDraft("");
    if (!trimmed) return;
    const updated = await addResortOption(trimmed);
    onResortChange(trimmed, updated);
  };

  if (adding) {
    return (
      <div className="site-select-row">
        <input
          className="site-add-input"
          autoFocus
          placeholder="Resort name…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitNew();
            if (e.key === "Escape") { setAdding(false); setDraft(""); }
          }}
        />
        <button type="button" className="btn btn-sm" onClick={commitNew}>Add</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAdding(false)}>✕</button>
      </div>
    );
  }

  return (
    <div className="site-select-wrap">
      <div className="site-select-row">
        <select
          className="site-select"
          value={canonicalValue}
          onChange={(e) => {
            if (e.target.value === "__add_new__") {
              setAdding(true);
            } else {
              onResortChange(e.target.value, resorts);
            }
          }}
        >
          <option value="">— Select resort —</option>
          {options.map((r) => (
            <option key={r} value={r}>
              {formatResortName(r, resortAliases)}
            </option>
          ))}
          <option value="__add_new__">+ Add new resort…</option>
        </select>
      </div>
    </div>
  );
}
