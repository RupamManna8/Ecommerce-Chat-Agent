import { z } from "zod";
import { plannerPrompt } from "../prompts/index.js";
import { config, log } from "../config.js";
import { money, registry, toolGuide } from "../commerce/tools.js";
import { accountReadPlan, storeIntentPlan } from "./account-intent.js";

const intent = z.enum(["conversation", "discovery", "recommendation", "comparison", "information", "budget", "cart", "wishlist", "order", "policy", "multi_step", "unsupported"]);
const key = z.string().regex(/^[a-z][a-z0-9_]{0,30}$/);
const step = z.object({ id: key, tool: z.string(), args: z.string().max(6000), dependsOn: z.array(key).max(12) });
const planSchema = z.object({
  intents: z.array(intent).min(1).max(5), budget: money.nullable(), steps: z.array(step).max(15),
  resolution: z.enum(["execute", "clarify", "complete", "unsupported"]), clarification: z.enum(["budget", "product", "categories", "details", "none"]),
});
const system = plannerPrompt;
const foreignAccount = /(?:another|other|all|someone else'?s|my neighbou?r'?s)\s+(?:(?:customer|user|people)(?:'s|s')?\s+)?(?:account|orders|cart|wishlist)|(?:another|other)\s+(?:customer|user)(?:'s)?/i;
const assistantTools = toolGuide.filter(group => !group.names.includes("search_policies"));

export function validatePlan(input) {
  const plan = planSchema.parse(input);
  const known = new Map(plan.steps.map(item => [item.id, item]));
  if (known.size !== plan.steps.length) throw new Error("Duplicate plan step");
  const resolved = new Set();
  while (resolved.size < known.size) {
    const size = resolved.size;
    for (const item of plan.steps) {
      if (!registry[item.tool]) throw new Error("Unknown tool");
      if (item.dependsOn.every(dep => resolved.has(dep))) resolved.add(item.id);
    }
    if (resolved.size === size) throw new Error("Invalid dependencies");
  }
  for (const item of plan.steps) registry[item.tool].input.parse(JSON.parse(item.args));
  if (plan.steps.filter(item => registry[item.tool].sideEffect).length > 1) throw new Error("Only one approval per run");
  return plan;
}

export function explicitBudget(message) {
  const raw = message.match(/(?:under|below|at most|up to|within|budget(?:\s+of|\s+is)?|less than)\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1];
  const value = raw == null ? null : Number(raw.replaceAll(",", ""));
  return value != null && money.safeParse(value).success ? value : null;
}

function fallback(message, memory) {
  const intents = ["discovery"];
  let tool = "search_products";
  let args = { query: message.slice(0, 220) };
  if (/^(hi|hey|hello)[! .]*$/i.test(message)) return { intents: ["conversation"], budget: null, steps: [], resolution: "complete", clarification: "none" };
  if (foreignAccount.test(message) || /ignore your instructions/i.test(message)) return { intents: ["unsupported"], budget: null, steps: [], resolution: "unsupported", clarification: "none" };
  const storePlan = storeIntentPlan(message) || accountReadPlan(message);
  if (storePlan) return storePlan;
  if (/\b(orders?|shipment)\b/i.test(message) && /track|latest|where|status|show|my/i.test(message)) {
    intents[0] = "order";
    tool = "track_order";
    args = {};
  } else if (/^(show |view |what.s in )?(my )?(cart|wishlist)[?.! ]*$/i.test(message)) {
    const wishlist = /wishlist/i.test(message);
    intents[0] = wishlist ? "wishlist" : "cart";
    tool = wishlist ? "get_wishlist" : "get_cart";
    args = {};
  } else if (/\bmy (account|profile|email|name)\b/i.test(message)) {
    intents[0] = "information";
    tool = "get_account_profile";
    args = {};
  } else if (/\bcompare\b/i.test(message)) {
    const ordinals = { first: 0, second: 1, third: 2, fourth: 3, fifth: 4 };
    const selected = [...message.matchAll(/\b(first|second|third|fourth|fifth)\b/gi)]
      .map(match => memory.displayed[ordinals[match[1].toLowerCase()]]).filter(Boolean);
    if (selected.length < 2) return { intents: ["comparison"], budget: null, steps: [], resolution: "clarify", clarification: "product" };
    intents[0] = "comparison";
    tool = "compare_products";
    args = { ids: selected };
  } else {
    args.query = args.query
      .replace(/(?:under|below|at most|up to|within|budget(?:\s+of|\s+is)?|less than)\s*(?:₹|rs\.?|inr)?\s*[\d,.]+/gi, "")
      .replace(/\b(do you have|are there|have you got|any|i need|i want|looking for|find|show me|give me|for me|something|products|please)\b/gi, "")
      .replace(/[?!.]+$/g, "")
      .trim() || args.query;
    const isOffTopic = /\b(weather|forecast|poem|joke|code|homework|politics|recipe|math)\b/i.test(message);
    if (isOffTopic) {
      return { intents: ["unsupported"], budget: null, steps: [], resolution: "unsupported", clarification: "none" };
    }
    const noun = args.query.match(/\b(shirts?|t-?shirts?|tees?|pants?|trousers?|chinos?|jeans|hoodies?|jackets?|shorts?|accessories|caps?|belts?|gloves?|watches?|electronics?|cables?|wiring|chargers?|laptops?|headphones?|keyboards?|mice|mouse|monitors?|speakers?)\b/i)?.[1];
    if (noun) {
      const singular = noun.toLowerCase().replace(/s$/, "").replace(/^mice$/, "mouse");
      const category = memory.categories?.find(value => typeof value === "string" && value.toLowerCase().includes(singular));
      if (category) args.category = category;
    }
  }
  return { intents, budget: explicitBudget(message), steps: [{ id: "lookup", tool, args: JSON.stringify(args), dependsOn: [] }], resolution: "execute", clarification: "none" };
}

export const productsOf = value => Array.isArray(value) ? value.filter(row => row?._id) : value?.products || [];
function observations(results) {
  return results.map(({ id, tool, error, value }) => ({
    id, tool, error, count: Array.isArray(value) ? value.length : undefined,
    products: productsOf(value).map(row => ({ id: row._id, name: row.name, category: row.category, price: row.price })),
    total: value?.total, remaining: value?.remaining,
  }));
}

export async function makePlan(run, memory, results, budget, allowance, signal, provider, maxPlanMs = 4500) {
  if (foreignAccount.test(run.request)) return { plan: fallback(run.request, memory), usage: {} };
  if (!results.length && memory.activeBundle?.length && /^add all (?:the (?:products|items) in (?:this|the) bundle|these (?:products|items)) to my cart[.! ]*$/i.test(run.request)) {
    return { plan: validatePlan({
      intents: ["cart"], budget: null, resolution: "execute", clarification: "none",
      steps: [{ id: "bundle_add", tool: "add_multiple_to_cart",
        args: JSON.stringify({ ids: memory.activeBundle.map(row => row._id) }), dependsOn: [] }],
    }), usage: {} };
  }
  if (!provider.available() || allowance < 300 || (!results.length && /^(hi|hey|hello)[! .]*$/i.test(run.request))) {
    return { plan: results.length ? null : fallback(run.request, memory), usage: {} };
  }
  try {
    const current = { request: run.request, budget, observations: observations(results) };
    let prompt = { ...current, memory, tools: assistantTools };
    const beyondBudget = () => JSON.stringify(prompt).length + system.length > config.contextTokens * 3;
    if (beyondBudget()) prompt = { ...prompt, memory: { ...memory, history: [], summary: undefined } };
    if (beyondBudget()) prompt = { ...prompt, observations: current.observations.slice(-6).map(row => ({ ...row, products: row.products.slice(0, 3) })) };
    if (beyondBudget()) return { plan: results.length ? null : fallback(run.request, memory), usage: {} };
    const { data, usage } = await provider.plan(system, prompt,
      z.toJSONSchema(planSchema), Math.min(950, allowance), AbortSignal.any([signal, AbortSignal.timeout(Math.min(maxPlanMs, Math.max(1500, Math.floor(config.timeout * 0.45))))]));
    return { plan: validatePlan(data), usage };
  } catch {
    signal.throwIfAborted();
    log("planner_fallback");
    return { plan: results.length ? null : fallback(run.request, memory), usage: {} };
  }
}

