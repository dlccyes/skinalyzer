import {
  SNOW_OPTIONS,
  WEATHER_OPTIONS,
  type SessionWeatherMeta,
  type SnowCondition,
  type UnitSystem,
  type WeatherTag,
} from "@skinalyzer/core";

interface Props {
  weather: WeatherTag[];
  snow: SnowCondition[];
  weatherMeta?: SessionWeatherMeta;
  units: UnitSystem;
  autoBusy?: boolean;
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
  onWeatherChange,
  onSnowChange,
  onAutoFill,
}: Props) {
  const toggleWeather = (tag: WeatherTag) => {
    const set = new Set(weather);
    if (set.has(tag)) set.delete(tag);
    else set.add(tag);
    const ordered = WEATHER_OPTIONS.map((o) => o.id).filter((id) => set.has(id));
    onWeatherChange(ordered);
  };

  const toggleSnow = (cond: SnowCondition) => {
    const set = new Set(snow);
    if (set.has(cond)) set.delete(cond);
    else set.add(cond);
    const ordered = SNOW_OPTIONS.map((o) => o.id).filter((id) => set.has(id));
    onSnowChange(ordered);
  };

  const metaLine = weatherMeta ? formatMetaSummary(weatherMeta, units) : "";

  return (
    <div className="conditions-editor">
      <div className="detail-field">
        <div className="conditions-field-head">
          <label className="detail-field-label">Weather</label>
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
        <div className="conditions-chips" role="group" aria-label="Weather conditions">
          {WEATHER_OPTIONS.map((opt) => {
            const active = weather.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                className={`condition-chip${active ? " active" : ""}`}
                aria-pressed={active}
                onClick={() => toggleWeather(opt.id)}
              >
                <span aria-hidden="true">{opt.icon}</span>
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="detail-field">
        <label className="detail-field-label">Snow</label>
        <div className="conditions-chips" role="group" aria-label="Snow conditions">
          {SNOW_OPTIONS.map((opt) => {
            const active = snow.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                className={`condition-chip${active ? " active" : ""}`}
                aria-pressed={active}
                onClick={() => toggleSnow(opt.id)}
              >
                <span aria-hidden="true">{opt.icon}</span>
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
