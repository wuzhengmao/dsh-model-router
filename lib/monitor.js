/** Admin WebSocket feed from the model-router monitor endpoint. */

import { basicAuthorization, hasCredentials, monitorUrl } from "./config.js";

/**
 * Connects to `/api/ws` with the admin Basic credentials (Node's WebSocket
 * accepts per-connection headers, so no credential ever rides the URL) and
 * folds snapshot/start/retry frames into the route store.
 */
export class RouterMonitor {
  constructor({ config, store, logger, WebSocketImpl = globalThis.WebSocket }) {
    this.config = config;
    this.store = store;
    this.logger = logger;
    this.WebSocketImpl = WebSocketImpl;
    this.socket = undefined;
    this.timer = undefined;
    this.attempt = 0;
    this.started = false;
    this.stopped = false;
    this.connected = false;
    this.lastFailureLogged = false;
  }

  start() {
    if (this.started) return;
    if (!this.config.enabled) return;
    if (monitorUrl(this.config.baseUrl) === undefined) {
      this.logger?.warn?.("dsh-model-router: baseUrl is not a valid http(s) URL; live route events are disabled");
      return;
    }
    if (!hasCredentials(this.config)) {
      this.logger?.debug?.("dsh-model-router: no admin credentials configured; live route events are disabled");
      return;
    }
    if (typeof this.WebSocketImpl !== "function") {
      this.logger?.warn?.("dsh-model-router: WebSocket is unavailable; live route events are disabled");
      return;
    }
    this.started = true;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.connected = false;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const socket = this.socket;
    this.socket = undefined;
    if (socket !== undefined) {
      try {
        socket.close();
      } catch {
        // A socket that already closed is not an error.
      }
    }
  }

  connect() {
    if (this.stopped) return;
    const url = monitorUrl(this.config.baseUrl);
    if (url === undefined) return;
    let socket;
    try {
      socket = new this.WebSocketImpl(url, {
        headers: { authorization: basicAuthorization(this.config.username, this.config.password) },
      });
    } catch (error) {
      this.fail("connect", error);
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.addEventListener("open", () => this.onOpen(socket));
    socket.addEventListener("message", (event) => this.onMessage(event));
    socket.addEventListener("error", (event) => this.onError(event));
    socket.addEventListener("close", () => this.onClose(socket));
  }

  onOpen(socket) {
    if (this.stopped || socket !== this.socket) return;
    this.connected = true;
    this.attempt = 0;
    this.lastFailureLogged = false;
    this.logger?.debug?.("dsh-model-router: connected to model-router events");
  }

  onMessage(event) {
    if (this.stopped) return;
    const text = frameText(event?.data);
    if (text === undefined) return;
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      return;
    }
    try {
      this.store.apply(payload);
    } catch (error) {
      this.logger?.debug?.(`dsh-model-router: ignored a malformed gateway frame: ${String(error?.message ?? error)}`);
    }
  }

  onError(event) {
    // A close event follows and owns reconnection; avoid logging one failure
    // per reconnect attempt.
    if (!this.lastFailureLogged) {
      this.lastFailureLogged = true;
      this.logger?.debug?.(`dsh-model-router: model-router event socket error: ${String(event?.message ?? "error")}`);
    }
  }

  onClose(socket) {
    if (socket !== this.socket) return;
    this.socket = undefined;
    this.connected = false;
    if (this.stopped) return;
    this.scheduleReconnect();
  }

  scheduleReconnect() {
    if (this.stopped || this.timer !== undefined) return;
    const exponential = this.config.reconnectMinMs * 2 ** Math.min(this.attempt, 10);
    const delay = Math.min(this.config.reconnectMaxMs, exponential);
    this.attempt += 1;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.connect();
    }, delay);
    this.timer.unref?.();
  }

  fail(stage, error) {
    this.logger?.debug?.(`dsh-model-router: model-router event ${stage} failed: ${String(error?.message ?? error)}`);
  }
}

/** Decode a WebSocket text frame without assuming one transport representation. */
function frameText(data) {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
  return undefined;
}