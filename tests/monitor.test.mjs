import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig } from "../lib/config.js";
import { RouterMonitor } from "../lib/monitor.js";
import { RouteStore } from "../lib/store.js";

delete process.env.DSH_ROUTER_ROUTE_USERNAME;
delete process.env.DSH_ROUTER_ROUTE_PASSWORD;

class FakeWebSocket {
  static instances = [];

  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.listeners = new Map();
    this.closed = false;
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  emit(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  close() {
    this.closed = true;
  }
}

function makeConfig(overrides = {}) {
  return normalizeConfig({
    enabled: true,
    baseUrl: "http://127.0.0.1:18080/anthropic",
    username: "u",
    password: "p",
    reconnectMinMs: 10,
    reconnectMaxMs: 20,
    ...overrides,
  });
}

function makeMonitor(overrides = {}) {
  const store = new RouteStore();
  const monitor = new RouterMonitor({
    config: makeConfig(overrides),
    store,
    logger: { debug() {}, warn() {}, info() {}, error() {} },
    WebSocketImpl: FakeWebSocket,
  });
  return { store, monitor };
}

test("monitor connects to /api/ws with Basic credentials in a header, not the URL", () => {
  FakeWebSocket.instances = [];
  const { monitor } = makeMonitor();
  monitor.start();
  assert.equal(FakeWebSocket.instances.length, 1);
  const socket = FakeWebSocket.instances[0];
  assert.equal(socket.url, "ws://127.0.0.1:18080/api/ws");
  assert.equal(socket.url.includes("u:p"), false);
  assert.equal(socket.options.headers.authorization, `Basic ${Buffer.from("u:p").toString("base64")}`);
  monitor.stop();
});

test("monitor folds a start then retry for the same session into one updated route", () => {
  FakeWebSocket.instances = [];
  const { store, monitor } = makeMonitor();
  monitor.start();
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  assert.equal(monitor.connected, true);
  socket.emit("message", {
    data: JSON.stringify({
      type: "start", id: "r1", session: "aaaaaaaa", instName: "router-a/release",
      upstreamModel: "model-a", ts: 1000,
    }),
  });
  assert.deepEqual(store.get("aaaaaaaa"), {
    instName: "router-a/release", upstreamModel: "model-a", updatedAt: 1000,
  });
  socket.emit("message", {
    data: JSON.stringify({
      type: "retry", id: "r1", session: "aaaaaaaa", instName: "router-b/express",
      upstreamModel: "model-b", reason: "error",
    }),
  });
  assert.equal(store.get("aaaaaaaa").instName, "router-b/express");
  assert.equal(store.get("aaaaaaaa").upstreamModel, "model-b");
  monitor.stop();
});

test("monitor keeps sessions independent and ignores frames without a session", () => {
  FakeWebSocket.instances = [];
  const { store, monitor } = makeMonitor();
  monitor.start();
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  socket.emit("message", {
    data: JSON.stringify({ type: "start", session: "aaaaaaaa", instName: "a", upstreamModel: "ma", ts: 1 }),
  });
  socket.emit("message", {
    data: JSON.stringify({ type: "start", instName: "no-session", upstreamModel: "m", ts: 2 }),
  });
  socket.emit("message", {
    data: JSON.stringify({ type: "retry", session: "bbbbbbbb", instName: "b", upstreamModel: "mb" }),
  });
  socket.emit("message", {
    data: JSON.stringify({ type: "end", session: "aaaaaaaa", instName: "ignored", status: 200 }),
  });
  assert.deepEqual(store.get("aaaaaaaa"), { instName: "a", upstreamModel: "ma", updatedAt: 1 });
  assert.equal(store.get("bbbbbbbb").instName, "b");
  assert.equal(store.size, 2);
  monitor.stop();
});

test("monitor seeds from the snapshot frame", () => {
  FakeWebSocket.instances = [];
  const { store, monitor } = makeMonitor();
  monitor.start();
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  socket.emit("message", {
    data: JSON.stringify({
      type: "snapshot",
      requests: [
        { session: "aaaaaaaa", instName: "router-a/release", upstreamModel: "model-a", ts: 10 },
        { session: "bbbbbbbb", instName: "router-c/batch", upstreamModel: "model-c", ts: 9 },
      ],
      stats: {},
    }),
  });
  assert.equal(store.get("aaaaaaaa").instName, "router-a/release");
  assert.equal(store.get("bbbbbbbb").upstreamModel, "model-c");
  monitor.stop();
});

test("monitor ignores malformed and non-JSON frames without throwing", () => {
  FakeWebSocket.instances = [];
  const { store, monitor } = makeMonitor();
  monitor.start();
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  for (const data of ["{not json", "null", "[]", JSON.stringify({ type: 42 }), undefined]) {
    socket.emit("message", { data });
  }
  assert.equal(store.size, 0);
  monitor.stop();
});

test("monitor reconnects after the socket closes", async () => {
  FakeWebSocket.instances = [];
  const { monitor } = makeMonitor();
  monitor.start();
  assert.equal(FakeWebSocket.instances.length, 1);
  FakeWebSocket.instances[0].emit("close");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(FakeWebSocket.instances.length, 2);
  assert.equal(FakeWebSocket.instances[1].url, "ws://127.0.0.1:18080/api/ws");
  monitor.stop();
});

test("stop() prevents reconnection", async () => {
  FakeWebSocket.instances = [];
  const { monitor } = makeMonitor();
  monitor.start();
  const socket = FakeWebSocket.instances[0];
  monitor.stop();
  assert.equal(socket.closed, true);
  socket.emit("close");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(FakeWebSocket.instances.length, 1);
});

test("monitor does not connect without credentials", () => {
  FakeWebSocket.instances = [];
  const { monitor } = makeMonitor({ username: "", password: "" });
  monitor.start();
  assert.equal(FakeWebSocket.instances.length, 0);
});

test("monitor does not connect when disabled", () => {
  FakeWebSocket.instances = [];
  const { monitor } = makeMonitor({ enabled: false });
  monitor.start();
  assert.equal(FakeWebSocket.instances.length, 0);
});

test("monitor reports an invalid baseUrl once and stays idle", () => {
  FakeWebSocket.instances = [];
  const warnings = [];
  const store = new RouteStore();
  const monitor = new RouterMonitor({
    config: normalizeConfig({ enabled: true, baseUrl: "ftp://example", username: "u", password: "p" }),
    store,
    logger: { debug() {}, warn(message) { warnings.push(message); }, info() {}, error() {} },
    WebSocketImpl: FakeWebSocket,
  });
  monitor.start();
  assert.equal(FakeWebSocket.instances.length, 0);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /baseUrl/);
});