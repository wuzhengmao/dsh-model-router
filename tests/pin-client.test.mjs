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
    { protocol: "openai", names: ["gamma", "beta"] },
  ], "同名实例在不同协议下各自保留，只在协议内去重");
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

// ---------------------------------------------------------------------
// 位置用例：一律按几何关系断言。pinMenuLayout 返回 style（写进 CSS 的值，
// 单位是 fixed 真实包含块的坐标系）与 rect（期望的视口矩形）。rectFromStyle
// 再把 style 按同一个包含块换算回视口坐标，等价于浏览器实测到的矩形。
// ---------------------------------------------------------------------
const VIEWPORT = { width: 1600, height: 900 };

function badgeRect(left, top, width, height) {
  return {
    left, top, width, height,
    right: left + width,
    bottom: top + height,
  };
}

function identityBlock(viewport) {
  return {
    left: 0, top: 0, right: viewport.width, bottom: viewport.height, scaleX: 1, scaleY: 1,
  };
}

/** 把 CSS 数值换算回视口矩形（浏览器里应当实测到同一个盒子）。 */
function rectFromStyle(style, block, viewport) {
  const cb = block ?? identityBlock(viewport);
  const width = parseFloat(style.width) * cb.scaleX;
  const height = parseFloat(style.maxHeight) * cb.scaleY;
  const left = cb.left + parseFloat(style.left) * cb.scaleX;
  const top = style.top === undefined
    ? cb.bottom - parseFloat(style.bottom) * cb.scaleY - height
    : cb.top + parseFloat(style.top) * cb.scaleY;
  return { left, top, width, height, right: left + width, bottom: top + height };
}

function overlapsX(menu, badge) {
  return Math.min(menu.right, badge.right) - Math.max(menu.left, badge.left);
}
function insideViewport(menu, viewport) {
  return menu.left >= 0 && menu.top >= 0 && menu.right <= viewport.width && menu.bottom <= viewport.height;
}
/** 菜单与徽章相邻边缘的间距：在下方时是 menu.top - badge.bottom，在上方时反过来。 */
function edgeGap(menu, badge) {
  return menu.top >= badge.bottom ? menu.top - badge.bottom : badge.top - menu.bottom;
}
function intersects(a, b) {
  return overlapsX(a, b) > 0 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0;
}

function assertHugged(menu, badge, viewport, side, input) {
  assert.ok(side === "above" || side === "below", `未知展开方向 ${side}`);
  assert.ok(overlapsX(menu, badge) > 0, `水平方向必须与徽章重叠，实测菜单 ${JSON.stringify(menu)}`);
  const gap = edgeGap(menu, badge);
  assert.ok(gap >= 4 && gap <= 8, `与徽章边缘的间距必须是 4~8px，实测 ${gap}`);
  assert.ok(insideViewport(menu, viewport), `菜单必须完全在视口内，实测 ${JSON.stringify(menu)}`);
  if (side === "above") {
    assert.equal(intersects(menu, badge), false, "向上展开时不能覆盖触发它的徽章");
  } else if (input !== undefined) {
    assert.equal(intersects(menu, input), false, "只有向下展开时菜单才不能压住输入框可编辑区");
  }
}

test("the bottom-right badge opens the card upward, right-aligned to the badge", () => {
  const bundle = loadClientBundle();
  const badge = badgeRect(1480, 820, 120, 28);
  const input = badgeRect(400, 700, 1200, 112);
  const plan = bundle.pinMenuLayout(badge, VIEWPORT, null);
  const menu = rectFromStyle(plan.style, null, VIEWPORT);

  // 徽章中心 1540 > 视口中线 → 右缘对齐徽章右缘（1600-200=1400），再夹进视口 1392。
  assert.equal(plan.side, "above");
  assert.equal(menu.left, 1392);
  assert.equal(menu.right, 1592);
  assert.equal(menu.bottom, 814, "820 - 6px 间距");
  assert.equal(menu.top, 554, "260px 的卡片贴着徽章上缘");
  assertHugged(menu, badge, VIEWPORT, plan.side, input);
});

