import test from "node:test";
import assert from "node:assert/strict";
import { SESSION_HEADER, matchesRouterBase, normalizeConfig, sessionHeaderFor } from "../lib/config.js";

const config = normalizeConfig({ enabled: true, baseUrl: "http://127.0.0.1:18080", username: "u", password: "p" });

test("matches the router origin regardless of request path", () => {
  assert.equal(matchesRouterBase("http://127.0.0.1:18080/anthropic", "http://127.0.0.1:18080"), true);
  assert.equal(matchesRouterBase("http://127.0.0.1:18080/anthropic/v1/messages", "http://127.0.0.1:18080"), true);
  assert.equal(matchesRouterBase("http://127.0.0.1:18080", "http://127.0.0.1:18080/"), true);
});

test("a configured path matches itself and its descendants only", () => {
  assert.equal(matchesRouterBase("http://127.0.0.1:18080/anthropic", "http://127.0.0.1:18080/anthropic"), true);
  assert.equal(matchesRouterBase("http://127.0.0.1:18080/anthropic/v1", "http://127.0.0.1:18080/anthropic/"), true);
  assert.equal(matchesRouterBase("http://127.0.0.1:18080/anthropicx", "http://127.0.0.1:18080/anthropic"), false);
  assert.equal(matchesRouterBase("http://127.0.0.1:18080/openai", "http://127.0.0.1:18080/anthropic"), false);
});

test("other origins and protocols do not match", () => {
  assert.equal(matchesRouterBase("http://192.0.2.10:30000/v1", "http://127.0.0.1:18080"), false);
  assert.equal(matchesRouterBase("https://127.0.0.1:18080/anthropic", "http://127.0.0.1:18080"), false);
  assert.equal(matchesRouterBase("http://127.0.0.1:18081/anthropic", "http://127.0.0.1:18080"), false);
  assert.equal(matchesRouterBase(undefined, "http://127.0.0.1:18080"), false);
  assert.equal(matchesRouterBase("not a url", "http://127.0.0.1:18080"), false);
});

test("sessionHeaderFor returns the raw session id only for router calls", () => {
  assert.equal(
    sessionHeaderFor({ sessionId: "session-abc", baseURL: "http://127.0.0.1:18080/anthropic" }, config),
    "session-abc",
  );
  assert.equal(
    sessionHeaderFor({ sessionId: "session-abc", baseURL: "http://192.0.2.10:30000/v1" }, config),
    undefined,
  );
  assert.equal(sessionHeaderFor({ baseURL: "http://127.0.0.1:18080/anthropic" }, config), undefined);
  assert.equal(sessionHeaderFor({ sessionId: "   ", baseURL: "http://127.0.0.1:18080/anthropic" }, config), undefined);
  assert.equal(sessionHeaderFor({ sessionId: 42, baseURL: "http://127.0.0.1:18080/anthropic" }, config), undefined);
});

test("disabling the plugin stops injection", () => {
  const disabled = normalizeConfig({ enabled: false, baseUrl: "http://127.0.0.1:18080" });
  assert.equal(
    sessionHeaderFor({ sessionId: "session-abc", baseURL: "http://127.0.0.1:18080/anthropic" }, disabled),
    undefined,
  );
});

function fakeContext() {
  const listeners = new Map();
  return {
    listeners,
    ctx: {
      logger: { debug() {}, warn() {}, info() {}, error() {} },
      effect() {},
      on(name, callback) {
        listeners.set(name, callback);
        return () => {};
      },
      inject() {},
    },
  };
}

test("the waterfall listener sets the exact header name and always calls next", async () => {
  const { apply } = await import("../lib/index.js");
  const { ctx, listeners } = fakeContext();
  apply(ctx, { baseUrl: "http://127.0.0.1:18080", username: "u", password: "p" });
  const listener = listeners.get("llm-pi-ai/request-headers");
  assert.equal(typeof listener, "function");

  const headers = new Headers();
  let nextCalls = 0;
  const returned = listener(
    { provider: "anthropic", baseURL: "http://127.0.0.1:18080/anthropic", sessionId: "session-abc" },
    headers,
    () => {
      nextCalls += 1;
      return headers;
    },
  );
  assert.equal(nextCalls, 1);
  assert.equal(returned, headers);
  assert.equal(headers.get(SESSION_HEADER), "session-abc");
  assert.equal(SESSION_HEADER, "x-deepseek-harness-session-id");
});

test("the listener still calls next when its own work throws", async () => {
  const { apply } = await import("../lib/index.js");
  const { ctx, listeners } = fakeContext();
  apply(ctx, { baseUrl: "http://127.0.0.1:18080", username: "u", password: "p" });
  const listener = listeners.get("llm-pi-ai/request-headers");
  const headers = {
    set() {
      throw new TypeError("boom");
    },
  };
  let nextCalls = 0;
  const returned = listener(
    { baseURL: "http://127.0.0.1:18080/anthropic", sessionId: "session-abc" },
    headers,
    () => {
      nextCalls += 1;
      return "inner";
    },
  );
  assert.equal(nextCalls, 1);
  assert.equal(returned, "inner");
});

test("a whole-object volatile config is read on every request", async () => {
  const { apply } = await import("../lib/index.js");
  const { ctx, listeners } = fakeContext();
  let current = {
    enabled: true,
    baseUrl: "http://127.0.0.1:18080",
    username: "u",
    password: "p",
  };
  apply(ctx, { get: () => current });
  const listener = listeners.get("llm-pi-ai/request-headers");

  const first = new Headers();
  listener({ baseURL: "http://127.0.0.1:18080/anthropic", sessionId: "session-abc" }, first, () => first);
  assert.equal(first.get(SESSION_HEADER), "session-abc");

  current = { ...current, enabled: false };
  const second = new Headers();
  listener({ baseURL: "http://127.0.0.1:18080/anthropic", sessionId: "session-abc" }, second, () => second);
  assert.equal(second.has(SESSION_HEADER), false);
});

test("a per-field volatile config is read through each reference", async () => {
  const { apply } = await import("../lib/index.js");
  const { ctx, listeners } = fakeContext();
  let enabled = true;
  const values = {
    enabled: { get: () => enabled },
    baseUrl: { get: () => "http://127.0.0.1:18080" },
    username: { get: () => "u" },
    password: { get: () => "p" },
  };
  apply(ctx, values);
  const listener = listeners.get("llm-pi-ai/request-headers");

  const first = new Headers();
  listener({ baseURL: "http://127.0.0.1:18080/anthropic", sessionId: "session-abc" }, first, () => first);
  assert.equal(first.get(SESSION_HEADER), "session-abc");

  enabled = false;
  const second = new Headers();
  listener({ baseURL: "http://127.0.0.1:18080/anthropic", sessionId: "session-abc" }, second, () => second);
  assert.equal(second.has(SESSION_HEADER), false);
});