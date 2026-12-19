import { useMemo, useState } from "react";
import { DEFAULT_ACTIVITY_OPTIONS, formatActivityLabel, type ActivityType } from "@skinalyzer/core";
import { addActivityOption } from "../data/db";

interface Props {
  value: ActivityType;
  activities: string[];
  onActivityChange: (activity: ActivityType, updatedActivities: string[]) => void;
}

export function ActivitySelect({ value, activities, onActivityChange }: Props) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  const options = useMemo(() => {
    const base = activities.length > 0 ? activities : DEFAULT_ACTIVITY_OPTIONS;
    const set = new Set<string>(base);
    if (value?.trim()) set.add(value.trim());
    return [...set];
  }, [activities, value]);

  const commitNew = async () => {
    const trimmed = draft.trim();
    setAdding(false);
    setDraft("");
    if (!trimmed) return;
    const updated = await addActivityOption(trimmed);
    onActivityChange(trimmed, updated);
  };

  if (adding) {
    return (
      <div className="site-select-row">
        <input
          className="site-add-input"
          autoFocus
          placeholder="Activity name (e.g. telemark)…"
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
          value={value}
          onChange={(e) => {
            if (e.target.value === "__add_new__") {
              setAdding(true);
            } else {
              onActivityChange(e.target.value, activities);
            }
          }}
        >
          {options.map((a) => (
            <option key={a} value={a}>
              {formatActivityLabel(a)}
            </option>
          ))}
          <option value="__add_new__">+ Add new activity…</option>
        </select>
      </div>
    </div>
  );
}
