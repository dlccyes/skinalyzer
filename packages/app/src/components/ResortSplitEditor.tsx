import { useEffect, useMemo, useState } from "react";
import {
  formatResortName,
  normalizeResortName,
  resolveSessionResortShares,
  type ResortShare,
  type ResortSplitEntry,
} from "@skinalyzer/core";
import { OptionPicker } from "./OptionPicker";

interface Props {
  resort: string;
  resortSplits?: ResortSplitEntry[];
  autoBreakdown?: ResortShare[];
  options: string[];
  onOptionsChange: (opts: string[]) => void;
  aliases?: Record<string, string>;
  canAutoCalculate?: boolean;
  autoCalculating?: boolean;
  onSave: (resort: string, resortSplits: ResortSplitEntry[]) => Promise<void>;
  onAutoCalculate?: () => Promise<void>;
  onOpenResort?: (officialResort: string) => void;
}

interface DraftRow {
  id: number;
  resort: string;
  pct: string;
}

function toRoundedPcts(entries: readonly { resort: string; fraction: number }[]): number[] {
  const total = entries.reduce((s, e) => s + Math.max(0, e.fraction), 0);
  if (total <= 0) return entries.map(() => 0);
  const exact = entries.map((e) => (Math.max(0, e.fraction) / total) * 100);
  const floors = exact.map((x) => Math.floor(x));
  const rem = 100 - floors.reduce((s, x) => s + x, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - floors[i] }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < rem && k < order.length; k++) {
    floors[order[k].i] += 1;
  }
  return floors;
}

let nextRowId = 1;

