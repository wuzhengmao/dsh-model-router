import test from "node:test";
import assert from "node:assert/strict";
import { apply } from "../lib/index.js";
import { SESSION_HEADER } from "../lib/config.js";

function fakeContext() {
  const registered = [];
  const listeners = new Map();
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const child = {
    effect(run, label) {
      registered.push({ kind: "execute", label, value: run() });
      return () => {};
    },
    webServer: {
      register(route) {
        registered.push({ kind: "route", route });
        return () => {};
      },
    },
    connection: {
      requestRejection() {
        return undefined;
      },
    },
  };
  const ctx = {
    logger,
    on(name, listener) {
      listeners.set(name, listener);
      return () => {};
    },
    effect(run, label) {
      registered.push({ kind: "execute", label, value: run() });
      return () => {};
    },
    inject(deps, callback) {
      assert.deepEqual(deps, ["connection", "webServer"]);
      callback(child);
    },
  };
  return { ctx, registered, listeners };
}

test("apply wires the waterfall listener, the monitor, and the HTTP channel", () => {
  const { ctx, registered, listeners } = fakeContext();
  apply(ctx, {
    baseUrl: "http://127.0.0.1:18080",
    username: "u",
    password: "p",
    order: 9,
  });

  const listener = listeners.get("llm-pi-ai/request-headers");
  assert.equal(typeof listener, "function");

  const route = registered.find((entry) => entry.kind === "route");
  assert.ok(route, "the HTTP channel must register");
  assert.equal(route.route.kind, "prefix");
  assert.equal(route.route.path, "/dsh-model-router");
  assert.equal(typeof route.route.handler, "function");

  // The monitor is started inside an effect; stopping must be idempotent.
  const monitorEffect = registered.find((entry) => entry.kind === "execute" && entry.label.includes("event stream"));
  assert.ok(monitorEffect);
  monitorEffect.value();
});

test("apply accepts an empty config and still installs the header listener", () => {
  const { ctx, listeners } = fakeContext();
  apply(ctx, undefined);
  const listener = listeners.get("llm-pi-ai/request-headers");
  assert.equal(typeof listener, "function");
  const headers = new Headers();
  listener(
    { baseURL: "http://127.0.0.1:18080/anthropic", sessionId: "session-1" },
    headers,
    () => headers,
  );
  assert.equal(headers.get(SESSION_HEADER), "session-1");
});

test("disabled config neither injects nor connects", () => {
  const { ctx, listeners } = fakeContext();
  apply(ctx, { enabled: false, baseUrl: "http://127.0.0.1:18080", username: "u", password: "p" });
  const listener = listeners.get("llm-pi-ai/request-headers");
  const headers = new Headers();
  listener(
    { baseURL: "http://127.0.0.1:18080/anthropic", sessionId: "session-1" },
    headers,
    () => headers,
  );
  assert.equal(headers.has(SESSION_HEADER), false);
});