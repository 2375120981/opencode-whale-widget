"use strict";

// src/parse.ts
function result(status, balances = [], available = false) {
  return { status, balances, available };
}
function parseBalance(body) {
  if (typeof body?.is_available !== "boolean" || !Array.isArray(body.balance_infos)) return result("invalid");
  const rows = /* @__PURE__ */ new Map();
  for (const row of body.balance_infos) {
    if (typeof row?.currency !== "string" || !/^[A-Z]{3}$/.test(row.currency)) continue;
    const values = [row.total_balance, row.granted_balance, row.topped_up_balance];
    if (!values.every((value) => typeof value === "string" && /^-?\d{1,15}(?:\.\d{1,10})?$/.test(value))) continue;
    const [total, granted, toppedUp] = values;
    rows.set(row.currency, { currency: row.currency, total, granted, toppedUp });
  }
  const balances = [...rows.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  return balances.length ? result("ok", balances, body.is_available) : result("invalid");
}
function readAnnualCalendar(value, year) {
  if (!value || typeof value !== "object" || !("year" in value) || value.year !== year) return void 0;
  if (!("papers" in value) || !Array.isArray(value.papers) || !value.papers.some((paper) => {
    return typeof paper === "string" && /^https:\/\/(?:[a-z0-9-]+\.)*gov\.cn\//i.test(paper);
  })) return void 0;
  if (!("days" in value) || !Array.isArray(value.days) || value.days.length > 100) return void 0;
  const days = {};
  for (const entry of value.days) {
    const date = entry?.date;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || typeof entry.isOffDay !== "boolean") return void 0;
    const timestamp = Date.parse(`${date}T00:00:00Z`);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return void 0;
    if (Math.abs(Number(date.slice(0, 4)) - year) > 1) return void 0;
    if (days[date] !== void 0 && days[date] !== entry.isOffDay) return void 0;
    days[date] = entry.isOffDay;
  }
  return days[`${year}-10-01`] === true ? days : void 0;
}