test("the bottom-left badge is left-aligned to the badge", () => {
  const bundle = loadClientBundle();
  const badge = badgeRect(96, 820, 120, 28);
  const input = badgeRect(32, 700, 1200, 112);
  const plan = bundle.pinMenuLayout(badge, VIEWPORT, null);
  const menu = rectFromStyle(plan.style, null, VIEWPORT);

  assert.equal(plan.side, "above");
  assert.equal(menu.left, 96, "左半边时左缘对齐徽章左缘");
  assert.equal(menu.bottom, 814);
  assertHugged(menu, badge, VIEWPORT, plan.side, input);
});

test("a mid-viewport badge gets the full-size card above it", () => {
  const bundle = loadClientBundle();
  const badge = badgeRect(740, 420, 120, 28);
  const input = badgeRect(600, 300, 400, 120);
  const plan = bundle.pinMenuLayout(badge, VIEWPORT, null);
  const menu = rectFromStyle(plan.style, null, VIEWPORT);

  assert.equal(plan.side, "above");
  assert.equal(plan.compact, false, "空间够时不压缩");
  assert.equal(menu.height, 260);
  assert.equal(menu.top, 154);
  assertHugged(menu, badge, VIEWPORT, plan.side, input);
});

test("a badge flush against the viewport bottom still opens upward and hugs", () => {
  const bundle = loadClientBundle();
  const badge = badgeRect(1480, 884, 120, 8);
  const plan = bundle.pinMenuLayout(badge, VIEWPORT, null);
  const menu = rectFromStyle(plan.style, null, VIEWPORT);

  assert.equal(plan.side, "above");
  assertHugged(menu, badge, VIEWPORT, plan.side);
});

test("only a badge without usable room above flips the card below", () => {
  const bundle = loadClientBundle();
  const badge = badgeRect(1480, 4, 120, 28);
  const input = badgeRect(400, 320, 1200, 112);
  const plan = bundle.pinMenuLayout(badge, VIEWPORT, null);
  const menu = rectFromStyle(plan.style, null, VIEWPORT);

  assert.equal(plan.side, "below", "上方放不下时才翻到下方");
  assert.equal(menu.top, 38, "32 + 6px 间距");
  assertHugged(menu, badge, VIEWPORT, plan.side, input);
});

test("coordinates are converted into a containing block that captures fixed", () => {
  const bundle = loadClientBundle();
  const badge = badgeRect(1480, 820, 120, 28);
  // DSH 的 composerSeat 是 position: sticky + will-change: transform，实测会捕获
  // fixed 后代：它的盒子在 y=640..852，视口高度数值在那里毫无意义。
  const seat = { left: 0, top: 640, right: 1600, bottom: 852, scaleX: 1, scaleY: 1 };
  const plan = bundle.pinMenuLayout(badge, VIEWPORT, seat);
  const menu = rectFromStyle(plan.style, seat, VIEWPORT);

  assertHugged(menu, badge, VIEWPORT, plan.side, badgeRect(400, 700, 1200, 112));
  assert.equal(Math.round(menu.top), 554);

  // 上一版直接把视口数值当 fixed 坐标：bottom = 900 - (820 - 6) = 86，
  // 菜单下缘落在 seat 底边上移 86px = y 766，与徽章上缘差 54px 而不是 6px。
  const naiveBottom = VIEWPORT.height - (badge.top - PLAN_GAP);
  assert.ok(badge.top - (seat.bottom - naiveBottom) > 8, "旧算法确实会让菜单远离徽章");
});

