import { createHash } from "node:crypto";
import Redis from "ioredis";
import Products from "../models/products.js";
import { ProductEmbedding, KnowledgeChunk, KnowledgeDocument } from "../memory/models.js";
import { embeddingProvider } from "../providers/providers.js";
import { config, log } from "../config.js";
import { maximumCatalogPrice, toInr } from "../commerce/currency.js";

const hash = text => createHash("sha256").update(text).digest("hex");
const normalize = text => text?.trim().toLowerCase();
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const publicProduct = product => ({
  _id: String(product._id), name: product.name, slug: product.slug, category: product.category, brand: product.brand,
  price: toInr(product.price), stock: product.stock, images: product.images?.slice(0, 1), description: product.description?.slice(0, 450),
  specifications: Object.fromEntries(Object.entries(product.specifications || {}).slice(0, 20).map(([key, value]) => [
    key.slice(0, 80), (typeof value === "object" ? JSON.stringify(value) : String(value)).slice(0, 180),
  ])),
  rating: product.rating, reviewCount: product.reviewCount,
});
const fields = "_id name slug category brand price stock images description specifications rating reviewCount";
export async function liveProducts(ids, { includeCatalogPrice = false } = {}) {
  const records = await Products.find({ _id: { $in: ids } }).select(fields).maxTimeMS(3500).lean();
  const byId = new Map(records.map(record => [String(record._id),
  { ...publicProduct(record), ...(includeCatalogPrice && { catalogPrice: record.price }) },
  ]));
  return ids.map(id => byId.get(String(id))).filter(Boolean);
}

export async function syncProduct(productId) {
  const product = await Products.findById(productId).lean();
  if (!product) {
    await ProductEmbedding.deleteOne({ productId });
    return;
  }
  const content = [product.name, product.slug, product.category, product.brand, product.description,
  JSON.stringify(product.specifications || {}), product.features, product.tags, product.useCases].filter(Boolean).join("\n").slice(0, 12000);
  const contentHash = hash(content);
  const metadata = { category: normalize(product.category), brand: normalize(product.brand), price: toInr(product.price), inStock: product.stock > 0 };
  const previous = await ProductEmbedding.findOne({ productId }).lean();
  const unchanged = previous?.contentHash === contentHash && previous.embeddingVersion === config.embeddingVersion;
  const embedding = unchanged ? previous.embedding : await embeddingProvider.embed(content, false, AbortSignal.timeout(12000));
  const sourceUpdatedAt = product.updatedAt || new Date(0);
  await ProductEmbedding.updateOne({ productId }, [{
    $set: {
      productId: { $literal: product._id },
      ...Object.fromEntries(Object.entries({
        content, contentHash, embedding, metadata, sourceUpdatedAt,
        embeddingVersion: config.embeddingVersion, indexedAt: unchanged ? previous.indexedAt : new Date(),
      }).map(([key, value]) => [key, {
        $cond: [
          { $lte: [{ $ifNull: ["$sourceUpdatedAt", new Date(0)] }, sourceUpdatedAt] }, { $literal: value }, `$${key}`,
        ]
      }])),
    },
  }], { upsert: true, timestamps: false });
  if (!await Products.exists({ _id: productId })) await ProductEmbedding.deleteOne({ productId });
}

let cache;
function redis() {
  if (!process.env.REDIS_URL) return null;
  if (!cache) {
    cache = new Redis(process.env.REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 0, commandTimeout: 450 });
    cache.on("error", () => { });
  }
  return cache;
}
async function cached(namespace, key, load, onHit) {
  const store = redis();
  const id = `urbanvolt:${namespace}:${hash(JSON.stringify(key))}`;
  try {
    const value = await store?.get(id);
    if (value) {
      onHit?.();
      return JSON.parse(value);
    }
  } catch { /* Continue with the source. */ }
  const value = await load();
  if (value?.length) void store?.set(id, JSON.stringify(value), "EX", namespace === "embedding" ? 86400 : 20).catch(() => { });
  return value;
}

