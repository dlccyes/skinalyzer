import { DIFFICULTY_META } from "@skinalyzer/core";
import { BLACK_TIME, DOUBLE_BLACK_TIME } from "../data/filter";

export function RecordLabel({ label }: { label: string }) {
  if (label !== BLACK_TIME && label !== DOUBLE_BLACK_TIME) return label;
  const combined = label === BLACK_TIME;
  const title = combined ? "Black and double black time combined" : "Double black time";
  return (
    <span title={title} role="img" aria-label={title}>
      {combined && <><span className="diff-sym diff-advanced">{DIFFICULTY_META.advanced.symbol}</span>/</>}
      <span className="diff-sym diff-expert">{DIFFICULTY_META.expert.symbol}</span> time
    </span>
  );
}

export function RecordLabels({ record }: { record: string }) {
  if (!record) return null;
  return (
    <div className="record-cell">
      {record.split(", ").map((label, i, all) => (
        <span key={label}><RecordLabel label={label} />{i < all.length - 1 && ","}</span>
      ))}
    </div>
  );
}
