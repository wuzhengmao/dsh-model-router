import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { loadClientBundle } from "./helpers.mjs";

function expectedHash(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex").slice(0, 8);
}

function flattenText(node) {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (node === null || node === undefined || typeof node !== "object") return "";
  const children = Array.isArray(node.children) ? node.children : [];
  return children.map(flattenText).join("");
}

function findById(node, id) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findById(child, id);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (node === null || node === undefined || typeof node !== "object") return undefined;
  if (node.props?.id === id) return node;
  const children = Array.isArray(node.children) ? node.children : [];
  for (const child of children) {
    const found = findById(child, id);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Minimal configForms service: one ready namespace with a secret sidecar. */
function fakeForms({
  namespaces = ["dsh-model-router"],
  value = {
    enabled: true,
    baseUrl: "http://127.0.0.1:18080",
    username: "operator",
    order: 25,
    reconnectMinMs: 1000,
    reconnectMaxMs: 30000,
  },
  secrets = [{ path: ["password"], set: true }],
  status = "ready",
  writable = true,
} = {}) {
  const views = namespaces.map((ns) => ({ ns, value, schema: {}, secrets, revision: 1 }));
  const describe = {
    getSnapshot: () => ({ status: "ready", view: { writable, namespaces: views }, error: null }),
    subscribe: () => () => {},
    ensure: async () => {},
    acceptView: () => {},
  };
  const writes = [];
  const form = {
    getSnapshot: () => ({ status, value, base: undefined, user: undefined, revision: 1, writable }),
    subscribe: () => () => {},
    set: async (field, next) => {
      writes.push(["set", field, next]);
      return true;
    },
    unset: async (field) => {
      writes.push(["unset", field]);
      return true;
    },
    mutate: async () => true,
  };
  const forms = {
    get: () => form,
    describe: () => describe,
  };
  return { forms, form, describe, writes };
}

test("client hash matches the gateway's sha256-first-4-bytes algorithm", () => {
  const { sessionHash } = loadClientBundle();
  const vectors = [
    "",
    "a",
    "abc",
    "session-b00bdaa1-a7fe-478b-98e1-d3f746d1abb6",
    "session-00000000-0000-0000-0000-000000000000",
    "中文会话🚀",
    "x".repeat(1000),
  ];
  for (const vector of vectors) {
    assert.equal(sessionHash(vector), expectedHash(vector), `vector ${JSON.stringify(vector)}`);
    assert.match(sessionHash(vector), /^[0-9a-f]{8}$/);
  }
});

test("client hash accepts non-string ids through String()", () => {
  const { sessionHash } = loadClientBundle();
  assert.equal(sessionHash(12345), expectedHash("12345"));
});

test("client registers into conversation.input.right with the host order", async () => {
  const bundle = loadClientBundle();
  const injected = [];
  const registered = [];
  const ctx = {
    slots: {
      inject(key, callback) {
        injected.push({ key, callback });
      },
      register(options, component) {
        registered.push({ options, component });
        return () => {};
      },
    },
  };
  const originalFetch = globalThis.fetch;
  let seenInit;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "/dsh-model-router/config");
    seenInit = init;
    return { ok: true, json: async () => ({ ok: true, enabled: true, order: 42 }) };
  };
  try {
    await bundle.apply(ctx);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(injected.length, 1);
  assert.equal(injected[0].key, "conversation.input.right");
  injected[0].callback();
  assert.equal(registered.length, 1);
  assert.equal(registered[0].options.name, "conversation.input.right");
  assert.equal(registered[0].options.id, "dsh-model-router");
  assert.equal(registered[0].options.order, 42);
  assert.equal(registered[0].component, bundle.RouterRouteLine);
  assert.ok(seenInit.signal instanceof AbortSignal);
});

test("client does not register when the host says disabled", async () => {
  const bundle = loadClientBundle();
  let injected = 0;
  const ctx = {
    slots: {
      inject() {
        injected += 1;
      },
      register() {
        throw new Error("register must not run");
      },
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, enabled: false, order: 1 }) });
  try {
    await bundle.apply(ctx);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(injected, 0);
});

test("client stays silent when the host channel is unreachable", async () => {
  const bundle = loadClientBundle();
  let injected = 0;
  const ctx = {
    slots: {
      inject() {
        injected += 1;
      },
      register() {
        throw new Error("register must not run");
      },
    },
  };
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const originalError = console.error;
  const noise = [];
  console.warn = (...args) => noise.push(args);
  console.error = (...args) => noise.push(args);
  globalThis.fetch = async () => {
    throw new Error("ECONNREFUSED");
  };
  try {
    await bundle.apply(ctx);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    console.error = originalError;
  }
  assert.equal(injected, 0);
  assert.deepEqual(noise, []);
});

test("client falls back to the default order when the host omits it", async () => {
  const bundle = loadClientBundle();
  const registered = [];
  const ctx = {
    slots: {
      inject(_key, callback) {
        callback();
      },
      register(options) {
        registered.push(options);
        return () => {};
      },
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, enabled: true }) });
  try {
    await bundle.apply(ctx);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(registered.length, 1);
  assert.equal(registered[0].order, 25);
});

test("client renders the neutral placeholder before any route is known", () => {
  const bundle = loadClientBundle();
  const element = bundle.RouterRouteLine({ sessionId: "session-b00bdaa1-a7fe-478b-98e1-d3f746d1abb6" });
  assert.deepEqual(element.children, ["—"]);
  assert.equal(element.props.title, "—");
});

