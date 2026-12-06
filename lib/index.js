/**
 * DSH host half.
 *
 * One job is the session-id request header: the `llm-pi-ai/request-headers`
 * waterfall is the official seam, and only calls whose resolved endpoint is
 * the configured model router receive it. The other job is the admin event
 * feed: `/api/ws` start/retry/snapshot frames are folded into a per-session
 * route map that the client half reads over a same-origin HTTP channel.
 *
 * Every config field is volatile, so the reads below go through
 * `readConfigSource`: the same code serves a static patch config and a live
 * configuration-form reference.
 */

import {
  CHANNEL,
  SESSION_HEADER,
  monitorConfigChanged,
  normalizeConfig,
  readConfigSource,
  sessionHeaderFor,
} from "./config.js";
import { loadConfigSchema } from "./schema.js";
import { createEndpoint } from "./endpoint.js";
import { RouterMonitor } from "./monitor.js";
import { PIN_HEADER, PinStore, sessionHash } from "./pin-store.js";
import { RouteStore } from "./store.js";

export const name = "dsh-model-router";

/** The configuration form is the schema's only consumer; absent peer = no form. */
export const Config = await loadConfigSchema();

export function apply(ctx, rawConfig) {
  const read = () => normalizeConfig(readConfigSource(rawConfig));
  const store = new RouteStore();
  const pins = new PinStore();
  let monitor;

  const startMonitor = () => {
    const config = read();
    monitor?.stop();
    monitor = new RouterMonitor({ config, store, logger: ctx.logger });
    monitor.start();
  };

  ctx.effect(() => {
    startMonitor();
    return () => monitor?.stop();
  }, "dsh-model-router: model-router event stream");

  // A configuration-page edit updates the volatile references in place. The
  // header path picks that up on its own; the event socket needs a restart
  // when its address, credentials, or backoff bounds changed.
  let watched = read();
  ctx.on("loader/volatile-update", () => {
    const next = read();
    if (!monitorConfigChanged(watched, next)) return;
    watched = next;
    startMonitor();
  });

  // Always continue the waterfall: a failure in this plugin must not veto
  // header preparation for the request.
  ctx.on("llm-pi-ai/request-headers", (request, headers, next) => {
    try {
      const sessionId = sessionHeaderFor(request, read());
      if (sessionId !== undefined) {
        headers.set(SESSION_HEADER, sessionId);
        const pin = pins.get(sessionHash(sessionId));
        if (pin !== null) headers.set(PIN_HEADER, pin);
      }
    } catch {
      // The pi-ai adapter reports header failures with a safe diagnostic.
    }
    return next();
  });

  // The Admin event store is only meaningful when both the web server and the
  // connection trust fence are available. Header injection above does not
  // depend on either.
  ctx.inject(["connection", "webServer"], (scope) => {
    const handler = createEndpoint({
      config: read,
      store,
      pins,
      authorize: (request) => scope.connection.requestRejection(request),
    });
    scope.effect(
      () => scope.webServer.register({ kind: "prefix", path: CHANNEL, handler }),
      "dsh-model-router: HTTP channel",
    );
  });
}