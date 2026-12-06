import fs from "node:fs";
import crypto from "node:crypto";
import http from "node:http";

const BUNDLE_PATH = new URL("../lib/client.js", import.meta.url);

/**
 * Execute the client bundle the way the browser module loader does, so tests
 * exercise the exact shipped artifact instead of a parallel copy.
 */
export function loadClientBundle({ route = null } = {}) {
  const source = fs.readFileSync(BUNDLE_PATH, "utf8");
  let registration;
  const window = {
    __ModuleLoader__: {
      load(value) {
        registration = value;
      },
    },
  };
  new Function("window", source)(window);
  if (registration?.id !== "dsh-model-router") {
    throw new Error(`client bundle must register as the package name, saw ${JSON.stringify(registration?.id)}`);
  }
  const ReactStub = {
    useMemo(run) {
      return run();
    },
    useState(initial) {
      return [route === null ? initial : route, () => {}];
    },
    useEffect() {},
    createElement(type, props, ...children) {
      return { type, props, children };
    },
  };
  const exports = registration.factory((specifier) => {
    if (specifier === "react") return ReactStub;
    throw new Error(`unexpected require(${JSON.stringify(specifier)})`);
  });
  return { registration, ...exports };
}

/** The gateway's own algorithm, used as the test oracle. */
export function gatewaySessionHash(sessionId) {
  return crypto.createHash("sha256").update(sessionId, "utf8").digest("hex").slice(0, 8);
}

/** Minimal RFC6455 text-frame encoder for the fake gateway. */
export function encodeTextFrame(text) {
  const payload = Buffer.from(text, "utf8");
  const length = payload.length;
  let header;
  if (length < 126) {
    header = Buffer.from([0x81, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/**
 * A stand-in model-router: answers `/anthropic/v1/messages` (recording the
 * session header it received) and upgrades `/api/ws` only for the expected
 * Basic credentials.
 */
export function createFakeRouter({ username, password }) {
  const expectedAuthorization = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
  const requests = [];
  let sockets = 0;
  const frames = [];

  const server = http.createServer((req, res) => {
    if (req.url === "/anthropic/v1/messages" && req.method === "POST") {
      requests.push({ session: req.headers["x-deepseek-harness-session-id"] ?? null });
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on("upgrade", (req, socket) => {
    if (req.headers.authorization !== expectedAuthorization) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    const key = req.headers["sec-websocket-key"];
    const accept = crypto.createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    sockets += 1;
    socket.on("error", () => {});
    server.socket = socket;
  });

  return {
    server,
    get sockets() {
      return sockets;
    },
    requests,
    send(event) {
      const frame = encodeTextFrame(JSON.stringify(event));
      frames.push(event);
      if (server.socket !== undefined) server.socket.write(frame);
    },
    listen() {
      return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
    },
    close() {
      return new Promise((resolve) => {
        try {
          server.socket?.destroy();
        } catch {}
        server.close(resolve);
      });
    },
  };
}