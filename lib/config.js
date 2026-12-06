/** Shared constants and configuration for the model-router plugin. */

export const CHANNEL = "/dsh-model-router";
export const SESSION_HEADER = "x-deepseek-harness-session-id";
export const DEFAULT_BASE_URL = "http://127.0.0.1:18080";
export const DEFAULT_ORDER = 25;

export const DEFAULT_RECONNECT_MIN_MS = 1000;
export const DEFAULT_RECONNECT_MAX_MS = 30000;

export function parseHttpUrl(value) {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url;
  } catch {
    return undefined;
  }
}

/** Trim trailing slashes without touching the authority. */
export function trimBaseUrl(value) {
  return value.trim().replace(/\/+$/, "");
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function plainValue(value) {
  return value !== null && typeof value === "object" && typeof value.get === "function"
    ? value.get()
    : value;
}

/**
 * Unwrap the config cordis hands to `apply`. A volatile Config arrives either
 * as one reference for the whole object or as one reference per field; a
 * static patch config arrives as a plain object. All three forms reduce to
 * the same flat record, so the read path stays version-agnostic.
 */
export function readConfigSource(source) {
  const config = plainValue(source);
  const record = config !== null && typeof config === "object" ? config : {};
  return {
    enabled: plainValue(record.enabled),
    baseUrl: plainValue(record.baseUrl),
    username: plainValue(record.username),
    password: plainValue(record.password),
    order: plainValue(record.order),
    reconnectMinMs: plainValue(record.reconnectMinMs),
    reconnectMaxMs: plainValue(record.reconnectMaxMs),
  };
}

/** Whether a config edit changes anything the live event socket depends on. */
export function monitorConfigChanged(previous, next) {
  return previous.enabled !== next.enabled
    || previous.baseUrl !== next.baseUrl
    || previous.username !== next.username
    || previous.password !== next.password
    || previous.reconnectMinMs !== next.reconnectMinMs
    || previous.reconnectMaxMs !== next.reconnectMaxMs;
}

function positive(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Normalize the raw plugin config. Credentials fall back to environment
 * variables so a patch file may keep them out of its document.
 */
export function normalizeConfig(raw) {
  const cfg = raw !== null && typeof raw === "object" ? raw : {};
  const username = text(cfg.username) || text(process.env.DSH_ROUTER_ROUTE_USERNAME);
  const password = typeof cfg.password === "string" && cfg.password !== ""
    ? cfg.password
    : process.env.DSH_ROUTER_ROUTE_PASSWORD ?? "";
  const reconnectMinMs = positive(cfg.reconnectMinMs, DEFAULT_RECONNECT_MIN_MS);
  return {
    enabled: cfg.enabled !== false,
    baseUrl: trimBaseUrl(text(cfg.baseUrl) || DEFAULT_BASE_URL),
    username,
    password,
    order: typeof cfg.order === "number" && Number.isFinite(cfg.order) ? cfg.order : DEFAULT_ORDER,
    reconnectMinMs,
    reconnectMaxMs: Math.max(reconnectMinMs, positive(cfg.reconnectMaxMs, DEFAULT_RECONNECT_MAX_MS)),
  };
}

/**
 * Whether one prepared call's endpoint belongs to the configured model
 * router. An empty configured path matches every path on that origin; a
 * configured path matches itself and its descendants.
 */
export function matchesRouterBase(requestBaseURL, configuredBaseURL) {
  const request = parseHttpUrl(requestBaseURL);
  const configured = parseHttpUrl(configuredBaseURL);
  if (request === undefined || configured === undefined) return false;
  if (request.protocol !== configured.protocol || request.host !== configured.host) return false;
  const configuredPath = configured.pathname.replace(/\/+$/, "");
  if (configuredPath === "") return true;
  const requestPath = request.pathname.replace(/\/+$/, "");
  return requestPath === configuredPath || requestPath.startsWith(`${configuredPath}/`);
}

/** The admin monitor socket of the model-router serving this base URL. */
export function monitorUrl(baseUrl) {
  const url = parseHttpUrl(baseUrl);
  if (url === undefined) return undefined;
  const protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${url.host}/api/ws`;
}

/** The admin configuration endpoint of the model-router serving this base URL. */
export function adminConfigUrl(baseUrl) {
  const url = parseHttpUrl(baseUrl);
  if (url === undefined) return undefined;
  return `${url.protocol}//${url.host}/api/config`;
}

/** Basic credentials for the model-router admin monitor. Never log the result. */
export function basicAuthorization(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

/** Whether both credential halves are present. */
export function hasCredentials(config) {
  return config.username !== "" && config.password !== "";
}

/**
 * The session id to stamp on one request, or undefined when the request is
 * not routed through the configured model router.
 */
export function sessionHeaderFor(request, config) {
  if (!config.enabled) return undefined;
  const sessionId = typeof request?.sessionId === "string" ? request.sessionId.trim() : "";
  if (sessionId === "") return undefined;
  if (!matchesRouterBase(request?.baseURL, config.baseUrl)) return undefined;
  return sessionId;
}