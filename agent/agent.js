import { config } from "../config.js";
import { llmProvider } from "../providers/providers.js";
import { liveProducts } from "../retrieval/retrieval.js";
import { Conversation, Message, Preference, Run } from "../memory/models.js";
import { registry } from "../commerce/tools.js";
import Products from "../models/products.js";
import { preferenceProfile } from "../memory/preferences.js";
import { explicitBudget, makePlan, productsOf } from "./planner.js";
import { execute } from "./tool-execution.js";
import { buildReply, friendlyReply } from "./response.js";
import { allowedPlan, guardQuery, scopeReply } from "./guard.js";
import { shoppingGraph } from "./graph.js";
import { accountReadPlan, similarProductPlan, storeIntentPlan } from "./account-intent.js";
export { explicitBudget, validatePlan } from "./planner.js";

async function context(conversation, run) {
  const ids = [...new Set([...(conversation.displayed || []), ...(conversation.previous || []), ...(conversation.bundle || []).map(item => item._id)])];
  const [messages, preferences, categories, live] = await Promise.all([
    Message.find({ conversationId: conversation._id, runId: { $ne: run.runId } })
      .sort({ _id: -1 }).limit(8).select("role body.text").maxTimeMS(1000).lean(),
    Preference.findOne({ userId: run.userId }).select("explicit signals").maxTimeMS(1000).lean(),
    Products.aggregate([{ $group: { _id: "$category", products: { $sum: 1 } } }, { $sort: { products: -1 } }, { $limit: 45 }])
      .option({ maxTimeMS: 650 }).catch(() => []),
    ids.length ? liveProducts(ids) : [],
  ]);
  const products = live.map(row => ({ id: row._id, name: row.name, category: row.category, price: row.price }));
  const profile = preferenceProfile(preferences);
  return { history: messages.reverse().map(row => ({ role: row.role, text: row.body?.text?.slice(0, 350) })),
    summary: conversation.summary, displayed: conversation.displayed, previous: conversation.previous,
    activeBundle: conversation.bundle, products, categories: categories.map(row => row._id),
    preferences: profile.explicit, inferredPreferences: profile.inferred };
}

