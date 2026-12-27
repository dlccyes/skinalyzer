import { formatActivityLabel, normalizeResortName, conditionOptionId, resolveSessionResortShares } from "@skinalyzer/core";
import * as db from "./db";

export const optionActions = {
  resort: { add: db.addResortOption, rename: db.renameResortOption, remove: db.removeResortOption },
  activity: { add: db.addActivityOption, rename: db.renameActivityOption, remove: db.removeActivityOption },
  gear: { add: db.addGearOption, rename: db.renameGearOption, remove: db.removeGearOption },
  boots: { add: db.addBootsOption, rename: db.renameBootsOption, remove: db.removeBootsOption },
  weather: { add: db.addWeatherOption, rename: db.renameWeatherOption, remove: db.removeWeatherOption },
  snow: { add: db.addSnowOption, rename: db.renameSnowOption, remove: db.removeSnowOption },
};

export type OptionField = keyof typeof optionActions;

export function optionId(field: OptionField, input: string): string {
  const name = input.trim();
  if (field === "resort") return normalizeResortName(name);
  if (field === "weather" || field === "snow") return conditionOptionId(field, name);
  return name;
}

export function usageCount(field: OptionField, id: string): number {
  return db.listSessions().filter((session) => {
    if (field === "resort") {
      const shares = resolveSessionResortShares(session);
      if (shares && shares.length >= 2) {
        return shares.some((s) => normalizeResortName(s.resort) === id);
      }
    }
    const value = session[field];
    return Array.isArray(value) ? value.includes(id) : value === id;
  }).length;
}

export function removalImpact(field: OptionField, id: string, options: string[]): string {
  const count = usageCount(field, id);
  if (!count) return "No saved ski days use this option.";
  const days = count === 1 ? "1 saved ski day" : `${count} saved ski days`;
  if (field === "activity") {
    const fallback = options.find((v) => v !== id) ?? "ski";
    return `This will switch ${days} to ${formatActivityLabel(fallback)}.`;
  }
  return `This will remove it from ${days}. This cannot be undone.`;
}

const optionKeys = {
  resort: "resorts", gear: "gears", boots: "boots", activity: "activities", weather: "weatherOptions", snow: "snowOptions",
} as const;

export async function moveOption(field: OptionField, items: string[], index: number, offset: number) {
  const doc = await db.loadDb();
  const key = optionKeys[field];
  const next = [...(doc.settings[key] ?? items)];
  const from = next.indexOf(items[index]);
  const to = next.indexOf(items[index + offset]);
  if (from < 0 || to < 0) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  doc.settings[key] = next;
  await db.saveDb(doc, { markDirty: true });
  return doc.settings[key] ?? [];
}
