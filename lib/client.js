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
    var PIN_CHANNEL = "/pin";
    var INSTANCES_CHANNEL = "/instances";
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
      "pin.auto": "自动",
      "pin.autoHint": "按网关策略自动切换实例",
      "pin.menuLabel": "选择路由实例",
      "pin.loading": "正在读取实例清单…",
      "pin.empty": "网关配置里没有可用实例",
      "pin.missing": "不在当前清单中",
      "pin.note": "锁定后本会话不会自动切换；实例不可用时请求会直接报错，直到改选「自动」。",
      "pin.lockedHint": "本会话已锁定到该实例；实例不可用时会直接报错，不会自动切换。",
      "pin.mismatchHint": "当前路由与锁定的实例不一致；锁定的实例不可用时本会话会直接报错。",
      "pin.saveFailed": "保存失败，请重试",
      "pin.error.credentials": "尚未配置管理面凭据",
      "pin.error.configInvalid": "网关地址无效",
      "pin.error.unauthorized": "网关拒绝了管理面凭据",
      "pin.error.gateway": "网关返回了错误",
      "pin.error.network": "无法连接网关",
      "pin.error.badResponse": "无法解析网关配置响应",
      "pin.error.unavailable": "实例清单暂不可用",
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
      "pin.auto": "Automatic",
      "pin.autoHint": "Let the gateway switch instances",
      "pin.menuLabel": "Choose a route instance",
      "pin.loading": "Loading instances…",
      "pin.empty": "The gateway configuration lists no instances",
      "pin.missing": "Not in the current list",
      "pin.note": "Once pinned, this session never switches; if the instance is unavailable requests fail until you pick Automatic.",
      "pin.lockedHint": "This session is pinned to that instance; if it is unavailable requests fail instead of switching.",
      "pin.mismatchHint": "The current route differs from the pinned instance; an unavailable pin fails this session's requests.",
      "pin.saveFailed": "Save failed, try again",
      "pin.error.credentials": "No admin credentials are configured",
      "pin.error.configInvalid": "The gateway URL is invalid",
      "pin.error.unauthorized": "The gateway rejected the admin credentials",
      "pin.error.gateway": "The gateway returned an error",
      "pin.error.network": "Cannot reach the gateway",
      "pin.error.badResponse": "The gateway configuration could not be parsed",
      "pin.error.unavailable": "The instance list is unavailable",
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

    // ---------------------------------------------------------------------
    // Route pin. The host owns the pin map; these pure functions turn its
    // payloads into badge state and menu rows, and the component below wires
    // them to the host channel.
    // ---------------------------------------------------------------------
    var PIN_ERROR_KEYS = {
      "credentials-missing": "pin.error.credentials",
      "config-invalid": "pin.error.configInvalid",
      "unauthorized": "pin.error.unauthorized",
      "gateway-error": "pin.error.gateway",
      "network": "pin.error.network",
      "bad-response": "pin.error.badResponse",
    };

    function pinErrorKey(code) {
      return Object.prototype.hasOwnProperty.call(PIN_ERROR_KEYS, code)
        ? PIN_ERROR_KEYS[code]
        : "pin.error.unavailable";
    }

    /** 把宿主的 `/instances` 响应归一成按协议去重的分组。 */
    function buildPinChoices(payload) {
      if (payload === null || typeof payload !== "object" || payload.ok !== true) {
        var code = payload !== null && typeof payload === "object" && typeof payload.error === "string"
          ? payload.error
          : "unavailable";
        return { ok: false, error: code, groups: [], names: [] };
      }
      var groups = [];
      var names = [];
      var seenNames = {};
      var source = Array.isArray(payload.groups) ? payload.groups : [];
      for (var i = 0; i < source.length; i += 1) {
        var group = source[i];
        if (group === null || typeof group !== "object" || !Array.isArray(group.names)) continue;
        // 去重只在协议内进行：两个协议下的同名实例是两个不同的 pin 目标。
        var groupSeen = {};
        var clean = [];
        for (var j = 0; j < group.names.length; j += 1) {
          var name = group.names[j];
          if (typeof name !== "string") continue;
          var trimmed = name.trim();
          if (trimmed === "" || Object.prototype.hasOwnProperty.call(groupSeen, trimmed)) continue;
          groupSeen[trimmed] = true;
          clean.push(trimmed);
          if (!Object.prototype.hasOwnProperty.call(seenNames, trimmed)) {
            seenNames[trimmed] = true;
            names.push(trimmed);
          }
        }
        if (clean.length > 0) {
          groups.push({
            protocol: typeof group.protocol === "string" ? group.protocol : "",
            names: clean,
          });
        }
      }
      return { ok: true, error: "", groups: groups, names: names };
    }

    /** Badge label and lock state for one route/pin pair. */
    function badgePresentation(route, pin) {
      var hasRoute = route !== null && route !== undefined
        && typeof route.instName === "string" && route.instName !== "";
      var locked = typeof pin === "string" && pin !== "";
      var label = "—";
      if (hasRoute) {
        label = typeof route.upstreamModel === "string" && route.upstreamModel !== ""
          ? route.instName + " → " + route.upstreamModel
          : route.instName;
      } else if (locked) {
        // Before the first route event, the pin itself is the useful label.
        label = pin;
      }
      var state = "none";
      if (locked) state = !hasRoute || route.instName === pin ? "locked" : "mismatch";
      return { label: label, pinState: state, lockedTo: locked ? pin : null };
    }

    /**
     * Rows for the open menu. Row kinds: option | group | status | error | note.
     * Keeping this pure makes the "Automatic + every configured instance"
     * contract testable without a DOM.
     */
    function pinMenuModel(choices, pin, t, loading, saveFailed) {
      var rows = [];
      var selectedPin = typeof pin === "string" && pin !== "" ? pin : null;
      rows.push({
        kind: "option",
        key: "auto",
        value: null,
        label: t("pin.auto"),
        meta: "",
        selected: selectedPin === null,
        title: t("pin.autoHint"),
      });
      if (loading) {
        rows.push({ kind: "status", key: "loading", text: t("pin.loading") });
      } else if (choices !== null && choices !== undefined && choices.ok !== true) {
        rows.push({ kind: "error", key: "choices", text: t(pinErrorKey(choices.error)) });
      } else if (choices !== null && choices !== undefined) {
        if (choices.names.length === 0) {
          rows.push({ kind: "status", key: "empty", text: t("pin.empty") });
        } else {
          var showGroups = choices.groups.length > 1;
          for (var i = 0; i < choices.groups.length; i += 1) {
            var group = choices.groups[i];
            if (showGroups && group.protocol !== "") {
              rows.push({ kind: "group", key: "group-" + i, text: group.protocol });
            }
            for (var j = 0; j < group.names.length; j += 1) {
              var name = group.names[j];
              rows.push({
                kind: "option",
                key: "name-" + i + "-" + j,
                value: name,
                label: name,
                meta: "",
                selected: selectedPin === name,
                title: name,
              });
            }
          }
        }
      }
      // A pin that is no longer in the gateway configuration still needs a
      // visible selected row, otherwise the user cannot tell what is locked.
      if (selectedPin !== null && (choices === null || choices === undefined || !choices.ok
        || choices.names.indexOf(selectedPin) === -1)) {
        rows.push({
          kind: "option",
          key: "current",
          value: selectedPin,
          label: selectedPin,
          meta: t("pin.missing"),
          selected: true,
          title: selectedPin,
        });
      }
      if (saveFailed) rows.push({ kind: "error", key: "save", text: t("pin.saveFailed") });
      rows.push({ kind: "note", key: "note", text: t("pin.note") });
      return rows;
    }

    var BADGE_STYLE = {
      fontSize: "11px",
      lineHeight: "1.4",
      opacity: "0.65",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      minWidth: "0",
      maxWidth: "100%",
      userSelect: "none",
      padding: "0 2px",
      position: "relative",
      cursor: "pointer",
      borderRadius: "4px",
      transition: "background-color 120ms ease, opacity 120ms ease",
    };
    var BADGE_LOCK_STYLE = Object.assign({}, BADGE_STYLE, {
      display: "inline-flex",
      alignItems: "center",
      gap: "3px",
    });
    var BADGE_MISMATCH_STYLE = Object.assign({}, BADGE_LOCK_STYLE, {
      color: "var(--dsw-alias-label-danger, #e5484d)",
      opacity: "0.95",
    });
    // `opacity` on the badge would dim the popover rendered inside it, so an
    // open badge reaches the same muted look through the text color instead.
    var BADGE_STYLE_OPEN = Object.assign({}, BADGE_STYLE, {
      opacity: "1",
      color: "var(--dsw-alias-label-secondary, rgba(128, 128, 128, 0.9))",
    });
    var BADGE_LOCK_STYLE_OPEN = Object.assign({}, BADGE_LOCK_STYLE, {
      opacity: "1",
      color: "var(--dsw-alias-label-secondary, rgba(128, 128, 128, 0.9))",
    });
    var BADGE_MISMATCH_STYLE_OPEN = Object.assign({}, BADGE_MISMATCH_STYLE, { opacity: "1" });
    var BADGE_LABEL_STYLE = {
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      minWidth: "0",
    };
    var MENU_STYLE = {
      position: "fixed",
      zIndex: 2147483000,
      boxSizing: "border-box",
      display: "flex",
      flexDirection: "column",
      padding: "0",
      minWidth: "180px",
      overflow: "hidden",
      background: "var(--dsw-alias-bg-l1, #1d1f23)",
      border: "1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.35))",
      borderRadius: "8px",
      boxShadow: "0 10px 32px rgba(0, 0, 0, 0.38)",
      color: "var(--dsw-alias-label-primary, inherit)",
      fontSize: "12px",
      lineHeight: "1.4",
      whiteSpace: "normal",
      cursor: "default",
    };
    var MENU_LIST_STYLE = {
      display: "grid",
      gap: "1px",
      padding: "4px",
      minHeight: "0",
      overflowY: "auto",
    };
    var MENU_FOOTER_STYLE = {
      flex: "none",
      padding: "5px 8px 6px",
      borderTop: "1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.25))",
    };
    var PIN_ITEM_STYLE = {
      display: "grid",
      gridTemplateColumns: "12px minmax(0, 1fr) auto",
      alignItems: "center",
      columnGap: "6px",
      padding: "4px 6px",
      border: "0",
      borderRadius: "4px",
      background: "transparent",
      color: "inherit",
      font: "inherit",
      fontSize: "12px",
      textAlign: "left",
      cursor: "pointer",
    };
    var PIN_CHECK_STYLE = {
      color: "var(--dsw-alias-brand-primary, #4c9aff)",
      fontSize: "11px",
      lineHeight: "1",
    };
    var PIN_LABEL_STYLE = {
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    };
    var PIN_META_STYLE = { fontSize: "10px", opacity: "0.55", whiteSpace: "nowrap" };
    var PIN_GROUP_STYLE = {
      padding: "5px 6px 2px",
      fontSize: "10px",
      opacity: "0.55",
      letterSpacing: "0.02em",
    };
    var PIN_STATUS_STYLE = { padding: "4px 6px", fontSize: "11px", opacity: "0.6" };
    var PIN_ERROR_STYLE = {
      padding: "4px 6px",
      fontSize: "11px",
      color: "var(--dsw-alias-label-danger, #e5484d)",
    };
    var MENU_NOTE_STYLE = {
      padding: "3px 4px",
      fontSize: "10px",
      lineHeight: "1.45",
      opacity: "0.55",
    };
    var MENU_FOOTER_ERROR_STYLE = {
      fontSize: "10px",
      lineHeight: "1.45",
      color: "var(--dsw-alias-label-danger, #e5484d)",
    };
    var PIN_CSS = ".dsh-model-router-pin-item:hover{background:var(--dsw-alias-bg-layer-3,rgba(128,128,128,0.16))!important;}"
      + ".dsh-model-router-pin-item:focus-visible{outline:1px solid var(--dsw-alias-brand-primary,#4c9aff);outline-offset:-1px;}";

    function lockIcon() {
      return React.createElement("svg", {
        key: "lock",
        width: 11,
        height: 11,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 2.2,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": "true",
        style: { flex: "none" },
      }, [
        React.createElement("rect", { key: "body", x: 4, y: 10.5, width: 16, height: 10.5, rx: 2 }),
        React.createElement("path", { key: "shackle", d: "M7.5 10.5V7a4.5 4.5 0 0 1 9 0v3.5" }),
      ]);
    }

    function alertIcon() {
      return React.createElement("svg", {
        key: "lock",
        width: 11,
        height: 11,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 2.2,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": "true",
        style: { flex: "none" },
      }, [
        React.createElement("path", {
          key: "body",
          d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z",
        }),
        React.createElement("path", { key: "bar", d: "M12 9v4" }),
        React.createElement("path", { key: "dot", d: "M12 17h.01" }),
      ]);
    }

    function pinOptionElement(row, onSelect) {
      var style = row.selected
        ? Object.assign({}, PIN_ITEM_STYLE, {
          background: "var(--dsw-alias-bg-layer-3, rgba(128, 128, 128, 0.14))",
        })
        : PIN_ITEM_STYLE;
      return React.createElement("button", {
        key: row.key,
        type: "button",
        role: "option",
        "aria-selected": row.selected ? "true" : "false",
        title: row.title,
        className: "dsh-model-router-pin-item",
        style: style,
        onClick: function (event) {
          event.stopPropagation();
          onSelect(row.value);
        },
      }, [
        React.createElement("span", { key: "check", style: PIN_CHECK_STYLE }, row.selected ? "✓" : ""),
        React.createElement("span", { key: "label", style: PIN_LABEL_STYLE }, row.label),
        row.meta === "" ? null : React.createElement("span", { key: "meta", style: PIN_META_STYLE }, row.meta),
      ]);
    }

    // ---------------------------------------------------------------------
    // Popover geometry. `position: fixed` does NOT necessarily resolve
    // against the viewport: any ancestor with a transform, a filter,
    // `will-change: transform`, or layout/paint containment becomes the
    // containing block instead. DSH docks the composer inside
    // `.composerSeat { position: sticky; will-change: transform }`, so the
    // raw viewport numbers used to be wrong and the menu landed above the send
    // button. Coordinates are therefore measured (two 1px probes, rendered next
    // to the menu, report the real containing block) and converted, and the
    // menu is aligned to the same side of the badge it hangs from.
    // ---------------------------------------------------------------------
    var MENU_MARGIN = 8;
    var MENU_GAP = 6;
    var MENU_MIN_WIDTH = 200;
    var MENU_MAX_WIDTH = 280;
    var MENU_MAX_HEIGHT = 260;
    // 这么薄的一条仍然贴着徽章、可以滚动；再少就翻到另一侧。
    var MENU_MIN_ROOM = 12;
    var MENU_COMPACT_HEIGHT = 110;

    function finite(value, fallback) {
      return typeof value === "number" && isFinite(value) ? value : fallback;
    }

    function roundPixels(value) {
      return Math.round(value * 1000) / 1000;
    }

    /** The containing block of a plain viewport-anchored fixed element. */
    function identityContainingBlock(viewport) {
      return {
        left: 0,
        top: 0,
        right: viewport.width,
        bottom: viewport.height,
        scaleX: 1,
        scaleY: 1,
      };
    }

    /**
     * Plan the popover around one badge rect. `rect` is where the menu must end
     * up in viewport coordinates (what a browser will measure), `style` is the
     * CSS to write into the containing block's own coordinate space, and `side`
     * records which badge edge it hugs.
     */
    function pinMenuLayout(anchor, viewport, containingBlock) {
      var source = anchor !== null && anchor !== undefined ? anchor : {};
      var badgeLeft = finite(source.left, MENU_MARGIN);
      var badgeRight = finite(source.right, badgeLeft + finite(source.width, MENU_MIN_WIDTH));
      var badgeTop = finite(source.top, 0);
      var badgeBottom = finite(source.bottom, badgeTop);
      var badgeWidth = Math.max(1, badgeRight - badgeLeft);

      var width = Math.min(MENU_MAX_WIDTH, Math.max(MENU_MIN_WIDTH, badgeWidth));
      width = Math.min(width, Math.max(120, viewport.width - MENU_MARGIN * 2));

      var roomAbove = Math.max(0, badgeTop - MENU_MARGIN - MENU_GAP);
      var roomBelow = Math.max(0, viewport.height - badgeBottom - MENU_MARGIN - MENU_GAP);
      // 默认向上展开：和 DSH 自带的模型选择器一致，卡片底边贴住徽章上缘，
      // 盖住输入框而不是把它挤开。只有上方放不下一个可用高度的卡片
      //（< MENU_MIN_ROOM）时才翻到下方。
      var side = roomAbove >= MENU_MIN_ROOM ? "above" : "below";
      var height = Math.min(MENU_MAX_HEIGHT, side === "above" ? roomAbove : roomBelow);

      var left = (badgeLeft + badgeRight) / 2 > viewport.width / 2
        ? badgeRight - width
        : badgeLeft;
      left = Math.max(MENU_MARGIN, Math.min(left, Math.max(MENU_MARGIN, viewport.width - width - MENU_MARGIN)));

      var rect = {
        left: left,
        top: side === "below" ? badgeBottom + MENU_GAP : badgeTop - MENU_GAP - height,
        width: width,
        height: height,
      };
      rect.right = rect.left + rect.width;
      rect.bottom = rect.top + rect.height;

      var block = containingBlock !== null && containingBlock !== undefined
        ? containingBlock
        : identityContainingBlock(viewport);
      var scaleX = finite(block.scaleX, 1) || 1;
      var scaleY = finite(block.scaleY, 1) || 1;
      var style = {
        position: "fixed",
        left: roundPixels((rect.left - finite(block.left, 0)) / scaleX) + "px",
        width: roundPixels(rect.width / scaleX) + "px",
        maxHeight: roundPixels(rect.height / scaleY) + "px",
      };
      if (side === "below") {
        style.top = roundPixels((rect.top - finite(block.top, 0)) / scaleY) + "px";
      } else {
        style.bottom = roundPixels((finite(block.bottom, viewport.height) - rect.bottom) / scaleY) + "px";
      }
      // 卡片被压扁时，底部说明改放到滚动区里，否则它会把选项挤没。
      return { side: side, rect: rect, style: style, compact: height < MENU_COMPACT_HEIGHT };
    }

    var PROBE_BASE_STYLE = {
      position: "fixed",
      margin: "0",
      padding: "0",
      border: "0",
      width: "1px",
      height: "1px",
      visibility: "hidden",
      pointerEvents: "none",
    };
    var PROBE_TOP_LEFT_STYLE = Object.assign({}, PROBE_BASE_STYLE, { left: "0", top: "0" });
    var PROBE_BOTTOM_RIGHT_STYLE = Object.assign({}, PROBE_BASE_STYLE, { right: "0", bottom: "0" });

    /** Read one DOM rect as plain numbers; null when the node cannot be measured. */
    function readRect(node) {
      if (node === null || node === undefined || typeof node.getBoundingClientRect !== "function") {
        return null;
      }
      return normalizeRect(node.getBoundingClientRect());
    }

    function normalizeRect(rect) {
      if (rect === null || rect === undefined) return null;
      if (typeof rect.left !== "number" || typeof rect.top !== "number") return null;
      if (!isFinite(rect.left) || !isFinite(rect.top)) return null;
      return {
        left: rect.left,
        top: rect.top,
        right: finite(rect.right, rect.left + finite(rect.width, 0)),
        bottom: finite(rect.bottom, rect.top + finite(rect.height, 0)),
        width: finite(rect.width, 0),
        height: finite(rect.height, 0),
      };
    }

    /**
     * The containing block a fixed element in this subtree really resolves
     * against, derived from the two 1px probe rects (top-left and bottom-right).
     * null means "not measurable" and falls back to the viewport.
     */
    function containingBlockFrom(topLeftRect, bottomRightRect) {
      const topLeft = normalizeRect(topLeftRect);
      const bottomRight = normalizeRect(bottomRightRect);
      if (topLeft === null || bottomRight === null) return null;
      return {
        left: topLeft.left,
        top: topLeft.top,
        right: bottomRight.right,
        bottom: bottomRight.bottom,
        scaleX: topLeft.width > 0 ? topLeft.width : 1,
        scaleY: topLeft.height > 0 ? topLeft.height : 1,
      };
    }

    /** 视觉视口尺寸；documentElement 的 client 尺寸会扣掉经典滚动条。 */
    function readViewport() {
      var viewport = { width: 1024, height: 768 };
      try {
        if (typeof window === "object" && window !== null) {
          if (typeof window.innerWidth === "number") viewport.width = window.innerWidth;
          if (typeof window.innerHeight === "number") viewport.height = window.innerHeight;
        }
        var page = typeof document === "object" && document !== null
          ? document.documentElement
          : null;
        if (page !== null && page !== undefined
          && typeof page.clientWidth === "number" && page.clientWidth > 0
          && typeof page.clientHeight === "number" && page.clientHeight > 0) {
          viewport = { width: page.clientWidth, height: page.clientHeight };
        }
      } catch (error) {
        // 读不到窗口尺寸时用安全默认值。
      }
      return viewport;
    }

    /** 徽章还能当锚点：矩形可测量、有面积，且与视口相交。 */
    function badgeAnchorVisible(rect, viewport) {
      if (rect === null || rect === undefined) return false;
      var view = viewport !== null && viewport !== undefined ? viewport : {};
      return finite(rect.width, 0) > 0 && finite(rect.height, 0) > 0
        && finite(rect.right, 0) > 0 && finite(rect.left, 0) < finite(view.width, 0)
        && finite(rect.bottom, 0) > 0 && finite(rect.top, 0) < finite(view.height, 0);
    }

    /**
     * 卡片打开期间的事件入口。页面与会话区滚动、窗口尺寸变化只重算位置，
     * 卡片内部列表的滚动完全忽略；只有徽章滚出视口或无法测量时才关闭。
     * 返回注销函数。
     */
    function watchPinMenu(options) {
      var source = options !== null && options !== undefined ? options : {};
      var doc = source.document !== undefined
        ? source.document
        : typeof document === "object" && document !== null ? document : null;
      var win = source.window !== undefined
        ? source.window
        : typeof window === "object" && window !== null ? window : null;
      var rootFor = typeof source.root === "function" ? source.root : function () { return null; };
      var viewportFor = typeof source.viewport === "function" ? source.viewport : readViewport;
      var follow = typeof source.follow === "function" ? source.follow : function () {};
      var close = typeof source.close === "function" ? source.close : function () {};

      function inside(target) {
        var root = rootFor();
        return root !== null && root !== undefined && typeof root.contains === "function"
          && target !== null && target !== undefined && root.contains(target) === true;
      }

      function onPointerDown(event) {
        if (inside(event !== null && event !== undefined ? event.target : undefined)) return;
        close();
      }

      function onKeyDown(event) {
        if (event !== null && event !== undefined && event.key === "Escape") close();
      }

      function followAnchor() {
        if (!badgeAnchorVisible(readRect(rootFor()), viewportFor())) {
          close();
          return;
        }
        follow();
      }

      function onScroll(event) {
        // 卡片自己的滚动是弹层里的正常交互，既不关闭也不重算。
        if (inside(event !== null && event !== undefined ? event.target : undefined)) return;
        followAnchor();
      }

      function onResize() {
        followAnchor();
      }

      if (doc !== null && doc !== undefined && typeof doc.addEventListener === "function") {
        doc.addEventListener("mousedown", onPointerDown, true);
        doc.addEventListener("keydown", onKeyDown, true);
      }
      if (win !== null && win !== undefined && typeof win.addEventListener === "function") {
        win.addEventListener("resize", onResize);
        // 捕获阶段才能收到任意滚动容器的 scroll；卡片内部的事件在 onScroll 里过滤。
        win.addEventListener("scroll", onScroll, true);
      }

      return function stopPinMenuWatcher() {
        if (doc !== null && doc !== undefined && typeof doc.removeEventListener === "function") {
          doc.removeEventListener("mousedown", onPointerDown, true);
          doc.removeEventListener("keydown", onKeyDown, true);
        }
        if (win !== null && win !== undefined && typeof win.removeEventListener === "function") {
          win.removeEventListener("resize", onResize);
          win.removeEventListener("scroll", onScroll, true);
        }
      };
    }

    function pinMenuElement(props) {
      var rows = pinMenuModel(props.choices, props.pin, props.t, props.loading, props.saveFailed);
      var compact = props.compact === true;
      var options = [];
      var footer = [];
      for (var i = 0; i < rows.length; i += 1) {
        var row = rows[i];
        if (row.kind === "option") {
          options.push(pinOptionElement(row, props.onSelect));
          continue;
        }
        if (row.kind === "note") {
          // 空间被压扁时省略底部说明：选项才是用户来这个菜单里做的事，
          // 「不会自动切换」在徽章 tooltip 和「自动」项的 tooltip 里仍在说。
          if (!compact) {
            footer.push(React.createElement("div", { key: row.key, style: MENU_NOTE_STYLE }, row.text));
          }
          continue;
        }
        if (row.kind === "error" && row.key === "save") {
          // 保存失败要看得见：紧凑时放进滚动区，否则放到底部。
          (compact ? options : footer).push(React.createElement("div", {
            key: row.key,
            role: "alert",
            style: compact ? PIN_ERROR_STYLE : MENU_FOOTER_ERROR_STYLE,
          }, row.text));
          continue;
        }
        var style = row.kind === "error" ? PIN_ERROR_STYLE
          : row.kind === "group" ? PIN_GROUP_STYLE : PIN_STATUS_STYLE;
        options.push(React.createElement("div", {
          key: row.key,
          role: row.kind === "error" ? "alert" : undefined,
          style: style,
        }, row.text));
      }
      var children = [
        React.createElement("style", { key: "css" }, PIN_CSS),
        React.createElement("div", {
          key: "options",
          role: "listbox",
          id: props.menuId,
          "aria-label": props.t("pin.menuLabel"),
          style: MENU_LIST_STYLE,
        }, options),
      ];
      if (footer.length > 0) {
        children.push(React.createElement("div", {
          key: "footer",
          "data-dsh-model-router-menu-footer": "true",
          style: MENU_FOOTER_STYLE,
        }, footer));
      }
      return React.createElement("div", {
        key: "menu",
        "data-dsh-model-router-menu": "true",
        // Before the containing block has been measured the card would land at
        // the wrong place for one frame, so it stays hidden until then.
        style: props.placement === null || props.placement === undefined
          ? Object.assign({}, MENU_STYLE, { visibility: "hidden" })
          : Object.assign({}, MENU_STYLE, props.placement),
        onClick: function (event) { event.stopPropagation(); },
      }, children);
    }

    /** Props-provided translator when available, else a browser-locale copy. */
    function translatorForProps(props) {
      if (props !== null && props !== undefined && typeof props.t === "function") return props.t;
      var dict = dictionaryFor(
        typeof navigator === "object" && navigator !== null ? navigator.language : "",
      );
      return function (key) {
        return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
      };
    }

    function RouterRouteLine(props) {
      var sessionId = props === null || props === undefined ? undefined : props.sessionId;
      var hash = React.useMemo(function () {
        if (sessionId === null || sessionId === undefined || String(sessionId) === "") return "";
        return sessionHash(String(sessionId));
      }, [sessionId]);
      var t = translatorForProps(props);

      var state = React.useState(null);
      var route = state[0];
      var setRoute = state[1];

      var pinState = React.useState(null);
      var pin = pinState[0];
      var setPin = pinState[1];

      var enabledState = React.useState(true);
      var enabled = enabledState[0];
      var setEnabled = enabledState[1];

      var openState = React.useState(false);
      var open = openState[0];
      var setOpen = openState[1];

      var placementState = React.useState(null);
      var placement = placementState[0];
      var setPlacement = placementState[1];

      var choicesState = React.useState(null);
      var choices = choicesState[0];
      var setChoices = choicesState[1];

      var loadingState = React.useState(false);
      var loading = loadingState[0];
      var setLoading = loadingState[1];

      var saveFailedState = React.useState(false);
      var saveFailed = saveFailedState[0];
      var setSaveFailed = saveFailedState[1];

      var hoverState = React.useState(false);
      var hovered = hoverState[0];
      var setHovered = hoverState[1];

      var rootRef = React.useRef(null);
      var probeTopLeftRef = React.useRef(null);
      var probeBottomRightRef = React.useRef(null);
      var menuId = "dsh-model-router-pin-menu-" + (hash === "" ? "session" : hash);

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

      // The pin lives in host memory. Load it once per session, and again
      // whenever the menu opens so another tab's lock shows up here too.
      React.useEffect(function () {
        if (hash === "") return undefined;
        var disposed = false;
        var controller = typeof AbortController === "function" ? new AbortController() : undefined;
        fetchJson(PIN_CHANNEL + "?session=" + encodeURIComponent(hash), {
          cache: "no-store",
          signal: controller === undefined ? undefined : controller.signal,
        }).then(function (result) {
          if (disposed || result === null || result.ok !== true) return;
          setPin(result.pin === null || result.pin === undefined ? null : String(result.pin));
        });
        return function () {
          disposed = true;
          if (controller !== undefined) controller.abort();
        };
      }, [hash]);

      React.useEffect(function () {
        if (!open || hash === "") return undefined;
        var disposed = false;
        var controller = typeof AbortController === "function" ? new AbortController() : undefined;
        var signal = controller === undefined ? undefined : controller.signal;
        setLoading(true);
        setSaveFailed(false);
        fetchJson(INSTANCES_CHANNEL, { cache: "no-store", signal: signal }).then(function (payload) {
          if (disposed) return;
          setChoices(buildPinChoices(payload));
          setLoading(false);
        });
        fetchJson(PIN_CHANNEL + "?session=" + encodeURIComponent(hash), {
          cache: "no-store",
          signal: signal,
        }).then(function (result) {
          if (disposed || result === null || result.ok !== true) return;
          setPin(result.pin === null || result.pin === undefined ? null : String(result.pin));
        });
        return function () {
          disposed = true;
          if (controller !== undefined) controller.abort();
        };
      }, [open, hash]);

      React.useEffect(function () {
        if (!open) return undefined;
        return watchPinMenu({
          document: typeof document === "object" && document !== null ? document : null,
          window: typeof window === "object" && window !== null ? window : null,
          root: function () { return rootRef.current; },
          follow: function () { setPlacement(planPlacement()); },
          close: function () { setOpen(false); },
        });
      }, [open]);

      // Measure as soon as the card is in the DOM: the badge rect, the viewport
      // (client size, because a classic scrollbar shrinks it), and the real
      // containing block of a fixed element. The probes only exist while open.
      var layoutEffect = typeof React.useLayoutEffect === "function"
        ? React.useLayoutEffect
        : React.useEffect;
      layoutEffect(function () {
        if (!open) {
          if (placement !== null) setPlacement(null);
          return undefined;
        }
        setPlacement(planPlacement());
        return undefined;
      }, [open, hash]);

      function planPlacement() {
        var viewport = readViewport();
        var anchor = { left: MENU_MARGIN, top: 0, right: MENU_MARGIN, bottom: 0, width: 0, height: 0 };
        try {
          var rootRect = readRect(rootRef.current);
          if (rootRect !== null) anchor = rootRect;
          return pinMenuLayout(anchor, viewport, readContainingBlock());
        } catch (error) {
          return pinMenuLayout(anchor, viewport, null);
        }
      }

      /** Convert the two 1px probes into the fixed element's containing block. */
      function readContainingBlock() {
        return containingBlockFrom(
          readRect(probeTopLeftRef.current),
          readRect(probeBottomRightRef.current),
        );
      }

      function toggle() {
        if (open) {
          setOpen(false);
          return;
        }
        if (hash === "") return;
        setOpen(true);
      }

      function onKeyDown(event) {
        if (open) return;
        if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown") return;
        event.preventDefault();
        toggle();
      }

      function selectPin(value) {
        if (hash === "") return;
        setSaveFailed(false);
        fetchJson(PIN_CHANNEL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: hash, pin: value }),
          cache: "no-store",
        }).then(function (result) {
          if (result === null || result.ok !== true) {
            setSaveFailed(true);
            return;
          }
          setPin(result.pin === null || result.pin === undefined ? null : String(result.pin));
          setOpen(false);
          try {
            rootRef.current?.focus?.();
          } catch (error) {
            // Focus restoration is a keyboard nicety, never a failure.
          }
        });
      }

      if (!enabled) return null;

      var badge = badgePresentation(route, pin);
      var title = badge.label;
      if (badge.pinState === "locked") title = t("pin.lockedHint") + " · " + badge.label;
      else if (badge.pinState === "mismatch") {
        title = t("pin.mismatchHint") + " · " + badge.lockedTo + " / " + badge.label;
      }

      var rootStyle = badge.pinState === "mismatch"
        ? BADGE_MISMATCH_STYLE
        : badge.pinState === "locked" ? BADGE_LOCK_STYLE : BADGE_STYLE;
      if (open) {
        rootStyle = badge.pinState === "mismatch"
          ? BADGE_MISMATCH_STYLE_OPEN
          : badge.pinState === "locked" ? BADGE_LOCK_STYLE_OPEN : BADGE_STYLE_OPEN;
      } else if (hovered) {
        rootStyle = Object.assign({}, rootStyle, {
          background: "var(--dsw-alias-bg-layer-3, rgba(128, 128, 128, 0.16))",
          opacity: badge.pinState === "none" ? "0.8" : "1",
        });
      }

      var rootProps = {
        "data-dsh-model-router": "true",
        "data-pin-state": badge.pinState,
        title: title,
        role: "combobox",
        tabIndex: 0,
        "aria-haspopup": "listbox",
        "aria-expanded": open ? "true" : "false",
        "aria-label": title,
        ref: rootRef,
        style: rootStyle,
        onClick: toggle,
        onKeyDown: onKeyDown,
        onMouseEnter: function () { setHovered(true); },
        onMouseLeave: function () { setHovered(false); },
      };
      if (open) rootProps["aria-controls"] = menuId;

      var marker = badge.pinState === "none"
        ? null
        : badge.pinState === "mismatch" ? alertIcon() : lockIcon();
      var label = badge.pinState === "none"
        ? badge.label
        : React.createElement("span", { key: "label", style: BADGE_LABEL_STYLE }, badge.label);

      if (!open) {
        return badge.pinState === "none"
          ? React.createElement("div", rootProps, badge.label)
          : React.createElement("div", rootProps, [marker, label]);
      }

      var probes = [
        React.createElement("div", {
          key: "probe-top-left",
          ref: probeTopLeftRef,
          "aria-hidden": "true",
          style: PROBE_TOP_LEFT_STYLE,
        }),
        React.createElement("div", {
          key: "probe-bottom-right",
          ref: probeBottomRightRef,
          "aria-hidden": "true",
          style: PROBE_BOTTOM_RIGHT_STYLE,
        }),
      ];
      var menu = pinMenuElement({
        t: t,
        choices: choices,
        pin: pin,
        loading: loading,
        saveFailed: saveFailed,
        placement: placement === null || placement === undefined ? null : placement.style,
        compact: placement !== null && placement !== undefined && placement.compact === true,
        menuId: menuId,
        onSelect: selectPin,
      });
      return badge.pinState === "none"
        ? React.createElement("div", rootProps, [badge.label].concat(probes, [menu]))
        : React.createElement("div", rootProps, [marker, label].concat(probes, [menu]));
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
        var t = translatorOf(ctx);
        return ctx.slots.register({
          name: SLOT_NAME,
          id: ROW_ID,
          order: order,
          inject: function () {
            return { t: t };
          },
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
    exports.buildPinChoices = buildPinChoices;
    exports.badgePresentation = badgePresentation;
    exports.pinMenuModel = pinMenuModel;
    exports.pinMenuLayout = pinMenuLayout;
    exports.containingBlockFrom = containingBlockFrom;
    exports.watchPinMenu = watchPinMenu;
    exports.badgeAnchorVisible = badgeAnchorVisible;
    exports.identityContainingBlock = identityContainingBlock;
    exports.pinErrorKey = pinErrorKey;
    exports.resolveEntryId = resolveEntryId;
    exports.secretConfigured = secretConfigured;
    exports.dictionaries = { zh: zh, en: en };
    return module.exports;
  },
});