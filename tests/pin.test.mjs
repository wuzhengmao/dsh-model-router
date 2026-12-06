import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { apply } from "../lib/index.js";
import {
  PIN_HEADER,
  PinStore,
  normalizePin,
  pinHeaderFor,
  sessionHash,
} from "../lib/pin-store.js";
import { SESSION_HEADER, normalizeConfig } from "../lib/config.js";
import { createEndpoint, instanceGroups } from "../lib/endpoint.js";
import { RouteStore } from "../lib/store.js";

const config = normalizeConfig({
  enabled: true,
  baseUrl: "http://127.0.0.1:18080",
  username: "admin-user",
  password: "admin-secret",
  order: 7,
});

function gatewayHash(sessionId) {
  return crypto.createHash("sha256").update(String(sessionId), "utf8").digest("hex").slice(0, 8);
}

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function closedOrigin() {
  const server = http.createServer(() => {});
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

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

test("the host session hash equals the gateway's short hash", () => {
  for (const sessionId of ["a", "session-1", "session-b00bdaa1-a7fe-478b-98e1-d3f746d1abb6", "中文会话🚀"]) {
    assert.equal(sessionHash(sessionId), gatewayHash(sessionId), sessionId);
    assert.match(sessionHash(sessionId), /^[0-9a-f]{8}$/);
  }
});

test("pins are written, replaced, cleared, and isolated per session", () => {
  const pins = new PinStore();
  const A = gatewayHash("session-a");
  const B = gatewayHash("session-b");
  assert.equal(pins.size, 0);
  assert.equal(pins.get(A), null);
  assert.equal(pins.set(A, " alpha "), true);
  assert.equal(pins.get(A), "alpha");
  assert.equal(pins.set(B, "beta"), true);
  assert.equal(pins.get(A), "alpha");
  assert.equal(pins.get(B), "beta");
  assert.equal(pins.set(A, "gamma"), true);
  assert.equal(pins.get(A), "gamma");
  assert.equal(pins.get(B), "beta", "another session must keep its own pin");
  assert.equal(pins.clear(A), true);
  assert.equal(pins.get(A), null);
  assert.equal(pins.get(B), "beta");
  assert.equal(pins.size, 1);
});

test("malformed sessions and pin values are refused", () => {
  const pins = new PinStore();
  for (const session of ["", "ABCDEF01", "deadbee", "deadbeef00", "zzzzzzzz", 42, null, undefined]) {
    assert.equal(pins.set(session, "alpha"), false, `session ${JSON.stringify(session)}`);
    assert.equal(pins.get(session), null);
  }
  for (const pin of [42, {}, [], true, "x".repeat(201)]) {
    assert.equal(pins.set("deadbeef", pin), false, `pin ${JSON.stringify(pin)}`);
  }
  assert.equal(pins.size, 0);
});

test("normalizePin trims, maps empty to automatic, and caps the length", () => {
  assert.equal(normalizePin(" alpha "), "alpha");
  assert.equal(normalizePin(""), null);
  assert.equal(normalizePin(null), null);
  assert.equal(normalizePin(undefined), null);
  assert.equal(normalizePin(42), undefined);
  assert.equal(normalizePin("x".repeat(200)), "x".repeat(200));
  assert.equal(normalizePin("x".repeat(201)), undefined);
});

test("the pin header follows the session header's enabled and domain gates", () => {
  const pins = new PinStore();
  pins.set(sessionHash("session-a"), "alpha");
  pins.set(sessionHash("session-b"), "beta");
  const request = { sessionId: "session-a", baseURL: "http://127.0.0.1:18080/anthropic" };

  assert.equal(pinHeaderFor(request, config, pins), "alpha");
  assert.equal(pinHeaderFor({ ...request, sessionId: "session-b" }, config, pins), "beta");
  assert.equal(pinHeaderFor({ ...request, sessionId: "session-unknown" }, config, pins), undefined);
  assert.equal(
    pinHeaderFor({ ...request, baseURL: "http://192.0.2.10:30000/v1" }, config, pins),
    undefined,
    "a request to another origin must not be pinned",
  );
  assert.equal(pinHeaderFor({ ...request, sessionId: "   " }, config, pins), undefined);
  assert.equal(pinHeaderFor({ ...request, baseURL: undefined }, config, pins), undefined);
  assert.equal(pinHeaderFor(request, { ...config, enabled: false }, pins), undefined);
});

test("without a pin the waterfall stamps only the session header", async () => {
  const { ctx, listeners } = fakeContext();
  apply(ctx, { baseUrl: "http://127.0.0.1:18080", username: "u", password: "p" });
  const listener = listeners.get("llm-pi-ai/request-headers");

  const headers = new Headers();
  listener(
    { baseURL: "http://127.0.0.1:18080/anthropic", sessionId: "session-abc" },
    headers,
    () => headers,
  );
  assert.equal(headers.get(SESSION_HEADER), "session-abc");
  assert.equal(headers.has(PIN_HEADER), false);

  const disabledHeaders = new Headers();
  const disabled = fakeContext();
  apply(disabled.ctx, { enabled: false, baseUrl: "http://127.0.0.1:18080" });
  disabled.listeners.get("llm-pi-ai/request-headers")(
    { baseURL: "http://127.0.0.1:18080/anthropic", sessionId: "session-abc" },
    disabledHeaders,
    () => disabledHeaders,
  );
  assert.equal(disabledHeaders.has(SESSION_HEADER), false);
  assert.equal(disabledHeaders.has(PIN_HEADER), false);
});

test("pin endpoint stores, reads, and clears one session at a time", async () => {
  const pins = new PinStore();
  const handler = createEndpoint({ config, store: new RouteStore(), pins });
  const A = "aaaaaaaa";
  const B = "bbbbbbbb";
  const post = (origin, body) => fetch(`${origin}/dsh-model-router/pin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  await withServer(handler, async (origin) => {
    assert.deepEqual(await (await fetch(`${origin}/dsh-model-router/pin?session=${A}`)).json(),
      { ok: true, pin: null });

    let response = await post(origin, { session: A, pin: " alpha " });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, pin: "alpha" });

    response = await post(origin, { session: B, pin: "beta" });
    assert.deepEqual(await response.json(), { ok: true, pin: "beta" });
    assert.deepEqual(await (await fetch(`${origin}/dsh-model-router/pin?session=${A}`)).json(),
      { ok: true, pin: "alpha" });
    assert.deepEqual(await (await fetch(`${origin}/dsh-model-router/pin?session=${B}`)).json(),
      { ok: true, pin: "beta" });

    response = await post(origin, { session: A, pin: null });
    assert.deepEqual(await response.json(), { ok: true, pin: null });
    assert.deepEqual(await (await fetch(`${origin}/dsh-model-router/pin?session=${B}`)).json(),
      { ok: true, pin: "beta" }, "clearing one session must not touch another");

    response = await post(origin, { session: B, pin: "" });
    assert.deepEqual(await response.json(), { ok: true, pin: null });
    assert.equal(pins.size, 0);
  });
});

test("pin endpoint rejects malformed input and unsupported methods", async () => {
  const handler = createEndpoint({ config, store: new RouteStore() });
  await withServer(handler, async (origin) => {
    const send = (body) => fetch(`${origin}/dsh-model-router/pin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    for (const session of ["", "ABCDEF01", "deadbee", "zzzzzzzz", 42]) {
      assert.equal((await send({ session, pin: "alpha" })).status, 400, JSON.stringify(session));
    }
    for (const pin of [42, {}, [], true, "x".repeat(201)]) {
      assert.equal((await send({ session: "deadbeef", pin })).status, 400, JSON.stringify(pin));
    }
    assert.equal((await fetch(`${origin}/dsh-model-router/pin?session=nope`)).status, 400);
    assert.equal((await fetch(`${origin}/dsh-model-router/pin`, { method: "PUT" })).status, 405);
    assert.equal((await send({ session: "deadbeef", pin: "x".repeat(4096) })).status, 413);
  });
});

