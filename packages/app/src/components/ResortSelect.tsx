import { useState } from "react";
import { addResortOption } from "../data/db";

interface Props {
  value: string;
  resorts: string[];
  onResortChange: (resort: string, updatedResorts: string[]) => void;
}

export function ResortSelect({ value, resorts, onResortChange }: Props) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  const options = value && !resorts.includes(value) ? [...resorts, value].sort() : resorts;

  const commitNew = async () => {
    const trimmed = draft.trim();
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
          value={value}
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
            <option key={r} value={r}>{r}</option>
          ))}
          <option value="__add_new__">+ Add new resort…</option>
        </select>
      </div>
    </div>
  );
}
