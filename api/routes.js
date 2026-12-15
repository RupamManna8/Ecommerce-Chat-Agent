import express from "express";
import rateLimit from "express-rate-limit";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import isAuth from "../middlewares/isAuth.js";
import isAdmin from "../middlewares/isAdmin.js";
import { extractRequestOrigin, isAllowedOrigin } from "../config/security.js";
import { config, log } from "../config.js";
import { Conversation, Feedback, Message, Preference, Run, ToolLog } from "../memory/models.js";
import { runAgent } from "../agent/agent.js";
import { mutateList } from "../commerce/commerce.js";
import { money, pendingSchema, registry } from "../commerce/tools.js";
import { preferenceProfile, recordShoppingSignal } from "../memory/preferences.js";
import { CHAT_MAX_LENGTH, chatAllowance, reserveChat } from "./quota.js";
import User from "../models/user.js";
import { timeoutMessage, trackChatRequest } from "./deadline.js";

const router = express.Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const runId = z.uuid();
const chat = z.object({ conversationId: objectId, requestId: runId, message: z.string().max(CHAT_MAX_LENGTH).trim().min(1) }).strict();
const preference = z.object({
  preferredBrands: z.array(z.string().trim().min(1).max(70)).max(15).optional(),
  preferredCategories: z.array(z.string().trim().min(1).max(70)).max(15).optional(),
  rejectedBrands: z.array(z.string().trim().min(1).max(70)).max(15).optional(),
  typicalBudget: money.nullable().optional(),
  allowInference: z.boolean().optional(),
}).strict();
const blocked = (res, status, message) => res.status(status).json({ message });
const active = new Map();
export const redact = value => value
  .replace(/\b(?:api[ _-]?key|password|passcode|secret|authorization)\s*[:=]\s*[^\s,;]+/gi, "[credential removed]")
  .replace(/\b(?:\d[ -]?){13,19}\b/g, "[number removed]");

router.use((req, res, next) => {
  if (req.method === "POST" && /^(?:\/chat(?:\/stream)?|\/runs\/[^/]+\/approve)\/?$/i.test(req.path)) {
    req.chatTrace = trackChatRequest(req, res, config.timeout);
  }
  next();
});

router.use((req, res, next) => {
  res.set({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  if (process.env.ENABLE_AI !== "true") return blocked(res, 503, "The shopping assistant is unavailable.");

  const fetchDest = req.get("sec-fetch-dest");
  const fetchMode = req.get("sec-fetch-mode");
  if (fetchDest === "document" || fetchMode === "navigate") {
    return blocked(res, 403, "Direct browser navigation is not permitted.");
  }

  const origin = req.get("origin");
  if (origin && !isAllowedOrigin(origin)) return blocked(res, 403, "Origin not permitted.");

  const fetchSite = req.get("sec-fetch-site");
  if (fetchSite === "cross-site" && (!origin || !isAllowedOrigin(origin))) {
    return blocked(res, 403, "Cross-site request not permitted.");
  }

  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && !origin) {
    const refererOrigin = extractRequestOrigin(req);
    if (refererOrigin && !isAllowedOrigin(refererOrigin)) {
      return blocked(res, 403, "Origin not permitted.");
    }
  }

  if (["POST", "PATCH"].includes(req.method) && !req.is("application/json")) return blocked(res, 415, "JSON required.");
  if (!req.cookies?.token) return blocked(res, 401, "Sign in to use the shopping assistant.");
  isAuth(req, {
    status: () => ({ json: () => blocked(res, 401, "Session expired. Sign in again.") }),
  }, () => objectId.safeParse(req.userId).success ? next() : blocked(res, 401, "Invalid session."));
});
router.use(rateLimit({
  windowMs: 60000,
  limit: 45,
  keyGenerator: req => req.userId,
  standardHeaders: true,
  legacyHeaders: false,
  async skip(req) {
    if (req.method !== "POST" || !/^\/chat(?:\/stream)?\/?$/i.test(req.path)) return false;
    const account = await req.chatTrace.measure("roleMs", () => User.findById(req.userId).select("+role").lean());
    req.chatTrace.signal.throwIfAborted();
    req.unlimitedChat = account?.role === "admin";
    return req.unlimitedChat;
  },
}));
router.use((req, res, next) => JSON.stringify(req.body || {}).length > 8000 ? blocked(res, 413, "Request is too large.") : next());
const scope = req => ({ userId: req.userId });
const findConversation = (req, id = req.params.id) => objectId.safeParse(id).success
  ? Conversation.findOne({ _id: id, ...scope(req), archived: { $ne: true } }).lean() : null;
const findRun = req => runId.safeParse(req.params.runId).success ? Run.findOne({ runId: req.params.runId, ...scope(req) }).lean() : null;
const publicRun = run => ({ runId: run.runId, conversationId: run.conversationId, status: run.status,
  reply: run.reply, pending: run.status === "awaiting_approval" && run.pending?.expiresAt > Date.now() ? run.pending : null });

function openStream(res, enabled) {
  if (!enabled) return { emit() {}, close: () => {} };
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  const emit = (event, data) => {
    if (!res.destroyed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const heartbeat = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) res.write(": keepalive\n\n");
  }, 3000);
  return { emit, close: () => { clearInterval(heartbeat); if (!res.destroyed && !res.writableEnded) res.end(); } };
}

