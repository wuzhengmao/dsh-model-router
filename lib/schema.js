/**
 * Host configuration schema.
 *
 * Every field is volatile so a configuration-page edit lands on the next read
 * without remounting the plugin. The schema DSL ships as a profile-level peer
 * (`@deepseek-ai/schemastery`); when it cannot be resolved the row still runs
 * on its static patch config.
 */

import {
  DEFAULT_BASE_URL,
  DEFAULT_ORDER,
  DEFAULT_RECONNECT_MAX_MS,
  DEFAULT_RECONNECT_MIN_MS,
} from "./config.js";

export function createConfigSchema(Schema) {
  if (Schema === undefined || Schema === null || typeof Schema.object !== "function") {
    return undefined;
  }
  return Schema.object({
    enabled: Schema.boolean().default(true).volatile(),
    baseUrl: Schema.string().default(DEFAULT_BASE_URL).volatile(),
    username: Schema.string().default("").volatile(),
    password: Schema.string().role("secret").default("").volatile(),
    order: Schema.number().default(DEFAULT_ORDER).volatile(),
    reconnectMinMs: Schema.natural().min(1).default(DEFAULT_RECONNECT_MIN_MS).volatile(),
    reconnectMaxMs: Schema.natural().min(1).default(DEFAULT_RECONNECT_MAX_MS).volatile(),
  });
}

/** Resolve the peer without turning a missing copy into a load failure. */
export async function loadConfigSchema() {
  try {
    const module = await import("@deepseek-ai/schemastery");
    return createConfigSchema(module?.default ?? module);
  } catch {
    return undefined;
  }
}