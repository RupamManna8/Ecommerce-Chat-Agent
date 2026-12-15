import { z } from "zod";
import { liveProducts, searchProducts, searchKnowledge } from "../retrieval/retrieval.js";
import { cents, compatibility, optimizeBudget, readAccountProfile, readCatalogCategories, readList, readOrders, readSavedAddressCount } from "./commerce.js";
import { findSimilar } from "./alternatives.js";
import { lookupStoreGuide } from "./page-directory.js";

const text = z.string().trim().min(1).max(220);
const id = z.string().regex(/^[a-f\d]{24}$/i);
export const money = z.number().min(0).max(1e8);
const ids = z.array(id).min(1).max(12);
const object = shape => z.object(shape).strict();
const empty = object({});
const search = object({
  query: text, category: text.optional(), brand: text.optional(), maxBudget: money.optional(),
  inStock: z.boolean().optional(), requiredTerms: z.array(text).max(5).optional(), nameContains: text.optional(),
  useRemainingBudget: z.boolean().optional(),
});
const product = z.object({ _id: id, name: z.string(), price: money, stock: z.number() }).passthrough();
const products = z.array(product).max(12);
const pair = object({ left: z.number().int().min(0).max(5), right: z.number().int().min(0).max(5), leftSpec: text, rightSpec: text });
const listResult = z.object({ items: z.array(z.object({
  id: z.string(), name: z.string().optional(), quantity: z.number(), price: money.nullable(), available: z.boolean(),
})), total: money.nullable(), ready: z.boolean(), details: products.optional() });
const listInput = object({ details: z.boolean().optional() });
const orderResult = z.array(z.object({ id, status: z.string(), createdAt: z.string(), deliveryDate: z.string().optional(), total: money,
  carrier: z.string().optional(), trackingId: z.string().optional() }));
const policyResult = z.array(z.object({ title: z.string(), source: z.string(), version: z.string(), excerpt: z.string() }));
const categoriesResult = z.object({
  totalCategories: z.number().int().nonnegative(),
  totalProducts: z.number().int().nonnegative(),
  categories: z.array(z.object({ name: z.string(), count: z.number().int().nonnegative(), inStockCount: z.number().int().nonnegative() })),
});
const storeGuideResult = z.object({
  topic: z.string(),
  title: z.string(),
  summary: z.string(),
  highlights: z.array(z.string()),
  steps: z.array(z.string()),
  pages: z.array(z.object({ id: z.string(), title: z.string(), path: z.string(), summary: z.string() })),
});
const bundleResult = z.object({ products, total: money, remaining: money, compatibility: z.enum(["unknown", "verified"]).optional() }).nullable();
export const mutationArgs = object({ ids: ids.optional(), quantity: z.number().int().min(1).max(99).optional() });
export const pendingSchema = object({
  tool: z.string(), rows: z.array(object({ id, quantity: z.number().int().min(1).max(99) })).min(1).max(12),
  products, budget: money.optional(), expiresAt: z.number(),
});

const tools = Object.create(null);
export const toolGuide = [];
function register(names, description, input, output, handler, options = {}) {
  const variants = names.split(" ");
  for (const name of variants) tools[name] = {
    name, description, input, output, handler, requiresAuth: Boolean(options.private),
    permission: options.private ? "account_owner" : "catalog_read", sideEffect: Boolean(options.write),
    approval: Boolean(options.write), timeout: options.timeout ?? 6000, retries: options.write ? 0 : 1,
  };
  const { properties, required } = z.toJSONSchema(input);
  toolGuide.push({ names: variants, description, properties, required, approval: Boolean(options.write) });
}

register("search_products get_related_products get_product_recommendations find_alternatives", "Search live catalog. Use exact known category/brand where possible, and requiredTerms for hard specs.", search, products, async (args, ctx) => {
  const cap = Math.min(args.maxBudget ?? Infinity, ctx.budget ?? Infinity);
  let maxBudget = Number.isFinite(cap) ? cap : undefined;
  if (args.useRemainingBudget) {
    const cart = await readList(ctx.userId, "cart");
    if (maxBudget == null || cart.total == null || cart.total > maxBudget) return [];
    maxBudget = (cents(maxBudget) - cents(cart.total)) / 100;
  }
  return searchProducts({ ...args, maxBudget, inStock: args.inStock !== false }, ctx);
});
register("get_product_details compare_products check_stock verify_products", "Fetch live product data. Pass ids or depend on earlier product results.", object({
  ids: ids.optional(), maxBudget: money.optional(), inStock: z.boolean().optional(),
}), products, async (args, ctx) => {
  const selected = args.ids || ctx.dependencyProducts.map(row => row._id);
  const cap = Math.min(args.maxBudget ?? Infinity, ctx.budget ?? Infinity);
  return (await liveProducts([...new Set(selected)].slice(0, 12)))
    .filter(row => row.price <= cap && (!args.inStock || row.stock > 0));
});
register("check_compatibility", "Compare explicitly named specification keys on ordered product IDs. Unknown if evidence is absent.", object({
  ids, pairs: z.array(pair).min(1).max(12),
}), z.object({ verified: z.boolean(), checks: z.array(z.object({ left: z.number(), right: z.number(), leftSpec: z.string(), rightSpec: z.string(), status: z.string() })) }),
async (args) => {
  const rows = new Map((await liveProducts(args.ids)).map(row => [row._id, row]));
  return compatibility(args.ids.map(key => rows.get(key)), args.pairs);
});
register("get_cart calculate_cart_total prepare_checkout", "Read current cart, live totals and availability. Set details for product specifications.", listInput, listResult, (args, ctx) => readList(ctx.userId, "cart", args.details), { private: true });
register("get_wishlist", "Read the current account wishlist. Set details for specifications of saved products.", listInput, listResult, (args, ctx) => readList(ctx.userId, "wishlist", args.details), { private: true });
register("find_similar_products", "Find in-stock alternatives for verified product IDs or the current user's saved list.", object({
  source: z.enum(["wishlist", "cart"]).optional(), ids: ids.optional(), exclude: ids.optional(),
}), z.object({ products, unmatched: z.number().int(), unavailable: z.number().int() }), findSimilar, { private: true });
register("get_saved_addresses", "Open the signed-in user's saved address view without sending address details to the model.", empty,
  z.object({ count: z.number().int().nonnegative() }), (_, ctx) => readSavedAddressCount(ctx.userId), { private: true });