test("the probes are read as the containing block that captures fixed", () => {
  const bundle = loadClientBundle();
  // 浏览器里实测到的两个 1px 探针（DSH composerSeat：left 280、bottom 730，视口 1574x800）
  const block = bundle.containingBlockFrom(
    { left: 280, top: 547, right: 281, bottom: 548, width: 1, height: 1 },
    { left: 1558, top: 729, right: 1559, bottom: 730, width: 1, height: 1 },
  );
  assert.deepEqual(block, {
    left: 280, top: 547, right: 1559, bottom: 730, scaleX: 1, scaleY: 1,
  });

  const viewport = { width: 1574, height: 800 };
  const badge = badgeRect(1054.9, 700, 159.3, 15);
  const plan = bundle.pinMenuLayout(badge, viewport, block);
  const menu = rectFromStyle(plan.style, block, viewport);
  assert.equal(plan.side, "above");
  assertHugged(menu, badge, viewport, plan.side);
  // 旧算法在这里会把视口数值当 seat 坐标：left 多出 seat 的 280px 原点，
  // 竖直方向把 800 - (700 - 6) = 106 写进 seat，菜单下缘落在 y 624，
  // 与徽章上缘差了 76px，不再贴着 6px 间距。
  const naiveLeft = Math.max(8, Math.min(badge.left, viewport.width - 200 - 8));
  const naiveBottom = viewport.height - (badge.top - PLAN_GAP);
  assert.ok(block.left + naiveLeft - badge.left > 200, "旧算法水平偏移必须远大于徽章宽度");
  assert.ok(badge.top - (block.bottom - naiveBottom) > 8, "旧算法竖直偏移必须超过 8px 间距");

  assert.equal(bundle.containingBlockFrom(null, { left: 0, top: 0 }), null);
});

test("the real 1574x800 composer badge opens upward and stays fully visible", () => {
  const bundle = loadClientBundle();
  const viewport = { width: 1574, height: 800 };
  const block = bundle.containingBlockFrom(
    { left: 280, top: 547, right: 281, bottom: 548, width: 1, height: 1 },
    { left: 1558, top: 729, right: 1559, bottom: 730, width: 1, height: 1 },
  );
  // 浏览器实测到的徽章矩形：位于 composer 底行右侧，可编辑区在它上方。
  const badge = {
    left: 1062.4, top: 705.0, right: 1221.7, bottom: 720.0, width: 159.3, height: 15,
  };
  const plan = bundle.pinMenuLayout(badge, viewport, block);
  const menu = rectFromStyle(plan.style, block, viewport);

  assert.equal(plan.side, "above", "徽章上方空间充足时必须向上展开");
  assert.ok(insideViewport(menu, viewport), `卡片必须完整可见，实测 ${JSON.stringify(menu)}`);
  assert.ok(Math.abs(menu.right - badge.right) < 1e-6, "右半边时右缘对齐徽章右缘");
  assert.equal(menu.bottom, badge.top - PLAN_GAP, "底边贴住徽章上缘上方 6px");
  assert.equal(menu.top, 439);
  assertHugged(menu, badge, viewport, plan.side);
});

test("a zoomed containing block keeps the same viewport geometry", () => {
  const bundle = loadClientBundle();
  const badge = badgeRect(1480, 820, 120, 28);
  const zoomed = { left: 0, top: 0, right: 2000, bottom: 1125, scaleX: 1.25, scaleY: 1.25 };
  const plan = bundle.pinMenuLayout(badge, VIEWPORT, zoomed);
  const menu = rectFromStyle(plan.style, zoomed, VIEWPORT);

  assert.ok(parseFloat(plan.style.left) < menu.left, "写进 CSS 的数值要除以缩放系数");
  assertHugged(menu, badge, { width: 2000, height: 1125 }, plan.side, badgeRect(400, 700, 1200, 112));
});

const PLAN_GAP = 6;

