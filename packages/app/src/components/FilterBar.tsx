import {
  ALL_FIELDS,
  FIELD_LABELS,
  FIELD_TYPES,
  type FilterFieldType,
  type FilterOp,
  type FilterRule,
} from "../data/model";
import {
  DEFAULT_ACTIVITY_OPTIONS,
  DEFAULT_SNOW_OPTION_IDS,
  DEFAULT_WEATHER_OPTION_IDS,
  formatActivityLabel,
  formatHhMm,
  formatResortName,
  getSnowDisplay,
  getWeatherDisplay,
  normalizeResortName,
  parseHhMm,
  type UnitSystem,
} from "@skinalyzer/core";

interface Props {
  filters: FilterRule[];
  onChange: (filters: FilterRule[]) => void;
  units: UnitSystem;
  resorts: string[];
  resortAliases?: Record<string, string>;
  seasons: string[];
  activities?: string[];
  gears: string[];
  boots: string[];
  weatherOptions?: string[];
  snowOptions?: string[];
  creators: string[];
}

const OP_LABELS: Record<FilterOp, string> = {
  contains: "contains",
  equals: "is",
  isUnknown: "is unknown",
  hasTrack: "has GPS data",
  noTrack: "has no GPS data",
  gte: "≥",
  lte: "≤",
  between: "between",
  dateOnOrAfter: "on or after",
  dateOnOrBefore: "on or before",
};

function opsFor(type: FilterFieldType): FilterOp[] {
  if (type === "text") return ["contains", "equals"];
  if (type === "date") return ["dateOnOrAfter", "dateOnOrBefore"];
  if (type === "enum") return ["equals", "isUnknown"];
  return ["gte", "lte", "between"];
}

const M_TO_FT = 3.280839895;
const M_TO_MI = 1 / 1609.344;
const MS_TO_KMH = 3.6;
const MS_TO_MPH = 2.236936292;

function unitLabel(type: FilterFieldType, units: UnitSystem): string {
  if (type === "altitude") return units === "metric" ? "m" : "ft";
  if (type === "distance") return units === "metric" ? "km" : "mi";
  if (type === "speed") return units === "metric" ? "km/h" : "mph";
  if (type === "pitch") return "°";
  return "";
}

function siToDisplay(si: number, type: FilterFieldType, units: UnitSystem): string {
  if (type === "duration") return formatHhMm(si);
  if (type === "altitude") return String(Math.round(units === "metric" ? si : si * M_TO_FT));
  if (type === "distance") return (units === "metric" ? si * 0.001 : si * M_TO_MI).toFixed(1);
  if (type === "speed") return (units === "metric" ? si * MS_TO_KMH : si * MS_TO_MPH).toFixed(1);
  return String(si);
}

function displayToSI(display: string, type: FilterFieldType, units: UnitSystem): number {
  const n = parseFloat(display);
  if (type === "duration") return parseHhMm(display);
  if (!Number.isFinite(n)) return 0;
  if (type === "altitude") return units === "metric" ? n : n / M_TO_FT;
  if (type === "distance") return units === "metric" ? n * 1000 : n / M_TO_MI;
  if (type === "speed") return units === "metric" ? n / MS_TO_KMH : n / MS_TO_MPH;
  return n;
}

interface ValueInputProps {
  rule: FilterRule;
  type: FilterFieldType;
  units: UnitSystem;
  resorts: string[];
  resortAliases?: Record<string, string>;
  seasons: string[];
  activities: string[];
  gears: string[];
  boots: string[];
  weatherOptions: string[];
  snowOptions: string[];
  creators: string[];
  onChange: (value: FilterRule["value"]) => void;
}

