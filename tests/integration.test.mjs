import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { apply } from "../lib/index.js";
import { SESSION_HEADER } from "../lib/config.js";
import { createFakeRouter, gatewaySessionHash, loadClientBundle } from "./helpers.mjs";

const USERNAME = "admin";
const PASSWORD = "s3cret-value";

async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return predicate();
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

test("session id travels from the waterfall to the endpoint, keyed by the client's own hash", async () => {
  const router = createFakeRouter({ username: USERNAME, password: PASSWORD });
  const routerPort = await router.listen();
  const baseUrl = `http://127.0.0.1:${routerPort}/anthropic`;

  const listeners = new Map();
  const disposers = [];
  const logs = [];
  let channelHandler;
  const ctx = {
    logger: {
      debug: (message) => logs.push(String(message)),
      info: (message) => logs.push(String(message)),
      warn: (message) => logs.push(String(message)),
      error: (message) => logs.push(String(message)),
    },
    on(name, listener) {
      listeners.set(name, listener);
      return () => {};
    },
    effect(run, label) {
      disposers.push(run());
      return () => {};
    },
    inject(_deps, callback) {
      callback({
        effect: (run) => run(),
        webServer: {
          register: (route) => {
            channelHandler = route.handler;
            return () => {};
          },
        },
        connection: { requestRejection: () => undefined },
      });
    },
  };

  apply(ctx, { baseUrl, username: USERNAME, password: PASSWORD, order: 33 });

  const channel = http.createServer((req, res) => channelHandler(req, res));
  const channelPort = await listen(channel);
  const origin = `http://127.0.0.1:${channelPort}`;

  try {
    // 1. The waterfall listener stamps the exact header on router-bound calls.
    const listener = listeners.get("llm-pi-ai/request-headers");
    const sessionId = "session-integration-1";
    const headers = new Headers();
    const returned = listener(
      Object.freeze({ provider: "anthropic", model: "test-model", baseURL: baseUrl, sessionId }),
      headers,
      () => headers,
    );
    assert.equal(returned, headers, "the listener must pass the chain value through");
    assert.equal(headers.get(SESSION_HEADER), sessionId);

    // 2. Those prepared headers reach the gateway unchanged.
    await fetch(`${baseUrl}/v1/messages`, { method: "POST", headers: Object.fromEntries(headers), body: "{}" });
    assert.equal(router.requests.length, 1);
    assert.equal(router.requests[0].session, sessionId);

    // 3. The monitor connected with Basic credentials in the handshake headers.
    assert.equal(await waitFor(() => router.sockets >= 1), true, "the event socket must connect");

    // 4. Snapshot, start and retry for this session, plus frames that must be ignored.
    const hash = gatewaySessionHash(sessionId);
    router.send({
      type: "snapshot",
      requests: [{ id: "old", session: hash, instName: "router-old/stale", upstreamModel: "stale-model", ts: 100 }],
      stats: {},
    });
    router.send({
      type: "start", id: "r1", session: hash, instName: "router-a/release",
      upstreamModel: "model-a", ts: 200, userAgent: "deepseek-harness/0.2.2",
    });
    router.send({
      type: "retry", id: "r1", session: hash, instName: "router-b/express",
      upstreamModel: "model-b", reason: "upstream_status",
    });
    const otherSessionId = "session-integration-2";
    const otherHash = gatewaySessionHash(otherSessionId);
    router.send({
      type: "start", id: "r2", session: otherHash, instName: "router-c/batch",
      upstreamModel: "model-c", ts: 210,
    });
    // A frame from a gateway without the session field: must be ignored entirely.
    router.send({
      type: "start", id: "r3", instName: "router-legacy/old", upstreamModel: "legacy-model", ts: 220,
    });

    const { sessionHash } = loadClientBundle();
    assert.equal(sessionHash(sessionId), hash, "the client hash must equal the gateway hash");

    const routeResponse = await fetch(`${origin}/dsh-model-router/route`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: sessionHash(sessionId) }),
    });
    assert.equal(routeResponse.status, 200);
    const first = await routeResponse.json();
    assert.equal(first.ok, true);
    assert.equal(first.enabled, true);
    assert.equal(first.order, 33);
    assert.equal(first.route.instName, "router-b/express", "retry must supersede the start");
    assert.equal(first.route.upstreamModel, "model-b");
    assert.equal(typeof first.route.updatedAt, "number");
    const serialized = JSON.stringify(first);
    assert.equal(serialized.includes(PASSWORD), false);
    assert.equal(serialized.includes(USERNAME), false);
    assert.equal(serialized.includes(String(routerPort)), false);

    // The other session keeps its own route; an unknown hash gets nothing.
    const other = await (await fetch(`${origin}/dsh-model-router/route?session=${sessionHash(otherSessionId)}`)).json();
    assert.equal(other.route.instName, "router-c/batch");
    const unknown = await (await fetch(`${origin}/dsh-model-router/route?session=${"0".repeat(8)}`)).json();
    assert.equal(unknown.route, null);

    // 5. No new request for this session means the last value is retained, even
    //    though other sessions keep producing frames.
    await new Promise((resolve) => setTimeout(resolve, 150));
    router.send({
      type: "start", id: "r4", session: gatewaySessionHash("session-integration-3"),
      instName: "router-d/long", upstreamModel: "model-d", ts: 260,
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    const retained = await (await fetch(`${origin}/dsh-model-router/route?session=${hash}`)).json();
    assert.deepEqual(retained.route, first.route);

    // 6. The rendered line uses the retained route.
    const rendered = loadClientBundle({ route: retained.route });
    assert.deepEqual(
      rendered.RouterRouteLine({ sessionId }).children,
      ["router-b/express → model-b"],
    );

    // 7. The config channel carries only enabled/order.
    const config = await (await fetch(`${origin}/dsh-model-router/config`)).json();
    assert.deepEqual(config, { ok: true, enabled: true, order: 33 });

    // 8. Nothing logged may carry a credential.
    assert.equal(logs.join("\n").includes(PASSWORD), false);
    assert.equal(logs.join("\n").includes(Buffer.from(`${USERNAME}:${PASSWORD}`).toString("base64")), false);
  } finally {
    for (const dispose of disposers) {
      try {
        await dispose?.();
      } catch {}
    }
    await new Promise((resolve) => channel.close(resolve));
    await router.close();
  }
});