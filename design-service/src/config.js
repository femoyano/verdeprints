/**
 * Loads settings (config/*.json) and environment variables.
 * Every environment variable is documented in .env.example and docs/SETTINGS.md.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, "config", file), "utf8"));

export function loadConfig(env = process.env) {
  const settings = readJson("settings.json");
  const pricing = readJson("pricing.json");
  const port = Number(env.PORT || 3000);
  const cfg = {
    settings,
    pricing,
    port,
    publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, ""),
    dataDir: path.resolve(ROOT, env.DATA_DIR || "data"),
    apiKey: env.API_KEY || "",
    signingSecret: env.SIGNING_SECRET || env.API_KEY || "",
    adminPassword: env.ADMIN_PASSWORD || "",
    shopOrigins: (env.SHOP_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    retentionDays: Number(env.UNORDERED_RETENTION_DAYS || 30),
    devMode: env.NODE_ENV !== "production",
  };
  if (!cfg.devMode) {
    for (const k of ["apiKey", "signingSecret", "adminPassword"]) {
      if (!cfg[k] || cfg[k].length < 16) throw new Error(`Set ${k === "apiKey" ? "API_KEY" : k === "signingSecret" ? "SIGNING_SECRET" : "ADMIN_PASSWORD"} (at least 16 characters) before running in production.`);
    }
  }
  if (!cfg.apiKey) cfg.apiKey = "dev-api-key-change-me";
  if (!cfg.signingSecret) cfg.signingSecret = "dev-signing-secret-change-me";
  if (!cfg.adminPassword) cfg.adminPassword = "admin";
  return cfg;
}

/** Pack price for a size ("4x3" or "3x4") and pack quantity, or null. */
export function priceFor(pricing, size, pack) {
  const [w, h] = String(size).split("x").map(Number);
  const row = pricing.prices[`${w}x${h}`] || pricing.prices[`${h}x${w}`];
  const v = row ? row[String(pack)] : undefined;
  return typeof v === "number" ? v : null;
}
