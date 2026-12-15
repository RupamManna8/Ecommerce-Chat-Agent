import { aiCreditsKey, config, providerAvailable } from "../config.js";
import { responsePrompt } from "../prompts/index.js";

const localSchemaKeys = new Set(["$schema", "pattern", "minLength", "maxLength"]);

async function aiCredits(path, body, signal) {
  if (!aiCreditsKey) throw new Error("AICredits unavailable");
  const response = await fetch(`https://api.aicredits.in/v1/${path}`, {
    method: "POST", redirect: "error", signal,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${aiCreditsKey}` },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`AICredits HTTP ${response.status}`);
  return response.json();
}

async function gemini(model, method, body, signal) {
  if (!process.env.GEMINI_API_KEY) throw new Error("Gemini unavailable");
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(`Gemini HTTP ${response.status}`);
  return response.json();
}

export const llmProvider = {
  available: () => providerAvailable(config.llmProvider),
  async plan(system, input, schema, maxTokens, signal) {
    if (config.llmProvider === "aicredits") {
      const payload = await aiCredits("chat/completions", {
        model: config.plannerModel || config.llmModel,
        messages: [
          { role: "system", content: `${system}\nReturn a single JSON object matching this schema:\n${JSON.stringify(schema)}` },
          { role: "user", content: JSON.stringify(input) },
        ],
        max_tokens: maxTokens,
        response_format: { type: "json_object" },
      }, signal);
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new Error("AICredits returned no JSON plan");
      const json = content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
      return { data: JSON.parse(json), usage: {
        promptTokenCount: payload.usage?.prompt_tokens,
        candidatesTokenCount: payload.usage?.completion_tokens,
      } };
    }
    const responseJsonSchema = JSON.parse(JSON.stringify(schema, (key, value) => localSchemaKeys.has(key) ? undefined : value));
    const payload = await gemini(config.llmModel, "generateContent", {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: JSON.stringify(input) }] }],
      generationConfig: { responseMimeType: "application/json", responseJsonSchema, maxOutputTokens: maxTokens, temperature: 0 },
    }, signal);
    const text = payload.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text || "").join("");
    return { data: JSON.parse(text || "{}"), usage: payload.usageMetadata || {} };
  },
};

export async function chooseResponse(options, signal, request) {
  const payload = await aiCredits("chat/completions", {
    model: config.responseModel,
    messages: [{ role: "system", content: responsePrompt },
      { role: "user", content: JSON.stringify({ request, options }) }],
    max_tokens: 1200,
  }, signal);
  const content = payload.choices?.[0]?.message?.content;
  const index = typeof content === "string" ? content.trim().match(/^\d+$/)?.[0] : undefined;
  return { text: index === undefined ? undefined : options[Number(index)], usage: payload.usage };
}

export const embeddingProvider = {
  available: () => providerAvailable(config.embeddingProvider),
  async embed(text, query, signal) {
    if (config.embeddingProvider === "aicredits") {
      const response = await aiCredits("embeddings", {
        model: config.embeddingModel, input: text,
        ...(process.env.EMBEDDING_DIMENSIONS && { dimensions: config.dimensions }),
      }, signal);
      return validateVector(response.data?.[0]?.embedding);
    }
    const usePrefix = config.embeddingModel.startsWith("gemini-embedding-2");
    const content = usePrefix ? (query ? `task: search result | query: ${text}` : `title: none | text: ${text}`) : text;
    const response = await gemini(config.embeddingModel, "embedContent", {
      content: { parts: [{ text: content }] },
      ...(!usePrefix && { taskType: query ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT" }),
      outputDimensionality: config.dimensions,
    }, signal);
    return validateVector(response.embedding?.values);
  },
};

function validateVector(vector) {
  if (!Array.isArray(vector) || vector.length !== config.dimensions || !vector.every(Number.isFinite)) {
    throw new Error("Invalid embedding dimensions");
  }
  return vector;
}
