import mongoose from "mongoose";
import "./config.js";
import { log } from "./config.js";
import createApp from "./app.js";
import { initializeModels } from "./memory/models.js";
import { startIndexing } from "./retrieval/indexing.js";

const port = Number(process.env.PORT) || 9000;
const mongoUri = process.env.MONGODB_URI || process.env.db_url;

async function start() {
  if (mongoUri) {
    await mongoose.connect(mongoUri, {
      dbName: process.env.MONGODB_DATABASE,
      serverSelectionTimeoutMS: 8000,
    });
    await initializeModels();
    log("database_connected", { dbName: process.env.MONGODB_DATABASE || undefined });
  } else {
    log("database_skipped", { reason: "MONGODB_URI not configured" });
  }

  await startIndexing().catch((error) => {
    log("indexing_init_failed", { message: error?.message });
  });

  const app = createApp();
  const server = app.listen(port, () => {
    log("server_started", { port, aiEnabled: process.env.ENABLE_AI === "true" });
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log("server_stopping", { signal });
    server.close(async () => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect().catch(() => { });
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

start().catch((error) => {
  console.error("Failed to start Lum server:", error);
  process.exit(1);
});
