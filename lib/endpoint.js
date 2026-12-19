/** Same-origin HTTP channel consumed by the client half. */

import { CHANNEL, adminConfigUrl, basicAuthorization, hasCredentials } from "./config.js";
import { normalizePin, PinStore } from "./pin-store.js";
import { SESSION_HASH_PATTERN } from "./store.js";

const CONFIG_PATH = `${CHANNEL}/config`;
const ROUTE_PATH = `${CHANNEL}/route`;
const PIN_PATH = `${CHANNEL}/pin`;
const INSTANCES_PATH = `${CHANNEL}/instances`;
const MAX_BODY_BYTES = 2048;
const INSTANCES_TIMEOUT_MS = 3000;

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(payload);
}

function text(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...extraHeaders,
  });
  res.end(body);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("payload too large");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("body is not JSON");
    error.status = 400;
    throw error;
  }
}

function validSessionHash(value) {
  return typeof value === "string" && SESSION_HASH_PATTERN.test(value) ? value : undefined;
}

/**
 * 从网关的管理配置文档中提取实例名。实例按协议分组（anthropic、openai……）：
 * 真实响应把分组放在 payload.instances 下面，个别旧形态则直接把分组放在顶层。
 * 某个协议没有可用的实例数组时跳过，不当作错误。
 * @returns {Array<{protocol: string, names: string[]}> | undefined} 文档本身不是对象时返回 undefined。
 */
export function instanceGroups(payload) {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  // 优先读 payload.instances；它不是对象时才退回顶层，兼容旧形态。
  const nested = payload.instances;
  const source = nested !== null && typeof nested === "object" && !Array.isArray(nested)
    ? nested
    : payload;
  const groups = [];
  for (const protocol of Object.keys(source)) {
    const section = source[protocol];
    // 真实结构是 payload.instances.openai = [...]；顶层旧结构则是 { instances: [...] }。
    const list = Array.isArray(section)
      ? section
      : section !== null && typeof section === "object" && Array.isArray(section.instances)
        ? section.instances
        : null;
    if (list === null) continue;
    // 去重按协议隔离：同名实例在 openai 与 anthropic 下是两个不同的 pin 目标。
    const seen = new Set();
    const names = [];
    for (const instance of list) {
      const name = instance !== null && typeof instance === "object" ? instance.name : undefined;
      if (typeof name !== "string") continue;
      const trimmed = name.trim();
      if (trimmed === "" || seen.has(trimmed)) continue;
      seen.add(trimmed);
      names.push(trimmed);
    }
    if (names.length > 0) groups.push({ protocol, names });
  }
  return groups;
}

function timeoutSignal(ms) {
  try {
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      return AbortSignal.timeout(ms);
    }
  } catch {
    // Older runtimes simply go without a timeout.
  }
  return undefined;
}

/**
 * Proxy the gateway's admin config read. Only instance names cross back to the
 * browser: the address, the credentials, and the raw upstream body stay here.
 * Every failure is modeled as an `{ ok: false, error }` payload so the client
 * can still offer "automatic".
 */
async function readInstances(current, fetchImpl, timeoutMs) {
  if (!hasCredentials(current)) return { ok: false, error: "credentials-missing" };
  const target = adminConfigUrl(current.baseUrl);
  if (target === undefined) return { ok: false, error: "config-invalid" };
  if (typeof fetchImpl !== "function") return { ok: false, error: "network" };

  let response;
  try {
    response = await fetchImpl(target, {
      method: "GET",
      headers: {
        authorization: basicAuthorization(current.username, current.password),
        accept: "application/json",
      },
      cache: "no-store",
      signal: timeoutSignal(timeoutMs),
    });
  } catch {
    return { ok: false, error: "network" };
  }
  if (response === null || response === undefined) return { ok: false, error: "network" };
  if (response.status === 401 || response.status === 403) return { ok: false, error: "unauthorized" };
  if (response.ok !== true) return { ok: false, error: "gateway-error" };

  let payload;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, error: "bad-response" };
  }
  const groups = instanceGroups(payload);
  if (groups === undefined) return { ok: false, error: "bad-response" };
  return { ok: true, groups };
}

