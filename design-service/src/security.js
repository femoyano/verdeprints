/** Small security helpers: random ids, signed file links, API key and admin checks, rate limit. */
import crypto from "node:crypto";

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
export function randomId(len = 12) {
  const bytes = crypto.randomBytes(len);
  let s = "";
  for (let i = 0; i < len; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
}

export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Signed link for staff downloads (artwork, print PDF ...). Valid for `days`. */
export function signedPath(secret, id, kind, days = 365) {
  const exp = Math.floor(Date.now() / 1000) + days * 86400;
  const sig = crypto.createHmac("sha256", secret).update(`${id}/${kind}/${exp}`).digest("hex").slice(0, 32);
  return `/files/${id}/${kind}?exp=${exp}&sig=${sig}`;
}
export function verifySigned(secret, id, kind, exp, sig) {
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  const want = crypto.createHmac("sha256", secret).update(`${id}/${kind}/${exp}`).digest("hex").slice(0, 32);
  return safeEqual(want, sig);
}

export const requireApiKey = (key) => (req, res, next) => {
  if (safeEqual(req.get("x-vp-key") || "", key)) return next();
  res.status(401).json({ error: "Missing or wrong API key." });
};

export const requireAdmin = (password) => (req, res, next) => {
  const h = req.get("authorization") || "";
  const [, b64] = h.split(" ");
  const pass = b64 ? Buffer.from(b64, "base64").toString().split(":").slice(1).join(":") : "";
  if (h.startsWith("Basic ") && safeEqual(pass, password)) return next();
  res.set("WWW-Authenticate", 'Basic realm="verdeprints admin"').status(401).send("Login required.");
};

/** Very small in-memory rate limit: at most `max` requests per `windowMs` per IP. */
export function rateLimit({ max, windowMs }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now(), ip = req.ip || "?";
    const arr = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) return res.status(429).json({ error: "Too many uploads. Please wait a few minutes and try again." });
    arr.push(now); hits.set(ip, arr);
    if (hits.size > 10000) hits.clear();
    next();
  };
}
