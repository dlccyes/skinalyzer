import {
  SNOW_OPTIONS,
  WEATHER_OPTIONS,
  type SessionWeatherMeta,
  type SnowCondition,
  type UnitSystem,
  type WeatherTag,
} from "@skinalyzer/core";

interface TagOption<T extends string> {
  id: T;
  label: string;
  icon: string;
}

interface TagSelectProps<T extends string> {
  selected: T[];
  options: TagOption<T>[];
  placeholderEmpty: string;
  placeholderMore?: string;
  ariaLabel: string;
  onChange: (next: T[]) => void;
}

function TagSelect<T extends string>({
  selected,
  options,
  placeholderEmpty,
  placeholderMore = "+ Add…",
  ariaLabel,
  onChange,
}: TagSelectProps<T>) {
  const selectedSet = new Set<T>(selected);
  const selectedOpts = options.filter((o) => selectedSet.has(o.id));
  const availableOpts = options.filter((o) => !selectedSet.has(o.id));

  const addTag = (id: T) => {
    if (!id || selectedSet.has(id)) return;
    const nextSet = new Set<T>(selected);
    nextSet.add(id);
    onChange(options.map((o) => o.id).filter((optId) => nextSet.has(optId)));
  };

  const removeTag = (id: T) => {
    onChange(selected.filter((s) => s !== id));
  };

  return (
    <div className="tag-select-box" role="group" aria-label={ariaLabel}>
      {selectedOpts.map((opt) => (
        <span key={opt.id} className="tag-pill">
          <span aria-hidden="true">{opt.icon}</span>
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
      {availableOpts.length > 0 && (
        <select
          className={`tag-add-select${selectedOpts.length === 0 ? " is-empty" : ""}`}
          aria-label={`Add ${ariaLabel.toLowerCase()}`}
          value=""
          onChange={(e) => {
            if (e.target.value) addTag(e.target.value as T);
          }}
        >
          <option value="">{selectedOpts.length === 0 ? placeholderEmpty : placeholderMore}</option>
          {availableOpts.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.icon} {opt.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

interface Props {
  weather: WeatherTag[];
  snow: SnowCondition[];
  weatherMeta?: SessionWeatherMeta;
  units: UnitSystem;
  autoBusy?: boolean;
  stacked?: boolean;
  onWeatherChange: (next: WeatherTag[]) => void;
  onSnowChange: (next: SnowCondition[]) => void;
  onAutoFill?: () => void;
}

function formatMetaSummary(meta: SessionWeatherMeta, units: UnitSystem): string {
  const parts: string[] = [];
  if (meta.tempMinC != null && meta.tempMaxC != null) {
    if (units === "imperial") {
      const lo = Math.round((meta.tempMinC * 9) / 5 + 32);
      const hi = Math.round((meta.tempMaxC * 9) / 5 + 32);
      parts.push(`${lo}–${hi}°F`);
    } else {
      parts.push(`${Math.round(meta.tempMinC)}–${Math.round(meta.tempMaxC)}°C`);
    }
  }
  if (meta.snowfall48hCm != null && meta.snowfall48hCm >= 1) {
    if (units === "imperial") {
      parts.push(`${(meta.snowfall48hCm / 2.54).toFixed(1)}" 48h snow`);
    } else {
      parts.push(`${Math.round(meta.snowfall48hCm)} cm 48h snow`);
    }
  }
  if (meta.windMaxKmh != null && meta.windMaxKmh > 0) {
    if (units === "imperial") {
      parts.push(`${Math.round(meta.windMaxKmh * 0.621371)} mph wind`);
    } else {
      parts.push(`${Math.round(meta.windMaxKmh)} km/h wind`);
    }
  }
  return parts.join(" · ");
}

export function ConditionsEditor({
  weather,
  snow,
  weatherMeta,
  units,
  autoBusy = false,
  stacked = false,
  onWeatherChange,
  onSnowChange,
  onAutoFill,
}: Props) {
  const metaLine = weatherMeta ? formatMetaSummary(weatherMeta, units) : "";

  return (
    <div className="conditions-editor">
      <div className={stacked ? "form-grid-2" : "detail-field-pair"}>
        <div className={stacked ? "form-field" : "detail-field detail-field-top"}>
          <label className={stacked ? undefined : "detail-field-label"}>Weather</label>
          <TagSelect
            selected={weather}
            options={WEATHER_OPTIONS}
            placeholderEmpty="+ Add weather…"
            ariaLabel="Weather"
            onChange={onWeatherChange}
          />
        </div>

        <div className={stacked ? "form-field" : "detail-field detail-field-top"}>
          <label className={stacked ? undefined : "detail-field-label"}>Snow</label>
          <TagSelect
            selected={snow}
            options={SNOW_OPTIONS}
            placeholderEmpty="+ Add snow…"
            ariaLabel="Snow"
            onChange={onSnowChange}
          />
        </div>
      </div>

      {(metaLine || onAutoFill) && (
        <div className="conditions-meta-row">
          {metaLine && <span className="weather-meta-hint">{metaLine}</span>}
          {onAutoFill && (
            <button
              type="button"
              className="btn btn-xs btn-ghost conditions-auto-btn"
              disabled={autoBusy}
              onClick={onAutoFill}
              title="Auto-fill weather & snow from Open-Meteo historical archive"
            >
              {autoBusy ? "Fetching…" : "↻ Open-Meteo"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
