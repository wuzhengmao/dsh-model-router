/**
 * Live check against a running model-router.
 *
 * Reads admin credentials from the deployment's config file (never printed),
 * connects the plugin's monitor, sends one tiny request carrying the DSH
 * session header, and reports which frames arrived and whether they carried a
 * session short hash. Exits non-zero when the monitor cannot connect.
 *
 * Usage:
 *   node scripts/live-check.mjs [configPath]
 *
 * configPath (or MODEL_ROUTER_CONFIG) points at a JSON file holding
 * `admin_user` / `admin_password` / `auth_token`; no value is ever printed.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { normalizeConfig } from "../lib/config.js";
import { RouterMonitor } from "../lib/monitor.js";
import { RouteStore } from "../lib/store.js";

const configPath = process.argv[2] ?? process.env.MODEL_ROUTER_CONFIG;
if (configPath === undefined || !fs.existsSync(configPath)) {
  console.log(JSON.stringify({ ok: false, reason: `config not found: ${configPath ?? "(not supplied)"}` }));
  process.exit(2);
}
const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
const baseUrl = process.env.MODEL_ROUTER_BASE ?? "http://127.0.0.1:18080";
const config = normalizeConfig({
  enabled: true,
  baseUrl,
  username: raw.admin_user,
  password: raw.admin_password,
  reconnectMinMs: 500,
  reconnectMaxMs: 2000,
});

const store = new RouteStore();
const counts = { snapshot: 0, start: 0, retry: 0, other: 0, framesWithSession: 0, framesWithoutSession: 0 };
let firstSnapshotStoreSize = null;
let probeStartSeen = false;
let retryFramesWithSession = 0;
const originalApply = store.apply.bind(store);
store.apply = (event, now) => {
  const type = event?.type ?? "unknown";
  counts[type] = (counts[type] ?? 0) + 1;
  const rows = type === "snapshot" ? (Array.isArray(event.requests) ? event.requests : []) : [event];
  for (const row of rows) {
    if (row && typeof row.session === "string" && row.session !== "") counts.framesWithSession += 1;
    else if (row) counts.framesWithoutSession += 1;
  }
  if (type === "retry" && typeof event.session === "string" && event.session !== "") retryFramesWithSession += 1;
  const changed = originalApply(event, now);
  if (type === "snapshot" && firstSnapshotStoreSize === null) firstSnapshotStoreSize = store.size;
  if (type === "start" && event.session === expectedHash && event.instName) probeStartSeen = true;
  return changed;
};

const monitor = new RouterMonitor({
  config,
  store,
  logger: {
    debug(message) { console.log(`[debug] ${message}`); },
    warn(message) { console.log(`[warn] ${message}`); },
    info(message) { console.log(`[info] ${message}`); },
    error(message) { console.log(`[error] ${message}`); },
  },
});

const probeModel = process.env.MODEL_ROUTER_PROBE_MODEL ?? "probe-model";
const sessionId = `session-live-check-${crypto.randomUUID()}`;
const expectedHash = crypto.createHash("sha256").update(sessionId, "utf8").digest("hex").slice(0, 8);

monitor.start();
const deadline = Date.now() + 5000;
while (!monitor.connected && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 100));
}
if (!monitor.connected) {
  console.log(JSON.stringify({ ok: false, reason: "websocket did not connect", baseUrl }));
  monitor.stop();
  process.exit(1);
}

let httpStatus = null;
let httpError = null;
try {
  const response = await fetch(`${baseUrl}/anthropic/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": raw.auth_token,
      "anthropic-version": "2023-06-01",
      "user-agent": "dsh-model-router-live-check",
      "x-deepseek-harness-session-id": sessionId,
    },
    body: JSON.stringify({
      model: probeModel,
      max_tokens: 1,
      messages: [{ role: "user", content: "hi" }],
    }),
  });
  httpStatus = response.status;
  await response.text();
} catch (error) {
  httpError = String(error?.message ?? error);
}

await new Promise((resolve) => setTimeout(resolve, 1500));
monitor.stop();

const summary = {
  ok: true,
  baseUrl,
  credentialsPresent: Boolean(config.username && config.password),
  httpStatus,
  httpError,
  expectedSessionHash: expectedHash,
  snapshotSeededSessions: firstSnapshotStoreSize,
  probeStartSeen,
  storeSize: store.size,
  routeForProbeSession: store.get(expectedHash),
  probeSessionMatched: store.get(expectedHash) !== null,
  retryFramesWithSession,
  frames: counts,
  gatewayEmitsSession: counts.framesWithSession > 0,
};
console.log(JSON.stringify(summary, null, 2));
process.exit(0);