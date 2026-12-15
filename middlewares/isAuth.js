import jwt from "jsonwebtoken";

export default function isAuth(req, res, next) {
  const token = req.cookies?.token;
  const secret = process.env.jwt_secret || process.env.JWT_SECRET;
  if (!token || !secret) {
    return res.status(401).json({ message: "Sign in to continue." });
  }
  try {
    const payload = jwt.verify(token, secret);
    const userId = payload?.userId || payload?.id || payload?._id;
    if (!userId) {
      return res.status(401).json({ message: "Invalid session." });
    }
    req.userId = String(userId);
    return next();
  } catch {
    return res.status(401).json({ message: "Session expired. Sign in again." });
  }
}
