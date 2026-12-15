import User from "../models/user.js";

export default async function isAdmin(req, res, next) {
  try {
    if (!req.userId) {
      return res.status(401).json({ message: "Sign in to continue." });
    }
    const account = await User.findById(req.userId).select("+role").lean();
    if (account?.role !== "admin") {
      return res.status(403).json({ message: "Admin access required." });
    }
    return next();
  } catch (error) {
    return next(error);
  }
}
