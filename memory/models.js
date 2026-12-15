import mongoose from "mongoose";

const { ObjectId, Mixed } = mongoose.Schema.Types;
function model(name, collection, fields, indexes = []) {
  const schema = new mongoose.Schema(fields, { collection, timestamps: true });
  for (const [keys, options] of indexes) schema.index(keys, options);
  return mongoose.model(name, schema);
}

export const Conversation = model("AiConversation", "conversations", {
  userId: { type: ObjectId, required: true }, title: String, summary: String,
  displayed: [String], previous: [String], productSource: { type: String, enum: ["wishlist", "cart"] },
  budget: Number, bundle: [Mixed], bundleTotal: Number,
  activeRun: String, leaseUntil: Date, archived: Boolean,
}, [[{ userId: 1, updatedAt: -1 }]]);
export const Run = model("AiRun", "agent_runs", {
  runId: { type: String, required: true }, conversationId: ObjectId, userId: ObjectId, request: String,
  status: String, plan: Mixed, intents: [String], budget: Number, completedSteps: [String], results: Mixed,
  iterations: Number, tokenUsage: Mixed, latency: Number, firstToken: Number, pending: Mixed, reply: Mixed,
  failure: String, expiresAt: Date,
}, [[{ userId: 1, runId: 1 }, { unique: true }], [{ conversationId: 1, createdAt: -1 }], [{ status: 1, createdAt: -1 }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]]);
export const Message = model("AiMessage", "messages", {
  conversationId: ObjectId, runId: String, role: String, body: Mixed,
}, [[{ conversationId: 1, _id: -1 }], [{ conversationId: 1, runId: 1, role: 1 }, { unique: true }]]);
export const Preference = model("AiPreference", "user_preferences", {
  userId: { type: ObjectId, unique: true }, explicit: Mixed, signals: [Mixed],
});
export const Feedback = model("AiFeedback", "agent_feedback", {
  userId: ObjectId, runId: String, rating: Number, comment: String,
}, [[{ userId: 1, runId: 1 }, { unique: true }]]);
export const ChatQuota = model("AiChatQuota", "ai_chat_quotas", {
  userId: ObjectId, day: String, requests: [String], expiresAt: Date,
}, [[{ userId: 1, day: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]]);
export const EvaluationResult = model("AiEvaluationResult", "evaluation_results", {
  kind: String, report: Mixed, expiresAt: Date,
}, [[{ expiresAt: 1 }, { expireAfterSeconds: 0 }]]);
export const ToolLog = model("AiToolLog", "tool_logs", {
  runId: String, userId: ObjectId, name: String, ok: Boolean, elapsed: Number, productIds: [String], cacheHit: Boolean, expiresAt: Date,
}, [[{ userId: 1, runId: 1, createdAt: 1 }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]]);
export const ProductEmbedding = model("AiProductEmbedding", "product_embeddings", {
  productId: { type: ObjectId, required: true, unique: true }, content: String, embedding: [Number],
  metadata: { category: String, brand: String, price: Number, inStock: Boolean },
  embeddingVersion: String, contentHash: String, sourceUpdatedAt: Date, indexedAt: Date,
});
export const KnowledgeDocument = model("AiKnowledgeDocument", "knowledge_documents", {
  source: String, version: String, title: String, kind: String, active: Boolean,
}, [[{ source: 1, version: 1 }, { unique: true }], [{ source: 1 }, { unique: true, partialFilterExpression: { active: true } }]]);
export const KnowledgeChunk = model("AiKnowledgeChunk", "knowledge_chunks", {
  documentId: ObjectId, ordinal: Number, content: String, embedding: [Number], embeddingVersion: String,
}, [[{ documentId: 1, ordinal: 1 }, { unique: true }], [{ content: "text" }]]);

export const initializeModels = () => Promise.all([
  Conversation, Run, Message, Preference, Feedback, ChatQuota, EvaluationResult, ToolLog, ProductEmbedding, KnowledgeDocument, KnowledgeChunk,
].map(entry => entry.init()));
