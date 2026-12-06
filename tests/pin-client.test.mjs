import test from "node:test";
import assert from "node:assert/strict";
import { loadClientBundle } from "./helpers.mjs";

function flattenText(node) {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (node === null || node === undefined || typeof node !== "object") return "";
  const children = Array.isArray(node.children) ? node.children : [];
  return children.map(flattenText).join("");
}

function zhTranslator(bundle) {
  return (key) => bundle.dictionaries.zh[key] ?? key;
}

/** The stub renders child arrays verbatim, so walk them flattened. */
function kids(node) {
  const list = Array.isArray(node?.children) ? node.children.flat(Infinity) : [];
  return list.filter((child) => child !== null && child !== undefined && typeof child === "object");
}

test("pin choices keep Automatic out of the payload and deduplicate instance names", () => {
  const bundle = loadClientBundle();
  const choices = bundle.buildPinChoices({
    ok: true,
    groups: [
      { protocol: "anthropic", names: [" alpha ", "beta", "alpha", ""] },
      { protocol: "openai", names: ["gamma", "beta"] },
      { protocol: "empty", names: [] },
      "junk",
      { protocol: "broken" },
    ],
  });
  assert.equal(choices.ok, true);
  assert.deepEqual(choices.names, ["alpha", "beta", "gamma"]);
  assert.deepEqual(choices.groups, [
    { protocol: "anthropic", names: ["alpha", "beta"] },
    { protocol: "openai", names: ["gamma"] },
  ]);
});

test("a failed or missing instance payload still yields a usable error code", () => {
  const bundle = loadClientBundle();
  assert.deepEqual(bundle.buildPinChoices(null), {
    ok: false,
    error: "unavailable",
    groups: [],
    names: [],
  });
  assert.deepEqual(bundle.buildPinChoices(undefined), {
    ok: false,
    error: "unavailable",
    groups: [],
    names: [],
  });
  assert.deepEqual(bundle.buildPinChoices({ ok: false, error: "unauthorized" }), {
    ok: false,
    error: "unauthorized",
    groups: [],
    names: [],
  });
  assert.equal(bundle.pinErrorKey("unauthorized"), "pin.error.unauthorized");
  assert.equal(bundle.pinErrorKey("network"), "pin.error.network");
  assert.equal(bundle.pinErrorKey("something-new"), "pin.error.unavailable");
});

test("the menu model renders Automatic plus every configured instance", () => {
  const bundle = loadClientBundle();
  const t = zhTranslator(bundle);
  const choices = bundle.buildPinChoices({
    ok: true,
    groups: [{ protocol: "anthropic", names: ["alpha", "beta", "gamma"] }],
  });
  const rows = bundle.pinMenuModel(choices, null, t, false, false);
  assert.deepEqual(
    rows.filter((row) => row.kind === "option").map((row) => row.label),
    ["自动", "alpha", "beta", "gamma"],
  );
  const auto = rows.find((row) => row.kind === "option");
  assert.equal(auto.value, null);
  assert.equal(auto.selected, true);
  assert.match(rows.find((row) => row.kind === "note").text, /不会自动切换/);
});

test("the menu marks exactly one selection and groups multi-protocol lists", () => {
  const bundle = loadClientBundle();
  const t = zhTranslator(bundle);
  const single = bundle.buildPinChoices({
    ok: true,
    groups: [{ protocol: "anthropic", names: ["alpha", "beta", "gamma"] }],
  });
  const rows = bundle.pinMenuModel(single, "beta", t, false, false);
  const selected = rows.filter((row) => row.kind === "option" && row.selected);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].value, "beta");
  assert.equal(rows.some((row) => row.kind === "group"), false, "one protocol needs no header");

  const multi = bundle.buildPinChoices({
    ok: true,
    groups: [
      { protocol: "anthropic", names: ["alpha"] },
      { protocol: "openai", names: ["gamma"] },
    ],
  });
  const multiRows = bundle.pinMenuModel(multi, null, t, false, false);
  assert.ok(multiRows.some((row) => row.kind === "group" && row.text === "anthropic"));
  assert.ok(multiRows.some((row) => row.kind === "group" && row.text === "openai"));
});