async function lock(conversation, runId) {
  return Conversation.findOneAndUpdate({ _id: conversation._id, archived: { $ne: true }, $or: [
    { activeRun: null }, { leaseUntil: { $lt: new Date() } },
  ] }, { $set: { activeRun: runId, leaseUntil: new Date(Date.now() + config.timeout + 30000) } }, { new: true }).lean();
}
const unlock = (conversation, runId) => Conversation.updateOne({ _id: conversation._id, activeRun: runId }, { $unset: { activeRun: 1, leaseUntil: 1 } });
const runScope = run => ({ _id: run._id, userId: run.userId });

async function execute(res, run, conversation, stream, approval, trace) {
  const controller = new AbortController();
  const signal = AbortSignal.any([trace.signal, controller.signal]);
  const activeKey = `${run.userId}/${run.runId}`;
  active.set(activeKey, controller);
  const { emit, close } = openStream(res, stream && !res.headersSent && !res.destroyed);
  trace.mark("streamOpenedAtMs");
  const disconnect = () => { if (!res.writableEnded) controller.abort("disconnected"); };
  res.once("close", disconnect);
  let polling = false;
  const poll = setInterval(async () => {
    if (polling || signal.aborted) return;
    polling = true;
    try {
      if (await Run.exists({ ...runScope(run), status: "cancelled" }).maxTimeMS(650)) controller.abort("cancelled");
    } catch { /* Retry on the next poll. */ }
    finally { polling = false; }
  }, 700);
  let applied;
  function sendFailure(message, status, httpStatus) {
    if (res.destroyed || res.writableEnded) return;
    trace.mark("terminalAtMs");
    if (stream) {
      emit("run.failed", { message, status, changed: applied?.collection });
      close();
    } else res.status(httpStatus).json({ message, status, changed: applied?.collection });
  }
  const failureMessage = () => applied ? `Your ${applied.collection} was updated. The rest of the request could not complete.`
    : approval ? "The change could not be confirmed. Check your account before retrying."
    : signal.aborted ? timeoutMessage : "Sorry, I couldn’t fulfill that request right now.";
  trace.setTimeoutHandler(() => sendFailure(failureMessage(), "cancelled", 504));
  try {
    signal.throwIfAborted();
    emit("run.started", { runId: run.runId, conversationId: conversation._id });
    if (approval) {
      applied = await trace.measure("approvedWriteMs", () => mutateList(run.userId, approval.tool, approval.rows, activeKey, approval.budget, signal, approval.products));
      await Run.updateOne(runScope(run), { $set: { status: "running", pending: null } });
      await recordShoppingSignal(run.userId, run.runId, approval).catch(() => log("preference_signal_failed"));
    } else {
      await trace.measure("messageSetupMs", () => Promise.all([
        Message.create({ conversationId: conversation._id, runId: run.runId, role: "user", body: { text: run.request } }),
        Conversation.updateOne({ _id: conversation._id, title: "New conversation" }, { $set: { title: run.request.slice(0, 65) } }),
      ]));
    }
    signal.throwIfAborted();
    const { saveReadHistory, firstToken, ...result } = await runAgent(run, conversation, { signal, emit, resumed: Boolean(approval), applied, trace });
    signal.throwIfAborted();
    const response = { ...result, runId: run.runId, conversationId: conversation._id, changed: applied?.collection };
    trace.mark("terminalAtMs");
    if (stream) {
      emit("run.completed", response);
      close();
    } else res.json(response);
    log("run_finished", { status: result.status });
    void Run.updateOne(runScope(run), { $set: { firstToken } }, { maxTimeMS: 1500 })
      .catch(() => log("chat_first_text_write_failed", { requestId: run.runId }));
    if (saveReadHistory) {
      const started = performance.now();
      await saveReadHistory().catch(() => log("chat_history_write_failed", { requestId: run.runId }));
      log("chat_history_timing", { requestId: run.runId, elapsedMs: Math.round(performance.now() - started) });
    }
  } catch {
    const status = signal.aborted ? "cancelled" : "failed";
    const message = failureMessage();
    const reply = { text: message, components: [] };
    sendFailure(message, status, trace.signal.aborted ? 504 : status === "cancelled" ? 409 : 503);
    const failed = await Run.updateOne({ ...runScope(run), status: { $in: ["running", "applying", "cancelled"] } },
      { $set: { status, failure: status, pending: null, reply } }).catch(() => null);
    if (failed?.matchedCount) await Message.findOneAndUpdate({ conversationId: conversation._id, runId: run.runId, role: "assistant" },
      { $set: { body: reply } }, { upsert: true }).catch(() => {});
  } finally {
    active.delete(activeKey);
    clearInterval(poll);
    res.off("close", disconnect);
    await unlock(conversation, run.runId).catch(() => {});
    close();
  }
}

