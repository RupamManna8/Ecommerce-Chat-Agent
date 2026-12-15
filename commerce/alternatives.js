import { liveProducts, searchProducts } from "../retrieval/retrieval.js";
import { savedProductIds } from "./commerce.js";

const productTypes = [
  ["glove mitten", /\b(?:gloves?|mittens?)\b/i],
  ["cap hat snapback beanie", /\b(?:caps?|hats?|snapbacks?|beanies?)\b/i],
  ["shirts", /\b(?:shirts?|tees?)\b/i],
  ["shoes sneakers", /\b(?:shoes?|sneakers?|trainers?)\b/i],
  ["belts", /\bbelts?\b/i],
  ["headphones earbuds", /\b(?:headphones?|earbuds?|earphones?)\b/i],
];
const genericWords = new Set(["men", "mens", "women", "womens", "unisex", "new", "style", "black", "white", "grey", "gray", "premium", "classic"]);
const titleTerms = name => (name.toLowerCase().match(/[\p{L}]{3,}/gu) || []).filter(term => !genericWords.has(term));

export async function findSimilar(args, ctx) {
  const originals = args.source ? await savedProductIds(ctx.userId, args.source) : args.ids || [];
  const seeds = await liveProducts(originals.slice(0, 6));
  const excluded = new Set([...originals, ...(args.exclude || [])]);
  const results = await Promise.allSettled(seeds.map(async seed => {
    const type = productTypes.find(([, expression]) => expression.test(seed.name));
    const options = await searchProducts({
      query: type?.[0] || seed.name,
      category: seed.category,
      inStock: true,
      maxBudget: ctx.budget ?? undefined,
      excludedIds: [...excluded],
      namePattern: type?.[1].source,
    }, ctx);
    const seedTerms = type ? [] : titleTerms(seed.name);
    return options.filter(option => !excluded.has(option._id) &&
      (type ? type[1].test(option.name) : titleTerms(option.name).some(term => seedTerms.includes(term)))).slice(0, 3);
  }));
  if (results.length && results.every(result => result.status === "rejected")) throw new Error("Similar products unavailable");
  const unique = new Map(results.flatMap(result => result.value || []).map(product => [product._id, product]));
  return {
    products: [...unique.values()].slice(0, 8),
    unmatched: results.filter(result => result.status === "fulfilled" && !result.value.length).length,
    unavailable: results.filter(result => result.status === "rejected").length,
  };
}
