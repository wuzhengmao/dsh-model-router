import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_BASE_URL,
  DEFAULT_ORDER,
  DEFAULT_RECONNECT_MAX_MS,
  DEFAULT_RECONNECT_MIN_MS,
} from "../lib/config.js";
import { createConfigSchema } from "../lib/schema.js";

/** Minimal stand-in for the schemastery DSL: records what the plugin declares. */
function stubSchema(kind) {
  return {
    kind,
    meta: {},
    default(value) { this.meta.default = value; return this; },
    role(value) { this.meta.role = value; return this; },
    volatile() { this.meta.volatile = true; return this; },
    min(value) { this.meta.min = value; return this; },
  };
}

const Schema = {
  boolean: () => stubSchema("boolean"),
  string: () => stubSchema("string"),
  number: () => stubSchema("number"),
  natural: () => stubSchema("natural"),
  object: (dict) => ({ kind: "object", dict }),
};

test("the config schema exposes every tunable field with its default", () => {
  const schema = createConfigSchema(Schema);
  assert.equal(schema.kind, "object");
  assert.deepEqual(Object.keys(schema.dict), [
    "enabled",
    "baseUrl",
    "username",
    "password",
    "order",
    "reconnectMinMs",
    "reconnectMaxMs",
  ]);
  assert.equal(schema.dict.enabled.meta.default, true);
  assert.equal(schema.dict.baseUrl.meta.default, DEFAULT_BASE_URL);
  assert.equal(schema.dict.username.meta.default, "");
  assert.equal(schema.dict.password.meta.default, "");
  assert.equal(schema.dict.order.meta.default, DEFAULT_ORDER);
  assert.equal(schema.dict.reconnectMinMs.meta.default, DEFAULT_RECONNECT_MIN_MS);
  assert.equal(schema.dict.reconnectMaxMs.meta.default, DEFAULT_RECONNECT_MAX_MS);
});

test("every config field is volatile so an edit applies without a remount", () => {
  const schema = createConfigSchema(Schema);
  for (const [name, field] of Object.entries(schema.dict)) {
    assert.equal(field.meta.volatile, true, `${name} must be volatile`);
  }
});

test("the password is a secret role while the username stays plain", () => {
  const schema = createConfigSchema(Schema);
  assert.equal(schema.dict.password.meta.role, "secret");
  assert.equal(schema.dict.username.meta.role, undefined);
});

test("a missing schemastery peer leaves Config absent instead of throwing", () => {
  assert.equal(createConfigSchema(undefined), undefined);
  assert.equal(createConfigSchema(null), undefined);
  assert.equal(createConfigSchema({}), undefined);
});