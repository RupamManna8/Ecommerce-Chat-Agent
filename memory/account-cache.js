export const ACCOUNT_CACHE_TTL = 5 * 60 * 1000;
const snapshots = new Map();

export function invalidateAccount(userId) {
  snapshots.delete(String(userId));
}

export async function cachedAccount(userId, load) {
  const key = String(userId);
  const current = snapshots.get(key);
  if (current?.expires > Date.now()) return current.snapshot;
  snapshots.delete(key);
  const entry = { expires: Date.now() + ACCOUNT_CACHE_TTL, snapshot: Promise.resolve().then(load) };
  snapshots.set(key, entry);
  if (snapshots.size > 500) snapshots.delete(snapshots.keys().next().value);
  try {
    return await entry.snapshot;
  } catch (error) {
    if (snapshots.get(key) === entry) snapshots.delete(key);
    throw error;
  }
}
