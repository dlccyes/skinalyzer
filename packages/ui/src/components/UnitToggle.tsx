import type { UnitSystem } from "@skinalyzer/core";

interface Props {
  value: UnitSystem;
  onChange: (next: UnitSystem) => void;
}

export function UnitToggle({ value, onChange }: Props) {
  return (
    <div className="unit-toggle" role="group" aria-label="Units">
      <button
        type="button"
        className={value === "metric" ? "active" : ""}
        onClick={() => onChange("metric")}
      >
        Metric
      </button>
      <button
        type="button"
        className={value === "imperial" ? "active" : ""}
        onClick={() => onChange("imperial")}
      >
        Imperial
      </button>
    </div>
  );
}
