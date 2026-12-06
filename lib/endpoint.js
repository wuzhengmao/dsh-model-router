/** Same-origin HTTP channel consumed by the client half. */

import { CHANNEL } from "./config.js";
import { SESSION_HASH_PATTERN } from "./store.js";

const CONFIG_PATH = `${CHANNEL}/config`;
const ROUTE_PATH = `${CHANNEL}/route`;
const MAX_BODY_BYTES = 2048;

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
 * Build the route handler. `config` is a normalized config record or a reader
 * returning one, so volatile edits reach the endpoint without a remount.
 * `authorize(request)` returns an HTTP status to refuse the request, or
 * undefined to admit it; the plugin supplies the connection service's
 * Host/Origin fence.
 */
export function createEndpoint({ config, store, authorize }) {
  const read = typeof config === "function" ? config : () => config;
  return async function handler(req, res) {
    let rejection;
    try {
      rejection = authorize?.(req);
    } catch {
      rejection = 403;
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