/**
 * Build the HTTP handler. `config` is a normalized config record or a reader
 * returning one, so volatile edits reach the endpoint without a remount.
 * `authorize(request)` returns an HTTP status to refuse the request, or
 * undefined to admit it; a throw answers 500 and is logged, never folded into
 * a fake denial. The plugin supplies the connection service's Host/Origin
 * fence. `pins` and `fetchImpl` are injectable for tests.
 */
export function createEndpoint({
  config,
  store,
  pins,
  authorize,
  fetchImpl = globalThis.fetch,
  instancesTimeoutMs = INSTANCES_TIMEOUT_MS,
}) {
  const read = typeof config === "function" ? config : () => config;
  const pinStore = pins ?? new PinStore();
  return async function handler(req, res) {
    let rejection;
    try {
      rejection = authorize?.(req);
    } catch (error) {
      // 这里区分不了“authorize 自己崩了”和“actively denied”，所以不能退化成 403：
      // 那正是升级 DSH 后插件静默失效却看起来正常的原因。500 + stderr 让它显形。
      const detail = error instanceof Error ? error.stack ?? error.message : String(error);
      process.stderr.write(
        `dsh-model-router: authorize failed for ${req.url ?? "/"}: ${detail}\n`,
      );
      text(res, 500, "internal error");
      return;
    }
    if (typeof rejection === "number") {
      text(res, rejection, rejection === 401 ? "unauthorized" : "forbidden");
      return;
    }

    let url;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      text(res, 400, "bad request");
      return;
    }
    const method = req.method ?? "GET";
    const current = read();

    if (url.pathname === CONFIG_PATH) {
      if (method !== "GET" && method !== "POST") {
        text(res, 405, "method not allowed", { allow: "GET, POST" });
        return;
      }
      json(res, 200, { ok: true, enabled: current.enabled, order: current.order });
      return;
    }

    if (url.pathname === INSTANCES_PATH) {
      if (method !== "GET") {
        text(res, 405, "method not allowed", { allow: "GET" });
        return;
      }
      json(res, 200, await readInstances(current, fetchImpl, instancesTimeoutMs));
      return;
    }

    if (url.pathname === PIN_PATH) {
      let requested;
      if (method === "GET") {
        requested = validSessionHash(url.searchParams.get("session"));
        if (requested === undefined) {
          json(res, 400, { ok: false, error: "session must be 8 lowercase hex characters" });
          return;
        }
        json(res, 200, { ok: true, pin: pinStore.get(requested) });
        return;
      }
      if (method !== "POST") {
        text(res, 405, "method not allowed", { allow: "GET, POST" });
        return;
      }
      let body;
      try {
        body = await readJson(req);
      } catch (error) {
        if (error?.status === 413) {
          text(res, 413, "payload too large");
        } else {
          json(res, 400, { ok: false, error: "invalid JSON body" });
        }
        return;
      }
      requested = validSessionHash(body?.session);
      if (requested === undefined) {
        json(res, 400, { ok: false, error: "session must be 8 lowercase hex characters" });
        return;
      }
      const pin = normalizePin(body?.pin);
      if (pin === undefined) {
        json(res, 400, { ok: false, error: "pin must be a string of at most 200 characters" });
        return;
      }
      pinStore.set(requested, pin);
      json(res, 200, { ok: true, pin: pinStore.get(requested) });
      return;
    }

    if (url.pathname !== ROUTE_PATH) {
      text(res, 404, "not found");
      return;
    }

    let requested;
    if (method === "GET") {
      requested = validSessionHash(url.searchParams.get("session"));
      if (requested === undefined) {
        json(res, 400, { ok: false, error: "session must be 8 lowercase hex characters" });
        return;
      }
    } else if (method === "POST") {
      let body;
      try {
        body = await readJson(req);
      } catch (error) {
        if (error?.status === 413) {
          text(res, 413, "payload too large");
        } else {
          json(res, 400, { ok: false, error: "invalid JSON body" });
        }
        return;
      }
      requested = validSessionHash(body?.session);
      if (requested === undefined) {
        json(res, 400, { ok: false, error: "session must be 8 lowercase hex characters" });
        return;
      }
    } else {
      text(res, 405, "method not allowed", { allow: "GET, POST" });
      return;
    }

    // Field-level projection: the credential and the gateway address never
    // cross this channel, whatever the config form may hold.
    json(res, 200, {
      ok: true,
      enabled: current.enabled,
      order: current.order,
      route: store.get(requested),
    });
  };
}