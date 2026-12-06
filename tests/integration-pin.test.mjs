import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { apply } from "../lib/index.js";
import { PIN_HEADER, sessionHash } from "../lib/pin-store.js";
import { SESSION_HEADER } from "../lib/config.js";
import { createFakeRouter, loadClientBundle } from "./helpers.mjs";

const USERNAME = "admin";
const PASSWORD = "s3cret-value";

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

test("a locked session sends the pin header until it returns to automatic", async () => {
  const router = createFakeRouter({
    username: USERNAME,
    password: PASSWORD,
    instances: ["alpha", "beta", "gamma"],
  });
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
    effect(run) {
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

  apply(ctx, { baseUrl, username: USERNAME, password: PASSWORD });

  const channel = http.createServer((req, res) => channelHandler(req, res));
  const channelPort = await listen(channel);
  const origin = `http://127.0.0.1:${channelPort}`;

  try {
    // 1. The host proxies the admin config with the configured credentials.
    const instancesResponse = await fetch(`${origin}/dsh-model-router/instances`);
    assert.equal(instancesResponse.status, 200);
    const instances = await instancesResponse.json();
    assert.deepEqual(instances, {
      ok: true,
      groups: [{ protocol: "anthropic", names: ["alpha", "beta", "gamma"] }],
    });
    assert.deepEqual(router.configRequests, [
      `Basic ${Buffer.from(`${USERNAME}:${PASSWORD}`, "utf8").toString("base64")}`,
    ]);

    // 2. The dropdown model is Automatic + the three configured instances.
    const bundle = loadClientBundle();
    const t = (key) => bundle.dictionaries.zh[key] ?? key;
    const choices = bundle.buildPinChoices(instances);
    const rows = bundle.pinMenuModel(choices, null, t, false, false);
    assert.deepEqual(
      rows.filter((row) => row.kind === "option").map((row) => row.label),
      ["自动", "alpha", "beta", "gamma"],
    );

    // 3. Lock beta through the same-origin channel.
    const sessionId = "session-pin-integration";
    const hash = sessionHash(sessionId);
    const lock = await fetch(`${origin}/dsh-model-router/pin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: hash, pin: "beta" }),
    });
    assert.equal(lock.status, 200);
    assert.deepEqual(await lock.json(), { ok: true, pin: "beta" });

    // 4. The waterfall stamps both headers, and the gateway sees them.
    const listener = listeners.get("llm-pi-ai/request-headers");
    const lockedHeaders = new Headers();
    listener(
      Object.freeze({ provider: "anthropic", baseURL: baseUrl, sessionId }),
      lockedHeaders,
      () => lockedHeaders,
    );
    assert.equal(lockedHeaders.get(SESSION_HEADER), sessionId);
    assert.equal(lockedHeaders.get(PIN_HEADER), "beta");
    await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: Object.fromEntries(lockedHeaders),
      body: "{}",
    });
    assert.deepEqual(router.requests.at(-1), { session: sessionId, pin: "beta" });

    // 5. Back to Automatic: the very next request carries no pin header.
    const clear = await fetch(`${origin}/dsh-model-router/pin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: hash, pin: null }),
    });
    assert.deepEqual(await clear.json(), { ok: true, pin: null });

    const autoHeaders = new Headers();
    listener(
      Object.freeze({ provider: "anthropic", baseURL: baseUrl, sessionId }),
      autoHeaders,
      () => autoHeaders,
    );
    assert.equal(autoHeaders.get(SESSION_HEADER), sessionId);
    assert.equal(autoHeaders.has(PIN_HEADER), false);
    await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: Object.fromEntries(autoHeaders),
      body: "{}",
    });
    assert.deepEqual(router.requests.at(-1), { session: sessionId, pin: null });

    // 6. Another session is not affected by that lock.
    const otherHeaders = new Headers();
    listener(
      Object.freeze({ provider: "anthropic", baseURL: baseUrl, sessionId: "session-other" }),
      otherHeaders,
      () => otherHeaders,
    );
    assert.equal(otherHeaders.has(PIN_HEADER), false);

    // 7. Credentials never reached the browser channel.
    assert.equal(JSON.stringify(instances).includes(USERNAME), false);
    assert.equal(JSON.stringify(instances).includes(PASSWORD), false);
    assert.equal(logs.join("\n").includes(PASSWORD), false);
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