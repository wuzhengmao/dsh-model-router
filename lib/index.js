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

/**
 * Build the endpoint's authorize hook from the connection service's fence.
 *
 * DSH 的两代 connection 服务形状不同：0.2.1 / 0.2.2 提供
 * `requestRejection(request)`（内部先做可信性检查，返回 401 / 403 / undefined），
 * 0.2.3 起改为 `isTrustedRequest(request): boolean`。这里按方法是否存在做能力探测，
 * 只在创建 endpoint 时探测一次，绝不按版本号判断。
 *
 * 返回的钩子保持 endpoint 的契约：数字表示用该 HTTP 状态拒绝，undefined 表示放行。
 */
export function createAuthorize(connection) {
  const service = connection !== null && typeof connection === "object" ? connection : {};
  if (typeof service.isTrustedRequest === "function") {
    // 契约是布尔值；严格比较让将来异步或异形的返回值保守拒绝。
    return (request) => (service.isTrustedRequest(request) === true ? undefined : 403);
  }
  if (typeof service.requestRejection === "function") {
    return (request) => service.requestRejection(request);
  }
  // 两个围栏都不存在：一律拒绝，并在 stderr 留下原因。旧实现在这里直接调用
  // 会抛 TypeError，被 endpoint 吞成 403，看起来像“加载正常”的静默失效。
  process.stderr.write(
    "dsh-model-router: connection exposes neither isTrustedRequest nor requestRejection; "
      + "refusing every HTTP channel request with 403\n",
  );
  return () => 403;
}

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
      authorize: createAuthorize(scope.connection),
    });
    scope.effect(
      () => scope.webServer.register({ kind: "prefix", path: CHANNEL, handler }),
      "dsh-model-router: HTTP channel",
    );
  });
}