function chatHandler(stream) {
  return async (req, res) => {
    if (typeof req.body?.message === "string" && req.body.message.length > CHAT_MAX_LENGTH) {
      return blocked(res, 400, "Please keep your message to 50 characters.");
    }
    const data = chat.parse(req.body);
    const trace = req.chatTrace;
    trace.requestId = data.requestId;
    trace.signal.throwIfAborted();
    data.message = redact(data.message);
    const conversation = await trace.measure("conversationLookupMs", () => findConversation(req, data.conversationId));
    trace.signal.throwIfAborted();
    if (!conversation) return blocked(res, 404, "Conversation unavailable.");
    const existing = await trace.measure("replayLookupMs", () => Run.findOne({ ...scope(req), runId: data.requestId }).lean());
    trace.signal.throwIfAborted();
    if (existing) {
      if (String(existing.conversationId) !== String(conversation._id) || existing.request !== data.message) return blocked(res, 409, "Request ID already used.");
      if (!stream) return res.json(publicRun(existing));
      const response = openStream(res, true);
      trace.mark("terminalAtMs");
      response.emit("run.completed", publicRun(existing));
      return response.close();
    }
    const locked = await trace.measure("leaseMs", () => lock(conversation, data.requestId));
    if (!locked) {
      trace.signal.throwIfAborted();
      return blocked(res, 409, "Another request is active in this conversation.");
    }
    let run;
    try {
      trace.signal.throwIfAborted();
      const reserved = req.unlimitedChat || await trace.measure("quotaMs", () => reserveChat(req.userId, data.requestId));
      trace.signal.throwIfAborted();
      if (!reserved) {
        await unlock(conversation, data.requestId);
        trace.signal.throwIfAborted();
        return blocked(res, 429, "You’ve used your 10 chats for today. Try again after midnight UTC.");
      }
      run = await trace.measure("runCreateMs", () => Run.create({ ...scope(req), conversationId: conversation._id, runId: data.requestId, request: data.message, status: "running",
        expiresAt: new Date(Date.now() + 90 * 86400000) }));
    } catch (error) {
      await unlock(conversation, data.requestId);
      if (error.code === 11000 && !res.headersSent) return blocked(res, 409, "Request already registered.");
      throw error;
    }
    return execute(res, run, locked, stream, null, trace);
  };
}
router.post("/chat", chatHandler(false));
router.post("/chat/stream", chatHandler(true));
router.get("/quota", async (req, res) => {
  const account = await User.findById(req.userId).select("+role").lean();
  if (!account) return blocked(res, 401, "Sign in to check your chat allowance.");
  res.set("Cache-Control", "no-store");
  return res.json(await chatAllowance(req.userId, account.role === "admin"));
});
router.get("/conversations", async (req, res) => {
  const before = req.query.before ? objectId.parse(req.query.before) : undefined;
  res.json(await Conversation.find({ ...scope(req), archived: { $ne: true }, ...(before && { _id: { $lt: before } }) })
    .select("title updatedAt").sort({ _id: -1 }).limit(30).lean());
});
router.post("/conversations", async (req, res) => {
  const row = await Conversation.create({ ...scope(req), title: "New conversation" });
  res.status(201).json({ _id: row._id, title: row.title });
});
router.get("/conversations/:id/messages", async (req, res) => {
  const conversation = await findConversation(req);
  if (!conversation) return blocked(res, 404, "Conversation unavailable.");
  const before = req.query.before ? objectId.parse(req.query.before) : null;
  const messages = await Message.find({ conversationId: conversation._id, ...(before && { _id: { $lt: before } }) })
    .sort({ _id: -1 }).limit(40).lean();
  const approvalIds = messages.filter(message => message.body?.pending).map(message => message.runId);
  const approvals = await Run.find({ ...scope(req), runId: { $in: approvalIds }, status: "awaiting_approval", "pending.expiresAt": { $gt: Date.now() } }).distinct("runId");
  for (const message of messages) if (message.body?.pending && !approvals.includes(message.runId)) delete message.body.pending;
  res.json(messages.reverse());
});
router.delete("/conversations/:id", async (req, res) => {
  const row = await findConversation(req);
  if (!row) return blocked(res, 404, "Conversation unavailable.");
  const changed = await Conversation.updateOne({ _id: row._id, $or: [{ activeRun: null }, { leaseUntil: { $lt: new Date() } }] },
    { $set: { archived: true }, $unset: { title: 1, summary: 1, displayed: 1, previous: 1, productSource: 1, bundle: 1, bundleTotal: 1, budget: 1 } });
  if (!changed.modifiedCount) return blocked(res, 409, "Finish the active request first.");
  await Promise.all([Message.deleteMany({ conversationId: row._id }), Run.deleteMany({ conversationId: row._id, ...scope(req) })]);
  res.sendStatus(204);
});
router.get("/runs/:runId", async (req, res) => {
  const row = await findRun(req);
  if (!row) return blocked(res, 404, "Run unavailable.");
  res.json(publicRun(row));
});
router.post("/runs/:runId/cancel", async (req, res) => {
  const row = await findRun(req);
  if (!row) return blocked(res, 404, "Run unavailable.");
  const result = await Run.updateOne({ ...runScope(row), status: "running" }, { $set: { status: "cancelled" } });
  if (result.modifiedCount) active.get(`${req.userId}/${row.runId}`)?.abort("cancelled");
  res.json({ status: result.modifiedCount ? "cancelled" : row.status });
});
router.post("/runs/:runId/approve", async (req, res) => {
  const trace = req.chatTrace;
  const row = await trace.measure("approvalLookupMs", () => findRun(req));
  trace.signal.throwIfAborted();
  if (!row) return blocked(res, 404, "Run unavailable.");
  const parsed = pendingSchema.safeParse(row.pending);
  if (row.status !== "awaiting_approval" || !parsed.success || parsed.data.expiresAt <= Date.now() || !registry[parsed.data.tool]?.approval) {
    return blocked(res, 409, "Approval is unavailable or expired.");
  }
  const conversation = await findConversation(req, String(row.conversationId));
  trace.signal.throwIfAborted();
  const locked = conversation && await lock(conversation, row.runId);
  if (!locked) {
    trace.signal.throwIfAborted();
    return blocked(res, 409, "Conversation unavailable or busy.");
  }
  let claimed;
  try {
    trace.signal.throwIfAborted();
    claimed = await Run.updateOne({ ...runScope(row), status: "awaiting_approval", "pending.expiresAt": { $gt: Date.now() } }, { $set: { status: "applying" } });
  } catch (error) {
    await unlock(conversation, row.runId).catch(() => {});
    throw error;
  }
  if (!claimed.modifiedCount) {
    await unlock(conversation, row.runId);
    trace.signal.throwIfAborted();
    return blocked(res, 409, "Approval was already processed.");
  }
  return execute(res, row, locked, req.accepts("text/event-stream") === "text/event-stream" && req.get("accept")?.includes("text/event-stream"), parsed.data, trace);
});
router.post("/runs/:runId/reject", async (req, res) => {
  const row = await findRun(req);
  if (!row) return blocked(res, 404, "Run unavailable.");
  const reply = { text: "The proposed change was declined.", components: row.reply?.components || [] };
  const result = await Run.updateOne({ ...runScope(row), status: "awaiting_approval" }, { $set: { status: "rejected", pending: null, reply } });
  if (!result.modifiedCount) return blocked(res, 409, "Approval was already processed.");
  await Message.updateOne({ conversationId: row.conversationId, runId: row.runId, role: "assistant" }, { $set: { body: reply } });
  res.json(reply);
});
router.get("/preferences", async (req, res) => {
  const row = await Preference.findOne(scope(req)).lean();
  res.json(preferenceProfile(row));
});
router.patch("/preferences", async (req, res) => {
  const fields = preference.parse(req.body);
  if (!Object.keys(fields).length) return blocked(res, 400, "Supply at least one preference.");
  const update = { $set: Object.fromEntries(Object.entries(fields).map(([key, value]) => [`explicit.${key}`, value])) };
  if (fields.allowInference === false) update.$unset = { signals: 1 };
  const row = await Preference.findOneAndUpdate(scope(req), update, { new: true, upsert: true }).lean();
  res.json(preferenceProfile(row));
});
router.delete("/preferences", async (req, res) => {
  await Preference.deleteOne(scope(req));
  res.sendStatus(204);
});
router.post("/feedback", async (req, res) => {
  const data = z.object({ runId, rating: z.union([z.literal(1), z.literal(-1)]), comment: z.string().trim().max(400).optional() }).strict().parse(req.body);
  if (data.comment) data.comment = redact(data.comment);
  if (!await Run.exists({ ...scope(req), runId: data.runId })) return blocked(res, 404, "Run unavailable.");
  await Feedback.updateOne({ ...scope(req), runId: data.runId }, { $set: data }, { upsert: true });
  res.sendStatus(204);
});