register("get_account_profile", "Show the signed-in user's profile name and email only when asked about their profile.", empty,
  z.object({ name: z.string(), email: z.string() }), (_, ctx) => readAccountProfile(ctx.userId), { private: true });
register("add_to_cart add_multiple_to_cart remove_from_cart update_cart_quantity add_to_wishlist remove_from_wishlist",
  "Request a user-approved change. Provide exact ids, or depend on a verified bundle for add_multiple_to_cart.",
  mutationArgs, pendingSchema, async (args, ctx) => {
    const bundle = ctx.dependencies.find(result => result?.products && result?.total != null);
    const selected = args.ids || (ctx.name === "add_multiple_to_cart" ? bundle?.products.map(row => row._id) : null);
    if (!selected?.length || (ctx.name !== "add_multiple_to_cart" && selected.length !== 1)) throw new Error("Select exact items");
    const unique = [...new Set(selected)];
    const resolved = await liveProducts(unique);
    const quantity = args.quantity ?? 1;
    if (!ctx.name.startsWith("remove") && resolved.length !== unique.length) throw new Error("Product unavailable");
    if (ctx.name.endsWith("cart") && !ctx.name.startsWith("remove") && resolved.some(row => row.stock < quantity)) throw new Error("Stock unavailable");
    return { tool: ctx.name, rows: unique.map(id => ({ id, quantity })), products: resolved, budget: ctx.budget, expiresAt: Date.now() + 300000 };
  }, { private: true, write: true });
register("get_user_orders get_order_details track_order get_order_status", "Read status only for the signed-in account; without orderId return latest first.", object({
  orderId: id.optional(), limit: z.number().int().min(1).max(10).optional(),
}), orderResult, (args, ctx) => readOrders(ctx.userId, args.orderId, args.limit ?? (ctx.name === "get_user_orders" ? 5 : 1)), { private: true });
register("search_policies search_faq get_shipping_information get_return_policy", "Search published store policies and FAQs by topic.", object({ query: text }), policyResult, (args, ctx) => {
  const kinds = { search_faq: "faq", get_shipping_information: "shipping", get_return_policy: "returns" };
  return searchKnowledge({ ...args, kind: kinds[ctx.name] }, ctx.signal);
});
register("get_categories list_categories get_catalog_categories", "List all live product categories and product counts in LumGrid's catalog.", empty,
  categoriesResult, () => readCatalogCategories());
register("get_store_guide get_page_directory get_store_info search_store_guide", "Get LumGrid store guide info and page directory links for website trust, how to login, signup, order, pay, shipping, returns, and navigation.",
  object({ query: text }), storeGuideResult, (args) => lookupStoreGuide(args.query));
register("calculate_budget", "Calculate remaining budget after a verified existing cart or bundle dependency.", object({ maxBudget: money.optional() }),
  z.object({ remaining: z.number(), total: money, maxBudget: money }).nullable(), (args, ctx) => {
    const budget = Math.min(args.maxBudget ?? Infinity, ctx.budget ?? Infinity);
    const verified = ctx.dependencies.find(result => result?.total != null);
    if (!Number.isFinite(budget) || !verified) return null;
    return { remaining: (cents(budget) - cents(verified.total)) / 100, total: verified.total, maxBudget: budget };
  });
register("optimize_budget build_shopping_bundle", "Choose one product per candidate dependency. Include pinned ids for unchanged bundle items. Pairs use group positions and exact specification names.", object({
  maxBudget: money.optional(), pinned: z.array(id).max(5).optional(), pairs: z.array(pair).max(12).optional(),
}), bundleResult, async (args, ctx) => {
  const budget = Math.min(args.maxBudget ?? Infinity, ctx.budget ?? Infinity);
  if (!Number.isFinite(budget)) return null;
  const groups = ctx.dependencies.filter(Array.isArray).map(group => group.filter(row => row?._id).map(row => row._id).slice(0, 6));
  groups.push(...(args.pinned || []).map(key => [key]));
  if (groups.length > 6) throw new Error("Bundle exceeds six categories");
  if (args.pairs?.some(pair => pair.left === pair.right || Math.max(pair.left, pair.right) >= groups.length)) {
    throw new Error("Compatibility pair is outside the bundle");
  }
  const products = new Map((await liveProducts([...new Set(groups.flat())])).map(row => [row._id, row]));
  const result = optimizeBudget(groups.map(group => group.map(key => products.get(key)).filter(Boolean)), budget, (selected, next) => {
    const rows = [...selected, next];
    const applicable = (args.pairs || []).filter(pair => Math.max(pair.left, pair.right) === selected.length);
    return !applicable.length || compatibility(rows, applicable).verified;
  });
  return result ? { ...result, compatibility: args.pairs?.length ? "verified" : "unknown" } : null;
});
export const registry = tools;
