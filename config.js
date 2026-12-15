import "dotenv/config";

export const aiCreditsKey = process.env.AICREDITS_API_KEY;
const llmProvider = process.env.LLM_PROVIDER || (aiCreditsKey ? "aicredits" : "gemini");
const embeddingProvider = process.env.EMBEDDING_PROVIDER || llmProvider;
for (const provider of [llmProvider, embeddingProvider]) {
  if (!["aicredits", "gemini"].includes(provider)) throw new Error("Choose aicredits or gemini as the AI provider");
}
export const providerAvailable = provider => Boolean(provider === "aicredits" ? aiCreditsKey : process.env.GEMINI_API_KEY);

export function integer(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}

export const config = {
  llmProvider,
  plannerModel: process.env.AICREDITS_PLANNER_MODEL || "openai/gpt-6-luna",
  responseModel: process.env.AICREDITS_RESPONSE_MODEL || "meta/muse-spark-1.3-contributor",
  embeddingProvider,
  llmModel: llmProvider === "aicredits"
    ? process.env.AICREDITS_MODEL_NAME || "qwen/qwen3.7-flash"
    : process.env.LLM_MODEL || "gemini-3.5-flash-lite",
  embeddingModel: embeddingProvider === "aicredits"
    ? process.env.AICREDITS_EMBEDDING_MODEL || "openai/text-embedding-3-small"
    : process.env.EMBEDDING_MODEL || "gemini-embedding-001",
  dimensions: integer("EMBEDDING_DIMENSIONS", embeddingProvider === "aicredits" ? 1536 : 768, 128, 3072),
  vectorIndex: process.env.MONGODB_VECTOR_INDEX || "urbanvolt_vector",
  searchIndex: process.env.MONGODB_SEARCH_INDEX || "urbanvolt_search",
  iterations: integer("AGENT_MAX_ITERATIONS", 5, 1, 10),
  tools: integer("AGENT_MAX_TOOL_CALLS", 15, 1, 30),
  timeout: integer("AGENT_TIMEOUT_MS", 10000, 1000, 120000),
  contextTokens: integer("AGENT_MAX_CONTEXT_TOKENS", 12000, 1000, 40000),
  outputTokens: integer("AGENT_MAX_OUTPUT_TOKENS", 6000, 1000, 20000),
  vectorTop: integer("RAG_VECTOR_TOP_K", 30, 1, 100),
  candidates: integer("RAG_VECTOR_CANDIDATES", 600, 100, 10000),
  keywordTop: integer("RAG_KEYWORD_TOP_K", 30, 1, 100),
  fusionTop: integer("RAG_FUSION_TOP_K", 20, 1, 100),
  finalTop: integer("RAG_FINAL_TOP_K", 8, 1, 12),
  rrf: integer("RAG_RRF_K", 60, 1, 1000),
};
config.embeddingVersion = `${embeddingProvider === "aicredits" ? "aicredits/" : ""}${config.embeddingModel}/${config.dimensions}`;
if (config.candidates < config.vectorTop) throw new Error("RAG_VECTOR_CANDIDATES must be at least RAG_VECTOR_TOP_K");
if (process.env.ENABLE_AI === "true" && (!providerAvailable(llmProvider) || !(process.env.MONGODB_URI || process.env.db_url))) {
  throw new Error(`Set the ${llmProvider} API key and MONGODB_URI (or db_url) when enabling AI`);
}
export const log = (event, fields = {}) => {
  if (process.env.ENABLE_AI_TELEMETRY !== "false") console.info(JSON.stringify({ scope: "shopping_assistant", event, ...fields }));
};
