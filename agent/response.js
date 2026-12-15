import { config } from "../config.js";
import { registry } from "../commerce/tools.js";
import { productsOf } from "./planner.js";
import { chooseResponse } from "../providers/providers.js";

const formatPrice = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export async function friendlyReply(reply, { signal, started, usage, pending, applied, request, trace }) {
  if (pending || applied || !reply.components.length || reply.text.startsWith("These are the closest matches")) return;
  const first = reply.components[0];
  const items = first.type === "products" ? first.data : [];
  const prices = items.map(item => item.price).filter(Number.isFinite);
  const bestValue = prices.length ? ` Prices start at ${formatPrice.format(Math.min(...prices))}.` : "";
  const variants = {
    products: [`I found some picks for you 👀.${bestValue} Want to narrow it down by price or style?`,
      "I pulled up some picks for you ✨. Want to check a fit, a color, or the price?"],
    comparison: ["I put your picks side by side 👀. What matters more to you, price or features?",
      "The comparison’s ready ✨. Want to zoom in on one difference?"],
    bundle: ["This setup fits your budget 🛍️. Want to swap anything before you add it?",
      "Your bundle comes in within budget ✨. Want to see a lower-cost swap?"],
    orders: [first.data.length ? "I pulled up your order status 👌. Want to check another order?" : "I couldn’t find an order for that search 👀. Want to check your latest order?"],
    cart: [first.data.items?.length ? "I pulled up your bag 🛍️. Want to check a price or change a quantity?" : "Your bag is empty 🛍️. Want help finding something?"],
    wishlist: [first.data.items?.length ? "Your saved picks are below ✨. Want to compare any of them?" : "Your wishlist is empty ✨. Want help finding something to save?"],
    addresses: [first.data.count ? "I found your saved addresses 👌. Want to view them below?" : "You don’t have a saved address yet 👌. Want to open your profile to add one?"],
    account: ["I pulled up your LumGrid profile 👌. Want to check anything else on your account?"],
  }[first.type];
  if (!variants || reply.text.includes("retry the rest") || reply.text.includes("full bundle")) return;
  reply.text = variants[0];
  const remaining = Math.floor((trace?.remaining() ?? config.timeout - (performance.now() - started)) - 1100);
  if (remaining < 350) return;
  try {
    const result = await chooseResponse(variants, AbortSignal.any([signal, AbortSignal.timeout(Math.min(1500, remaining))]), first.type === "products" ? request : first.type);
    if (result.text) reply.text = result.text;
    usage.input += result.usage?.prompt_tokens || 0;
    usage.output += result.usage?.completion_tokens || 0;
  } catch { /* Use the prepared reply on provider failure or timeout. */ }
}

export function buildReply(results, resolution, clarification, applied) {
  const good = results.filter(row => row.value != null && !registry[row.tool].approval);
  const components = [];
  const productLists = good.filter(row => productsOf(row.value).length);
  const featured = productLists.findLast(row => row.value.products || row.tool === "compare_products") || productLists.at(-1);
  if (featured) components.push(featured.tool === "find_similar_products"
    ? { type: "products", data: featured.value.products }
    : { type: featured.tool === "compare_products" ? "comparison" : featured.value.products ? "bundle" : "products", data: featured.value });
  for (const { tool, value } of good.filter(row => !productsOf(row.value).length)) {
    if (["get_cart", "calculate_cart_total", "prepare_checkout", "get_wishlist"].includes(tool)) components.push({ type: tool === "get_wishlist" ? "wishlist" : "cart", data: value });
    if (["get_user_orders", "get_order_details", "track_order", "get_order_status"].includes(tool)) components.push({ type: "orders", data: value });
    if (tool === "get_account_profile") components.push({ type: "account", data: value });
    if (tool === "get_saved_addresses") components.push({ type: "addresses", data: value });
    if (tool === "calculate_budget" || tool === "check_compatibility") components.push({ type: tool === "calculate_budget" ? "budget" : "compatibility", data: value });
    if (["search_policies", "search_faq", "get_shipping_information", "get_return_policy"].includes(tool) && value.length) components.push({ type: "policies", data: value });
    if (["get_categories", "list_categories", "get_catalog_categories"].includes(tool)) components.push({ type: "categories", data: value });
    if (["get_store_guide", "get_page_directory", "get_store_info", "search_store_guide"].includes(tool)) components.push({ type: "guide", data: value });
  }
  const categoriesComponent = components.find(component => component.type === "categories");
  const guideComponent = components.find(component => component.type === "guide");
  const pending = results.findLast(row => row.value && registry[row.tool].approval)?.value;
  const question = { budget: "What’s your budget?", product: "Which product are you looking at?", categories: "What do you want in your setup?", details: "What matters most to you?" }[clarification];
  const failed = results.some(row => row.error);
  const similar = results.some(row => row.tool === "find_similar_products");
  const incompleteBundle = results.some(row => ["optimize_budget", "build_shopping_bundle"].includes(row.tool)) && featured?.value.products == null;
  const categoryReply = categoriesComponent
    ? `LumGrid currently has ${categoriesComponent.data.totalCategories} product ${categoriesComponent.data.totalCategories === 1 ? "category" : "categories"} across ${categoriesComponent.data.totalProducts} products ✨. Tap any category below to browse!`
    : null;
  const guideReply = guideComponent ? guideComponent.data.summary : null;
  const text = [
    applied && `Your ${applied.collection} is updated 👌.`,
    pending && !applied ? "I’ve lined up the change 🛍️. Does it look right? Confirm below and I’ll apply it."
      : resolution === "unsupported" ? "Sorry, I can’t help with that request."
      : resolution === "clarify" ? question || "What would you like me to find?"
      : similar ? featured ? featured.value.unmatched || featured.value.unavailable
        ? "These are the closest matches I found. Sorry, I couldn’t find alternatives for every item."
        : "These are the closest matches I found."
        : failed ? "Sorry, I couldn’t check for similar products right now."
        : "Sorry, I couldn’t find similar products in stock."
      : incompleteBundle ? "I couldn’t fit the full bundle into your requirements 👀. Want to swap a category or revisit the budget?"
      : categoryReply ? categoryReply
      : guideReply ? guideReply
      : components.length ? failed ? "Sorry, I could only find part of what you asked for."
        : "I pulled up what I could verify ✨. What would you like to look at next?"
      : failed ? "Sorry, I couldn’t fulfill that request right now."
      : results.length ? "Sorry, I couldn’t find a matching product."
      : applied ? null : "Sorry, I couldn’t fulfill that request.",
  ].filter(Boolean).join(" ");
  return { text, components };
}