router.use("/admin", isAdmin);
router.get("/admin/metrics", async (_req, res) => {
  const [conversations, totalRuns, runs, tools, feedback] = await Promise.all([
    Conversation.countDocuments({ archived: { $ne: true } }), Run.countDocuments(),
    Run.find().sort({ createdAt: -1 }).limit(1000).select("runId userId status latency firstToken tokenUsage iterations intents failure createdAt").lean(),
    ToolLog.aggregate([{ $match: { createdAt: { $gte: new Date(Date.now() - 7 * 86400000) } } },
      { $group: { _id: "$name", calls: { $sum: 1 }, successes: { $sum: { $cond: ["$ok", 1, 0] } },
        cacheHits: { $sum: { $cond: ["$cacheHit", 1, 0] } }, averageMs: { $avg: "$elapsed" } } }]),
    Feedback.aggregate([{ $group: { _id: "$rating", count: { $sum: 1 } } }]),
  ]);
  const latencies = runs.map(row => row.latency).filter(Number.isFinite).sort((a, b) => a - b);
  const average = values => values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
  const sum = kind => runs.reduce((total, row) => total + (row.tokenUsage?.[kind] || 0), 0);
  const inputRate = process.env.AI_INPUT_USD_PER_MILLION;
  const outputRate = process.env.AI_OUTPUT_USD_PER_MILLION;
  res.json({ conversations, totalRuns, sampleSize: runs.length, statuses: Object.fromEntries([...new Set(runs.map(row => row.status))]
    .map(status => [status, runs.filter(row => row.status === status).length])),
    averageMs: average(latencies), p50: latencies[Math.ceil(latencies.length * .5) - 1] ?? null, p95: latencies[Math.ceil(latencies.length * .95) - 1] ?? null,
    firstTokenMs: average(runs.map(row => row.firstToken).filter(Number.isFinite)), iterations: average(runs.map(row => row.iterations).filter(Number.isFinite)),
    inputTokens: sum("input"), outputTokens: sum("output"),
    estimatedUsd: inputRate && outputRate ? (sum("input") * Number(inputRate) + sum("output") * Number(outputRate)) / 1e6 : null,
    tools, feedback, recent: runs.slice(0, 25) });
});
router.get("/admin/runs/:userId/:runId", async (req, res) => {
  const userId = objectId.parse(req.params.userId);
  const id = runId.parse(req.params.runId);
  const row = await Run.findOne({ userId, runId: id }).select("runId request status intents completedSteps tokenUsage latency firstToken iterations results").lean();
  if (!row) return blocked(res, 404, "Run unavailable.");
  const timeline = await ToolLog.find({ userId, runId: id }).sort({ createdAt: 1 }).select("name ok elapsed cacheHit productIds createdAt").limit(60).lean();
  const verification = row.results?.map(({ id: stepId, tool, error, value }) => ({ stepId, tool, ok: !error,
    count: Array.isArray(value) ? value.length : undefined, complete: value != null }));
  delete row.results;
  if (row.request) row.request = redact(row.request);
  res.json({ ...row, verification, timeline });
});
router.use((error, _req, res, _next) => {
  if (res.writableEnded || res.destroyed) return;
  if (error instanceof z.ZodError) return blocked(res, 400, "Invalid request.");
  log("route_error", { type: error.name });
  if (!res.headersSent) return blocked(res, 503, "The shopping assistant is temporarily unavailable.");
  res.end();
});

export default router;