test("loading, empty, error, save-failure, and stale-pin rows are represented", () => {
  const bundle = loadClientBundle();
  const t = zhTranslator(bundle);

  const loading = bundle.pinMenuModel(null, null, t, true, false);
  assert.ok(loading.some((row) => row.kind === "status" && row.key === "loading"));

  const empty = bundle.pinMenuModel(bundle.buildPinChoices({ ok: true, groups: [] }), null, t, false, false);
  assert.ok(empty.some((row) => row.kind === "status" && row.key === "empty"));

  const failed = bundle.pinMenuModel(
    bundle.buildPinChoices({ ok: false, error: "unauthorized" }),
    "beta",
    t,
    false,
    false,
  );
  assert.ok(failed.some((row) => row.kind === "error" && /凭据/.test(row.text)));
  const current = failed.find((row) => row.kind === "option" && row.key === "current");
  assert.ok(current, "a pin must stay visible even when the list failed");
  assert.equal(current.value, "beta");
  assert.equal(current.selected, true);

  const choices = bundle.buildPinChoices({
    ok: true,
    groups: [{ protocol: "anthropic", names: ["alpha"] }],
  });
  assert.ok(bundle.pinMenuModel(choices, null, t, false, true)
    .some((row) => row.kind === "error" && row.key === "save"));

  const stale = bundle.pinMenuModel(choices, "gone", t, false, false);
  const staleRow = stale.find((row) => row.kind === "option" && row.key === "current");
  assert.equal(staleRow.value, "gone");
  assert.match(staleRow.meta, /不在当前清单/);
});

test("badgePresentation distinguishes automatic, locked, and mismatched routes", () => {
  const bundle = loadClientBundle();
  assert.deepEqual(bundle.badgePresentation(null, null), {
    label: "—",
    pinState: "none",
    lockedTo: null,
  });
  assert.deepEqual(bundle.badgePresentation({ instName: "alpha", upstreamModel: "model-a" }, null), {
    label: "alpha → model-a",
    pinState: "none",
    lockedTo: null,
  });
  assert.deepEqual(bundle.badgePresentation({ instName: "alpha", upstreamModel: "model-a" }, "alpha"), {
    label: "alpha → model-a",
    pinState: "locked",
    lockedTo: "alpha",
  });
  assert.equal(
    bundle.badgePresentation({ instName: "alpha", upstreamModel: "model-a" }, "beta").pinState,
    "mismatch",
  );
  assert.deepEqual(bundle.badgePresentation(null, "beta"), {
    label: "beta",
    pinState: "locked",
    lockedTo: "beta",
  });
});

test("a pinned badge renders a lock and the non-switching tooltip", () => {
  const bundle = loadClientBundle({
    route: { instName: "alpha", upstreamModel: "model-a" },
    pin: "alpha",
  });
  const t = zhTranslator(bundle);
  const element = bundle.RouterRouteLine({ sessionId: "session-x", t });
  assert.equal(element.props["data-pin-state"], "locked");
  assert.match(element.props.title, /不会自动切换/);
  assert.match(flattenText(element), /alpha → model-a/);
});

test("a pinned badge whose route diverged renders the warning state", () => {
  const bundle = loadClientBundle({
    route: { instName: "alpha", upstreamModel: "model-a" },
    pin: "beta",
  });
  const t = zhTranslator(bundle);
  const element = bundle.RouterRouteLine({ sessionId: "session-x", t });
  assert.equal(element.props["data-pin-state"], "mismatch");
  assert.match(element.props.title, /不一致/);
  assert.match(flattenText(element), /alpha → model-a/);
});