export function reciprocalRankFusion(lists, k = config.rrf) {
  const ranks = new Map();
  for (const list of lists) {
    [...new Set(list.map(String))].forEach((id, i) => ranks.set(id, (ranks.get(id) || 0) + 1 / (k + i + 1)));
  }
  return [...ranks].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

function mongoFilters({ category, brand, maxBudget, inStock, nameContains, excludedIds, namePattern }) {
  return {
    ...(category && { category: new RegExp(`^${escape(category)}$`, "i") }),
    ...(brand && { brand: new RegExp(`^${escape(brand)}$`, "i") }),
    ...(maxBudget != null && { price: { $gte: 0, $lte: maximumCatalogPrice(maxBudget) } }),
    ...(inStock && { stock: { $gt: 0 } }),
    ...(nameContains && { name: new RegExp(escape(nameContains), "i") }),
    ...(namePattern && { name: new RegExp(namePattern, "i") }),
    ...(excludedIds?.length && { _id: { $nin: excludedIds } }),
  };
}
const queryVector = (text, signal, onHit) => cached("embedding", [config.embeddingVersion, text],
  () => embeddingProvider.embed(text, true, signal), onHit);

async function vectors(model, text, filter, signal, onHit) {
  const queryVectorValue = await queryVector(text, signal, onHit);
  const results = await model.aggregate([{
    $vectorSearch: {
      index: config.vectorIndex, path: "embedding", queryVector: queryVectorValue,
      limit: config.vectorTop, numCandidates: config.candidates, filter: { ...filter, embeddingVersion: config.embeddingVersion },
    }
  }, { $project: { _id: 1, productId: 1 } }]).option({ maxTimeMS: 4000 });
  return results.map(row => row.productId || row._id);
}
const STOP_WORDS = new Set([
  "do", "you", "have", "any", "are", "there", "is", "it", "the", "a", "an",
  "for", "with", "and", "or", "in", "on", "to", "of", "me", "my", "please",
  "show", "find", "give", "got", "looking", "need", "want", "some", "can", "could",
]);

function expandSearchTerms(rawQuery) {
  const extracted = (rawQuery.match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) || [])
    .map(term => term.toLowerCase())
    .filter(term => term.length > 1 && !STOP_WORDS.has(term));
  const coreTerms = [...new Set(extracted)].slice(0, 8);
  const patternTokens = [];
  for (const term of coreTerms) {
    patternTokens.push(term);
    if (term.endsWith("ies") && term.length > 4) patternTokens.push(term.slice(0, -3) + "y");
    else if (term.endsWith("es") && term.length > 4) patternTokens.push(term.slice(0, -2));
    else if (term.endsWith("s") && term.length > 3) patternTokens.push(term.slice(0, -1));
    if (term === "tshirt" || term === "tshirts") patternTokens.push("t-shirt");
    if (term === "t-shirt" || term === "t-shirts") patternTokens.push("tshirt");
  }
  return {
    coreTerms,
    patternTerms: [...new Set(patternTokens)].slice(0, 14),
  };
}

