import cookieParser from "cookie-parser";
import express from "express";
import mongoose from "mongoose";
import authRouter from "./api/auth.js";
import aiRouter from "./api/routes.js";
import { isAllowedOrigin } from "./config/security.js";
import { log } from "./config.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  app.use((req, res, next) => {
    const origin = req.get("origin");
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
      res.setHeader("Vary", "Origin");
      if (req.method === "OPTIONS") return res.sendStatus(204);
    }
    return next();
  });

  app.use(express.json({ limit: "32kb" }));
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({
      ok: true,
      service: "lum-chat-agent",
      aiEnabled: process.env.ENABLE_AI === "true",
      dbReadyState: mongoose.connection.readyState,
    });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/ai", aiRouter);

  app.use((_req, res) => {
    res.status(404).json({ message: "Not found." });
  });

  app.use((error, _req, res, _next) => {
    if (res.writableEnded || res.destroyed) return;
    log("server_error", { type: error?.name || "Error", message: error?.message });
    if (!res.headersSent) {
      res.status(500).json({ message: "Internal server error." });
    } else {
      res.end();
    }
  });

  return app;
}

export default createApp;