test("client renders instance and upstream model, or the instance alone", () => {
  const full = loadClientBundle({ route: { instName: "router-a/release", upstreamModel: "model-a" } });
  assert.deepEqual(
    full.RouterRouteLine({ sessionId: "session-x" }).children,
    ["router-a/release → model-a"],
  );
  const bare = loadClientBundle({ route: { instName: "router-a/release", upstreamModel: "" } });
  assert.deepEqual(bare.RouterRouteLine({ sessionId: "session-x" }).children, ["router-a/release"]);
});

test("client registers the configuration page under plugins.bundle.config", async () => {
  const bundle = loadClientBundle();
  const { forms, form } = fakeForms();
  const injected = [];
  const registered = [];
  const ctx = {
    slots: {
      inject(key, callback) {
        injected.push({ key, callback });
      },
      register(options, component) {
        registered.push({ options, component });
        return () => {};
      },
    },
    inject(deps, callback) {
      if (deps.includes("configForms")) callback({ configForms: forms });
    },
    get(name) {
      if (name !== "locale") return undefined;
      return { getSnapshot: () => ({ active: "zh" }) };
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, enabled: true, order: 25 }) });
  try {
    await bundle.apply(ctx);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const configSeat = injected.find((entry) => entry.key === "plugins.bundle.config");
  assert.ok(configSeat, "the config seat must be requested");
  configSeat.callback();
  const registration = registered.find((entry) => entry.options.name === "plugins.bundle.config");
  assert.ok(registration, "the config page must be registered");
  assert.equal(registration.options.key, "dsh-model-router");
  assert.equal(registration.options.locale, "dsh-model-router");
  assert.equal(registration.component, bundle.ConfigPage);

  const props = registration.options.inject();
  assert.equal(props.form, form);
  assert.equal(props.forms, forms);
  assert.equal(props.entryId, "dsh-model-router");
  assert.equal(typeof props.t, "function");
  assert.equal(props.t("field.password"), "管理面密码");
});

test("resolveEntryId prefers the exact row id, then any model-router namespace", () => {
  const { resolveEntryId } = loadClientBundle();
  assert.equal(resolveEntryId(["other", "dsh-model-router"], "dsh-model-router"), "dsh-model-router");
  assert.equal(resolveEntryId(["other", "dsh-model-router-2"], "dsh-model-router"), "dsh-model-router-2");
  assert.equal(resolveEntryId([], "dsh-model-router"), "dsh-model-router");
  assert.equal(resolveEntryId(undefined, "dsh-model-router"), "dsh-model-router");
});

test("secretConfigured reads only the existence marker from the describe view", () => {
  const { secretConfigured } = loadClientBundle();
  assert.equal(secretConfigured({ secrets: [{ path: ["password"], set: true }] }, "password"), true);
  assert.equal(secretConfigured({ secrets: [{ path: ["password"], set: false }] }, "password"), false);
  assert.equal(secretConfigured({ secrets: [] }, "password"), false);
  assert.equal(secretConfigured(undefined, "password"), undefined);
  assert.equal(secretConfigured({ secrets: [{ path: ["nested", "key"], set: true }] }, "password"), false);
});

test("the configuration page renders the password as set without echoing a value", () => {
  const bundle = loadClientBundle();
  const { forms, form } = fakeForms({
    value: {
      enabled: true,
      baseUrl: "http://127.0.0.1:18080",
      username: "operator",
      password: "planted-value",
      order: 25,
      reconnectMinMs: 1000,
      reconnectMaxMs: 30000,
    },
  });
  const tree = bundle.ConfigPage({
    forms,
    form,
    entryId: "dsh-model-router",
    t: (key) => bundle.dictionaries.zh[key] ?? key,
  });
  const text = flattenText(tree);
  assert.match(text, /管理面密码/);
  assert.match(text, /已设置/);
  assert.equal(text.includes("planted-value"), false);
  const input = findById(tree, "dsh-model-router-password");
  assert.ok(input, "the password input must render");
  assert.equal(input.props.type, "password");
  assert.equal(input.props.value, "");
});

test("the configuration page reports an unset password and a missing form", () => {
  const bundle = loadClientBundle();
  const unset = fakeForms({ secrets: [{ path: ["password"], set: false }] });
  const text = flattenText(bundle.ConfigPage({
    forms: unset.forms,
    form: unset.form,
    entryId: "dsh-model-router",
    t: (key) => bundle.dictionaries.zh[key] ?? key,
  }));
  assert.match(text, /未设置/);

  const loading = fakeForms({ status: "loading", namespaces: [] });
  const loadingText = flattenText(bundle.ConfigPage({
    forms: loading.forms,
    form: loading.form,
    entryId: "dsh-model-router",
    t: (key) => bundle.dictionaries.zh[key] ?? key,
  }));
  assert.match(loadingText, /配置加载中/);
});

test("shipped locale files carry exactly the bundle dictionaries", () => {
  const bundle = loadClientBundle();
  for (const lang of ["zh", "en"]) {
    const shipped = JSON.parse(fs.readFileSync(new URL(`../locale/${lang}.json`, import.meta.url), "utf8"));
    assert.deepEqual(shipped, bundle.dictionaries[lang], `${lang} dictionary parity`);
  }
});