// src/pricing.ts
var hour = 36e5;
var beijingOffset = 8 * hour;
var day = 24 * hour;
var peakHours = [[9, 12], [14, 18]];
var holidayRanges = [
  ["2026-01-01", "2026-01-03"],
  ["2026-02-15", "2026-02-23"],
  ["2026-04-04", "2026-04-06"],
  ["2026-05-01", "2026-05-05"],
  ["2026-06-19", "2026-06-21"],
  ["2026-09-25", "2026-09-27"],
  ["2026-10-01", "2026-10-07"],
  ["2027-01-01", "2027-01-03"],
  ["2027-02-05", "2027-02-13"],
  ["2027-04-03", "2027-04-05"],
  ["2027-05-01", "2027-05-05"],
  ["2027-06-09", "2027-06-09"],
  ["2027-09-15", "2027-09-15"],
  ["2027-10-01", "2027-10-07"]
];
function beijingYear(timestamp) {
  return new Date(timestamp + beijingOffset).getUTCFullYear();
}
function holidayOn(date, year, calendar) {
  const listed = calendar[year + 1]?.[date] ?? calendar[year]?.[date] ?? calendar[year - 1]?.[date];
  if (listed !== void 0) return listed;
  if (calendar[year]) return false;
  if (year === 2026 || year === 2027) return holidayRanges.some(([first, last]) => first <= date && date <= last);
  return void 0;
}
function peakStatus(timestamp, calendar) {
  const local = new Date(timestamp + beijingOffset);
  const weekday = local.getUTCDay();
  const currentHour = local.getUTCHours();
  if (weekday === 0 || weekday === 6 || !peakHours.some(([start, end]) => start <= currentHour && currentHour < end)) {
    return { peak: false, provisional: false };
  }
  const holiday = holidayOn(local.toISOString().slice(0, 10), local.getUTCFullYear(), calendar);
  return { peak: holiday !== true, provisional: holiday === void 0 };
}
function isPeak(timestamp, calendar = {}) {
  return peakStatus(timestamp, calendar).peak;
}
function isProvisionalPeak(timestamp, calendar = {}) {
  return peakStatus(timestamp, calendar).provisional;
}
function nextPeakChange(timestamp, calendar = {}) {
  const current = isPeak(timestamp, calendar);
  const midnight = Math.floor((timestamp + beijingOffset) / day) * day - beijingOffset;
  for (let date = midnight; date <= midnight + 12 * day; date += day) {
    for (const boundary of peakHours.flat()) {
      const candidate = date + boundary * hour;
      if (candidate > timestamp && isPeak(candidate, calendar) !== current) return candidate;
    }
  }
}
function lastCompletedTurn(messages, revertID) {
  let end = revertID ? messages.findIndex((message) => message.id === revertID) : messages.length;
  for (let index = end - 1; index >= 0; index--) {
    if (messages[index].type !== "user") continue;
    const entries = messages.slice(index + 1, end);
    end = index;
    const steps = entries.filter((item) => item.type === "assistant");
    const last = steps.at(-1);
    if (!last) continue;
    const idleAfterLast = entries.slice(entries.lastIndexOf(last) + 1).some((item) => item.type === "idle");
    if (idleAfterLast || typeof last.time.completed === "number" && last.finish && last.finish !== "tool-calls") return steps;
  }
}
var flashModels = /* @__PURE__ */ new Set(["deepseek-flash", "deepseek-v4-flash", "deepseek-v4-flash-vision-exp", "deepseek-v4.1-flash", "deepseek-v4.1-flash-1017"]);
var freeModels = /* @__PURE__ */ new Set(["deepseek-v4.1-flash-free", "deepseek-v4-flash-free"]);
var pricingStart = Date.parse("2026-09-19T00:00:00+08:00");
function estimateTurn(steps, models, providers, integrationID, calendar = {}) {
  let amount2 = 0;
  let estimated = false;
  for (const step of steps) {
    const route = step.model.providerID;
    const model = models.find((item) => item.providerID === route && item.id === step.model.id);
    const provider = providers.find((item) => item.id === route);
    const modelID = (model?.modelID ?? step.model.id).toLowerCase();
    const free = (route === "opencode" || provider?.canonical === "opencode") && freeModels.has(step.model.id.toLowerCase());
    if (free && (step.cost === void 0 || step.cost === 0)) continue;
    const baseURL = model?.settings?.baseURL ?? provider?.settings?.baseURL;
    const defaultDeepSeek = route === "deepseek" || provider?.canonical === "deepseek" || provider?.integrationID === integrationID;
    const direct = typeof baseURL === "string" ? URL.canParse(baseURL) && new URL(baseURL).hostname === "api.deepseek.com" : defaultDeepSeek;
    const rate = flashModels.has(modelID) ? { hit: 0.02, miss: 1, output: 4 } : modelID === "deepseek-v4-pro" ? { hit: 0.15, miss: 4.5, output: 13.5 } : void 0;
    if (!direct || !rate || step.time.created < pricingStart || !step.tokens) return void 0;
    const { input, output, reasoning, cache } = step.tokens;
    const period = peakStatus(step.time.created, calendar);
    if (period.provisional) return void 0;
    const peakMultiplier = period.peak ? 2 : 1;
    amount2 += peakMultiplier * ((input + cache.write) * rate.miss + cache.read * rate.hit + (output + reasoning) * rate.output) / 1e6;
    estimated = true;
  }
  return { amount: amount2, estimated };
}