function ValueInput({
  rule,
  type,
  units,
  resorts,
  resortAliases,
  seasons,
  activities,
  gears,
  boots,
  weatherOptions,
  snowOptions,
  creators,
  onChange,
}: ValueInputProps) {
  if (rule.op === "isUnknown" || rule.op === "hasTrack" || rule.op === "noTrack") return null;
  const ul = unitLabel(type, units);

  if (type === "enum") {
    const opts =
      rule.field === "resort" ? resorts
        : rule.field === "season" ? seasons
          : rule.field === "activity" ? activities
            : rule.field === "weather" ? weatherOptions
              : rule.field === "snow" ? snowOptions
                : rule.field === "gear" ? gears
                  : rule.field === "boots" ? boots
                    : rule.field === "creator" ? creators
                      : [];
    const currentVal =
      rule.field === "resort" && rule.value
        ? normalizeResortName(String(rule.value))
        : String(rule.value);
    const labelFor = (o: string) => {
      if (rule.field === "resort") return formatResortName(o, resortAliases);
      if (rule.field === "activity") return formatActivityLabel(o);
      if (rule.field === "weather") {
        const m = getWeatherDisplay(o);
        return m.icon ? `${m.icon} ${m.label}` : m.label;
      }
      if (rule.field === "snow") {
        const m = getSnowDisplay(o);
        return m.icon ? `${m.icon} ${m.label}` : m.label;
      }
      return o;
    };
    return (
      <select
        className="filter-value"
        value={currentVal}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">— any —</option>
        {opts.map((o) => (
          <option key={o} value={o}>
            {labelFor(o)}
          </option>
        ))}
      </select>
    );
  }

  if (type === "date") {
    return (
      <input
        type="date"
        className="filter-value"
        value={String(rule.value)}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  if (type === "text") {
    return (
      <input
        type="text"
        className="filter-value"
        value={String(rule.value)}
        onChange={(e) => onChange(e.target.value)}
        placeholder={rule.field === "trackRef" ? "Track name or filename" : "value"}
      />
    );
  }

  const isDuration = type === "duration";
  if (rule.op === "between") {
    const [lo, hi] = Array.isArray(rule.value) ? rule.value : [0, 0];
    return (
      <>
        <input
          type={isDuration ? "text" : "number"}
          className="filter-value filter-value-sm"
          value={siToDisplay(lo, type, units)}
          placeholder={isDuration ? "H:MM" : "min"}
          onChange={(e) => onChange([displayToSI(e.target.value, type, units), hi])}
        />
        <span className="filter-sep">–</span>
        <input
          type={isDuration ? "text" : "number"}
          className="filter-value filter-value-sm"
          value={siToDisplay(hi, type, units)}
          placeholder={isDuration ? "H:MM" : "max"}
          onChange={(e) => onChange([lo, displayToSI(e.target.value, type, units)])}
        />
        {ul && <span className="filter-unit">{ul}</span>}
      </>
    );
  }

  const rawVal = Array.isArray(rule.value) ? 0 : typeof rule.value === "number" ? rule.value : 0;
  return (
    <>
      <input
        type={isDuration ? "text" : "number"}
        className="filter-value"
        value={siToDisplay(rawVal, type, units)}
        placeholder={isDuration ? "H:MM" : "value"}
        onChange={(e) => onChange(displayToSI(e.target.value, type, units))}
      />
      {ul && <span className="filter-unit">{ul}</span>}
    </>
  );
}

export function FilterBar({
  filters,
  onChange,
  units,
  resorts,
  resortAliases,
  seasons,
  activities = DEFAULT_ACTIVITY_OPTIONS,
  gears,
  boots,
  weatherOptions = DEFAULT_WEATHER_OPTION_IDS,
  snowOptions = DEFAULT_SNOW_OPTION_IDS,
  creators,
}: Props) {
  const track = filters.find((rule) => rule.field === "trackRef" && rule.op !== "contains");
  const setTrack = (op?: "hasTrack" | "noTrack") => {
    const rest = filters.filter((rule) => rule !== track);
    onChange(op ? [...rest, { field: "trackRef", op, value: "" }] : rest);
  };
  const rules = filters.filter((rule) => rule !== track);

  const addFilter = () => {
    onChange([...filters, { field: "resort", op: "equals", value: "" }]);
  };

  const updateFilter = (target: FilterRule, patch: Partial<FilterRule>) => {
    onChange(filters.map((f) => (f === target ? { ...f, ...patch } : f)));
  };

  const removeFilter = (target: FilterRule) => {
    onChange(filters.filter((f) => f !== target));
  };

  return (
    <div className="filter-bar">
      <div className="track-scope" role="group" aria-label="GPS track availability">
        <button type="button" aria-pressed={!track} onClick={() => setTrack()}>All days</button>
        <button type="button" aria-pressed={track?.op === "hasTrack"} onClick={() => setTrack("hasTrack")}>With GPS</button>
        <button type="button" aria-pressed={track?.op === "noTrack"} onClick={() => setTrack("noTrack")}>Without GPS</button>
      </div>
      <div className="filter-rules">
        {rules.map((rule, i) => {
          const type = rule.field === "trackRef" ? "text" : FIELD_TYPES[rule.field];
          const ops: FilterOp[] = rule.field === "trackRef" ? ["contains"] : opsFor(type);
          return (
            <div key={i} className="filter-rule">
              <select
                className="filter-pill"
                value={rule.field}
                onChange={(e) => {
                  const field = e.target.value as FilterRule["field"];
                  const t = field === "trackRef" ? "text" : FIELD_TYPES[field];
                  updateFilter(rule, { field, op: opsFor(t)[0], value: "" });
                }}
              >
                <option value="trackRef">Track name</option>
                {ALL_FIELDS.map((f) => (
                  <option key={f} value={f}>{FIELD_LABELS[f]}</option>
                ))}
              </select>
              <select
                className="filter-pill"
                value={rule.op}
                onChange={(e) => {
                  const op = e.target.value as FilterOp;
                  const val = op === "between" ? ([0, 0] as [number, number]) : "";
                  updateFilter(rule, { op, value: val });
                }}
              >
                {ops.map((op) => <option key={op} value={op}>{OP_LABELS[op]}</option>)}
              </select>
              <ValueInput
                rule={rule}
                type={type}
                units={units}
                resorts={resorts}
                resortAliases={resortAliases}
                seasons={seasons}
                activities={activities}
                gears={gears}
                boots={boots}
                weatherOptions={weatherOptions}
                snowOptions={snowOptions}
                creators={creators}
                onChange={(value) => updateFilter(rule, { value })}
              />
              <button type="button" className="btn btn-xs btn-ghost filter-remove" onClick={() => removeFilter(rule)}>✕</button>
            </div>
          );
        })}
      </div>
      <div className="filter-actions">
        <button type="button" className="btn btn-sm" onClick={addFilter}>+ Add filter</button>

      </div>
    </div>
  );
}
