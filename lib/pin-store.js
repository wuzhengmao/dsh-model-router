/**
 * Per-session route locks, keyed by the gateway's 8-hex session short hash.
 *
 * A pin is deliberately memory-only: the product contract is that locks live
 * for the life of the host process and disappear when it restarts. There is no
 * file, no configuration field, and no persistence layer behind this map.
 */

import { createHash } from "node:crypto";
import { SESSION_HASH_PATTERN } from "./store.js";
import { sessionHeaderFor } from "./config.js";

export const PIN_HEADER = "x-model-router-pin";
export const MAX_PIN_LENGTH = 200;

/** `hex(sha256(sessionId)[0..4])`, the gateway's session short hash. */
export function sessionHash(sessionId) {
  return createHash("sha256").update(String(sessionId), "utf8").digest("hex").slice(0, 8);
}

function validSession(value) {
  return typeof value === "string" && SESSION_HASH_PATTERN.test(value) ? value : undefined;
}

/**
 * Normalize one pin value: a trimmed instance name, null for "automatic", or
 * undefined when the value cannot be a pin.
 */
export function normalizePin(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (trimmed.length > MAX_PIN_LENGTH) return undefined;
  return trimmed;
}

export class PinStore {
  constructor() {
    this.pins = new Map();
  }

  get size() {
    return this.pins.size;
  }

  /** The pinned instance name for one short hash, or null for automatic. */
  get(sessionHash) {
    const session = validSession(sessionHash);
    if (session === undefined) return null;
    return this.pins.get(session) ?? null;
  }

  /**
   * Store or clear one session's pin. Returns true when the input was valid
   * (a no-op still counts), false for a malformed hash or pin value.
   */
  set(sessionHash, pin) {
    const session = validSession(sessionHash);
    if (session === undefined) return false;
    const normalized = normalizePin(pin);
    if (normalized === undefined) return false;
    if (normalized === null) this.pins.delete(session);
    else this.pins.set(session, normalized);
    return true;
  }

  clear(sessionHash) {
    const session = validSession(sessionHash);
    if (session === undefined) return false;
    this.pins.delete(session);
    return true;
  }
}

/**
 * The instance name to pin on one prepared call, or undefined when the call
 * does not belong to the router, carries no session, or has no pin.
 */
export function pinHeaderFor(request, config, pins) {
  const sessionId = sessionHeaderFor(request, config);
  if (sessionId === undefined) return undefined;
  const pin = pins.get(sessionHash(sessionId));
  return pin === null ? undefined : pin;
}