// src/desktop.ts
var plugin = require("@opencode/plugin");
var ui = require("@opencode/ui");
var clamp = (n, min, max) => Math.max(min, Math.min(n, max));
var two = (n) => String(n).padStart(2, "0");
function countdown(ms) {
  const s = Math.ceil(ms / 1e3);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(two).join(":");
}
function amount(n) {
  return Number(n).toFixed(6).replace(/(\.\d\d\d*?)0+$/, "$1");
}
module.exports = plugin.defineWindow((ctx) => {
  const { Server, Http, Store, System, Sessions, Composer, Images } = ctx.services;
  const integration = typeof ctx.options?.integrationID === "string" ? ctx.options.integrationID : "deepseek";
  const prefs = Store.Value("position", { left: false, y: 1, size: 72 });
  const cache = Store.Value("holidays", { at: 0, days: {} });
  const whale = Images.Load("src/assets/whale.png");
  let pos = prefs.Get(), calendar = cache.Get().days;
  let rows = [];
  let error = "", loading = false, updated = "", cost = "\u2014", sessionKey = "";
  let width = 0, height = 0, resize = false, hold = 0, moving = false;
  let point;
  let start = { x: 0, y: 0, left: 0, top: 0, size: 0 };
  const refresh = () => {
    if (!task.signal.aborted) slot.Refresh();
  };
  async function get(path, session) {
    const res = await Server.RequestAsync(
      "GET",
      "/api/" + path,
      void 0,
      { timeout: 10, directory: session?.directory, server: session?.serverId }
    );
    if (!res.ok) throw Error("OpenCode request failed");
    return res.json?.data ?? res.json;
  }
  async function balance() {
    if (loading) return;
    loading = true;
    refresh();
    try {
      if (!Server.IsLocal()) {
        error = "\u8BF7\u8FDE\u63A5\u672C\u5730 OpenCode \u670D\u52A1";
        return;
      }
      const credentials = await get("credential");
      const value = credentials.find((c) => c.active && c.integrationID === integration)?.value;
      if (value?.type !== "key" || !value.key?.trim()) {
        error = "\u8BF7\u8FDE\u63A5 DeepSeek \u5B98\u65B9 API Key";
        rows = [];
        return;
      }
      const res = await Http.FetchAsync({
        url: "https://api.deepseek.com/user/balance",
        timeout: 10,
        headers: { Authorization: "Bearer " + value.key.trim(), Accept: "application/json" }
      });
      if (!res.ok) {
        error = [401, 403].includes(res.status) ? "\u8BF7\u68C0\u67E5 DeepSeek API Key" : res.status === 429 ? "\u8BF7\u6C42\u9891\u7E41\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5" : "\u4F59\u989D\u67E5\u8BE2\u5931\u8D25\uFF0C\u70B9\u51FB\u91CD\u8BD5";
        return;
      }
      const data = parseBalance(res.json ?? JSON.parse(res.text));
      if (data.status !== "ok") {
        error = "\u4F59\u989D\u6570\u636E\u65E0\u6548";
        return;
      }
      rows = data.balances;
      error = data.available ? "" : "\u8D26\u6237\u4F59\u989D\u4E0D\u8DB3";
      updated = new Date(System.Now() + 288e5).toISOString().slice(11, 16);
    } catch {
      error = "\u65E0\u6CD5\u83B7\u53D6\u4F59\u989D\uFF0C\u70B9\u51FB\u91CD\u8BD5";
    } finally {
      loading = false;
      refresh();
    }
  }
  async function holidays() {
    const now = System.Now();
    if (now - cache.Get().at < 864e5) return;
    const year = beijingYear(now);
    const days = { ...calendar };
    let changed = false;
    for (const y of [year, year + 1]) {
      for (const base of ["https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/", "https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/"]) {
        try {
          const res = await Http.FetchAsync({ url: base + y + ".json", timeout: 4 });
          const dates = res.ok && readAnnualCalendar(res.json ?? JSON.parse(res.text), y);
          if (dates) {
            days[y] = dates;
            changed = true;
            break;
          }
        } catch {
        }
      }
    }
    if (changed) {
      calendar = days;
      cache.Set({ at: now, days });
      sessionKey = "";
    }
  }
  async function turn() {
    const s = Sessions.Routed();
    if (!s) {
      sessionKey = "";
      cost = "\u2014";
      return;
    }
    const key = [s.serverId, s.id, s.messagesVersion, s.version].join("/");
    if (key === sessionKey || s.busy) return;
    sessionKey = key;
    cost = "\u2014";
    try {
      const path = "session/" + Server.EncodeUri(s.id);
      const [messages, info] = await Promise.all([get(path + "/message?order=desc&limit=100", s), get(path, s)]);
      const list = messages.map((m) => m.info ?? m);
      if (list[0]?.id > list.at(-1)?.id) list.reverse();
      const steps = lastCompletedTurn(list, info?.revert?.messageID);
      if (!steps) return;
      const [models, providers] = await Promise.all([get("model", s), get("provider", s)]);
      const result2 = estimateTurn(steps, models, providers, integration, calendar);
      if (key === sessionKey && result2 && Number.isFinite(result2.amount))
        cost = (result2.estimated ? "\u2248 \xA5" : "\xA5") + amount(result2.amount);
    } catch {
    }
  }
  function drag(e) {
    const x = e.x ?? 0, y = e.y ?? 0;
    if (e.phase === "down") {
      moving = false;
      start = { x, y, left: pos.left ? 14 : width - pos.size - 14, top: 58 + pos.y * Math.max(0, height - pos.size - 72), size: pos.size };
      hold = setTimeout(() => {
        if (!moving) {
          resize = true;
          refresh();
        }
      }, 500);
      return;
    }
    const dx = x - start.x, dy = y - start.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) moving = true;
    if (moving) {
      clearTimeout(hold);
      if (resize) pos = { ...pos, size: clamp(start.size - dy + (pos.left ? dx : -dx), 44, 160) };
      else point = { x: clamp(start.left + dx, 14, width - pos.size - 14), y: clamp(start.top + dy, 58, height - pos.size - 14) };
    }
    if (e.phase === "up") {
      clearTimeout(hold);
      if (point) pos = { ...pos, left: point.x + pos.size / 2 < width / 2, y: (point.y - 58) / Math.max(1, height - pos.size - 72) };
      point = void 0;
      if (moving) prefs.Set(pos);
      else if (!resize) task.spawn(balance);
    }
    refresh();
  }
  const slot = ctx.AddSlot({
    id: "whale",
    at: "window.overlay",
    render(view, props) {
      width = props.width ?? 0;
      height = props.height ?? 0;
      if (!width || !height) return null;
      const now = System.Now();
      const size = Math.min(pos.size, width - 28, height - 72);
      const x = point?.x ?? (pos.left ? 14 : width - size - 14);
      const y = point?.y ?? 58 + pos.y * (height - size - 72);
      const w = Math.min(272, width - 28);
      const below = y < (height - size) / 2;
      const peak = isPeak(now, calendar);
      const tentative = isProvisionalPeak(now, calendar);
      const next = nextPeakChange(now, calendar);
      const period = (peak ? "\u9AD8\u5CF0" : "\u7A7A\u95F2") + (tentative ? "\uFF08\u6682\u5B9A\uFF09" : "") + (next ? "  " + countdown(next - now) : "");
      const line = (text, size2 = 12, color = "text-base") => ui.text(text, { size: size2, color, noWrap: true, maxW: w - 28 });
      const lines = [line(Composer.Model()?.name || "\u672A\u9009\u6A21\u578B", 13, "text-strong")];
      for (const row of rows) {
        const symbol = row.currency === "CNY" ? "\xA5" : row.currency === "USD" ? "$" : "";
        lines.push(
          line(symbol + amount(row.total) + "  " + row.currency, 21, "text-strong"),
          line("\u5145\u503C " + amount(row.toppedUp) + "   \xB7   \u8D60\u91D1 " + amount(row.granted), 11, "text-weak")
        );
      }
      if (error || loading) lines.push(line(loading ? "\u6B63\u5728\u5237\u65B0\u4F59\u989D\u2026" : error, 12, loading ? "text-weak" : "status-warning"));
      lines.push(line("\u4E0A\u4E00\u8F6E  " + cost, 12), ui.row({ align: "center", gap: 10 }, [
        line(updated ? "\u66F4\u65B0\u4E8E " + updated : "", 11, "text-weak"),
        ui.spacer({}),
        line(period, 11, peak ? "status-warning" : "status-success")
      ]));
      const children = [];
      if (resize) children.push(ui.box({ pin: { left: 0, top: 0 }, w: width, h: height, onPress: () => {
        resize = false;
        refresh();
      } }, []));
      if (!point && !resize) children.push(ui.col({
        key: "balance",
        pin: { left: clamp(x + (pos.left ? 0 : size - w), 14, width - w - 14), ...below ? { top: y + size + 8 } : { bottom: height - y + 8 } },
        w,
        maxH: Math.max(48, below ? height - y - size - 18 : y - 60),
        scrollY: true,
        fill: "surface-1",
        border: "border-base",
        borderWidth: 1,
        radius: 14,
        shadow: "overlay",
        px: 13,
        py: 11,
        gap: 5
      }, lines));
      const scale = size / 716;
      children.push(ui.box({
        key: "whale",
        pin: { left: x, top: y },
        w: size,
        h: size,
        cursor: "grab",
        onDrag: drag,
        label: "\u5C0F\u9CB8\u9C7C\uFF0C\u70B9\u51FB\u5237\u65B0\uFF0C\u957F\u6309\u7F29\u653E",
        role: "button",
        ...resize ? { border: "accent", borderWidth: 2, radius: 10 } : {}
      }, [ui.image({
        image: whale,
        w: 810 * scale,
        h: 1080 * scale,
        fit: "contain",
        pin: { left: -54 * scale, top: -149 * scale }
      })]));
      return ui.frame({ w: width, h: height }, children);
    }
  });
  task.spawn(balance);
  task.spawn(holidays);
  task.spawn(turn);
  const tick = setInterval(() => {
    refresh();
    task.spawn(turn);
  }, 1e3);
  const poll = setInterval(() => task.spawn(balance), 12e4);
  const sync = setInterval(() => task.spawn(holidays), 216e5);
  ctx.Disposing.Connect(() => {
    clearTimeout(hold);
    [tick, poll, sync].forEach((id) => clearInterval(id));
  });
});
