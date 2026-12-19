import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SNOW_OPTION_IDS,
  DEFAULT_WEATHER_OPTION_IDS,
  getSnowDisplay,
  getWeatherDisplay,
  type SnowCondition,
  type WeatherTag,
} from "@skinalyzer/core";

interface TagOption {
  id: string;
  label: string;
  icon: string;
}

interface TagSelectProps {
  selected: string[];
  options: TagOption[];
  addLabel: string;
  ariaLabel: string;
  onChange: (next: string[]) => void;
  onCreateOption?: (label: string) => Promise<string | null>;
}

function TagSelect({
  selected,
  options,
  addLabel,
  ariaLabel,
  onChange,
  onCreateOption,
}: TagSelectProps) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setCreating(false);
        setDraft("");
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setCreating(false);
        setDraft("");
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const optMap = useMemo(() => new Map(options.map((o) => [o.id, o])), [options]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const selectedItems = useMemo(
    () =>
      selected.map((id) => optMap.get(id) ?? { id, label: id, icon: "" }),
    [selected, optMap],
  );

  const availableOpts = useMemo(
    () => options.filter((o) => !selectedSet.has(o.id)),
    [options, selectedSet],
  );

  const addTag = (id: string) => {
    if (!id || selectedSet.has(id)) return;
    const nextSet = new Set(selected);
    nextSet.add(id);
    const ordered = options.map((o) => o.id).filter((optId) => nextSet.has(optId));
    for (const s of nextSet) {
      if (!ordered.includes(s)) ordered.push(s);
    }
    onChange(ordered);
    setOpen(false);
  };

  const removeTag = (id: string) => {
    onChange(selected.filter((s) => s !== id));
  };

  const commitCustom = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !onCreateOption) return;
    const createdId = await onCreateOption(trimmed);
    setCreating(false);
    setDraft("");
    setOpen(false);
    if (createdId && !selectedSet.has(createdId)) {
      onChange([...selected, createdId]);
    }
  };

  const canOpen = availableOpts.length > 0 || !!onCreateOption;

  return (
    <div className="tag-select-wrap" ref={wrapRef}>
      <div className="tag-select-box" role="group" aria-label={ariaLabel}>
        {selectedItems.map((opt) => (
          <span key={opt.id} className="tag-pill">
            {opt.icon && <span aria-hidden="true">{opt.icon}</span>}
            <span>{opt.label}</span>
            <button
              type="button"
              className="tag-pill-remove"
              aria-label={`Remove ${opt.label}`}
              onClick={() => removeTag(opt.id)}
            >
              ✕
            </button>
          </span>
        ))}
        {canOpen && (
          <button
            type="button"
            className="tag-add-btn"
            aria-haspopup="listbox"
            aria-expanded={open}
            onClick={() => {
              setOpen((v) => !v);
              setCreating(false);
            }}
          >
            {selectedItems.length === 0 ? addLabel : "+ Add"}
          </button>
        )}
      </div>

      {open && (
        <div className="tag-popover" role="listbox" aria-label={`Select ${ariaLabel.toLowerCase()}`}>
          {availableOpts.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="option"
              aria-selected={false}
              className="tag-popover-item"
              onClick={() => addTag(opt.id)}
            >
              {opt.icon && <span className="tag-popover-icon" aria-hidden="true">{opt.icon}</span>}
              <span>{opt.label}</span>
            </button>
          ))}
          {availableOpts.length === 0 && !creating && (
            <div className="tag-popover-empty">All options selected</div>
          )}
          {onCreateOption && (
            creating ? (
              <div className="tag-popover-create">
                <input
                  className="site-add-input"
                  autoFocus
                  placeholder={`New ${ariaLabel.toLowerCase()}…`}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void commitCustom();
                    if (e.key === "Escape") {
                      setCreating(false);
                      setDraft("");
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={!draft.trim()}
                  onClick={() => void commitCustom()}
                >
                  Add
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="tag-popover-item tag-popover-add-custom"
                onClick={() => setCreating(true)}
              >
                + New {ariaLabel.toLowerCase()} option…
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}

interface Props {
  weather: WeatherTag[];
  snow: SnowCondition[];
  weatherOptions?: string[];
  snowOptions?: string[];
  stacked?: boolean;
  onWeatherChange: (next: WeatherTag[]) => void;
  onSnowChange: (next: SnowCondition[]) => void;
  onAddWeatherOption?: (name: string) => Promise<string | null>;
  onAddSnowOption?: (name: string) => Promise<string | null>;
}

export function ConditionsEditor({
  weather,
  snow,
  weatherOptions,
  snowOptions,
  stacked = false,
  onWeatherChange,
  onSnowChange,
  onAddWeatherOption,
  onAddSnowOption,
}: Props) {
  const weatherList = useMemo<TagOption[]>(() => {
    const ids = weatherOptions && weatherOptions.length > 0 ? weatherOptions : DEFAULT_WEATHER_OPTION_IDS;
    const merged = new Set<string>([...ids, ...weather]);
    return [...merged].map((id) => ({ id, ...getWeatherDisplay(id) }));
  }, [weatherOptions, weather]);

  const snowList = useMemo<TagOption[]>(() => {
    const ids = snowOptions && snowOptions.length > 0 ? snowOptions : DEFAULT_SNOW_OPTION_IDS;
    const merged = new Set<string>([...ids, ...snow]);
    return [...merged].map((id) => ({ id, ...getSnowDisplay(id) }));
  }, [snowOptions, snow]);

  return (
    <div className="conditions-editor">
      <div className={stacked ? "form-grid-2" : "detail-field-pair"}>
        <div className={stacked ? "form-field" : "detail-field detail-field-top"}>
          <label className={stacked ? undefined : "detail-field-label"}>Weather</label>
          <TagSelect
            selected={weather}
            options={weatherList}
            addLabel="+ Add weather"
            ariaLabel="Weather"
            onChange={onWeatherChange}
            onCreateOption={onAddWeatherOption}
          />
        </div>

        <div className={stacked ? "form-field" : "detail-field detail-field-top"}>
          <label className={stacked ? undefined : "detail-field-label"}>Snow</label>
          <TagSelect
            selected={snow}
            options={snowList}
            addLabel="+ Add snow"
            ariaLabel="Snow"
            onChange={onSnowChange}
            onCreateOption={onAddSnowOption}
          />
        </div>
      </div>
    </div>
  );
}
