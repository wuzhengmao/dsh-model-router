/**
 * DSH web client half, served verbatim as the package's `./client` bundle.
 *
 * Two seats:
 *   - `conversation.input.right` shows the current session's routed instance
 *     and upstream model. The client asks the host channel for `enabled` and
 *     `order`, then renders between any credit readout and the model selector.
 *     The session short hash is computed locally with the same algorithm as
 *     the gateway (`sha256(sessionId)[0..4]` as lowercase hex); the raw id
 *     never leaves the browser for this lookup.
 *   - `plugins.bundle.config` renders this bundle's configuration card through
 *     the host's `configForms` service. Values come from the loader's own
 *     settings layer, so edits are durable and live. The password is declared
 *     `role("secret")` on the host: the value never crosses the wire, and the
 *     card renders only the existence marker from the describe view.
 */
window.__ModuleLoader__.load({
  id: "dsh-model-router",
  factory: (require) => {
    "use strict";
    var module = { exports: {} };
    var exports = module.exports;
    var React = require("react");

    var PACKAGE_NAME = "dsh-model-router";
    var ROW_ID = "dsh-model-router";
    var LOCALE_NS = "dsh-model-router";
    var CHANNEL = "/dsh-model-router";
    var SLOT_NAME = "conversation.input.right";
    var CONFIG_SLOT = "plugins.bundle.config";
    var POLL_MS = 2000;
    var CONFIG_TIMEOUT_MS = 1500;
    var DEFAULT_BASE_URL = "http://127.0.0.1:18080";
    var DEFAULT_ORDER = 25;
    var DEFAULT_RECONNECT_MIN_MS = 1000;
    var DEFAULT_RECONNECT_MAX_MS = 30000;

    // ---------------------------------------------------------------------
    // Dictionaries. `locale/*.json` ships the same keys for tooling; the
    // bundle keeps an inline copy because a client module cannot read files.
    // ---------------------------------------------------------------------
    var zh = {
      "title": "Model Router 路由徽章",
      "desc": "在输入框工具行显示当前会话被路由到的实例与上游模型，并把会话标识注入发往网关的请求。",
      "state.loading": "配置加载中…",
      "state.unavailable": "该插件的配置表单当前不可用。",
      "state.dirty": "有未保存的修改",
      "state.saved": "已保存",
      "state.saveFailed": "保存失败：宿主拒绝了写入",
      "state.clearFailed": "清除失败：宿主拒绝了写入",
      "state.passwordCleared": "密码已清除",
      "state.invalidNumber": "请输入有效的数字",
      "field.enabled": "启用",
      "field.baseUrl": "网关地址",
      "field.baseUrl.hint": "默认 http://127.0.0.1:18080；带路径时只匹配该路径及其子路径。",
      "field.username": "管理面用户名",
      "field.username.placeholder": "留空则使用环境变量",
      "field.password": "管理面密码",
      "field.password.set": "已设置",
      "field.password.unset": "未设置",
      "field.password.unknown": "读取中",
      "field.password.placeholder": "留空保持不变",
      "field.password.hint": "密码只写入、不回显；清除后回退到环境变量。",
      "field.password.clear": "清除",
      "field.order": "徽章排序",
      "field.order.hint": "数字越小越靠左；默认 25。",
      "field.reconnectMinMs": "重连起始间隔 (ms)",
      "field.reconnectMaxMs": "重连上限 (ms)",
      "action.save": "保存",
      "action.saving": "保存中…",
    };

    var en = {
      "title": "Model Router route badge",
      "desc": "Shows the instance and upstream model the current session is routed to, and stamps the session id on gateway-bound requests.",
      "state.loading": "Loading configuration…",
      "state.unavailable": "This plugin's configuration form is unavailable.",
      "state.dirty": "Unsaved changes",
      "state.saved": "Saved",
      "state.saveFailed": "Save failed: the host refused the write",
      "state.clearFailed": "Clear failed: the host refused the write",
      "state.passwordCleared": "Password cleared",
      "state.invalidNumber": "Enter a valid number",
      "field.enabled": "Enabled",
      "field.baseUrl": "Gateway URL",
      "field.baseUrl.hint": "Defaults to http://127.0.0.1:18080; a path matches that path and its descendants only.",
      "field.username": "Admin username",
      "field.username.placeholder": "Leave blank to use the environment variable",
      "field.password": "Admin password",
      "field.password.set": "Set",
      "field.password.unset": "Not set",
      "field.password.unknown": "Reading",
      "field.password.placeholder": "Leave blank to keep the current password",
      "field.password.hint": "The password is write-only; clearing it falls back to the environment variable.",
      "field.password.clear": "Clear",
      "field.order": "Badge order",
      "field.order.hint": "Lower numbers sit further left; the default is 25.",
      "field.reconnectMinMs": "Reconnect start delay (ms)",
      "field.reconnectMaxMs": "Reconnect cap (ms)",
      "action.save": "Save",
      "action.saving": "Saving…",
    };

    // ---------------------------------------------------------------------
    // Synchronous SHA-256 (UTF-8), dependency-free so the bundle works on
    // plain-HTTP remote deployments where crypto.subtle is unavailable.
    // ---------------------------------------------------------------------
    var K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    function rotr(value, bits) {
      return (value >>> bits) | (value << (32 - bits));
    }

    function sha256Hex(text) {
      var bytes = new TextEncoder().encode(text);
      var length = bytes.length;
      var padded = (length + 9 + 63) & ~63;
      var buffer = new Uint8Array(padded);
      buffer.set(bytes);
      buffer[length] = 0x80;
      var view = new DataView(buffer.buffer);
      view.setUint32(padded - 8, Math.floor(length / 0x20000000));
      view.setUint32(padded - 4, (length << 3) >>> 0);

      var H = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
      ];
      var W = new Uint32Array(64);

      for (var offset = 0; offset < padded; offset += 64) {
        for (var i = 0; i < 16; i += 1) W[i] = view.getUint32(offset + i * 4);
        for (i = 16; i < 64; i += 1) {
          var s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
          var s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
          W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
        }

        var a = H[0];
        var b = H[1];
        var c = H[2];
        var d = H[3];
        var e = H[4];
        var f = H[5];
        var g = H[6];
        var h = H[7];

        for (i = 0; i < 64; i += 1) {
          var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
          var choose = (e & f) ^ (~e & g);
          var t1 = (h + S1 + choose + K[i] + W[i]) >>> 0;
          var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
          var majority = (a & b) ^ (a & c) ^ (b & c);
          var t2 = (S0 + majority) >>> 0;
          h = g;
          g = f;
          f = e;
          e = (d + t1) >>> 0;
          d = c;
          c = b;
          b = a;
          a = (t1 + t2) >>> 0;
        }

        H[0] = (H[0] + a) >>> 0;
        H[1] = (H[1] + b) >>> 0;
        H[2] = (H[2] + c) >>> 0;
        H[3] = (H[3] + d) >>> 0;
        H[4] = (H[4] + e) >>> 0;
        H[5] = (H[5] + f) >>> 0;
        H[6] = (H[6] + g) >>> 0;
        H[7] = (H[7] + h) >>> 0;
      }

      var hex = "";
      for (var index = 0; index < 8; index += 1) {
        hex += H[index].toString(16).padStart(8, "0");
      }
      return hex;
    }

    /** `hex(sha256(rawSessionId)[0..4])`, the gateway's session short hash. */
    function sessionHash(sessionId) {
      return sha256Hex(String(sessionId)).slice(0, 8);
    }

    // ---------------------------------------------------------------------
    // Host channel access. Every failure is silent by design: an unconfigured
    // or disconnected host leaves the neutral placeholder in place.
    // ---------------------------------------------------------------------
    async function fetchJson(path, init) {
      try {
        var response = await fetch(CHANNEL + path, init);
        if (response === null || response.ok !== true) return null;
        return await response.json();
      } catch (error) {
        return null;
      }
    }

    var ROUTE_STYLE = {
      fontSize: "11px",
      lineHeight: "1.4",
      opacity: "0.65",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      minWidth: "0",
      maxWidth: "100%",
      userSelect: "text",
      padding: "0 2px",
    };

    function RouterRouteLine(props) {
      var sessionId = props === null || props === undefined ? undefined : props.sessionId;
      var hash = React.useMemo(function () {
        if (sessionId === null || sessionId === undefined || String(sessionId) === "") return "";
        return sessionHash(String(sessionId));
      }, [sessionId]);

      var state = React.useState(null);
      var route = state[0];
      var setRoute = state[1];

      var enabledState = React.useState(true);
      var enabled = enabledState[0];
      var setEnabled = enabledState[1];

      React.useEffect(function () {
        if (hash === "") return undefined;
        var disposed = false;
        var timer;
        var controller;

        function schedule() {
          if (!disposed) timer = setTimeout(poll, POLL_MS);
        }

        async function poll() {
          timer = undefined;
          controller = typeof AbortController === "function" ? new AbortController() : undefined;
          var result = await fetchJson("/route", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ session: hash }),
            cache: "no-store",
            signal: controller === undefined ? undefined : controller.signal,
          });
          if (!disposed && result !== null && result.ok === true) {
            setEnabled(result.enabled !== false);
            setRoute(result.route === undefined ? null : result.route);
          }
          schedule();
        }

        poll();
        return function () {
          disposed = true;
          if (timer !== undefined) clearTimeout(timer);
          if (controller !== undefined) controller.abort();
        };
      }, [hash]);

      var label = "—";
      if (!enabled) return null;
      if (
        route !== null && route !== undefined
        && typeof route.instName === "string" && route.instName !== ""
      ) {
        label = typeof route.upstreamModel === "string" && route.upstreamModel !== ""
          ? route.instName + " → " + route.upstreamModel
          : route.instName;
      }

      return React.createElement("div", {
        "data-dsh-model-router": "true",
        title: label,
        style: ROUTE_STYLE,
      }, label);
    }

    // ---------------------------------------------------------------------
    // Configuration card.
    // ---------------------------------------------------------------------

    function activeLocaleOf(ctx) {
      var active = "";
      try {
        var locale = typeof ctx.get === "function" ? ctx.get("locale") : ctx.locale;
        if (locale !== undefined && locale !== null && typeof locale.getSnapshot === "function") {
          var snapshot = locale.getSnapshot();
          if (snapshot !== null && typeof snapshot === "object" && typeof snapshot.active === "string") {
            active = snapshot.active;
          }
        }
      } catch (error) { /* fall through to the browser */ }
      if (
        active === "" && typeof navigator === "object" && navigator !== null
        && typeof navigator.language === "string"
      ) {
        active = navigator.language;
      }
      return active;
    }

    function dictionaryFor(tag) {
      var primary = String(tag === undefined || tag === null ? "" : tag).toLowerCase().split("-")[0];
      return primary === "zh" ? zh : en;
    }

    function translatorOf(ctx) {
      return function (key) {
        var dict = dictionaryFor(activeLocaleOf(ctx));
        return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
      };
    }

    /** Namespaces the host currently serves to this client. */
    function namespaceNames(forms) {
      try {
        var snapshot = forms.describe().getSnapshot();
        var rows = snapshot !== null && snapshot !== undefined && snapshot.view !== undefined
          && Array.isArray(snapshot.view.namespaces) ? snapshot.view.namespaces : [];
        var names = [];
        for (var i = 0; i < rows.length; i += 1) {
          if (rows[i] !== null && typeof rows[i] === "object" && typeof rows[i].ns === "string") {
            names.push(rows[i].ns);
          }
        }
        return names;
      } catch (error) {
        return [];
      }
    }

    /**
     * The form key is the cordis row id. It is normally the package name, but
     * the loader decides; when the served namespace list is available prefer
     * the exact id, then any namespace naming this plugin.
     */
    function resolveEntryId(names, fallback) {
      var list = Array.isArray(names) ? names : [];
      var base = typeof fallback === "string" && fallback !== "" ? fallback : ROW_ID;
      if (list.indexOf(base) !== -1) return base;
      if (list.indexOf(PACKAGE_NAME) !== -1) return PACKAGE_NAME;
      for (var i = 0; i < list.length; i += 1) {
        if (String(list[i]).indexOf("model-router") !== -1) return list[i];
      }
      return base;
    }

    function namespaceView(forms, entryId) {
      try {
        var snapshot = forms.describe().getSnapshot();
        var rows = snapshot !== null && snapshot !== undefined && snapshot.view !== undefined
          && Array.isArray(snapshot.view.namespaces) ? snapshot.view.namespaces : [];
        for (var i = 0; i < rows.length; i += 1) {
          if (rows[i] !== null && typeof rows[i] === "object" && rows[i].ns === entryId) return rows[i];
        }
        return undefined;
      } catch (error) {
        return undefined;
      }
    }

    /**
     * Secret existence marker from the describe view. The host strips every
     * `role("secret")` value before the view crosses the wire; only the
     * `{ path, set }` sidecar survives, which is all this card renders.
     * @returns true/false, or undefined while the view is not available.
     */
    function secretConfigured(view, field) {
      if (view === null || view === undefined || !Array.isArray(view.secrets)) return undefined;
      for (var i = 0; i < view.secrets.length; i += 1) {
        var marker = view.secrets[i];
        if (marker === null || typeof marker !== "object" || !Array.isArray(marker.path)) continue;
        if (marker.path.length === 1 && marker.path[0] === field) return marker.set === true;
      }
      return false;
    }

    function seedDraft(value) {
      var source = value !== null && typeof value === "object" ? value : {};
      return {
        enabled: source.enabled !== false,
        baseUrl: typeof source.baseUrl === "string" ? source.baseUrl : DEFAULT_BASE_URL,
        username: typeof source.username === "string" ? source.username : "",
        password: "",
        order: typeof source.order === "number" ? String(source.order) : String(DEFAULT_ORDER),
        reconnectMinMs: typeof source.reconnectMinMs === "number"
          ? String(source.reconnectMinMs) : String(DEFAULT_RECONNECT_MIN_MS),
        reconnectMaxMs: typeof source.reconnectMaxMs === "number"
          ? String(source.reconnectMaxMs) : String(DEFAULT_RECONNECT_MAX_MS),
      };
    }

    function sameNumber(draftValue, sourceValue, fallback) {
      var parsed = Number(String(draftValue).trim());
      if (!isFinite(parsed)) return false;
      var baseline = typeof sourceValue === "number" ? sourceValue : fallback;
      return parsed === baseline;
    }

    function writeAll(form, ops) {
      var chain = Promise.resolve(true);
      for (var i = 0; i < ops.length; i += 1) {
        (function (op) {
          chain = chain.then(function (ok) {
            if (ok !== true) return false;
            return Promise.resolve(form.set(op[0], op[1])).then(function (accepted) {
              return accepted !== false;
            });
          });
        })(ops[i]);
      }
      return chain;
    }

    // Compact settings rows: label column, control column, optional hint.
    var PAGE_STYLE = {
      display: "grid",
      gap: "10px",
      maxWidth: "560px",
      padding: "2px 0 8px",
      fontSize: "13px",
      lineHeight: "1.5",
      color: "var(--dsw-alias-label-primary, inherit)",
    };
    var HEAD_STYLE = { display: "grid", gap: "2px" };
    var DESC_STYLE = { fontSize: "12px", opacity: "0.65" };
    var ROW_STYLE = {
      display: "grid",
      gridTemplateColumns: "132px minmax(0, 1fr)",
      alignItems: "center",
      columnGap: "10px",
      rowGap: "2px",
    };
    var LABEL_STYLE = { fontSize: "12px", opacity: "0.8" };
    var HINT_STYLE = { gridColumn: "2", fontSize: "11px", opacity: "0.55" };
    var INPUT_STYLE = {
      width: "100%",
      boxSizing: "border-box",
      padding: "4px 6px",
      fontSize: "13px",
      fontFamily: "inherit",
      color: "inherit",
      background: "var(--dsw-alias-bg-l1, transparent)",
      border: "1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.35))",
      borderRadius: "4px",
    };
    var INLINE_STYLE = { display: "flex", alignItems: "center", gap: "6px", minWidth: "0" };
    var CHIP_STYLE = { fontSize: "11px", opacity: "0.7", whiteSpace: "nowrap" };
    var ACTIONS_STYLE = { display: "flex", alignItems: "center", gap: "10px", paddingTop: "2px" };
    var BUTTON_STYLE = {
      padding: "3px 12px",
      fontSize: "12px",
      fontFamily: "inherit",
      color: "inherit",
      background: "var(--dsw-alias-bg-layer-3, transparent)",
      border: "1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.35))",
      borderRadius: "4px",
      cursor: "pointer",
    };
    var LINK_BUTTON_STYLE = {
      padding: "0",
      fontSize: "11px",
      fontFamily: "inherit",
      color: "var(--dsw-alias-brand-primary, inherit)",
      background: "none",
      border: "0",
      cursor: "pointer",
    };
    var STATUS_STYLE = { fontSize: "11px", opacity: "0.7" };

    function formRow(key, label, control, hint) {
      var cells = [
        React.createElement("label", {
          key: "label",
          htmlFor: "dsh-model-router-" + key,
          style: LABEL_STYLE,
        }, label),
        control,
      ];
      if (hint !== undefined && hint !== "") {
        cells.push(React.createElement("div", { key: "hint", style: HINT_STYLE }, hint));
      }
      return React.createElement("div", { key: key, style: ROW_STYLE }, cells);
    }

    function textInput(key, value, placeholder, type, onChange) {
      return React.createElement("input", {
        key: "control",
        id: "dsh-model-router-" + key,
        type: type === undefined ? "text" : type,
        value: value,
        placeholder: placeholder,
        autoComplete: type === "password" ? "new-password" : undefined,
        spellCheck: false,
        style: INPUT_STYLE,
        onChange: function (event) { onChange(event.target.value); },
      });
    }

    function ConfigPage(props) {
      var forms = props.forms;
      var t = props.t;
      var entryId = resolveEntryId(namespaceNames(forms), props.entryId);
      var form = entryId === props.entryId ? props.form : forms.get(entryId);

      var snapshotState = React.useState(form.getSnapshot());
      var snapshot = snapshotState[0];
      var setSnapshot = snapshotState[1];

      var viewState = React.useState(namespaceView(forms, entryId));
      var view = viewState[0];
      var setView = viewState[1];

      var draftState = React.useState(null);
      var draft = draftState[0];
      var setDraft = draftState[1];

      var statusState = React.useState("");
      var status = statusState[0];
      var setStatus = statusState[1];

      var busyState = React.useState(false);
      var busy = busyState[0];
      var setBusy = busyState[1];

      React.useEffect(function () {
        setSnapshot(form.getSnapshot());
        setView(namespaceView(forms, entryId));
        var offForm = form.subscribe(function () { setSnapshot(form.getSnapshot()); });
        var describe = forms.describe();
        var offDescribe = describe.subscribe(function () { setView(namespaceView(forms, entryId)); });
        try {
          var pending = describe.ensure();
          if (pending !== undefined && typeof pending.catch === "function") pending.catch(function () {});
        } catch (error) { /* the subscription still delivers the first view */ }
        return function () {
          offForm();
          offDescribe();
        };
      }, [form, entryId, forms]);

      var marker = secretConfigured(view, "password");
      var markerKey = marker === true
        ? "field.password.set"
        : marker === false ? "field.password.unset" : "field.password.unknown";

      if (snapshot.status !== "ready") {
        return React.createElement("div", {
          "data-dsh-model-router-config": "true",
          style: PAGE_STYLE,
        }, React.createElement("div", { style: DESC_STYLE },
          t(snapshot.status === "unavailable" ? "state.unavailable" : "state.loading")));
      }

      var value = snapshot.value !== null && typeof snapshot.value === "object" ? snapshot.value : {};
      var current = draft === null ? seedDraft(value) : draft;
      var dirty = draft !== null;

      function edit(key, next) {
        var base = draft === null ? seedDraft(value) : draft;
        var copy = {};
        for (var name in base) {
          if (Object.prototype.hasOwnProperty.call(base, name)) copy[name] = base[name];
        }
        copy[key] = next;
        setDraft(copy);
        setStatus("");
      }

      function collectOps() {
        var ops = [];
        if (current.enabled !== (value.enabled !== false)) ops.push(["enabled", current.enabled]);

        var baseUrl = String(current.baseUrl).trim();
        var savedBaseUrl = typeof value.baseUrl === "string" ? value.baseUrl : DEFAULT_BASE_URL;
        if (baseUrl !== savedBaseUrl) ops.push(["baseUrl", baseUrl]);

        var username = String(current.username).trim();
        var savedUsername = typeof value.username === "string" ? value.username : "";
        if (username !== savedUsername) ops.push(["username", username]);

        if (current.password !== "") ops.push(["password", current.password]);

        var numeric = [
          ["order", value.order, DEFAULT_ORDER, undefined],
          ["reconnectMinMs", value.reconnectMinMs, DEFAULT_RECONNECT_MIN_MS, 1],
          ["reconnectMaxMs", value.reconnectMaxMs, DEFAULT_RECONNECT_MAX_MS, 1],
        ];
        for (var i = 0; i < numeric.length; i += 1) {
          var key = numeric[i][0];
          var parsed = Number(String(current[key]).trim());
          if (String(current[key]).trim() === "" || !isFinite(parsed) || parsed < (numeric[i][3] ?? -Infinity)) {
            return { error: "state.invalidNumber" };
          }
          if (!sameNumber(current[key], numeric[i][1], numeric[i][2])) ops.push([key, parsed]);
        }
        return { ops: ops };
      }

      function save() {
        var built = collectOps();
        if (built.error !== undefined) {
          setStatus(t(built.error));
          return;
        }
        if (built.ops.length === 0) {
          setDraft(null);
          setStatus(t("state.saved"));
          return;
        }
        setBusy(true);
        writeAll(form, built.ops).then(function (ok) {
          setBusy(false);
          setStatus(t(ok ? "state.saved" : "state.saveFailed"));
          if (ok) setDraft(null);
        }, function (error) {
          setBusy(false);
          var detail = error !== null && error !== undefined && error.message !== undefined
            ? String(error.message) : String(error);
          setStatus(t("state.saveFailed") + " (" + detail + ")");
        });
      }

      function clearPassword() {
        setBusy(true);
        Promise.resolve(form.unset("password")).then(function (ok) {
          setBusy(false);
          setStatus(t(ok !== false ? "state.passwordCleared" : "state.clearFailed"));
        }, function () {
          setBusy(false);
          setStatus(t("state.clearFailed"));
        });
      }

      var passwordControl = React.createElement("div", { key: "control", style: INLINE_STYLE }, [
        textInput("password", current.password, t("field.password.placeholder"), "password", function (next) {
          edit("password", next);
        }),
        React.createElement("span", {
          key: "marker",
          "data-state": marker === true ? "set" : marker === false ? "unset" : "unknown",
          style: CHIP_STYLE,
        }, t(markerKey)),
        marker === true ? React.createElement("button", {
          key: "clear",
          type: "button",
          disabled: busy,
          style: LINK_BUTTON_STYLE,
          onClick: clearPassword,
        }, t("field.password.clear")) : null,
      ]);

      var rows = [
        formRow("enabled", t("field.enabled"), React.createElement("label", {
          key: "control",
          style: INLINE_STYLE,
        }, React.createElement("input", {
          id: "dsh-model-router-enabled",
          type: "checkbox",
          checked: current.enabled,
          onChange: function (event) { edit("enabled", event.target.checked); },
        }))),
        formRow("baseUrl", t("field.baseUrl"), textInput(
          "baseUrl", current.baseUrl, DEFAULT_BASE_URL, "text",
          function (next) { edit("baseUrl", next); },
        ), t("field.baseUrl.hint")),
        formRow("username", t("field.username"), textInput(
          "username", current.username, t("field.username.placeholder"), "text",
          function (next) { edit("username", next); },
        )),
        formRow("password", t("field.password"), passwordControl, t("field.password.hint")),
        formRow("order", t("field.order"), textInput(
          "order", current.order, String(DEFAULT_ORDER), "number",
          function (next) { edit("order", next); },
        ), t("field.order.hint")),
        formRow("reconnectMinMs", t("field.reconnectMinMs"), textInput(
          "reconnectMinMs", current.reconnectMinMs, String(DEFAULT_RECONNECT_MIN_MS), "number",
          function (next) { edit("reconnectMinMs", next); },
        )),
        formRow("reconnectMaxMs", t("field.reconnectMaxMs"), textInput(
          "reconnectMaxMs", current.reconnectMaxMs, String(DEFAULT_RECONNECT_MAX_MS), "number",
          function (next) { edit("reconnectMaxMs", next); },
        )),
      ];

      var actions = [
        React.createElement("button", {
          key: "save",
          type: "button",
          disabled: busy,
          style: BUTTON_STYLE,
          onClick: save,
        }, t(busy ? "action.saving" : "action.save")),
        dirty ? React.createElement("span", { key: "dirty", style: STATUS_STYLE }, t("state.dirty")) : null,
        status !== "" ? React.createElement("span", {
          key: "status",
          role: "status",
          style: STATUS_STYLE,
        }, status) : null,
      ];

      return React.createElement("div", {
        "data-dsh-model-router-config": "true",
        style: PAGE_STYLE,
      }, [
        React.createElement("div", { key: "head", style: HEAD_STYLE }, [
          React.createElement("div", { key: "desc", style: DESC_STYLE }, t("desc")),
        ]),
        ...rows,
        React.createElement("div", { key: "actions", style: ACTIONS_STYLE }, actions),
      ]);
    }

    // ---------------------------------------------------------------------
    // Registration.
    // ---------------------------------------------------------------------

    function registerLocale(ctx) {
      if (ctx === null || ctx === undefined || typeof ctx.inject !== "function") return;
      try {
        ctx.inject(["locale"], function (scope) {
          try {
            scope.effect(function () {
              var dispose = scope.locale.register(LOCALE_NS, { zh: zh, en: en });
              return typeof dispose === "function" ? dispose : undefined;
            }, "dsh-model-router: locale dictionaries");
          } catch (error) { /* a host without a locale registry still renders English */ }
        });
      } catch (error) { /* optional service */ }
    }

    function registerConfigPage(ctx) {
      if (
        ctx === null || ctx === undefined || typeof ctx.inject !== "function"
        || ctx.slots === null || ctx.slots === undefined || typeof ctx.slots.inject !== "function"
      ) return;
      try {
        ctx.inject(["configForms"], function (scope) {
          try {
            var forms = scope === null || scope === undefined ? undefined : scope.configForms;
            if (forms === undefined || forms === null || typeof forms.get !== "function") return;
            var entryId = resolveEntryId(namespaceNames(forms), ROW_ID);
            var form = forms.get(entryId);
            var t = translatorOf(ctx);
            ctx.slots.inject(CONFIG_SLOT, function () {
              return ctx.slots.register({
                name: CONFIG_SLOT,
                key: PACKAGE_NAME,
                locale: LOCALE_NS,
                inject: function () {
                  return { forms: forms, form: form, entryId: entryId, t: t };
                },
              }, ConfigPage);
            });
          } catch (error) { /* the badge seat stays independent */ }
        });
      } catch (error) { /* optional service */ }
    }

    async function apply(ctx) {
      registerLocale(ctx);
      registerConfigPage(ctx);

      var controller = typeof AbortController === "function" ? new AbortController() : undefined;
      var timer = controller === undefined
        ? undefined
        : setTimeout(function () {
          controller.abort();
        }, CONFIG_TIMEOUT_MS);
      var config = null;
      try {
        config = await fetchJson("/config", {
          cache: "no-store",
          signal: controller === undefined ? undefined : controller.signal,
        });
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
      if (config === null || config.ok !== true || config.enabled !== true) return;
      var order = typeof config.order === "number" && Number.isFinite(config.order)
        ? config.order
        : DEFAULT_ORDER;
      ctx.slots.inject(SLOT_NAME, function () {
        return ctx.slots.register({
          name: SLOT_NAME,
          id: ROW_ID,
          order: order,
        }, RouterRouteLine);
      });
    }

    exports.apply = apply;
    exports.inject = ["slots"];
    exports.name = PACKAGE_NAME;
    // Exposed for the package's own tests; DSH ignores extra exports.
    exports.sessionHash = sessionHash;
    exports.RouterRouteLine = RouterRouteLine;
    exports.ConfigPage = ConfigPage;
    exports.resolveEntryId = resolveEntryId;
    exports.secretConfigured = secretConfigured;
    exports.dictionaries = { zh: zh, en: en };
    return module.exports;
  },
});