import test from "node:test";
import assert from "node:assert/strict";
import { RouteStore, SESSION_HASH_PATTERN } from "../lib/store.js";

const A = "aaaaaaaa";
const B = "bbbbbbbb";

test("snapshot seeds routes for every session it carries", () => {
  const store = new RouteStore();
  store.apply({
    type: "snapshot",
    requests: [
      { session: A, instName: "router-a/release", upstreamModel: "model-a", ts: 2000 },
      { session: B, instName: "router-b/express", upstreamModel: "model-b", ts: 1000 },
    ],
  });
  assert.deepEqual(store.get(A), { instName: "router-a/release", upstreamModel: "model-a", updatedAt: 2000 });
  assert.deepEqual(store.get(B), { instName: "router-b/express", upstreamModel: "model-b", updatedAt: 1000 });
  assert.equal(store.size, 2);
});

test("start then retry for the same session updates the stored route", () => {
  const store = new RouteStore();
  store.apply({ type: "start", session: A, instName: "router-a/release", upstreamModel: "model-a", ts: 1000 });
  assert.deepEqual(store.get(A), { instName: "router-a/release", upstreamModel: "model-a", updatedAt: 1000 });
  store.apply({ type: "retry", session: A, instName: "router-b/express", upstreamModel: "model-b" }, 5000);
  assert.deepEqual(store.get(A), { instName: "router-b/express", upstreamModel: "model-b", updatedAt: 5000 });
  assert.equal(store.size, 1);
});

test("different sessions stay independent", () => {
  const store = new RouteStore();
  store.apply({ type: "start", session: A, instName: "inst-a", upstreamModel: "model-a", ts: 1 });
  store.apply({ type: "start", session: B, instName: "inst-b", upstreamModel: "model-b", ts: 2 });
  store.apply({ type: "retry", session: B, instName: "inst-b2", upstreamModel: "model-b2" }, 3);
  assert.deepEqual(store.get(A), { instName: "inst-a", upstreamModel: "model-a", updatedAt: 1 });
  assert.deepEqual(store.get(B), { instName: "inst-b2", upstreamModel: "model-b2", updatedAt: 3 });
});

test("events without a session field are ignored", () => {
  const store = new RouteStore();
  assert.equal(store.apply({ type: "start", instName: "inst", upstreamModel: "m", ts: 1 }), false);
  assert.equal(store.apply({ type: "retry", instName: "inst", upstreamModel: "m" }), false);
  assert.equal(store.apply({ type: "snapshot", requests: [{ instName: "inst", ts: 1 }] }), false);
  assert.equal(store.size, 0);
});

test("events with an empty or malformed session are ignored", () => {
  const store = new RouteStore();
  for (const session of ["", "abcd", "ABCDABCD", "zzzzzzzz", "aaaaaaaaa", 42, null]) {
    assert.equal(store.apply({ type: "start", session, instName: "inst", ts: 1 }), false);
  }
  assert.equal(store.size, 0);
  assert.equal(SESSION_HASH_PATTERN.test("deadbeef"), true);
});

test("a session keeps its last route through unrelated events", () => {
  const store = new RouteStore();
  store.apply({ type: "start", session: A, instName: "inst-a", upstreamModel: "model-a", ts: 10 });
  for (const frame of [
    { type: "end", session: A, instName: "ignored" },
    { type: "chunk", session: A },
    { type: "stats", data: {} },
    { type: "start", session: B, instName: "inst-b", upstreamModel: "model-b", ts: 20 },
  ]) {
    store.apply(frame, 30);
  }
  assert.deepEqual(store.get(A), { instName: "inst-a", upstreamModel: "model-a", updatedAt: 10 });
  assert.deepEqual(store.get(B), { instName: "inst-b", upstreamModel: "model-b", updatedAt: 20 });
});

test("a snapshot never regresses a newer live route", () => {
  const store = new RouteStore();
  store.apply({ type: "start", session: A, instName: "live", upstreamModel: "live-model", ts: 2000 });
  store.apply({ type: "snapshot", requests: [{ session: A, instName: "old", upstreamModel: "old-model", ts: 1000 }] });
  assert.equal(store.get(A).instName, "live");
});

test("a snapshot picks the newest row for each session", () => {
  const store = new RouteStore();
  store.apply({
    type: "snapshot",
    requests: [
      { session: A, instName: "newest", upstreamModel: "m-new", ts: 3000 },
      { session: A, instName: "older", upstreamModel: "m-old", ts: 2000 },
      { session: A, instName: "oldest", upstreamModel: "m-oldest", ts: 1000 },
    ],
  });
  assert.equal(store.get(A).instName, "newest");
});

test("retry rows without an instance name are ignored", () => {
  const store = new RouteStore();
  store.apply({ type: "start", session: A, instName: "inst-a", upstreamModel: "m", ts: 1 });
  assert.equal(store.apply({ type: "retry", session: A, upstreamModel: "m2" }, 2), false);
  assert.equal(store.get(A).instName, "inst-a");
});

test("unknown sessions return null", () => {
  const store = new RouteStore();
  assert.equal(store.get("deadbeef"), null);
});