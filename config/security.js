function normalizeOrigin(value) {
  if (!value || typeof value !== "string") return null;
  try {
    return new URL(value.trim()).origin.toLowerCase();
  } catch {
    return null;
  }
}

export function allowedOrigins() {
  const raw = process.env.FRONTEND_URL || "";
  return new Set(
    raw
      .split(",")
      .map(normalizeOrigin)
      .filter(Boolean),
  );
}

export function extractRequestOrigin(req) {
  return normalizeOrigin(req.get("origin") || req.get("referer"));
}

export function isAllowedOrigin(origin) {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  return allowedOrigins().has(normalized);
}