async function keyword({ query, ...constraints }) {
  const filters = mongoFilters(constraints);
  let atlasIds = [];
  try {
    if (process.env.ENABLE_ATLAS_SEARCH !== "true") throw new Error("Atlas Search disabled");
    const atlasFilters = [
      ...(constraints.category ? [{ equals: { path: "metadata.category", value: normalize(constraints.category) } }] : []),
      ...(constraints.brand ? [{ equals: { path: "metadata.brand", value: normalize(constraints.brand) } }] : []),
      ...(constraints.inStock ? [{ equals: { path: "metadata.inStock", value: true } }] : []),
      ...(constraints.maxBudget != null ? [{ range: { path: "metadata.price", lte: constraints.maxBudget, gte: 0 } }] : []),
    ];
    const rows = await ProductEmbedding.aggregate([
      {
        $search: {
          index: config.searchIndex, compound: {
            should: [
              { phrase: { path: "content", query, score: { boost: { value: 3 } } } },
              { text: { path: "content", query, fuzzy: { maxEdits: 1, prefixLength: 2 } } },
            ], minimumShouldMatch: 1, ...(atlasFilters.length && { filter: atlasFilters })
          }
        }
      },
      { $limit: config.keywordTop }, { $project: { productId: 1 } },
    ]).option({ maxTimeMS: 3500 });
    atlasIds = rows.map(row => row.productId);
    if (!constraints.namePattern && !constraints.excludedIds?.length && atlasIds.length >= config.finalTop) return atlasIds;
  } catch { /* Fall back to the live catalog. */ }
  const { coreTerms, patternTerms } = expandSearchTerms(query);
  if (!patternTerms.length) return atlasIds;
  const expression = new RegExp(patternTerms.map(escape).join("|"), "i");
  const rows = await Products.find(constraints.namePattern ? filters
    : { ...filters, $or: ["name", "slug", "brand", "category", "description", "specifications.Color"].map(key => ({ [key]: expression })) })
    .select("_id name brand category description specifications").limit(config.keywordTop * 3).maxTimeMS(3500).lean();
  const score = row => {
    const primary = normalize([row.name, row.brand, row.category, row.specifications?.Color].filter(Boolean).join(" "));
    const full = normalize([primary, row.description].filter(Boolean).join(" "));
    let pts = normalize(row.name) === normalize(query) ? 100 : 0;
    for (const term of coreTerms) {
      const singular = term.endsWith("s") && term.length > 3 ? term.slice(0, -1) : term;
      if (primary.includes(term) || primary.includes(singular)) pts += 3;
      else if (full.includes(term) || full.includes(singular)) pts += 1;
    }
    return pts;
  };
  const localIds = rows.sort((a, b) => score(b) - score(a)).map(row => String(row._id));
  const ranked = constraints.namePattern ? [...localIds, ...atlasIds.map(String)] : [...atlasIds.map(String), ...localIds];
  return [...new Set(ranked)]
    .slice(0, config.keywordTop);
}
async function rerank(query, products, signal, strict) {
  if (!process.env.COHERE_API_KEY || products.length < 2) return products;
  try {
    const response = await fetch("https://api.cohere.com/v2/rerank", {
      method: "POST", headers: { Authorization: `Bearer ${process.env.COHERE_API_KEY}`, "Content-Type": "application/json" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
      body: JSON.stringify({
        model: process.env.COHERE_RERANK_MODEL || "rerank-v3.5", query,
        documents: products.map(product => JSON.stringify(product)), top_n: config.finalTop
      }),
    });
    if (!response.ok) throw new Error("Reranker unavailable");
    const ranked = (await response.json()).results.map(row => products[row.index]).filter(Boolean);
    if (!ranked.length) throw new Error("Reranker returned no usable results");
    return ranked;
  } catch (error) {
    if (strict) throw error;
    return products;
  }
}
export function satisfies(product, constraints) {
  return Number.isFinite(product.price) && product.price >= 0
    && (!constraints.excludedIds?.includes(product._id))
    && (!constraints.namePattern || new RegExp(constraints.namePattern, "i").test(product.name))
    && (!constraints.nameContains || normalize(product.name).includes(normalize(constraints.nameContains)))
    && (!constraints.category || normalize(product.category) === normalize(constraints.category))
    && (!constraints.brand || normalize(product.brand) === normalize(constraints.brand))
    && (constraints.maxBudget == null || product.price <= constraints.maxBudget)
    && (!constraints.inStock || product.stock > 0)
    && (constraints.requiredTerms || []).every(term => {
      const facts = normalize([product.name, product.description, JSON.stringify(product.specifications)].join(" "));
      return facts.includes(normalize(term));
    });
}
export async function searchProducts(input, { signal = AbortSignal.timeout(8000), onHit, strict = false } = {}) {
  const { query, mode = process.env.ENABLE_RERANKING === "true" ? "rerank" : "hybrid" } = input;
  const vectorFilter = {
    ...(input.category && { "metadata.category": normalize(input.category) }),
    ...(input.brand && { "metadata.brand": normalize(input.brand) }),
    ...(input.maxBudget != null && { "metadata.price": { $lte: input.maxBudget } }),
    ...(input.inStock && { "metadata.inStock": true }),
  };
  const [keys, semantic] = await Promise.allSettled([
    mode === "vector" ? [] : cached("keyword", input, async () => (await keyword(input)).map(String), onHit),
    mode === "keyword" || process.env.ENABLE_ATLAS_SEARCH !== "true" || !embeddingProvider.available()
      ? [] : cached("vector", [config.embeddingVersion, input], async () => (
        await vectors(ProductEmbedding, query, vectorFilter, signal, onHit)).map(String), onHit),
  ]);
  signal.throwIfAborted();
  if (keys.status === "rejected" && !semantic.value?.length) throw new Error("Catalog unavailable");
  if ((strict || mode === "vector") && semantic.status === "rejected") throw semantic.reason;
  if (semantic.status === "rejected") log("vector_unavailable");
  const ids = reciprocalRankFusion([keys.value || [], semantic.value || []]);
  const products = (await liveProducts(ids)).filter(product => satisfies(product, input)).slice(0, config.fusionTop);
  const result = mode === "rerank" ? await rerank(query, products, signal, strict) : products;
  return result.slice(0, config.finalTop);
}

export async function searchKnowledge({ query, kind }, signal) {
  const documents = await KnowledgeDocument.find({ active: true, ...(kind && { kind }) }).limit(100).maxTimeMS(3000).lean();
  if (!documents.length) return [];
  const byId = new Map(documents.map(row => [String(row._id), row]));
  const ids = documents.map(row => row._id);
  const [keywords, semantic] = await Promise.all([
    KnowledgeChunk.find({ documentId: { $in: ids }, $text: { $search: query } }, { score: { $meta: "textScore" } })
      .sort({ score: { $meta: "textScore" } }).limit(20).maxTimeMS(3000).lean(),
    process.env.ENABLE_ATLAS_SEARCH === "true" && embeddingProvider.available()
      ? vectors(KnowledgeChunk, query, { documentId: { $in: ids } }, signal).catch(() => []) : [],
  ]);
  const fused = reciprocalRankFusion([keywords.map(row => row._id), semantic]).slice(0, 4);
  const found = await KnowledgeChunk.find({ _id: { $in: fused }, documentId: { $in: ids } }).maxTimeMS(3000).lean();
  const ordered = new Map(found.map(chunk => [String(chunk._id), chunk]));
  return fused.flatMap(id => {
    const chunk = ordered.get(id);
    if (!chunk) return [];
    const { title, source, version } = byId.get(String(chunk.documentId));
    return [{ title, source, version, excerpt: chunk.content }];
  });
}