export function ResortSplitEditor({
  resort,
  resortSplits,
  autoBreakdown,
  options,
  onOptionsChange,
  aliases,
  canAutoCalculate = false,
  autoCalculating = false,
  onSave,
  onAutoCalculate,
  onOpenResort,
}: Props) {
  const effectiveShares = useMemo(
    () =>
      resolveSessionResortShares({
        resort,
        resortSplits,
        trailAnalysis: autoBreakdown ? { resortBreakdown: autoBreakdown } : undefined,
      }),
    [resort, resortSplits, autoBreakdown],
  );

  const isMulti = Boolean(effectiveShares && effectiveShares.length >= 2);
  const isManualOverride = resortSplits !== undefined;

  const pickerOptions = useMemo(
    () => (options.includes("Backcountry") ? options : [...options, "Backcountry"]),
    [options],
  );

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<DraftRow[]>([]);

  const hydrateRows = () => {
    if (effectiveShares && effectiveShares.length >= 2) {
      const pcts = toRoundedPcts(effectiveShares);
      setRows(
        effectiveShares.map((s, i) => ({
          id: nextRowId++,
          resort: s.resort,
          pct: String(pcts[i]),
        })),
      );
    } else {
      setRows([
        { id: nextRowId++, resort: resort || "", pct: "50" },
        { id: nextRowId++, resort: "", pct: "50" },
      ]);
    }
  };

  useEffect(() => {
    if (!editing) setRows([]);
  }, [resort, resortSplits, autoBreakdown, editing]);

  const parsedRows = useMemo(
    () =>
      rows.map((r) => {
        const n = parseFloat(r.pct);
        return {
          ...r,
          normResort: normalizeResortName(r.resort),
          numPct: Number.isFinite(n) && n > 0 ? n : 0,
        };
      }),
    [rows],
  );

  const totalPct = useMemo(
    () => Math.round(parsedRows.reduce((s, r) => s + r.numPct, 0) * 10) / 10,
    [parsedRows],
  );

  const validEntries = useMemo(() => {
    const merged = new Map<string, number>();
    for (const r of parsedRows) {
      if (!r.normResort || r.numPct <= 0) continue;
      merged.set(r.normResort, (merged.get(r.normResort) ?? 0) + r.numPct);
    }
    return [...merged.entries()]
      .map(([name, pct]) => ({ resort: name, pct }))
      .sort((a, b) => b.pct - a.pct);
  }, [parsedRows]);

  const handleSaveSplit = async () => {
    if (validEntries.length === 0) return;
    setSaving(true);
    try {
      const sum = validEntries.reduce((s, e) => s + e.pct, 0);
      if (validEntries.length === 1) {
        await onSave(validEntries[0].resort, []);
      } else {
        const splits: ResortSplitEntry[] = validEntries.map((e) => ({
          resort: e.resort,
          fraction: e.pct / sum,
        }));
        await onSave(splits[0].resort, splits);
      }
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const handleSingleChange = async (chosen: string) => {
    await onSave(chosen, []);
  };

  const handleAddRow = () => {
    const remaining = Math.max(0, Math.round(100 - totalPct));
    setRows((prev) => [...prev, { id: nextRowId++, resort: "", pct: remaining > 0 ? String(remaining) : "" }]);
  };

  const handleRemoveRow = (id: number) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.id !== id);
      if (next.length === 1) {
        return [{ ...next[0], pct: "100" }];
      }
      return next;
    });
  };

  const handleAutoClick = async () => {
    if (!onAutoCalculate || autoCalculating) return;
    await onAutoCalculate();
    setEditing(false);
  };

  return (
    <div className="resort-split-field">
      <div className="resort-split-header">
        <div className="resort-split-label-group">
          <label className="detail-field-label">Resort</label>
          {isMulti && (
            <span className="ratings-partial-tag">
              {isManualOverride ? "Manual split" : "Auto split"}
            </span>
          )}
        </div>
        <div className="resort-split-actions">
          {!editing && !isMulti && resort && onOpenResort && (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              title={`Open ${formatResortName(resort, aliases)} resort page`}
              onClick={() => onOpenResort(normalizeResortName(resort))}
            >
              View ↗
            </button>
          )}
          {!editing && (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={() => {
                hydrateRows();
                setEditing(true);
              }}
            >
              {isMulti ? "Edit split" : "+ Multi-resort"}
            </button>
          )}
          {canAutoCalculate && onAutoCalculate && (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              disabled={autoCalculating || saving}
              title="Auto-calculate resort(s) from OSM map boundaries and override"
              onClick={handleAutoClick}
            >
              {autoCalculating ? "Calculating…" : "↻ Auto"}
            </button>
          )}
        </div>
      </div>

      {editing ? (
        <div className="resort-split-editor">
          {rows.map((row) => (
            <div key={row.id} className="resort-split-row">
              <div className="resort-split-picker-cell">
                <OptionPicker
                  field="resort"
                  value={row.resort}
                  options={pickerOptions}
                  onOptionsChange={onOptionsChange}
                  aliases={aliases}
                  onChange={(val) =>
                    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, resort: val } : r)))
                  }
                />
              </div>
              <div className="resort-split-pct-wrap">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={100}
                  step={1}
                  className="resort-split-pct-input"
                  aria-label="Resort percentage"
                  placeholder="0"
                  value={row.pct}
                  onChange={(e) =>
                    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, pct: e.target.value } : r)))
                  }
                />
                <span className="resort-split-pct-sym">%</span>
              </div>
              {rows.length > 1 && (
                <button
                  type="button"
                  className="btn btn-xs btn-ghost resort-split-rm"
                  aria-label="Remove resort"
                  onClick={() => handleRemoveRow(row.id)}
                >
                  ✕
                </button>
              )}
            </div>
          ))}

          <div className="resort-split-footer">
            <button type="button" className="btn btn-xs btn-ghost" onClick={handleAddRow}>
              + Add resort
            </button>
            <span className={`resort-split-total ${Math.abs(totalPct - 100) < 0.1 ? "ok" : "warn"}`}>
              Total: {totalPct}%{Math.abs(totalPct - 100) >= 0.1 && totalPct > 0 ? " (auto-scales to 100%)" : ""}
            </span>
          </div>

          <div className="resort-split-save-row">
            <button
              type="button"
              className="btn btn-sm"
              disabled={saving || validEntries.length === 0}
              onClick={handleSaveSplit}
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={saving}
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : isMulti && effectiveShares ? (
        <div className="resort-split-pills">
          {(() => {
            const pcts = toRoundedPcts(effectiveShares);
            return effectiveShares.map((s, i) =>
              onOpenResort ? (
                <button
                  key={s.resort}
                  type="button"
                  className="resort-split-pill resort-split-pill-link"
                  title={`Open ${formatResortName(s.resort, aliases)} resort page`}
                  onClick={() => onOpenResort(normalizeResortName(s.resort))}
                >
                  <span>{formatResortName(s.resort, aliases)}</span>
                  <b>{pcts[i]}%</b>
                  <span className="resort-split-pill-arrow" aria-hidden="true">↗</span>
                </button>
              ) : (
                <span key={s.resort} className="resort-split-pill">
                  <span>{formatResortName(s.resort, aliases)}</span>
                  <b>{pcts[i]}%</b>
                </span>
              ),
            );
          })()}
        </div>
      ) : (
        <OptionPicker
          field="resort"
          value={resort}
          options={pickerOptions}
          onOptionsChange={onOptionsChange}
          aliases={aliases}
          onChange={handleSingleChange}
        />
      )}
    </div>
  );
}
