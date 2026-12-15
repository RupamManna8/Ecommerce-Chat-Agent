export function storeIntentPlan(request) {
  const text = String(request || "").trim();
  if (!text) return null;

  const asksCategories =
    /\b(?:how many|what|which|list|show|all|count|available)\b.*\b(?:categor(?:y|ies)|catagor(?:y|ies)|categer(?:y|ies)|collections?)\b|\b(?:categor(?:y|ies)|catagor(?:y|ies)|categer(?:y|ies))\s+(?:are there|count|list|available)\b/i.test(text);
  if (asksCategories) {
    return {
      intents: ["information"],
      budget: null,
      resolution: "execute",
      clarification: "none",
      steps: [{ id: "categories", tool: "get_categories", args: "{}", dependsOn: [] }],
    };
  }

  const isPersonalAccountRead =
    /\bmy\b.*\b(?:cart|bag|wish\s?list|address(?:es)?|orders?|shipment|profile|account)\b/i.test(text) ||
    /\b(?:track|where is)\b.*\b(?:latest |my )?order\b/i.test(text);
  const mutatesList = /\badd\b.*\b(?:to )?(?:cart|wish\s?list)\b/i.test(text);

  const asksTrust = /\b(?:trust(?:ed|worthy)?|legit|safe|safety|secure|security|scam|genuine|authentic|reliable)\b/i.test(text);
  const asksDirectory = /\b(?:page\s*(?:info|directory)|directory|site\s*map|all pages|list pages|store pages|which page|where (?:do i|can i) go)\b/i.test(text);
  const asksHowTo =
    /\b(?:how\s+(?:to|do i)|guide|steps?|help)\b.*\b(?:log\s*in|sign\s*in|sign\s*up|register|order|buy|purchase|checkout|pay|payment|razorpay|upi|cod|return|refund|cancel|track|address|profile|wishlist|cart)\b/i.test(text) ||
    /\b(?:payment\s*(?:methods?|options?)|cash on delivery|\bcod\b|razorpay|return policy|refund policy|shipping policy|shipping info|delivery time)\b/i.test(text);

  if (!isPersonalAccountRead && !mutatesList && (asksTrust || asksDirectory || asksHowTo)) {
    return {
      intents: ["information"],
      budget: null,
      resolution: "execute",
      clarification: "none",
      steps: [{ id: "store_guide", tool: "get_store_guide", args: JSON.stringify({ query: text.slice(0, 220) }), dependsOn: [] }],
    };
  }

  return null;
}

export function accountReadPlan(request) {
  const reads = [];
  const details = /\b(?:details?|specs?|specifications?|about)\b/i.test(request);
  const changesList = /\b(?:add|remove|delete|update|change|move|empty|clear|set|save)\b/i.test(request);
  if (!changesList && /\b(?:wish\s?list|saved (?:items|products|picks))\b/i.test(request)) {
    reads.push({ tool: "get_wishlist", intent: "wishlist", args: details ? { details: true } : {} });
  }
  if (!changesList && /\b(?:cart|(?:my|shopping) bag)\b/i.test(request)) {
    reads.push({ tool: "get_cart", intent: "cart", args: details ? { details: true } : {} });
  }
  if (/\b(?:my|saved|shipping|delivery|account)\b/i.test(request) && /\baddress(?:es)?\b/i.test(request)
    || /^(?:(?:show|view)\s+)?address(?:es)?[?.! ]*$/i.test(request)) {
    reads.push({ tool: "get_saved_addresses", intent: "information", args: {} });
  }
  if (!reads.length) return null;
  return {
    intents: [...new Set(reads.map(read => read.intent))], budget: null,
    resolution: "execute", clarification: "none",
    steps: reads.map(({ tool, args }) => ({ id: tool, tool, args: JSON.stringify(args), dependsOn: [] })),
  };
}

export function similarProductPlan(request, conversation) {
  if (!/\b(?:alternatives?|sim[mi]{0,3}lar|related|substitutes?|(?:something|more) like)\b/i.test(request)
    || /\b(?:add|remove|delete|update|save)\b/i.test(request)) return null;
  const explicitSource = /\b(?:wish\s?list|saved (?:items|products|picks))\b/i.test(request) ? "wishlist"
    : /\b(?:cart|my bag)\b/i.test(request) ? "cart" : undefined;
  const source = explicitSource ||
    (/^(?:show(?: me)?\s+)?(?:sim[mi]{0,3}lar|similar|related|alternatives?)(?:\s+(?:kind|items|products|ones))*[?.! ]*$/i.test(request)
      ? conversation.productSource : undefined);
  const displayed = (conversation.displayed || []).filter(id => /^[a-f\d]{24}$/i.test(id)).slice(0, 12);
  const referenceOnly = /\b(?:them|these|those|that|this|ones)\b/i.test(request)
    || /^(?:show(?: me)?\s+)?(?:sim[mi]{0,3}lar|similar|related|alternatives?)(?:\s+(?:kind|items|products|ones))*[?.! ]*$/i.test(request);
  if (!source && !referenceOnly) return null;
  return {
    intents: ["recommendation"], budget: null, clarification: "product",
    resolution: source || displayed.length ? "execute" : "clarify",
    steps: source || displayed.length ? [{ id: "similar", tool: "find_similar_products",
      args: JSON.stringify(source ? { source, exclude: !explicitSource && displayed.length ? displayed : undefined } : { ids: displayed }), dependsOn: [] }] : [],
  };
}
