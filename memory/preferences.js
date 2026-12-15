import { Preference } from "./models.js";

export function preferenceProfile(row) {
  const explicit = row?.explicit || {};
  const infer = (key, excluded = []) => {
    const counts = new Map();
    for (const signal of row?.signals || []) {
      for (const value of signal[key] || []) {
        const normalized = value.toLowerCase();
        const entry = counts.get(normalized) || { value, count: 0 };
        entry.count++;
        counts.set(normalized, entry);
      }
    }
    return [...counts.values()].filter(entry => entry.count >= 3 && !excluded.some(value => value.toLowerCase() === entry.value.toLowerCase()))
      .sort((a, b) => b.count - a.count).slice(0, 5).map(entry => entry.value);
  };
  return { explicit, inferred: explicit.allowInference ? {
    preferredBrands: infer("brands", [...(explicit.preferredBrands || []), ...(explicit.rejectedBrands || [])]),
    preferredCategories: infer("categories", explicit.preferredCategories),
  } : {} };
}

export async function recordShoppingSignal(userId, runId, approval) {
  if (!approval.tool.startsWith("add")) return;
  const values = key => [...new Set(approval.products.map(row => row[key]).filter(value => typeof value === "string" && value.length <= 70))].slice(0, 12);
  await Preference.updateOne({ userId, "explicit.allowInference": true, "signals.runId": { $ne: runId } }, {
    $push: { signals: { $each: [{ runId, brands: values("brand"), categories: values("category") }], $slice: -24 } },
  });
}
