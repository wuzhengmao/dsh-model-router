import test from "node:test";
import assert from "node:assert/strict";
import { createAuthorize } from "../lib/index.js";

/** Swap the host stderr writer so the fallback warning can be asserted. */
function captureStderr() {
  const original = process.stderr.write;
  const lines = [];
  process.stderr.write = (chunk) => {
    lines.push(String(chunk));
    return true;
  };
  return {
    lines,
    restore() {
      process.stderr.write = original;
    },
  };
}

test("0.3.x shape: isTrustedRequest admits trusted requests and refuses others with 403", () => {
  const seen = [];
  const connection = {
    isTrustedRequest(request) {
      seen.push(request);
      return request === "trusted";
    },
  };
  const authorize = createAuthorize(connection);
  assert.equal(authorize("trusted"), undefined);
  assert.equal(authorize("untrusted"), 403);
  assert.deepEqual(seen, ["trusted", "untrusted"]);
});

test("isTrustedRequest wins over a stale requestRejection on the same service", () => {
  const connection = {
    isTrustedRequest: () => true,
    requestRejection: () => {
      throw new Error("requestRejection must not be used when isTrustedRequest exists");
    },
  };
  assert.equal(createAuthorize(connection)("request"), undefined);
});

test("0.2.x shape: requestRejection's result passes through unchanged", () => {
  const answers = new Map([["ok", undefined], ["denied", 403], ["anonymous", 401]]);
  const seen = [];
  const connection = {
    requestRejection(request) {
      seen.push(request);
      return answers.get(request);
    },
  };
  const authorize = createAuthorize(connection);
  assert.equal(authorize("ok"), undefined);
  assert.equal(authorize("denied"), 403);
  assert.equal(authorize("anonymous"), 401);
  assert.deepEqual(seen, ["ok", "denied", "anonymous"]);
});

test("neither fence exists: every request is refused with 403 and stderr says why", () => {
  const stderr = captureStderr();
  try {
    const authorize = createAuthorize({});
    assert.equal(authorize("request"), 403);
    assert.equal(stderr.lines.length, 1);
    assert.match(stderr.lines[0], /isTrustedRequest/);
    assert.match(stderr.lines[0], /requestRejection/);
  } finally {
    stderr.restore();
  }
});

test("a missing connection service is refused, never admitted", () => {
  const stderr = captureStderr();
  try {
    assert.equal(createAuthorize(undefined)("request"), 403);
    assert.equal(createAuthorize(null)("request"), 403);
  } finally {
    stderr.restore();
  }
});