const WRITE_CONTINUATION = new Set(["add_to_cart", "add_multiple_to_cart", "remove_from_cart", "update_cart_quantity", "add_to_wishlist", "remove_from_wishlist"]);
export async function runAgent(run, conversation, { signal, emit, provider = llmProvider, resumed = false, applied, trace } = {}) {
  const started = performance.now();
  const measure = (stage, work) => trace ? trace.measure(stage, work) : work();
  const remaining = () => trace?.remaining() ?? config.timeout - (performance.now() - started);
  let saveReadHistory;
  let memory;
  let directReply;
  const reduction = run.request.match(/(?:reduce|lower|cut).*?\bby\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1];
  const activeTotal = conversation.bundleTotal ?? conversation.budget;
  const revised = reduction && activeTotal != null ? Math.max(0, activeTotal - Number(reduction.replaceAll(",", ""))) : null;
  let budget = run.budget ?? explicitBudget(run.request) ?? revised ?? conversation.budget;
  const results = resumed ? (run.results || []).filter(row => !registry[row.tool]?.approval) : [];
  const fingerprints = new Set(results.map(row => row.fingerprint));
  const usage = { input: run.tokenUsage?.input || 0, output: run.tokenUsage?.output || 0 };
  let iteration = run.iterations || 0;
  let resolution;
  let clarification;
  let pending;
  emit("status.updated", { label: resumed ? "Checking the updated shopping context" : "Understanding your request" });
  let plan = resumed ? run.plan : null;
  let previous = new Map(resumed ? results.filter(row => run.completedSteps?.includes(row.id)).map(row => [row.id, row]) : []);
  if (resumed) {
    const action = run.results.findLast(row => registry[row.tool]?.approval && row.value);
    if (action) previous.set(action.id, { ...action, value: applied });
  }
  const state = await shoppingGraph.invoke({ run: {
    async screen() {
      directReply = resumed ? undefined : guardQuery(run.request);
      if (directReply) return "respond";
      if (resumed && plan) return "tools";
      plan = similarProductPlan(run.request, conversation) || accountReadPlan(run.request) || storeIntentPlan(run.request);
      if (plan) {
        resolution = plan.resolution;
        clarification = plan.clarification;
        return plan.steps.length ? "tools" : "respond";
      }
      memory = await measure("contextMs", () => context(conversation, run));
      return "plan";
    },
    async plan() {
      signal.throwIfAborted();
      if (iteration >= config.iterations || results.length >= config.tools || remaining() < 1000) return "respond";
      previous = new Map();
      const next = await measure("plannerMs", () => makePlan(run, memory, results, budget, config.outputTokens - usage.output,
        signal, provider, Math.max(1, Math.floor(remaining() - 950))));
      plan = next.plan;
      usage.input += next.usage.promptTokenCount || 0;
      usage.output += (next.usage.candidatesTokenCount || 0) + (next.usage.thoughtsTokenCount || 0);
      if (!plan) return "respond";
      if (!allowedPlan(plan, run.request)) {
        directReply = scopeReply;
        return "respond";
      }
      if (plan.budget != null && (budget == null || plan.budget < budget)) budget = plan.budget;
      resolution = plan.resolution;
      clarification = plan.clarification;
      return resolution === "execute" && plan.steps.length ? "tools" : "respond";
    },
    async tools() {
      iteration++;
      await measure("workingStateMs", () => Run.updateOne({ _id: run._id, status: "running" }, { $set: { plan, intents: plan.intents, budget, tokenUsage: usage, iterations: iteration } }));
      while (previous.size < plan.steps.length && results.length < config.tools) {
        signal.throwIfAborted();
        if (remaining() < 950) break;
        const ready = plan.steps.filter(item => !previous.has(item.id) && item.dependsOn.every(dep => previous.has(dep)));
        if (!ready.length) break;
        const reads = ready.filter(item => !registry[item.tool].sideEffect);
        const batch = (reads.length ? reads : ready.slice(0, 1)).slice(0, config.tools - results.length);
        const toolSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.floor(remaining() - 900)))]);
        const completed = await measure("toolsMs", () => Promise.all(batch.map(async item => {
          if (item.dependsOn.some(dep => previous.get(dep).error)) return { id: item.id, tool: item.tool, error: "Dependency failed" };
          const fingerprint = JSON.stringify([item.tool, JSON.parse(item.args), item.dependsOn.map(dep => productsOf(previous.get(dep).value).map(row => row._id)), budget]);
          if (fingerprints.has(fingerprint) || (resumed && WRITE_CONTINUATION.has(item.tool))) return { id: item.id, tool: item.tool, error: "Repeated action" };
          fingerprints.add(fingerprint);
          return { ...await execute(item, previous, run, budget, toolSignal, emit), fingerprint };
        })));
        for (const result of completed) {
          previous.set(result.id, result);
          results.push(result);
          if (!resumed && registry[result.tool].approval && result.value) pending = result.value;
        }
        await measure("workingStateMs", () => Run.updateOne({ _id: run._id }, { $set: { results, completedSteps: [...previous.keys()] } }));
        if (pending) break;
      }
      if (!memory || pending || resumed || iteration >= 2 || performance.now() - started >= Math.floor(config.timeout * 0.55) || ![...previous.values()].some(row => row.error || row.value == null || (Array.isArray(row.value) && !row.value.length))) return "respond";
      return "plan";
    },
    async respond() {
      signal.throwIfAborted();
      const reply = directReply ? { text: directReply, components: [] } : buildReply(results, resolution, clarification, applied);
      if (!directReply) await measure("wordingMs", () => friendlyReply(reply, { signal, started, usage, pending, applied, request: run.request, trace }));
      const explicitBrand = memory && !directReply && !resumed && run.request.match(/^(?:i prefer|my preferred brand is)\s+([\p{L}\p{N}][\p{L}\p{N} &.-]{0,65})[.!]?$/iu)?.[1]?.trim().replace(/\.$/, "");
      if (explicitBrand && !/\b(?:and|but|for|because)\b/i.test(explicitBrand)) {
        const exact = new RegExp(`^${explicitBrand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
        const known = await Products.findOne({ brand: exact }).select("brand").maxTimeMS(1500).lean();
        if (known?.brand) {
          const prefs = [...new Set([...(memory.preferences?.preferredBrands || []), known.brand])].slice(-15);
          await Preference.updateOne({ userId: run.userId }, { $set: { "explicit.preferredBrands": prefs } }, { upsert: true });
          reply.text = `I saved ${known.brand} as a preferred brand.`;
        }
      }
      const featured = reply.components.find(component => ["products", "comparison", "bundle"].includes(component.type));
      const saved = reply.components.find(component => ["cart", "wishlist"].includes(component.type));
      const displayed = featured ? productsOf(featured.data).map(row => row._id)
        : saved?.data.items.map(row => row.id).filter(id => /^[a-f\d]{24}$/i.test(id)).slice(0, 12);
      const similar = plan?.steps.find(step => step.tool === "find_similar_products");
      const productSource = saved?.type || (similar && JSON.parse(similar.args).source) || (featured ? null : undefined);
      const bundle = reply.components.find(component => component.type === "bundle");
      const summary = [conversation.summary, `Request: ${run.request.slice(0, 180)}. ${reply.text}`].filter(Boolean).join("\n").slice(-1400);
      const persistHistory = () => Promise.all([
        Conversation.updateOne({ _id: conversation._id, activeRun: run.runId }, { $set: {
          summary, ...(budget != null && { budget }), ...(displayed && { previous: conversation.displayed, displayed }),
          ...(productSource !== undefined && { productSource }),
          ...(bundle && { bundleTotal: bundle.data.total, bundle: bundle.data.products.map(({ _id, name, category }) => ({ _id, name, category })) }),
        } }, { maxTimeMS: 1500 }),
        Message.findOneAndUpdate({ conversationId: conversation._id, runId: run.runId, role: "assistant" },
          { $set: { body: { ...reply, ...(pending && { pending }) } } }, { upsert: true, maxTimeMS: 1500 }),
      ]);
      if (pending || applied) await measure("historyMs", persistHistory);
      else saveReadHistory = persistHistory;
      signal.throwIfAborted();
      const status = pending ? "awaiting_approval" : "completed";
      const completed = await measure("resultCommitMs", () => Run.updateOne({ _id: run._id, status: "running" }, { $set: {
        status, reply, tokenUsage: usage, latency: trace?.elapsed() ?? Math.round(performance.now() - started), pending: pending || null,
      } }, { maxTimeMS: 1500 }));
      if (!completed.matchedCount) throw new Error("Run cancelled");
      signal.throwIfAborted();
      trace?.mark("firstTextAtMs");
      const firstToken = trace?.elapsed() ?? Math.round(performance.now() - started);
      emit("message.delta", { text: reply.text });
      for (const component of reply.components) emit("component.created", component);
      if (pending) emit("approval.required", pending);
      return { ...reply, pending, status, firstToken };
    },
  } }, { signal, recursionLimit: 2 * config.iterations + 8 });
  return { ...state.reply, saveReadHistory };
}
