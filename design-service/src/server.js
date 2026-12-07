/** Starts the design service. Configuration: .env / environment variables, see .env.example. */
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadConfig } from "./config.js";
import { createApp } from "./app.js";

// minimal .env support (no extra dependency): KEY=value lines
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const cfg = loadConfig();
const app = createApp(cfg);
app.listen(cfg.port, () => {
  console.log(`verdeprints design service on ${cfg.publicUrl} (port ${cfg.port}, data in ${cfg.dataDir})`);
  if (cfg.devMode) console.log("Development mode: default keys are in use. Set NODE_ENV=production and real keys before going live.");
});
