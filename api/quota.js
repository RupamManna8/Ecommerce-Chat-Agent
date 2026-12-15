import { ChatQuota } from "../memory/models.js";

export const CHAT_DAILY_LIMIT = 10;
export const CHAT_MAX_LENGTH = 50;

function quotaWindow(now) {
  const day = now.toISOString().slice(0, 10);
  return { day, resetAt: new Date(Date.parse(day) + 86400000) };
}

export async function chatAllowance(userId, unlimited, now = new Date()) {
  const { day, resetAt } = quotaWindow(now);
  if (unlimited) return { unlimited: true, maxLength: CHAT_MAX_LENGTH, limit: null, remaining: null, resetAt: null };
  const entry = await ChatQuota.findOne({ userId, day }).select("requests").maxTimeMS(1500).lean();
  return { unlimited: false, maxLength: CHAT_MAX_LENGTH, limit: CHAT_DAILY_LIMIT,
    remaining: Math.max(0, CHAT_DAILY_LIMIT - (entry?.requests?.length ?? 0)), resetAt };
}

export async function reserveChat(userId, requestId, now = new Date()) {
  const { day, resetAt: expiresAt } = quotaWindow(now);
  const filter = { userId, day, $or: [{ ["requests." + (CHAT_DAILY_LIMIT - 1)]: { $exists: false } }, { requests: requestId }] };
  const update = { $addToSet: { requests: requestId }, $setOnInsert: { expiresAt } };
  try {
    return Boolean(await ChatQuota.findOneAndUpdate(filter, update, { upsert: true, new: true, maxTimeMS: 1500 }));
  } catch (error) {
    if (error.code !== 11000) throw error;
    return Boolean(await ChatQuota.findOneAndUpdate(filter, update, { new: true, maxTimeMS: 1500 }));
  }
}
