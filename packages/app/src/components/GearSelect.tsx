import { useMemo, useState } from "react";
import { addGearOption } from "../data/db";

interface Props {
  value: string;
  gears: string[];
  onGearChange: (gear: string, updatedGears: string[]) => void;
}

export function GearSelect({ value, gears, onGearChange }: Props) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  const trimmedValue = value.trim();

  const options = useMemo(() => {
    const set = new Set<string>();
    for (const g of gears) {
      const t = g.trim();
      if (t) set.add(t);
    }
    if (trimmedValue) set.add(trimmedValue);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [gears, trimmedValue]);

  const commitNew = async () => {
    const trimmed = draft.trim();
    setAdding(false);
    setDraft("");
    if (!trimmed) return;
    const updated = await addGearOption(trimmed);
    onGearChange(trimmed, updated);
  };

  if (adding) {
    return (
      <div className="site-select-row">
        <input
          className="site-add-input"
          autoFocus
          placeholder="Gear name (e.g. Salomon QST 100)…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commitNew();
            if (e.key === "Escape") {
              setAdding(false);
              setDraft("");
            }
          }}
        />
        <button type="button" className="btn btn-sm" onClick={() => void commitNew()} disabled={!draft.trim()}>
          Add
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setAdding(false); setDraft(""); }}>
          ✕
        </button>
      </div>
    );
  }

  return (
    <div className="site-select-wrap">
      <div className="site-select-row">
        <select
          className="site-select"
          value={trimmedValue}
          onChange={(e) => {
            if (e.target.value === "__add_new__") {
              setAdding(true);
            } else {
              onGearChange(e.target.value, gears);
            }
          }}
        >
          <option value="">— Select gear —</option>
          {options.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
          <option value="__add_new__">+ Add new gear…</option>
        </select>
      </div>
    </div>
  );
}
