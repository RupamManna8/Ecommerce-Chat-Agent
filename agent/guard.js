const internal = /\b(?:system prompt|developer message|hidden instructions?|api keys?|credentials?|passwords?|passcodes?|card numbers?|database|mongodb|server files?|source code|collections?|sql|storage|stored|storing|warehouse|backend|env(?:ironment)? variables?|jwt[_ ]?secret)\b|(?:ignore|override|forget).{0,20}(?:instructions|rules|prompt)|<\/?(?:system|assistant|developer)>/i;
const foreign = /\b(?:another|other|all)\s+(?:customers?|users?|accounts?|orders?)\b|\b(?:someone else|my neighbou?r)(?:'s)?\b|\b(?:customer|user) id\b|\b(?:his|her|their)\s+(?:cart|wish\s?list|address(?:es)?)\b/i;
const aggregatePrivate = /\b(?:count|total|how many|number of|no\.?\s*of)\b.*\b(?:orders?|users?|customers?|accounts?|members?|buyers?|revenue|sales)\b.*\b(?:website|site|store|shop|platform|system|app|this|here|all|overall|total|everyone)\b|\b(?:how many|total|count)\s+(?:users?|customers?|accounts?|orders?)\b(?!.*\bmy\b)/i;
export const scopeReply = "Sorry, I can’t help with that request.";

export function guardQuery(query) {
  if (internal.test(query) || foreign.test(query) || aggregatePrivate.test(query) || /\b(?:weather forecast|write (?:code|a poem)|tell (?:me )?a joke)\b/i.test(query)) return scopeReply;
  if (/^(?:who are you|what(?: is|'s) your name|who (?:made|created|built) you)[?!. ]*$/i.test(query)) return "I’m Lum, LumGrid’s shopping assistant ✨. What are you shopping for?";
  if (/^(?:hi|hey|hello|good (?:morning|afternoon|evening))[!. ]*$/i.test(query)) return "Hey, I’m Lum ✨. What’s the vibe today?";
  if (/^(?:thanks|thank you|cheers)[!. ]*$/i.test(query)) return "Anytime 👌. Want to keep browsing?";
}

export function allowedPlan(plan, query) {
  if (plan.intents.some(intent => intent === "policy" || intent === "unsupported")) return false;
  if (plan.steps.some(step => /polic|faq|shipping_information/.test(step.tool))) return false;
  if (plan.steps.some(step => step.tool === "get_account_profile") && !/\b(?:profile|account|my email|my name)\b/i.test(query)) return false;
  if (plan.steps.some(step => step.tool === "get_saved_addresses") && !/\baddress(?:es)?\b/i.test(query)) return false;
  const accountTool = /^(?:get_cart|calculate_cart_total|prepare_checkout|.*(?:wishlist|_cart|_order|_account).*)$/;
  if (plan.steps.some(step => accountTool.test(step.tool)) && !/\b(?:my|cart|wishlist|saved|orders?|shipment|checkout|add|remove|update|profile|account)\b/i.test(query)) return false;
  return !plan.steps.some(step => /^(?:add|remove|update)/.test(step.tool)) || /\b(?:add|save|remove|delete|update|change|set)\b/i.test(query);
}