test("the open badge renders an opaque card with a scrollable list and a pinned note", () => {
  const payload = {
    ok: true,
    groups: [{ protocol: "anthropic", names: ["router-a/release", "router-b/express"] }],
  };
  const helpers = loadClientBundle();
  const choices = helpers.buildPinChoices(payload);
  const placement = helpers.pinMenuLayout(
    badgeRect(740, 420, 120, 28),
    { width: 1280, height: 900 },
    null,
  );
  const bundle = loadClientBundle({
    route: { instName: "router-a/release", upstreamModel: "deepseek-v3" },
    pin: "router-a/release",
    // 顺序：route, pin, enabled, open, placement, choices, loading, saveFailed, hovered
    states: [true, true, placement, choices, false, false, false],
    viewport: { width: 1280, height: 900 },
  });
  const t = zhTranslator(bundle);
  const root = bundle.RouterRouteLine({ sessionId: "session-x", t });

  assert.equal(root.props.style.opacity, "1", "the badge must not dim the popover with opacity");
  const menu = kids(root).find((child) => child.props["data-dsh-model-router-menu"] === "true");
  assert.ok(menu, "the card is a sibling of the measuring probes");
  assert.equal(menu.props.style.position, "fixed");
  assert.equal(menu.props.style.zIndex, 2147483000, "卡片必须压在 composer 的输入框之上");
  assert.equal(menu.props.style.visibility, undefined);
  assert.equal(menu.props.style.whiteSpace, "normal", "the note must be able to wrap");
  assert.equal(menu.props.style.left, placement.style.left, "the measured placement is applied");

  const card = kids(menu);
  const listbox = card.find((child) => child.props.role === "listbox");
  const footer = card.find((child) => child.props["data-dsh-model-router-menu-footer"] === "true");
  assert.ok(listbox, "the options live in a scrollable listbox");
  assert.ok(footer, "the note lives below it");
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

test("the card stays hidden until the containing block has been measured", () => {
  const bundle = loadClientBundle({
    route: null,
    pin: null,
    states: [true, true, null, null, false, false, false],
  });
  const root = bundle.RouterRouteLine({ sessionId: "session-x", t: zhTranslator(bundle) });
  const menu = kids(root).find((child) => child.props["data-dsh-model-router-menu"] === "true");
  assert.equal(menu.props.style.visibility, "hidden");
  assert.equal(menu.props.style.top, undefined);
});

test("a cramped card above the badge drops the pinned note so the options get the room", () => {
  const helpers = loadClientBundle();
  const choices = helpers.buildPinChoices({
    ok: true,
    groups: [{ protocol: "anthropic", names: ["router-a/release", "router-b/express"] }],
  });
  // 徽章上方只剩 86px（100 - 8 - 6），不足以放下完整卡片。
  const placement = helpers.pinMenuLayout(badgeRect(1480, 100, 120, 28), VIEWPORT, null);
  assert.equal(placement.side, "above");
  assert.equal(placement.compact, true);
  const bundle = loadClientBundle({
    route: null,
    pin: "router-a/release",
    states: [true, true, placement, choices, false, false, false],
    viewport: VIEWPORT,
  });
  const root = bundle.RouterRouteLine({ sessionId: "session-x", t: zhTranslator(bundle) });
  const menu = kids(root).find((child) => child.props["data-dsh-model-router-menu"] === "true");
  const card = kids(menu);
  const listbox = card.find((child) => child.props.role === "listbox");

  assert.equal(card.some((child) => child.props["data-dsh-model-router-menu-footer"] === "true"), false);
  assert.equal(flattenText(listbox).includes("不会自动切换"), false);
  assert.deepEqual(
    kids(listbox)
      .filter((child) => child.props.role === "option")
      .map((child) => flattenText(child).replace("✓", "")),
    ["自动", "router-a/release", "router-b/express"],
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

// ---------------------------------------------------------------------
// 关闭时机：卡片内部滚动不关闭；页面滚动/尺寸变化只重算；徽章消失才关闭。
// 直接驱动导出的事件入口，用假的 document/window，不依赖真实浏览器。
// ---------------------------------------------------------------------
function createEventSink() {
  const listeners = new Map();
  return {
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      listeners.get(type)?.delete(handler);
    },
    dispatch(type, event = {}) {
      for (const handler of Array.from(listeners.get(type) ?? [])) handler(event);
    },
    count(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function menuWatcherHarness(bundle, { rect, viewport = { width: 1574, height: 800 }, rootFor } = {}) {
  const doc = createEventSink();
  const win = createEventSink();
  const state = { rect, followed: 0, closed: 0, placement: null };
  const root = {
    contains(target) {
      return target !== null && typeof target === "object" && target.insideCard === true;
    },
    getBoundingClientRect() {
      return state.rect;
    },
  };
  const stop = bundle.watchPinMenu({
    document: doc,
    window: win,
    root: typeof rootFor === "function" ? rootFor : () => root,
    viewport: () => viewport,
    follow: () => {
      state.followed += 1;
      state.placement = bundle.pinMenuLayout(state.rect, viewport, null);
    },
    close: () => { state.closed += 1; },
  });
  return { doc, win, state, stop };
}

test("scrolling inside the card keeps it open and never replans", () => {
  const bundle = loadClientBundle();
  const { win, state } = menuWatcherHarness(bundle, {
    rect: badgeRect(1062.4, 705, 159.3, 15),
  });

  win.dispatch("scroll", { target: { insideCard: true, node: "card-listbox" } });
  assert.equal(state.closed, 0, "卡片内部列表滚动不能关闭卡片");
  assert.equal(state.followed, 0, "卡片内部滚动与锚点无关，连重算都不做");
});

test("page scroll and resize keep the card open and follow the badge's new rect", () => {
  const bundle = loadClientBundle();
  const viewport = { width: 1574, height: 800 };
  const { win, state } = menuWatcherHarness(bundle, {
    rect: badgeRect(1062.4, 705, 159.3, 15),
    viewport,
  });

  win.dispatch("scroll", { target: { insideCard: false } });
  assert.equal(state.closed, 0, "页面滚动不能关闭卡片");
  assert.equal(state.followed, 1);
  assert.equal(state.placement.rect.bottom, 705 - PLAN_GAP);

  state.rect = badgeRect(1062.4, 645, 159.3, 15);
  win.dispatch("resize", {});
  assert.equal(state.closed, 0, "窗口尺寸变化不能关闭卡片");
  assert.equal(state.followed, 2);
  assert.equal(state.placement.rect.bottom, state.rect.top - PLAN_GAP, "重算后底边贴住新的徽章上缘");
  const menu = rectFromStyle(state.placement.style, null, viewport);
  assert.equal(menu.bottom, state.rect.top - PLAN_GAP, "写回 CSS 的位置同样跟得上");
});

test("the card closes only when the badge leaves the viewport or cannot be measured", () => {
  const bundle = loadClientBundle();
  const viewport = { width: 1574, height: 800 };

  // 徽章完全滚出视口下沿。
  const gone = menuWatcherHarness(bundle, {
    rect: badgeRect(1062.4, 810, 159.3, 15),
    viewport,
  });
  gone.win.dispatch("scroll", { target: { insideCard: false } });
  assert.equal(gone.state.closed, 1);
  assert.equal(gone.state.followed, 0, "锚点不可见时不再重算位置");

  // 徽章已从 DOM 移除，测量不到。
  const missing = menuWatcherHarness(bundle, { rect: null, viewport, rootFor: () => null });
  missing.win.dispatch("resize", {});
  assert.equal(missing.state.closed, 1);

  // 只露出一部分时仍然打开并重算。
  const partial = menuWatcherHarness(bundle, {
    rect: { left: 1062.4, top: 790, right: 1221.7, bottom: 805, width: 159.3, height: 15 },
    viewport,
  });
  partial.win.dispatch("scroll", { target: { insideCard: false } });
  assert.equal(partial.state.closed, 0);
  assert.equal(partial.state.followed, 1);
});

test("Escape and outside clicks still close the card", () => {
  const bundle = loadClientBundle();
  const { doc, state } = menuWatcherHarness(bundle, {
    rect: badgeRect(1062.4, 705, 159.3, 15),
  });

  doc.dispatch("keydown", { key: "Enter" });
  assert.equal(state.closed, 0);
  doc.dispatch("keydown", { key: "Escape" });
  assert.equal(state.closed, 1);

  doc.dispatch("mousedown", { target: { insideCard: true } });
  assert.equal(state.closed, 1, "卡片内部点击不关闭");
  doc.dispatch("mousedown", { target: { insideCard: false } });
  assert.equal(state.closed, 2, "卡片与徽章之外的点击关闭");
});

test("the card watcher unregisters every listener when it stops", () => {
  const bundle = loadClientBundle();
  const { doc, win, state, stop } = menuWatcherHarness(bundle, {
    rect: badgeRect(1062.4, 705, 159.3, 15),
  });
  assert.equal(doc.count("mousedown"), 1);
  assert.equal(doc.count("keydown"), 1);
  assert.equal(win.count("scroll"), 1);
  assert.equal(win.count("resize"), 1);

  stop();
  assert.equal(doc.count("mousedown"), 0);
  assert.equal(doc.count("keydown"), 0);
  assert.equal(win.count("scroll"), 0);
  assert.equal(win.count("resize"), 0);
  win.dispatch("scroll", { target: { insideCard: false } });
  assert.equal(state.followed, 0, "注销后不再响应事件");
});