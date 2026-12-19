import {
  ALL_FIELDS,
  FIELD_LABELS,
  FIELD_TYPES,
  type FieldId,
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
  weatherOptions?: string[];
  snowOptions?: string[];
  creators: string[];
}

const OP_LABELS: Record<FilterOp, string> = {
  contains: "contains",
  equals: "is",
  isUnknown: "is unknown",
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
  weatherOptions,
  snowOptions,
  creators,
  onChange,
}: ValueInputProps) {
  if (rule.op === "isUnknown") return null;
  const ul = unitLabel(type, units);

  if (type === "enum") {
    const opts =
      rule.field === "resort" ? resorts
        : rule.field === "season" ? seasons
          : rule.field === "activity" ? activities
            : rule.field === "weather" ? weatherOptions
              : rule.field === "snow" ? snowOptions
                : rule.field === "gear" ? gears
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
        placeholder="value"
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
  weatherOptions = DEFAULT_WEATHER_OPTION_IDS,
  snowOptions = DEFAULT_SNOW_OPTION_IDS,
  creators,
}: Props) {
  const addFilter = () => {
    onChange([...filters, { field: "resort", op: "equals", value: "" }]);
  };

  const updateFilter = (i: number, patch: Partial<FilterRule>) => {
    onChange(filters.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));
  };

  const removeFilter = (i: number) => {
    onChange(filters.filter((_, idx) => idx !== i));
  };

  return (
    <div className="filter-bar">
      <div className="filter-rules">
        {filters.map((rule, i) => {
          const type = FIELD_TYPES[rule.field];
          const ops = opsFor(type);
          return (
            <div key={i} className="filter-rule">
              <select
                className="filter-pill"
                value={rule.field}
                onChange={(e) => {
                  const field = e.target.value as FieldId;
                  const t = FIELD_TYPES[field];
                  updateFilter(i, { field, op: opsFor(t)[0], value: "" });
                }}
              >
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
                  updateFilter(i, { op, value: val });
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
                weatherOptions={weatherOptions}
                snowOptions={snowOptions}
                creators={creators}
                onChange={(value) => updateFilter(i, { value })}
              />
              <button type="button" className="btn btn-xs btn-ghost filter-remove" onClick={() => removeFilter(i)}>✕</button>
            </div>
          );
        })}
      </div>
      <div className="filter-actions">
        <button type="button" className="btn btn-sm" onClick={addFilter}>+ Add filter</button>
        {filters.length > 0 && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange([])}>Clear all</button>
        )}
      </div>
    </div>
  );
}
