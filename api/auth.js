import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import isAuth from "../middlewares/isAuth.js";
import User from "../models/user.js";

const router = express.Router();
const registerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.email().trim().toLowerCase(),
  password: z.string().min(8).max(128),
}).strict();
const loginSchema = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1).max(128),
}).strict();

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function cookieOptions(includeMaxAge = true) {
  const secure = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure,
    sameSite: secure ? "none" : "lax",
    ...(includeMaxAge && { maxAge: 7 * 24 * 60 * 60 * 1000 }),
    path: "/",
  };
}

function issueSessionCookie(res, userId) {
  const secret = process.env.jwt_secret || process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT secret is not configured");
  const token = jwt.sign({ userId: String(userId) }, secret, { expiresIn: "7d" });
  res.cookie("token", token, cookieOptions());
}

router.post("/register", async (req, res, next) => {
  try {
    const data = registerSchema.parse(req.body);
    if (await User.exists({ email: data.email })) {
      return res.status(409).json({ message: "An account with this email already exists." });
    }
    const user = await User.create({
      name: data.name,
      email: data.email,
      password: hashPassword(data.password),
    });
    issueSessionCookie(res, user._id);
    return res.status(201).json({ user: { id: user._id, name: user.name, email: user.email } });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ message: "Invalid registration details." });
    return next(error);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const data = loginSchema.parse(req.body);
    const user = await User.findOne({ email: data.email }).select("+password +role").lean();
    if (!user || !verifyPassword(data.password, user.password)) {
      return res.status(401).json({ message: "Invalid email or password." });
    }
    issueSessionCookie(res, user._id);
    return res.json({ user: { id: user._id, name: user.name, email: user.email, role: user.role } });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ message: "Invalid login details." });
    return next(error);
  }
});

router.post("/logout", (_req, res) => {
  res.clearCookie("token", cookieOptions(false));
  res.sendStatus(204);
});

router.get("/me", isAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.userId).select("name email +role").lean();
    if (!user) return res.status(401).json({ message: "Account unavailable." });
    return res.json({ user: { id: user._id, name: user.name, email: user.email, role: user.role } });
  } catch (error) {
    return next(error);
  }
});

export default router;