test("the authorize fence also protects the pin and instances paths", async () => {
  const handler = createEndpoint({
    config,
    store: new RouteStore(),
    authorize: () => 401,
  });
  await withServer(handler, async (origin) => {
    for (const path of ["/dsh-model-router/pin?session=deadbeef", "/dsh-model-router/instances"]) {
      const response = await fetch(`${origin}${path}`);
      assert.equal(response.status, 401, path);
    }
    const post = await fetch(`${origin}/dsh-model-router/pin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: "deadbeef", pin: "alpha" }),
    });
    assert.equal(post.status, 401);
  });
});

test("the instances proxy sends Basic auth and returns grouped, deduplicated names", async () => {
  const expected = `Basic ${Buffer.from("admin-user:admin-secret", "utf8").toString("base64")}`;
  const seen = [];
  const payload = {
    mode: "sticky",
    anthropic: { instances: [{ name: " alpha " }, { name: "beta" }] },
    openai: { instances: [{ name: "gamma" }, { name: "alpha" }, { name: "" }, {}] },
    notes: { notAnInstanceGroup: true },
  };

  await withServer((req, res) => {
    seen.push({ url: req.url, authorization: req.headers.authorization });
    if (req.url !== "/api/config") {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  }, async (upstream) => {
    const live = normalizeConfig({
      enabled: true,
      baseUrl: `${upstream}/anthropic`,
      username: "admin-user",
      password: "admin-secret",
    });
    const handler = createEndpoint({ config: live, store: new RouteStore() });
    await withServer(handler, async (origin) => {
      const response = await fetch(`${origin}/dsh-model-router/instances`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const body = await response.json();
      assert.deepEqual(body, {
        ok: true,
        groups: [
          { protocol: "anthropic", names: ["alpha", "beta"] },
          { protocol: "openai", names: ["gamma", "alpha"] },
        ],
      });
      const serialized = JSON.stringify(body);
      assert.equal(serialized.includes("admin-user"), false);
      assert.equal(serialized.includes("admin-secret"), false);
      assert.equal(serialized.includes(upstream), false);
    });
  });

  assert.deepEqual(seen, [{ url: "/api/config", authorization: expected }]);
});

test("instances proxy failures degrade to error codes, never exceptions", async () => {
  const store = new RouteStore();

  async function probe(endpointConfig, options = {}) {
    const handler = createEndpoint({ config: endpointConfig, store, ...options });
    return withServer(handler, async (origin) => {
      const response = await fetch(`${origin}/dsh-model-router/instances`);
      assert.equal(response.status, 200);
      return response.json();
    });
  }

  const unauthorized = await withServer((req, res) => {
    res.writeHead(401);
    res.end();
  }, async (upstream) => probe(normalizeConfig({
    baseUrl: upstream,
    username: "admin-user",
    password: "wrong",
  })));
  assert.deepEqual(unauthorized, { ok: false, error: "unauthorized" });

  const gatewayError = await withServer((req, res) => {
    res.writeHead(503);
    res.end();
  }, async (upstream) => probe(normalizeConfig({
    baseUrl: upstream,
    username: "admin-user",
    password: "admin-secret",
  })));
  assert.deepEqual(gatewayError, { ok: false, error: "gateway-error" });

  const badResponse = await withServer((req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("not json");
  }, async (upstream) => probe(normalizeConfig({
    baseUrl: upstream,
    username: "admin-user",
    password: "admin-secret",
  })));
  assert.deepEqual(badResponse, { ok: false, error: "bad-response" });

  const network = await probe(normalizeConfig({
    baseUrl: await closedOrigin(),
    username: "admin-user",
    password: "admin-secret",
  }));
  assert.deepEqual(network, { ok: false, error: "network" });

  const missingCredentials = await probe({
    ...normalizeConfig({ baseUrl: "http://127.0.0.1:18080" }),
    username: "",
    password: "",
  }, {
    fetchImpl: () => { throw new Error("must not fetch without credentials"); },
  });
  assert.deepEqual(missingCredentials, { ok: false, error: "credentials-missing" });

  const invalidAddress = await probe({
    ...normalizeConfig({ baseUrl: "http://127.0.0.1:18080" }),
    baseUrl: "not a url",
    username: "admin-user",
    password: "admin-secret",
  }, {
    fetchImpl: () => { throw new Error("must not fetch an invalid address"); },
  });
  assert.deepEqual(invalidAddress, { ok: false, error: "config-invalid" });
});

test("instanceGroups tolerates documents with no usable protocol sections", () => {
  assert.equal(instanceGroups(null), undefined);
  assert.equal(instanceGroups("config"), undefined);
  assert.equal(instanceGroups([]), undefined);
  assert.deepEqual(instanceGroups({}), []);
  assert.deepEqual(instanceGroups({ anthropic: { instances: [] }, other: 3 }), []);
});

test("instanceGroups reads the gateway's nested instances object in key order", () => {
  // 与网关 GET /api/config 同形状：协议分组在 payload.instances 下面。
  const gatewayDocument = {
    listen: "0.0.0.0:0",
    auth_token: "neutral-token",
    admin_user: "operator",
    admin_password: "neutral-password",
    fallback: { enabled: false },
    instances: {
      openai: [
        { name: "alpha", base_url: "https://example.invalid/v1", models: ["model-a"] },
        { name: "beta", base_url: "https://example.invalid/v1", models: ["model-b"] },
        { name: "gamma", base_url: "https://example.invalid/v1", models: ["model-c"] },
      ],
      anthropic: [
        { name: "alpha", base_url: "https://example.invalid", roles: {} },
        { name: "delta", base_url: "https://example.invalid", roles: {} },
      ],
    },
  };

  const groups = instanceGroups(gatewayDocument);
  assert.deepEqual(groups, [
    { protocol: "openai", names: ["alpha", "beta", "gamma"] },
    { protocol: "anthropic", names: ["alpha", "delta"] },
  ], "同名 alpha 必须分别留在两个协议分组里");
  assert.equal(JSON.stringify(groups).includes("example.invalid"), false, "只返回实例名，不泄露地址");
});

test("instanceGroups deduplicates inside one protocol and skips unusable entries", () => {
  const groups = instanceGroups({
    instances: {
      openai: [
        { name: "alpha" },
        { name: " alpha " },
        { name: "" },
        { name: "   " },
        { name: 42 },
        {},
        null,
        "alpha",
        { name: "beta" },
      ],
      anthropic: [{ name: "alpha" }],
    },
  });
  assert.deepEqual(groups, [
    { protocol: "openai", names: ["alpha", "beta"] },
    { protocol: "anthropic", names: ["alpha"] },
  ]);
});

test("instanceGroups prefers the nested instances object over legacy top-level groups", () => {
  assert.deepEqual(instanceGroups({
    openai: { instances: [{ name: "legacy" }] },
    instances: { anthropic: [{ name: "alpha" }] },
  }), [{ protocol: "anthropic", names: ["alpha"] }]);
});

test("instanceGroups still accepts the legacy top-level grouping", () => {
  assert.deepEqual(instanceGroups({
    anthropic: { instances: [{ name: "alpha" }, { name: "beta" }] },
    openai: { instances: [{ name: "gamma" }] },
  }), [
    { protocol: "anthropic", names: ["alpha", "beta"] },
    { protocol: "openai", names: ["gamma"] },
  ]);
});

test("an empty nested group map yields no groups", () => {
  assert.deepEqual(instanceGroups({ instances: { openai: [] } }), []);
  assert.deepEqual(instanceGroups({ instances: {} }), []);
});