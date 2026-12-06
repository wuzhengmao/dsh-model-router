import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_BASE_URL,
  DEFAULT_ORDER,
  basicAuthorization,
  monitorConfigChanged,
  monitorUrl,
  normalizeConfig,
  readConfigSource,
} from "../lib/config.js";

test("defaults match the local model-router deployment", () => {
  const config = normalizeConfig(undefined);
  assert.equal(config.enabled, true);
  assert.equal(config.baseUrl, DEFAULT_BASE_URL);
  assert.equal(DEFAULT_ORDER, 25);
  assert.equal(config.order, DEFAULT_ORDER);
  assert.equal(config.username, "");
  assert.equal(config.password, "");
});

test("explicit values override the defaults", () => {
  const config = normalizeConfig({
    enabled: false,
    baseUrl: " http://192.0.2.10:9000/anthropic/// ",
    username: " admin ",
    password: "p",
    order: 3,
  });
  assert.equal(config.enabled, false);
  assert.equal(config.baseUrl, "http://192.0.2.10:9000/anthropic");
  assert.equal(config.username, "admin");
  assert.equal(config.password, "p");
  assert.equal(config.order, 3);
});

test("credentials may come from environment variables", () => {
  const previousUser = process.env.DSH_ROUTER_ROUTE_USERNAME;
  const previousPassword = process.env.DSH_ROUTER_ROUTE_PASSWORD;
  process.env.DSH_ROUTER_ROUTE_USERNAME = "env-user";
  process.env.DSH_ROUTER_ROUTE_PASSWORD = "env-pass";
  try {
    const config = normalizeConfig({});
    assert.equal(config.username, "env-user");
    assert.equal(config.password, "env-pass");
    assert.equal(
      basicAuthorization(config.username, config.password),
      `Basic ${Buffer.from("env-user:env-pass").toString("base64")}`,
    );
  } finally {
    if (previousUser === undefined) delete process.env.DSH_ROUTER_ROUTE_USERNAME;
    else process.env.DSH_ROUTER_ROUTE_USERNAME = previousUser;
    if (previousPassword === undefined) delete process.env.DSH_ROUTER_ROUTE_PASSWORD;
    else process.env.DSH_ROUTER_ROUTE_PASSWORD = previousPassword;
  }
});

test("monitorUrl always targets /api/ws on the configured origin", () => {
  assert.equal(monitorUrl("http://127.0.0.1:18080"), "ws://127.0.0.1:18080/api/ws");
  assert.equal(monitorUrl("http://127.0.0.1:18080/anthropic"), "ws://127.0.0.1:18080/api/ws");
  assert.equal(monitorUrl("https://router.example/base"), "wss://router.example/api/ws");
  assert.equal(monitorUrl("ftp://router.example"), undefined);
  assert.equal(monitorUrl("not a url"), undefined);
});

test("reconnect bounds are sanitized", () => {
  const config = normalizeConfig({ reconnectMinMs: 5, reconnectMaxMs: 3 });
  assert.equal(config.reconnectMinMs, 5);
  assert.equal(config.reconnectMaxMs, 5);
});

test("readConfigSource unwraps a whole-object volatile reference", () => {
  const current = {
    enabled: false,
    baseUrl: "http://192.0.2.10:9000",
    username: "u",
    password: "p",
    order: 4,
    reconnectMinMs: 1000,
    reconnectMaxMs: 30000,
  };
  assert.deepEqual(readConfigSource({ get: () => current }), current);
});

test("readConfigSource unwraps one reference per field", () => {
  const ref = (value) => ({ get: () => value });
  const source = {
    enabled: ref(true),
    baseUrl: ref("http://127.0.0.1:18080"),
    username: ref("u"),
    password: ref("p"),
    order: ref(7),
    reconnectMinMs: ref(50),
    reconnectMaxMs: ref(500),
  };
  assert.deepEqual(readConfigSource(source), {
    enabled: true,
    baseUrl: "http://127.0.0.1:18080",
    username: "u",
    password: "p",
    order: 7,
    reconnectMinMs: 50,
    reconnectMaxMs: 500,
  });
});

test("readConfigSource keeps the static patch config working", () => {
  const source = { enabled: true, baseUrl: "http://192.0.2.10:9000", order: 3 };
  const read = readConfigSource(source);
  assert.equal(read.enabled, true);
  assert.equal(read.baseUrl, "http://192.0.2.10:9000");
  assert.equal(read.order, 3);
  assert.equal(read.username, undefined);
  assert.equal(readConfigSource(undefined).enabled, undefined);
});

test("monitorConfigChanged ignores fields the event socket does not read", () => {
  const base = normalizeConfig({ baseUrl: "http://127.0.0.1:18080", username: "u", password: "p" });
  const orderOnly = { ...base, order: 99 };
  assert.equal(monitorConfigChanged(base, orderOnly), false);
  assert.equal(monitorConfigChanged(base, { ...base, enabled: false }), true);
  assert.equal(monitorConfigChanged(base, { ...base, baseUrl: "http://192.0.2.10:9000" }), true);
  assert.equal(monitorConfigChanged(base, { ...base, username: "v" }), true);
  assert.equal(monitorConfigChanged(base, { ...base, password: "q" }), true);
  assert.equal(monitorConfigChanged(base, { ...base, reconnectMinMs: 2000 }), true);
  assert.equal(monitorConfigChanged(base, { ...base, reconnectMaxMs: 60000 }), true);
});