test("an automatic badge keeps the exact old markup", () => {
  const bundle = loadClientBundle();
  const element = bundle.RouterRouteLine({ sessionId: "session-x" });
  assert.equal(element.props["data-pin-state"], "none");
  assert.deepEqual(element.children, ["—"]);
  assert.equal(element.props.title, "—");
});

test("the popover opens below the badge whenever that avoids the composer", () => {
  const bundle = loadClientBundle({ viewport: { width: 1024, height: 768 } });

  const below = bundle.pinMenuPosition({ left: 400, top: 300, bottom: 316, width: 120 });
  assert.equal(below.top, "322px", "it must not cover the input above the badge");
  assert.equal(below.bottom, undefined);
  assert.equal(below.maxHeight, "260px");

  const above = bundle.pinMenuPosition({ left: 400, top: 700, bottom: 716, width: 120 });
  assert.equal(above.top, undefined, "there is no room below, so the only side left is above");
  assert.equal(above.bottom, "74px");

  const clamped = bundle.pinMenuPosition({ left: 150, top: 200, bottom: 216, width: 120 });
  assert.equal(clamped.width, "200px");
  assert.ok(parseFloat(clamped.left) >= 8);

  const defaults = loadClientBundle({ viewport: {} });
  assert.equal(defaults.pinMenuPosition(null).maxHeight, "260px");
});

test("the open badge renders an opaque card with a scrollable list and a pinned note", () => {
  const payload = {
    ok: true,
    groups: [{ protocol: "anthropic", names: ["router-a/release", "router-b/express"] }],
  };
  const choices = loadClientBundle().buildPinChoices(payload);
  const bundle = loadClientBundle({
    route: { instName: "router-a/release", upstreamModel: "deepseek-v3" },
    pin: "router-a/release",
    states: [
      true,
      true,
      { left: 400, top: 300, bottom: 316, width: 120 },
      choices,
      false,
      false,
      false,
    ],
    viewport: { width: 1024, height: 768 },
  });
  const t = zhTranslator(bundle);
  const root = bundle.RouterRouteLine({ sessionId: "session-x", t });

  assert.equal(root.props.style.opacity, "1", "the badge must not dim the popover with opacity");
  const menu = kids(root).at(-1);
  assert.equal(menu.props.style.position, "fixed");
  assert.equal(menu.props.style.whiteSpace, "normal", "the note must be able to wrap");

  const card = kids(menu);
  const listbox = card.find((child) => child.props.role === "listbox");
  const footer = card.at(-1);
  assert.ok(listbox, "the options live in a scrollable listbox");
  assert.match(flattenText(footer), /不会自动切换/);
  assert.equal(flattenText(listbox).includes("不会自动切换"), false);
  const options = kids(listbox).filter((child) => child.props.role === "option");
  assert.deepEqual(
    options.map((child) => flattenText(child).replace("✓", "")),
    ["自动", "router-a/release", "router-b/express"],
  );
  assert.equal(
    options.filter((child) => child.props["aria-selected"] === "true").length,
    1,
    "exactly one row is selected",
  );
});

test("the badge seat receives a translator from the host", async () => {
  const bundle = loadClientBundle();
  const injected = [];
  const registered = [];
  const ctx = {
    slots: {
      inject(key, callback) {
        injected.push({ key, callback });
      },
      register(options, component) {
        registered.push({ options, component });
        return () => {};
      },
    },
    get(name) {
      if (name !== "locale") return undefined;
      return { getSnapshot: () => ({ active: "zh" }) };
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, enabled: true, order: 25 }),
  });
  try {
    await bundle.apply(ctx);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(injected.length, 1);
  injected[0].callback();
  assert.equal(registered.length, 1);
  const props = registered[0].options.inject();
  assert.equal(typeof props.t, "function");
  assert.equal(props.t("pin.auto"), "自动");
  assert.match(props.t("pin.note"), /不会自动切换/);
});