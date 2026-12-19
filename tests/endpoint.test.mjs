import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createEndpoint } from "../lib/endpoint.js";
import { normalizeConfig } from "../lib/config.js";
import { RouteStore } from "../lib/store.js";

const config = normalizeConfig({
  enabled: true,
  baseUrl: "http://127.0.0.1:18080",
  username: "admin-user",
  password: "admin-secret",
  order: 7,
});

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

function endpointServer(store, options = {}) {
  return createEndpoint({ config, store, ...options });
}

test("config endpoint returns only enabled and order", async () => {
  const store = new RouteStore();
  await withServer(endpointServer(store), async (origin) => {
    for (const method of ["GET", "POST"]) {
      const response = await fetch(`${origin}/dsh-model-router/config`, { method });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const body = await response.json();
      assert.deepEqual(body, { ok: true, enabled: true, order: 7 });
      assert.equal(JSON.stringify(body).includes("admin-user"), false);
      assert.equal(JSON.stringify(body).includes("admin-secret"), false);
      assert.equal(JSON.stringify(body).includes("18080"), false);
    }
  });
});

test("config endpoint follows a live config reader", async () => {
  const store = new RouteStore();
  let order = 7;
  await withServer(createEndpoint({ config: () => ({ ...config, order }), store }), async (origin) => {
    assert.deepEqual(await (await fetch(`${origin}/dsh-model-router/config`)).json(),
      { ok: true, enabled: true, order: 7 });
    order = 12;
    assert.deepEqual(await (await fetch(`${origin}/dsh-model-router/config`)).json(),
      { ok: true, enabled: true, order: 12 });
  });
});

test("route endpoint returns the stored route for a session hash", async () => {
  const store = new RouteStore();
  store.apply({
    type: "start", session: "deadbeef", instName: "router-a/release",
    upstreamModel: "model-a", ts: 123,
  });
  await withServer(endpointServer(store), async (origin) => {
    const response = await fetch(`${origin}/dsh-model-router/route`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: "deadbeef" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      enabled: true,
      order: 7,
      route: { instName: "router-a/release", upstreamModel: "model-a", updatedAt: 123 },
    });
  });
});

test("route endpoint supports a GET query for manual checks", async () => {
  const store = new RouteStore();
  store.apply({ type: "retry", session: "cafebabe", instName: "router-b/express", upstreamModel: "model-b" }, 5);
  await withServer(endpointServer(store), async (origin) => {
    const response = await fetch(`${origin}/dsh-model-router/route?session=cafebabe`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.route.instName, "router-b/express");
  });
});

test("unknown sessions return a null route, not another session's route", async () => {
  const store = new RouteStore();
  store.apply({ type: "start", session: "deadbeef", instName: "other", upstreamModel: "other-model", ts: 1 });
  await withServer(endpointServer(store), async (origin) => {
    const response = await fetch(`${origin}/dsh-model-router/route`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: "01234567" }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).route, null);
  });
});

test("invalid session hashes are rejected", async () => {
  const store = new RouteStore();
  await withServer(endpointServer(store), async (origin) => {
    for (const session of ["", "ABCDEF01", "deadbee", "deadbeef00", "zzzzzzzz", 42]) {
      const response = await fetch(`${origin}/dsh-model-router/route`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session }),
      });
      assert.equal(response.status, 400, `session ${JSON.stringify(session)}`);
    }
    const missing = await fetch(`${origin}/dsh-model-router/route?session=nope`);
    assert.equal(missing.status, 400);
  });
});

test("unknown paths, wrong methods, and oversized bodies are refused", async () => {
  const store = new RouteStore();
  await withServer(endpointServer(store), async (origin) => {
    assert.equal((await fetch(`${origin}/dsh-model-router/nope`)).status, 404);
    assert.equal((await fetch(`${origin}/elsewhere`)).status, 404);
    assert.equal((await fetch(`${origin}/dsh-model-router/route`, { method: "PUT" })).status, 405);
    assert.equal((await fetch(`${origin}/dsh-model-router/config`, { method: "DELETE" })).status, 405);

    const oversized = await fetch(`${origin}/dsh-model-router/route`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: "deadbeef", padding: "x".repeat(4096) }),
    });
    assert.equal(oversized.status, 413);
  });
});

test("the authorize hook rejects before any route data is revealed", async () => {
  const store = new RouteStore();
  store.apply({ type: "start", session: "deadbeef", instName: "secret-inst", upstreamModel: "m", ts: 1 });
  await withServer(endpointServer(store, { authorize: () => 401 }), async (origin) => {
    for (const path of ["/dsh-model-router/config", "/dsh-model-router/route?session=deadbeef"]) {
      const response = await fetch(`${origin}${path}`);
      assert.equal(response.status, 401);
      assert.equal((await response.text()).includes("secret-inst"), false);
    }
  });
});

test("the authorize hook's status and undefined results keep their meaning", async () => {
  const store = new RouteStore();
  const cases = [
    [undefined, 200],
    [null, 200],
    [403, 403],
    [401, 401],
  ];
  for (const [answer, status] of cases) {
    await withServer(endpointServer(store, { authorize: () => answer }), async (origin) => {
      const response = await fetch(`${origin}/dsh-model-router/config`);
      assert.equal(response.status, status, `authorize returning ${answer}`);
      if (status === 401) assert.equal(await response.text(), "unauthorized");
      if (status === 403) assert.equal(await response.text(), "forbidden");
    });
  }
});

test("a throwing authorize hook answers 500 and logs to stderr", async () => {
  const store = new RouteStore();
  const original = process.stderr.write;
  let logged = "";
  process.stderr.write = (chunk) => {
    logged += String(chunk);
    return true;
  };
  try {
    await withServer(endpointServer(store, { authorize: () => { throw new Error("boom"); } }), async (origin) => {
      const response = await fetch(`${origin}/dsh-model-router/config`);
      assert.equal(response.status, 500);
      assert.notEqual(response.status, 403);
      assert.equal(await response.text(), "internal error");
    });
  } finally {
    process.stderr.write = original;
  }
  assert.match(logged, /authorize failed/);
  assert.match(logged, /\/dsh-model-router\/config/);
  assert.match(logged, /boom/);
});
