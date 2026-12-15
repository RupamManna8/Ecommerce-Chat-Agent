import { config, log } from "../config.js";
import { syncProduct } from "./retrieval.js";

const pending = new Set();
let queue;
let worker;
let draining = false;

export async function startIndexing() {
  if (process.env.ENABLE_AI !== "true" || !process.env.REDIS_URL) return;
  const [{ Queue, Worker }, { default: Redis }] = await Promise.all([import("bullmq"), import("ioredis")]);
  const producer = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  producer.on("error", () => {});
  const consumer = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
  consumer.on("error", () => {});
  queue = new Queue("urbanvolt-product-index", { connection: producer });
  worker = new Worker("urbanvolt-product-index", job => syncProduct(job.data.productId), { connection: consumer, concurrency: 3 });
  worker.on("error", () => log("index_worker_error"));
  worker.on("failed", () => log("index_job_failed"));
}

async function drain() {
  if (draining) return;
  draining = true;
  try {
    for (const productId of [...pending]) {
      pending.delete(productId);
      try {
        if (queue) await queue.add("sync", { productId }, {
          deduplication: { id: productId, keepLastIfActive: true },
          attempts: 5, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 100, removeOnFail: 500,
        });
        else await syncProduct(productId);
      } catch {
        pending.add(productId);
        log("index_deferred", { productId, embeddingVersion: config.embeddingVersion });
      }
    }
  } finally {
    draining = false;
    if (pending.size) setTimeout(() => void drain(), 15000).unref();
  }
}

export function scheduleProductIndex(id) {
  if (process.env.ENABLE_AI !== "true") return;
  pending.add(String(id));
  void drain();
}
