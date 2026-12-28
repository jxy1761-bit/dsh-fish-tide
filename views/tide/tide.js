"use strict";
const $ = (id) => document.getElementById(id);
const el = (tag, text = "", cls = "") => {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  return n;
};
const stamp = (t) => new Date(t * 1000 + 28800000).toISOString().slice(5, 16).replace("T", " ");
const svg = (name, attrs) => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const paths = {
  refresh: "M20 11A8 8 0 1 0 19 16M20 4V11H13",
  moon: "M21 14A9 9 0 0 1 10 3A9 9 0 1 0 21 14Z",
  sun: "M16 12a4 4 0 1 1-8 0a4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  pulse: "M2 12H7L10 4 14 20 17 12H22",
  book: "M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20",
  bubble: "M4 17Q2 15 2 11A10 8 0 1 1 12 19L8 18L3 21Z",
  clock: "M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12M12 7V12L16 14",
  graph: "M3 4V20H22M6 14L10 10L14 13L21 5",
  radar: "M12 2L22 10L18 21H6L2 10ZM12 7L17 11L15 16H9L7 11Z",
  joy: "M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M8 14Q12 19 16 14M9 9v1m6-1v1",
  stress: "M14 2L4 14H11L10 22L20 10H13Z",
  social: "M14 7A4 4 0 1 1 6 7A4 4 0 1 1 14 7M3 20Q3 14 10 14T17 20M17 4Q22 7 17 10M19 14Q22 16 22 20",
  attachment: "M12 20L4 12C-2 4 8 0 12 7C16 0 26 4 20 12Z",
  curiosity: "M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z",
  reflection: "M18 10A7 7 0 1 1 4 10A7 7 0 1 1 18 10M16 15L22 21",
  duty: "M12 2L20 6V11Q20 18 12 22Q4 18 4 11V6ZM8 12L11 15L16 9",
  intimacy: "M10 14Q7 11 11 7L14 4Q21 0 21 8L17 12M14 10Q17 13 13 17L10 20Q3 24 3 16L7 12",
  calendar: "M4 5H20V21H4ZM4 10H20M8 3V7M16 3V7",
  list: "M4 7L6 9L10 4M13 7H21M4 17L6 19L10 14M13 17H21",
  waves: "M2 8Q7 4 12 8T22 8M2 14Q7 10 12 14T22 14M2 20Q7 16 12 20T22 20",
};
paths.fatigue = paths.moon;
function icon(k, size = 19) {
  const i = svg("svg", {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 1.8,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  });
  i.append(svg("path", { d: paths[k] || paths.waves }));
  return i;
}
let state,
  limit = 10,
  busy = false,
  saving = false;
function theme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $("theme").setAttribute("aria-pressed", String(dark));
  $("theme").replaceChildren(icon(dark ? "sun" : "moon"));
}
let dark = document.documentElement.dataset.theme
  ? document.documentElement.dataset.theme === "dark"
  : matchMedia("(prefers-color-scheme:dark)").matches;
window.AstrBotPluginView?.onContext?.((ctx) => {
  dark = ctx.isDark ?? document.documentElement.dataset.theme === "dark";
  theme(dark);
});
theme(dark);
$("theme").onclick = () => {
  dark = !dark;
  theme(dark);
};
$("refresh").append(icon("refresh"));
document
  .querySelectorAll("h2")
  .forEach((h, i) =>
    h.prepend(icon(["graph", "radar", "bubble", "pulse", "calendar", "list", "moon", "bubble"][i], 21)),
  );
function empty(label) {
  const n = el("div", label, "empty");
  n.prepend(icon("waves", 30));
  return n;
}
function bar(target, key, name, v, color) {
  const line = el("div", "", "bar"),
    track = el("i"),
    level = el("em");
  line.style.setProperty("--tone", color);
  level.style.width = Math.min(100, Math.max(0, v)) + "%";
  track.append(level);
  line.append(icon(key, 17), el("span", name), track, el("strong", v.toFixed(1)));
  $(target).append(line);
}
function combined(events) {
  const results = new Map(events.filter((x) => x.kind === "result").map((x) => [x.ref, x]));
  const incoming = new Set(events.filter((x) => x.kind === "arrival").map((x) => x.ref));
  return events
    .filter((x) => x.kind === "arrival" || !incoming.has(x.ref))
    .map((e) => {
      const result = results.get(e.ref);
      if (e.kind === "result") return e;
      if (!result) return { ...e, label: "尚未结算", wake: e.status };
      return { ...result, wake: e.status, arrived: e.t };
    });
}
function row(e, detail) {
  const r = el("div", "", "row"),
    body = el(
      "div",
      e.kind === "arrival"
        ? "尚未结算"
        : e.label + (e.trend && e.streak > 1 ? " · " + e.trend + "第 " + e.streak + " 次" : ""),
    );
  const delta = Object.entries(e.delta)
    .map(([k, v]) => state.names[k] + " " + (v > 0 ? "+" : "") + v)
    .join("　");
  body.append(
    el(
      "small",
      stamp(e.arrived || e.t) +
        (detail
          ? " · " +
            [e.wake, e.attempts?.length > 1 ? e.attempts.join(" → ") : e.status].filter(Boolean).join(" · ") +
            " · #" +
            e.ref.slice(0, 8)
          : ""),
    ),
  );
  if (detail) {
    const notes = [delta || "无分值变化"];
    if (e.pressure_delta) notes.push("互动压力 " + (e.pressure_delta > 0 ? "+" : "") + e.pressure_delta);
    if (e.peer_factor != null)
      notes.push(
        "串门开心与减压 " +
          Math.round(e.peer_factor * 100) +
          "% · 本次实际倍率 " +
          Number(e.relief.toFixed(3)) +
          (e.relief === 0 ? "（一小时额度已用完）" : ""),
      );
    else if (e.trend && e.weight) notes.push("计分 ×" + e.weight);
    if (e.adjusted) notes.push("已纠正误判，撤回原扣分");
    if (e.task) notes.push(e.task);
    if (e.promise) notes.push("约定 · " + e.promise);
    if (e.arrived) notes.push("结算用时 " + Math.round(e.t - e.arrived) + " 秒");
    body.append(el("small", notes.join("　")));
  }
  const v = e.delta.joy || 0;
  r.append(
    el("span", e.source, e.source === "串门" ? "peer" : ""),
    body,
    el(
      "strong",
      detail
        ? Number.isFinite(e.before) && Number.isFinite(e.joy) ? e.before.toFixed(2) + " → " + e.joy.toFixed(2) : "未记录分值"
        : v
          ? "开心 " + (v > 0 ? "+" : "") + v
          : delta
            ? "其他维度变化"
            : "无变化",
      v < 0 ? "neg" : v > 0 ? "pos" : "",
    ),
  );
  return r;
}
function records() {
  const f = $("filter").value;
  const rows = combined(state.events).filter(
    (e) =>
      f === "全部" ||
      f === e.source ||
      (f === "未判定" && ["拿不准", "未判定"].includes(e.label)) ||
      (f === "睡眠" && e.wake === "从睡眠醒来"),
  );
  $("rows").replaceChildren(...rows.slice(0, limit).map((x) => row(x, true)));
  if (!rows.length) $("rows").append(empty("暂无符合条件的记录"));
  $("more").hidden = rows.length <= limit;
}
function chart() {
  const data = state.events
    .filter((x) => x.kind === "result")
    .slice(0, +$("range").value)
    .reverse();
  const box = $("chart");
  box.replaceChildren();
  box.onpointermove = box.onkeydown = box.onclick = null;
  box.removeAttribute("tabindex");
  $("point").textContent = "";
  $("diff").textContent = "当前开心值";
  if (data.length < 2) {
    box.append(
      empty(data.length ? "再有一次互动结算就能看到趋势" : "还没有互动结算，曲线将在两次结算后出现"),
    );
    return;
  }
  const values = data.map((x) => x.joy),
    lo = Math.max(0, Math.floor(Math.min(...values) - 2)),
    hi = Math.min(100, Math.ceil(Math.max(...values) + 2));
  const total = +(values.at(-1) - values[0]).toFixed(2);
  $("diff").className = total < 0 ? "neg" : total > 0 ? "pos" : "";
  $("diff").textContent = "区间变化 " + (total > 0 ? "+" : "") + total;
  const plot = svg("svg", { viewBox: "0 0 480 166", preserveAspectRatio: "none", "aria-hidden": "true" });
  const grad = svg("linearGradient", { id: "fill", x2: 0, y2: 1 });
  for (const [offset, opacity] of [
    [0, 0.32],
    [1, 0],
  ])
    grad.append(svg("stop", { offset, "stop-color": "var(--ink)", "stop-opacity": opacity }));
  plot.append(grad);
  for (let i = 0; i <= 4; i++) {
    const y = 10 + i * 36;
    const text = svg("text", { x: 0, y: y + 4, fill: "var(--sub)", "font-size": 12 });
    text.textContent = +(hi - ((hi - lo) * i) / 4).toFixed(1);
    plot.append(
      text,
      svg("path", { d: "M36 " + y + "H477", stroke: "var(--line)", "stroke-dasharray": "4 4" }),
    );
  }
  const coords = values.map((v, i) => [
    36 + (441 * i) / (data.length - 1),
    10 + (144 * (hi - v)) / (hi - lo),
  ]);
  let path = "M" + coords[0];
  for (let i = 1; i < coords.length; i++) {
    const [x, y] = coords[i],
      prev = coords[i - 1],
      mid = (x + prev[0]) / 2;
    path += " C" + mid + " " + prev[1] + " " + mid + " " + y + " " + x + " " + y;
  }
  plot.append(
    svg("path", { d: path + " V166H36Z", fill: "url(#fill)" }),
    svg("path", { d: path, fill: "none", stroke: "var(--ink)", "stroke-width": 3 }),
  );
  const line = svg("path", { stroke: "var(--ink)", "stroke-dasharray": "3 3" }),
    dot = svg("circle", { r: 5, fill: "var(--ink)", stroke: "var(--paper)", "stroke-width": 2 });
  plot.append(line, dot);
  const ticks = el("div", "", "ticks");
  for (const e of [data[0], data.at(-1)]) ticks.append(el("span", stamp(e.t)));
  box.append(plot, ticks);
  box.tabIndex = 0;
  box.setAttribute("aria-label", "按左右方向键查看每次结算");
  let idx;
  function pick(i) {
    idx = Math.max(0, Math.min(data.length - 1, i));
    const [x, y] = coords[idx],
      e = data[idx];
    line.setAttribute("d", "M" + x + " 10V156");
    dot.setAttribute("cx", x);
    dot.setAttribute("cy", y);
    $("point").textContent =
      stamp(e.t) + " · " + e.source + " · " + e.label + "　" + e.before.toFixed(2) + " → " + e.joy.toFixed(2);
  }
  box.onpointermove = box.onclick = (e) => {
    const r = plot.getBoundingClientRect();
    pick(Math.round(((((e.clientX - r.left) / r.width) * 480 - 36) / 441) * (data.length - 1)));
  };
  box.onkeydown = (e) => {
    if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      pick(idx + (e.key === "ArrowRight" ? 1 : -1));
    }
  };
  pick(data.length - 1);
}
function renderWorld(s) {
  const link = s.bridge || {},
    shared = s.shared || {},
    patterns = s.balance?.habits || [];
  const check = link.pending?.action ? link.pending : link.confirmed,
    status = check?.action
      ? (check.action === "sleep" ? "入睡" : "醒来") +
        (check.verified
          ? "已核实 · " + stamp(check.verified)
          : s.at - check.at < 180
            ? "待核实，同一请求暂不再发"
            : "未获确认")
      : "暂无切换请求";
  $("restTrace").textContent =
    (shared.fresh
      ? "游戏观测 " + stamp(shared.world_at) + (shared.work ? " · 打工中" : "")
      : "等待新游戏观测") +
    " · " +
    status +
    "。醒后迷糊约半小时消退，单独计算。";
  $("habitCount").textContent = "经历与习惯  ·  " + patterns.filter((h) => h.stable).length + " 项供自主判断";
  $("habitRows").replaceChildren(
    ...patterns.map((h) => {
      const row = el("section");
      row.append(
        el("b", h.label + " · " + h.days + " 天"),
        el("div", h.detail + " · " + (h.stable ? "可参考" : "观察中")),
        el("small", h.note),
      );
      return row;
    }),
  );
  if (!patterns.length) $("habitRows").append(el("small", "等待可核实的历史回执。"));
  const shelf = s.intentions || {},
    rows = $("habitRows");
  const block = el("section");
  block.append(el("b", "个人方向与计划"), el("small", "按私聊计划记录展示。保存计划不代表已经执行。"));
  if (!shelf.plans?.length) block.append(el("div", shelf.available ? "暂无个人计划" : "等待私聊同步"));
  for (const item of shelf.plans || []) {
    const entry = el("div");
    entry.append(el("b", (item.own ? "自主选择 · " : "") + item.label + " · " + item.goal));
    if (item.purpose) entry.append(el("p", item.purpose));
    if (item.until > 0) entry.append(el("small", "计划期限 " + stamp(item.until)));
    block.append(entry);
  }
  rows.prepend(block);
  if (s.tool_results && Object.keys(s.tool_results).length) {
    const info = el("section"),
      t = s.tool_results;
    info.append(
      el("b", "工具使用记录"),
      el(
        "div",
        "已核实 " + (t.verified || 0) + " · 未确认 " + (t.unconfirmed || 0) + " · 失败 " + (t.failed || 0),
      ),
      el("small", "只统计本机当前人格私聊中每种工具的最近一次结果。"),
    );
    rows.append(info);
  }

  $("bridgeStatus").textContent =
    (link.at ? "游戏同步 " + stamp(link.at) : "等待游戏观测") +
    (link.friends_at ? " · 好友核对 " + stamp(link.friends_at) : "") +
    " · 近24小时兑现 " +
    (link.wins || 0) +
    " 项";
  $("worldEvidence").replaceChildren(
    ...(link.recent || []).map(([at, k, v, n]) =>
      el(
        "p",
        stamp(at) +
          " · " +
          k +
          " · " +
          (k === "兑现" ? "已核验" : v) +
          (n && k !== "兑现" ? " " + n + " 贝" : ""),
      ),
    ),
  );
  $("horizon").replaceChildren();
  const balance = s.balance;
  renderBudget(s);
  showDining(balance);
  const rev = balance?.review;
  $("accountability").textContent = balance
    ? "已识别净变化 " +
      balance.net +
      " 贝 · 未补救且生效中的失约 " +
      (rev?.count || 0) +
      " 次 · 反思 +" +
      (rev?.penalty || 0)
    : "等待数据";
  for (const detail of rev?.evidence || []) $("accountability").append(el("div", detail));
  for (const [key, rows] of [
    ["ledger", balance?.ledger],
    ["exchange", balance?.social],
  ]) {
    $(key).replaceChildren(
      ...(rows || [])
        .slice()
        .reverse()
        .map(([ts, label, n]) => el("p", ts.slice(5) + "　" + label + (n == null ? "" : "　" + n + " 贝"))),
    );
  }
  $("balanceAt").textContent = balance?.at
    ? (balance.fresh ? "观测于 " : "观测已过期 · ") + stamp(balance.at)
    : "等待世界状态";
  $("balanceStats").replaceChildren();
  $("balanceNotes").replaceChildren();
  const outlook = $("perspective"),
    layer = balance?.perspective;
  outlook.replaceChildren();
  if (layer) {
    const heading = el("div", "", "outlookHead");
    heading.append(
      el("strong", layer.feeling || "等待新的生活观测"),
      el("span", "心境压力 " + Number(balance.total_stress).toFixed(1) + " / 100"),
    );
    outlook.append(heading);
    const breakdown = el("div", "", "tideParts");
    for (const [name, n] of [
      ["基础", balance.base_stress],
      ["即时", balance.live_stress],
      ["累计/余压", balance.extra],
      ["倒计时", rev?.urgency],
      ["失约", rev?.penalty],
    ]) {
      const part = el("div"),
        bar = el("i");
      part.append(el("small", name), el("b", Number(n || 0).toFixed(1)));
      bar.style.setProperty("--fill", Math.min(100, Math.abs(n || 0)) + "%");
      if (n < 0) bar.className = "easing";
      part.append(bar);
      breakdown.append(part);
    }
    outlook.append(breakdown);
    for (const [title, text] of [
      ["现实牵挂", layer.reason],
      ["假设推演", layer.forecast],
      [
        "恢复进度",
        balance.recovery
          ? "余压 " +
            balance.recovery +
            " 点，" +
            (balance.cash >= balance.floor
              ? "持续达标约 " + Math.ceil(balance.recovery * 20) + " 分钟可缓解完"
              : "低于储备线，暂停缓解")
          : "",
      ],
    ]) {
      if (text) {
        const line = el("p");
        line.append(el("b", title), document.createTextNode(text));
        outlook.append(line);
      }
    }
    if (layer.lessons?.length) {
      const group = el("div", "", "tideLessons");
      group.append(el("strong", "从经历中得到的参考"));
      for (const lesson of layer.lessons) group.append(el("p", lesson));
      outlook.append(group);
    }
    if (balance.choice_cue)
      outlook.append(el("small", "根据本机记录动态生成，实际提醒随任务和频道变化。预测不会改变余额。"));
  }
  $("balanceFocus").textContent = balance ? balance.focus : "等待当前会话和角色绑定";
  $("drive").replaceChildren();
  if (balance) {
    const box = $("drive"),
      p = balance.progress;
    if (p) {
      const row = el("div", "", "driveGrid");
      const delta = p.minutes >= 15 && p.delta != null ? (p.delta > 0 ? "+" : "") + p.delta : "采样中";
      for (const [k, v] of [
        ["未截断总分", balance.unclamped ?? "—"],
        ["资金净压力", p.net],
        ["近 " + (p.minutes || 0) + " 分钟变化", delta],
        ["在班暂缓", p.temporary ? "−" + p.temporary : "—"],
      ]) {
        const cell = el("div");
        cell.append(el("small", k), el("strong", String(v)));
        row.append(cell);
      }
      box.append(row);
      const d = el("details");
      d.append(el("summary", "行动与反馈 · 最近 " + (balance.decisions || []).length + " 条"));
      if (p.last) d.append(el("p", "最近确认工资 " + p.last[1] + " 贝，结算时缓解 " + p.last[2] + " 点。"));
      d.append(
        el("p", "只记录本次运行中的提醒摘要与工具结果。生成提醒不代表模型采纳，查询和出发不代表完成。"),
      );
      for (const [stamp, label, value] of balance.decisions || []) {
        const line = el("div", "", "driveLine");
        line.append(
          el(
            "b",
            new Date(stamp * 1000).toLocaleTimeString("zh-CN", {
              hour: "2-digit",
              minute: "2-digit",
              timeZone: "Asia/Shanghai",
            }) +
              " · " +
              label,
          ),
          el("span", value),
        );
        d.append(line);
      }
      box.append(d);
    }
    const live = balance.fresh && balance.cash != null && balance.body_known;
    const metrics = [
      ["生活正反馈", "+" + balance.reward],
      ["即时负担", balance.pressure ? balance.pressure + " 点" : live ? "0 点" : "待核实"],
      ["钱包", balance.cash == null ? "—" : balance.cash + " 贝"],
      ["基础储备", balance.floor + " 贝"],
    ];
    for (const [label, value] of metrics) {
      const cell = el("div");
      cell.append(el("small", label), el("strong", value));
      $("balanceStats").append(cell);
    }
    for (const [key, value] of [
      ["当前目标", balance.runway == null ? "—" : balance.runway + " 贝"],
      ["可用余量", balance.free == null ? "待核实" : balance.free + " 贝"],
      ["时间压力", "+" + (rev?.urgency || 0)],
      [
        "最近截止",
        rev?.nearest == null ? "—" : Math.floor(rev.nearest / 60) + "时" + (rev.nearest % 60) + "分",
      ],
    ]) {
      const cell = el("div");
      cell.append(el("small", key), el("strong", value));
      $("horizon").append(cell);
    }
    const notes = [...(balance.notes || [])];
    if (balance.priority) notes.unshift("高压时的行动参考 · " + balance.priority);
    if (balance.directions?.length) notes.unshift("自己的方向 · " + balance.directions.join(" / "));
    if (balance.reserve != null) notes.push("另有计划参考金额 " + balance.reserve + " 贝");
    if (balance.hours) {
      const [spent, idle] = balance.hours,
        minutes = (balance.idle_minutes || 0) % 60;
      const paused =
        s.phase === "睡眠"
          ? "睡眠暂停"
          : s.capacity?.locked
            ? "保护期暂停"
            : balance.working
              ? "在班暂停"
              : balance.work_fault
                ? "上工回执暂缺 · 暂停新增低收入压力"
                : balance.income >= 50
                  ? "工资达标"
                  : balance.cash == null
                    ? "等待钱包同步"
                    : balance.cash >= balance.floor
                      ? "储备达标"
                      : "累计中";
      notes.push(
        "累计时长折算（缓解前） · 超支 " +
          spent +
          " 小时（+" +
          2 * spent +
          "） · 低收入 " +
          idle +
          " 小时 " +
          minutes +
          " 分（+" +
          3 * idle +
          "） · " +
          paused,
      );
    }
    notes.unshift(
      "个人储备线 " +
        balance.floor +
        " 贝 · " +
        (balance.shortfall == null ? "待核实" : "缺口 " + balance.shortfall + " 贝"),
    );
    notes.push(
      "24 小时工钱 " +
        balance.income +
        " 贝 · 小费 " +
        (balance.tips || 0) +
        " 贝 · 每日低保 100 贝（非工资） · " +
        (balance.subsidy
          ? "已识别 " +
            balance.subsidy +
            " 贝" +
            (balance.estimated_subsidy ? "（其中跨日推定 " + balance.estimated_subsidy + " 贝）" : "")
          : "未见明确到账凭据，不预记"),
    );
    if (balance.offset) notes.unshift(balance.offset);
    if (!balance.subsidy && s.life?.items?.some((x) => x.kind === "低保观察" && x.expires > s.at))
      notes.push("观测到跨日增加 100 贝，疑似低保，未计工资");
    if (balance.steady) notes.unshift("顺利结算 +" + balance.steady);
    if (!live) notes.push("身体或钱包数据不全，缺失部分暂不计分");
    for (const note of notes) $("balanceNotes").append(el("span", note));
  }
}
function hasWorld(s) {
  return s?.world_enabled === true && (s.panelTarget !== "peer" || snapshots.local?.world_enabled === true);
}
function snapshot(data, target) {
  const s = { ...data, panelTarget: target };
  if (target === "peer") s.display_name = "";
  // A stale projection can include a wallet summary even after its integration has been switched off.
  if (!hasWorld(s) && (s.mode === "外部世界" || s.world_live || s.balance?.perspective || s.budget)) {
    s.outlook = { contacts: s.outlook?.contacts };
    s.balance = { ...s.balance, inner: null };
  }
  return s;
}
function modeName(s) {
  const name = hasWorld(s) ? "外部世界" : "纯陪伴";
  return s?.mode === name ? s.mode : name;
}
function render(s) {
  const world = hasWorld(s);
  shelf.dataset.world = String(world);
  state = s;
  $("modeBadge").replaceChildren(icon(world ? "globe" : "attachment", 15), modeName(s));
  $("modeBadge").dataset.world = String(world);
  $("modeNotice").textContent = String(s.mode_notice || "").trim();
  $("modeNotice").hidden = !$("modeNotice").textContent;
  $("worldPressure").hidden = !world;
  $("companionPressure").hidden = world;
  $("patterns").hidden = !world;
  $("restTrace").hidden = !world;
  $("error").hidden = true;
  $("sheetError").hidden = true;
  $("notice").textContent = s.demo ? "演示数据" : stamp(s.at).slice(-5) + " 更新";
  $("date").textContent = stamp(s.at).replace(" ", " 日　").replace("-", " 月 ") + " · 北京时间";
  const hour = Number(stamp(s.at).slice(6, 8));
  document.querySelector(".hero").classList.toggle("day", hour >= 7 && hour < 18);
  const pace = world && s.leisure;
  $("tidePace").hidden = !pace || (!pace.gap && !pace.until && !pace.sleep);
  if (pace)
    $("tidePace").textContent =
      "社区阅读 · " +
      (pace.sleep
        ? "睡眠暂停"
        : pace.until
          ? "静默至 " + stamp(pace.until)
          : pace.gap
            ? "同类浏览至少间隔 " + pace.gap + " 分钟，自动分享共用 " + pace.push + " 分钟间隔"
            : "正常频率");
  const link = s.bridge || {},
    nap = (world && link.rest) || {};
  const shared = s.shared || {},
    feeling = s.balance?.inner;
  $("affectAt").textContent = feeling ? "独立模型 · " + stamp(feeling.at) : "尚无匹配的感受";
  $("affectWords").replaceChildren(
    ...(feeling
      ? feeling.words.split("、").map((x) => el("b", x))
      : [el("small", "仍按综合心境判断。睡眠中暂停生成，读数变化后旧感受失效。")]),
  );
  const readings = [
    ["睡眠困倦", s.body?.sleepiness == null ? "—" : s.body.sleepiness + " / 100"],
    ...(world ? [["游戏钱包", shared.cash == null ? "待同步" : shared.cash + " 贝"]] : []),
    world
      ? ["进行中计划", shared.plans ?? "—"]
      : [
          "待办约定",
          s.life.items.filter((item) => ["约定", "串门约定"].includes(item.kind) && item.status === "待定")
            .length,
        ],
    ["待补救", shared.breaches ?? s.balance?.review?.count ?? "—"],
  ];

  $("sharedReadings").replaceChildren(
    ...readings.map(([name, val]) => {
      const node = el("div");
      node.append(el("small", name), el("b", val));
      return node;
    }),
  );
  if (!world) {
    const balance = s.balance || {},
      review = balance.review || {};
    $("companionTotal").textContent = Number(balance.total_stress ?? s.drives.stress).toFixed(1) + " / 100";
    $("companionStats").replaceChildren(
      ...[
        ["基础压力", balance.base_stress ?? s.drives.stress],
        ["时间压力", review.urgency ?? 0],
        ["失约压力", review.penalty ?? 0],
        ["待补救", review.count ?? 0],
      ].map(([name, value]) => {
        const cell = el("div");
        cell.append(
          el("small", name),
          el("strong", name === "待补救" ? value + " 项" : Number(value).toFixed(1)),
        );
        return cell;
      }),
    );
  } else renderWorld(s);
  const m = s.outlook;
  $("feeling").textContent = m?.title || "等待同步";
  $("texture").textContent = m?.detail?.split("。此刻主观感受")[0] || "";
  for (const [key, id] of [
    ["用户", "ownerTone"],
    ["串门", "peerTone"],
  ]) {
    const c = m?.contacts?.[key];
    $(id).replaceChildren(
      el("small", key + " · 互动感受"),
      el("strong", c?.tone || "—"),
      el("span", c?.cause ? stamp(c.time).slice(-5) + " · " + c.cause : "近 3 小时无明显情绪事件"),
    );
  }
  const b = s.body,
    plan = s.rest_plan,
    asleep = s.phase === "睡眠",
    active = plan?.end > s.at;
  $("phase").textContent = asleep && b && !b.night ? "小睡" : s.phase;
  $("wakes").textContent = "本轮唤醒 " + s.wakes + " 次";
  $("night").replaceChildren(icon("clock", 16), "参考作息　" + (s.schedule || "未设置"));
  $("contact").replaceChildren(
    icon("bubble", 16),
    s.quiet > s.at
      ? "主动联系暂停至 " + stamp(s.quiet)
      : asleep
        ? "休息中 · 来信可唤醒"
        : s.until > s.at
          ? "交谈保留至 " + stamp(s.until).slice(-5)
          : "按已配置时段考虑联系",
  );
  if (b) {
    $("restWindow").textContent = b.partial ? "近 24 小时 · 记录尚不完整" : "近 24 小时";
    const duration = (m) => Math.floor(m / 60) + " 时 " + (m % 60) + " 分";
    $("restStats").replaceChildren(
      ...[
        ["累计睡眠", duration(b.minutes)],
        ["最长连续", duration(b.longest)],
        ["睡眠连续性", b.quality],
        ["睡眠困倦", b.sleepiness + " / 100"],
      ].map(([label, value]) => {
        const cell = el("div");
        cell.append(el("small", label), el("strong", value));
        return cell;
      }),
    );
    const cap = s.capacity;
    $("attentionPanel").hidden = !cap;
    if (cap) {
      $("attentionPanel").classList.toggle("blocked", cap.locked);
      $("mindPhase").textContent = (asleep ? "睡眠中" : cap.level) + " · 行动能力";
      $("toolAccess").textContent = cap.locked
        ? "仅聊天 · 模型工具已关闭"
        : asleep
          ? "常规活动暂停"
          : "模型工具正常";
      $("capacityStats").replaceChildren(
        ...[
          ["注意力估计", cap.attention + " / 100"],
          ["持续占用休息", cap.continuous + " 分钟"],
          ["24 小时少休息", cap.loss + " 分钟"],
          ["未补休息", cap.unrested + " 分钟"],
        ].map(([k, v]) => {
          const n = el("div");
          n.append(el("small", k), el("b", v));
          return n;
        }),
      );
      $("resumeHint").textContent = cap.severe
        ? "严重缺觉 · 还需约 " + cap.remaining_sleep + " 分钟补睡。继续占用休息会延长恢复时间。"
        : cap.locked
          ? "刚被叫醒，预计 " + stamp(cap.until) + " 恢复工具权限。"
          : asleep
            ? "来信唤醒后将短暂限制行动。"
            : "本轮没有休息限制。";
      $("lastWake").textContent = cap.wake
        ? "最近被叫醒 · " + stamp(cap.wake) + " · " + cap.source
        : "暂无新唤醒记录";
    }
    $("sleepExplain").textContent =
      "基础疲劳 " +
      Math.round(s.drives.fatigue) +
      "。综合近 24 小时少睡、中断、未补休息和夜间因素后，睡眠需求为 " +
      b.need +
      "。再计入醒后迷糊 " +
      b.inertia +
      "，最终困倦 " +
      b.sleepiness +
      " / 100。按未取整的分值计算，上限 100。";
    $("drowsy").style.width = b.sleepiness + "%";
    $("restFeel").textContent = b.feel + (b.shortage ? " · 比参考时长少 " + duration(b.shortage) : "");
    $("restChoice").textContent = active
      ? "自主选择 · " + (plan.sleep ? "休息" : "保持清醒") + "至 " + stamp(plan.end).slice(-5)
      : "当前按参考作息运行";
    if (nap.active)
      $("restChoice").textContent =
        nap.reason + " · 入睡 " + stamp(nap.since) + " · 预计起床 " + stamp(nap.end);
    else if (nap.woke) $("restChoice").append(el("div", "上次起床 " + stamp(nap.woke) + " · " + nap.reason));
    const worldRest = world && s.world_rest;
    if (worldRest)
      $("restChoice").append(
        el(
          "div",
          "外部世界 · " +
            worldRest.status +
            (worldRest.at
              ? " · " + stamp(worldRest.at).slice(-5) + (s.at - worldRest.at > 120 ? "（状态已过期）" : "")
              : ""),
        ),
      );
  }
  $("origin").textContent = "模拟心境与生活状态，仅供参考。";
  $("drives").replaceChildren();
  $("people").replaceChildren();
  const colors = [
    "#7865e7",
    "#ee819a",
    "#e5a253",
    "#37aeac",
    "#6c98eb",
    "#ab76df",
    "#5486d1",
    "#49aa89",
    "#d879ae",
  ];
  Object.entries(s.names).forEach(
    ([k, name], i) => k !== "fatigue" && bar("drives", k, name, s.drives[k], colors[i]),
  );
  ["用户", "串门"].forEach((src, i) =>
    bar("people", i ? "social" : "attachment", src, s.pressure[src] || 0, i ? "#38b9a3" : "#8a73df"),
  );
  const data = s.events.filter((x) => x.kind === "result");
  const missed = data.filter((x) => ["未判定", "拿不准"].includes(x.label)).length;
  const outstanding = s.events.filter(
    (x) => x.kind === "arrival" && !data.some((d) => d.ref === x.ref),
  ).length;
  const trend = Object.entries(s.series || {})
    .filter(([, x]) => s.at - x.at <= 900)
    .map(([source, x]) => source + " · 近期" + x.trend + " " + x.count + " 次")
    .join("　");
  $("health").textContent =
    (trend ? trend + "。 " : "") +
    "近期结算 " +
    data.length +
    " 次，未判定 " +
    missed +
    " 次。另有 " +
    outstanding +
    " 次来信未见结算。";
  $("latest").replaceChildren(
    ...combined(s.events)
      .slice(0, 3)
      .map((e) => row(e, false)),
  );
  if (!s.events.length) $("latest").append(empty("还没有互动记录"));
  $("joy").textContent = s.drives.joy.toFixed(1);
  $("view").hidden = false;
  chart();
  records();
  renderLife(s.life);
  drawCards(s);
  window.updateLagoon?.(s.portrait, s.panelTarget === "peer" ? "配对端" : s.display_name);
}
$("range").onchange = chart;
$("kind").onchange = () => renderLife(state.life);
function fail(msg) {
  $("sheetError").textContent = msg;
  $("sheetError").hidden = false;
  $("error").hidden = false;
  $("error").textContent = msg;
  $("notice").textContent = "未同步";
}
$("filter").onchange = () => {
  limit = 10;
  records();
};
$("more").onclick = () => {
  limit += 15;
  records();
};
$("refresh").onclick = load;
const isPeer = (s) => s?.panelTarget === "peer";
const usedViews = new WeakSet();
function canControl(s) {
  if (!s || s.demo || s.panelTarget !== focusRole) return false;
  if (!isPeer(s)) return focusRole === "local";
  return (
    snapshots.local?.peer_allow_manage === true &&
    s.remote?.target === "peer" &&
    /^[0-9]{10}\.[a-f0-9]{64}$/.test(s.remote.ticket) &&
    !usedViews.has(s)
  );
}
function controlNote(s) {
  const box = $("controlNote");
  box.replaceChildren();
  box.hidden = !isPeer(s);
  if (box.hidden) return;
  const label = el("strong"),
    r = s.remote?.receipt;
  label.append(icon("duty", 15), canControl(s) ? "配对端管理" : "配对端只读");
  box.append(label);
  if (r)
    box.append(
      el(
        "small",
        "上次远程操作　" + (r.op === "layout" ? "卡片置顶" : r.op) + " · " + r.status + " · " + stamp(r.at),
      ),
    );
  const refresh = el("button", "刷新");
  refresh.type = "button";
  refresh.onclick = () => {
    if (!saving && !pinBusy && !$("edit").open && !$("budgetEdit").open) load();
  };
  box.append(refresh);
}
async function submitControl(sdk, data, s) {
  if (state !== s || busy || !canControl(s)) throw Error("页面已更新，请刷新核对后再操作。");
  if (!isPeer(s)) return sdk.apiPost("manage", data);
  const request_id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
  usedViews.add(s);
  $("controlNote").textContent = "等待配对端确认…";
  let result;
  try {
    result = await sdk.apiPost("manage", { ...data, target: "peer", ticket: s.remote.ticket, request_id });
  } catch {
    throw Error("未收到配对端的回执。请刷新核对，不会自动重发。");
  } finally {
    if (s === state) {
      controlNote(s);
      document.body.classList.add("peerRead");
    }
  }
  if (!result?.ok) throw Error(result?.error || result?.message || "未取得配对端确认，请刷新核对。");
  return result;
}
async function manage(data, s) {
  const bridge = window.AstrBotPluginView;
  if (!bridge || saving || pinBusy) return;
  saving = true;
  try {
    const r = await submitControl(bridge, data, s);
    if (!r.ok) throw new Error(r.error || "更改未成功");
    await load();
    window.bayNotice?.(fish[s.panelTarget] + " · " + data.op + "已保存");
  } catch (e) {
    fail(e.message);
  } finally {
    saving = false;
  }
}
function renderBudget(s) {
  const box = $("walletBudget"),
    policy = s.budget,
    b = s.balance;
  const keep = box.querySelector("details")?.open && box.dataset.fish === s.panelTarget;
  box.replaceChildren();
  box.hidden = !policy;
  if (!policy) return;
  const person = fish[s.panelTarget];
  box.dataset.fish = s.panelTarget;
  const head = el("div", "", "budgetSea"),
    line = el("div", "", "walletLine");
  const title = el("strong", person + "的钱包");
  const tip = el("button", "?", "guide");
  tip.type = "button";
  tip.setAttribute("aria-label", "说明当前目标");
  tip.setAttribute("aria-expanded", "false");
  tip.dataset.tip =
    "当前目标取长期参考和近期目标里较高的一个。基础储备影响生活压力，近期愿望不会额外累计小时处罚。";
  line.append(title, tip);
  const cash = el("div", "", "budgetCash");
  if (b?.cash != null) {
    const n = el("b");
    n.setAttribute("aria-label", b.cash + " 贝");
    updateNumber(n, String(b.cash), "budgetAmount");
    cash.append(n, el("span", b.fresh ? "贝" : "贝 · 上次记录"));
  } else cash.append(el("span", "等待钱包同步"));
  const heroText = el("div", "", "walletText");
  heroText.append(line, cash);
  if (b?.runway != null) {
    const numbers = el("div", "", "walletLine");
    numbers.append(el("span", "当前目标　" + b.runway + " 贝"));
    if (b.cash != null) {
      const pct = Math.max(0, Math.min(100, (100 * b.cash) / Math.max(1, b.runway)));
      numbers.append(el("strong", Math.floor(pct) + "%"));
      const bar = el("div", "", "budgetTrack"),
        fill = el("i");
      fill.style.width = pct + "%";
      bar.append(fill);
      heroText.append(numbers, bar);
      heroText.append(
        el(
          "span",
          b.cash >= b.runway
            ? "已达目标 · 余出 " + (b.cash - b.runway) + " 贝"
            : "距目标还差 " + (b.runway - b.cash) + " 贝",
        ),
      );
    } else heroText.append(numbers);
  }
  head.append(heroText, el("span", "", "toy"));
  const grid = el("div", "", "budgetGrid");
  for (const [title, n, detail] of [
    ["基础储备", policy.floor, "由你设定"],
    [
      "长期参考",
      b?.long_term,
      b?.long_term != null ? "含周转 " + b.buffer + " · 计划 " + (b.reserve || 0) : "周转与计划待同步",
    ],
    [
      "近期目标",
      policy.goal || null,
      policy.goal ? (policy.label ? policy.label + " · " : "") + policy.source : "角色也可以自行设定",
    ],
  ]) {
    const cell = el("div");
    cell.append(el("small", title), el("b", n == null ? "暂未设置" : n + " 贝"), el("small", detail));
    grid.append(cell);
    if (title === "近期目标" && policy.goal)
      cell.append(
        el(
          "small",
          "至 " + new Date(policy.until * 1000 + 28800000).getUTCFullYear() + "-" + stamp(policy.until),
        ),
      );
  }
  box.append(head, grid);
  if (!s.demo && canControl(s)) {
    const actions = el("div", "", "budgetActions");
    for (const op of ["调整储备", "近期目标", ...(policy.goal ? ["结束目标"] : [])]) {
      const button = el("button", op === "近期目标" ? (policy.goal ? "修改近期目标" : "设近期目标") : op);
      button.type = "button";
      button.onclick = () => editBudget(op, s, person);
      actions.append(button);
    }
    box.append(actions);
  }
  const info = el("details");
  info.open = !!keep;
  info.append(
    el("summary", "目标与压力怎么算？"),
    el(
      "p",
      "长期参考 = 基础储备 + 近期周转 + 计划预留。近期目标是希望攒到的总余额，与长期参考取较大值，到期后只看长期参考。基础储备影响低储备压力。调整预算不转账，也不限制消费。",
    ),
  );
  box.append(info);
}
function editBudget(op, s, person) {
  if (!hasWorld(s)) return;
  if (state !== s || busy || saving || pinBusy || s.demo) return;
  const policy = s.budget,
    base = op === "调整储备",
    clear = op === "结束目标",
    dlg = $("budgetEdit");
  $("budgetTitle").textContent = person + " · " + op;
  $("budgetAmountRow").hidden = clear;
  $("budgetAmount").disabled = clear;
  $("budgetAmount").min = base ? "0" : "1";
  $("budgetAmountLabel").textContent = base ? "基础储备（贝）" : "希望攒到的总余额（贝）";
  $("budgetAmount").value = base ? policy.floor : policy.goal || "";
  $("budgetHorizon").hidden = base || clear;
  $("budgetDays").disabled = base || clear;
  $("budgetDays").value = policy.days || 7;
  $("budgetLabel").value = policy.label || "";
  $("budgetExplain").textContent = base
    ? "从现在起调整低储备压力的起算线，长期参考随之变化。不会追溯扣分或更改余额。"
    : clear
      ? "结束 " + policy.goal + " 贝的近期目标。基础储备与其他计划不变。"
      : "从保存时起计算期限。总余额目标与长期参考取较高值，不会重复相加。";
  dlg.returnValue = "";
  dlg.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (!dlg.open) return;
    const save = ev.submitter?.value === "save";
    dlg.close(save ? "save" : "cancel");
    if (!save) return;
    if (s !== state || busy || saving || pinBusy) {
      fail("页面已更新，请核对后再调整。");
      return;
    }
    const data = { op, revision: String(policy.rev) };
    if (!clear) data.amount = $("budgetAmount").value;
    if (!clear && !base) {
      data.days = $("budgetDays").value;
      data.label = $("budgetLabel").value.trim();
    }
    await manage(data, s);
  };
  dlg.dataset.fish = s.panelTarget;
  const amount = $("budgetAmount");
  amount.oninput = () => {
    const raw = amount.valueAsNumber,
      b = s.balance;
    const valid = clear || (Number.isSafeInteger(raw) && amount.checkValidity());
    $("budgetProjection").hidden = !valid || b?.long_term == null;
    if (!$("budgetProjection").hidden) {
      const total = Math.max(
        base ? raw + (b.buffer || 0) + (b.reserve || 0) : b.long_term,
        clear ? 0 : base ? policy.goal || 0 : raw,
      );
      $("estimate").setAttribute("aria-label", total + " 贝");
      updateNumber($("estimate"), total + " 贝", "estimate");
    }
    for (const opt of $("picks").children)
      opt.setAttribute("aria-pressed", String(opt.dataset.val === amount.value));
  };
  $("picks").replaceChildren();
  if (!clear)
    for (const n of new Set(
      base ? [300, 500, 800, 1200] : [policy.floor + 100, policy.floor + 300, policy.floor + 600],
    )) {
      if (n > 9999999) continue;
      const pick = el("button", String(n));
      pick.type = "button";
      pick.dataset.val = n;
      pick.onclick = () => {
        amount.value = n;
        amount.oninput();
      };
      $("picks").append(pick);
    }
  amount.oninput();
  dlg.showModal();
  if (!clear) amount.focus();
}

function renderLife(life) {
  const audit = life.audit,
    log = $("reviewRows");
  log.replaceChildren();
  $("auditBook").hidden = !audit;
  if (audit) {
    const n = audit.waiting + audit.review;
    $("reviewTitle").textContent =
      "登记与补审 · 近 24 小时　" + (n ? n + " 条需关注" : "无待处理") + "　已补审 " + audit.fixed;
    const grid = el("div", "", "auditGrid");
    for (const [label, num] of [
      ["投递对话", audit.total],
      ["待处理", audit.waiting],
      ["已补审", audit.fixed],
      ["待核对", audit.review],
    ]) {
      const cell = el("div");
      cell.append(el("small", label), el("b", String(num)));
      grid.append(cell);
    }
    log.append(grid);
    if (audit.provider) log.append(el("small", "最近判断模型 · " + audit.provider));
    log.append(el("small", "只补查约定，不重发消息、不重做行动或情绪计分。缺少证据时免罚。"));
    for (const x of audit.recent) {
      const row = el("div", "", "auditLine");
      row.append(
        el("b", stamp(x.stamp) + " · " + x.source),
        el("span", [x.status, x.result].filter(Boolean).join(" · ")),
      );
      const reason = [
        x.issue && x.issue !== x.status ? x.issue : "",
        x.tries ? "补审 " + x.tries + " 次" : "",
        x.status === "等候补审" ? "下次 " + stamp(x.due) : "",
      ]
        .filter(Boolean)
        .join(" · ");
      if (reason) row.append(el("small", reason));
      log.append(row);
    }
  }
  const expanded = new Set(
    [...document.querySelectorAll("details[data-key][open]")].map((n) => n.dataset.key),
  );
  for (const k of ["dates", "promises", "life", "past"]) $(k).replaceChildren();
  function item(id, label, actions = []) {
    const box = el("div", "", "item");
    box.append(el("span", label));
    for (const [op, fn] of canControl(state) ? actions : []) {
      const btn = el("button", op);
      btn.type = "button";
      btn.disabled = !!state.demo;
      btn.onclick = fn;
      box.append(btn);
    }
    $(id).append(box);
    return box;
  }
  for (const x of life.dates)
    item(
      "dates",
      x.day +
        " · " +
        x.name +
        (x.distance === 0 ? " · 今天" : x.distance ? " · 还有 " + x.distance + " 天" : ""),
      [["移除", () => edit("移除日期", { body: x.name, day: x.day })]],
    );
  const rows = [...life.items].sort((a, b) => (a.info?.due || Infinity) - (b.info?.due || Infinity));
  for (const x of rows) {
    const promise = ["约定", "串门约定"].includes(x.kind);
    if (!hasWorld(state) && !promise && !["梦境", "分享"].includes(x.kind)) continue;
    if (!promise && $("kind").value !== "全部" && $("kind").value !== x.kind) continue;
    const actions =
      promise && ["待定", "失约", "待复核"].includes(x.status)
        ? (x.status === "待复核"
            ? ["完成", "取消", "确认失约"]
            : x.status === "待定"
              ? ["完成", "修改", "取消", "确认失约"]
              : ["补救完成", "撤销失约"]
          ).map((op) => [
            op,
            () => {
              edit(op, x);
            },
          ])
        : [];
    if (!promise) {
      item("life", stamp(x.created) + " · " + x.kind + " · " + x.status + "　" + x.body, actions);
      continue;
    }
    const m = x.info || {},
      current = ["待定", "失约", "待复核", "对方安排"].includes(x.status);
    const box = item(current ? "promises" : "past", "", actions);
    const body = box.firstChild;
    body.className = "pledge";
    body.append(el("small", x.kind + " · " + (m.exempt ? "免罚待核" : x.status) + " · " + stamp(x.created)));
    body.append(el("b", m.goal || m.subject || x.body));
    const trail = [
      m.origin || (m.recovered ? "断线补审" : ""),
      m.actor === "收信者"
        ? "本人负责"
        : m.actor === "双方"
          ? "双方参与"
          : m.actor === "来信者"
            ? "对方负责"
            : "",
      m.no_fault ? "不加压 · 免罚" : "",
      m.local_review ? "已关联本地计划" : "",
    ].filter(Boolean);
    if (trail.length) body.append(el("small", trail.join(" · ")));
    if (m.meet) body.append(el("div", "碰头 " + stamp(m.meet) + " 北京时间", "criterion"));
    if (m.eta) body.append(el("small", "预计到达 " + stamp(m.eta) + " · 仅作参考"));
    if (m.settled && x.status === "完成") body.append(el("small", "确认完成 " + stamp(m.settled)));
    if (m.due)
      body.append(
        el(
          "small",
          (m.no_fault ? "回顾 " : "截止 ") + stamp(m.due) + " 北京时间 · " + (m.basis || "原约定时间"),
        ),
      );
    if (m.criterion && m.countdown) body.append(el("div", "验收条件 · " + m.criterion, "criterion"));
    if (m.countdown) body.append(el("strong", m.countdown, "countdown"));
    if (m.check && !m.countdown)
      body.append(el("small", "核验 · " + m.check + (m.target ? " " + m.target : "")));
    if (current && m.progress) body.append(el("small", m.progress));
    if (m.observed) body.append(el("small", m.observed));
    if (m.proof && m.proof !== m.observed) body.append(el("small", "依据 · " + m.proof));
    const more = el("details");
    more.dataset.key = x.id;
    more.open = expanded.has(x.id);
    more.append(el("summary", "原话与进展"));
    for (const [label, value] of [
      ["来信", m.request],
      ["回应", m.answer || x.body],
      ["约定", x.body],
      ["关联计划", m.plan],
      ["后续", m.update],
      ["合并说明", m.merge],
      ["曾用内容", m.history?.join(" / ")],
    ])
      if (value && !(label === "约定" && (!m.answer || m.answer === value)))
        more.append(el("div", label + " · " + value));
    body.append(more);
  }
  $("pastBook").hidden = !$("past").childElementCount;
  $("pastCount").textContent = "历史约定 · " + $("past").childElementCount + " 条";
  $("bookCount").textContent =
    "当前 " + $("promises").childElementCount + " 条 · 到期核验 · 部分凭据待复核时免罚";
  for (const id of ["dates", "promises", "life"])
    if (!$(id).childElementCount) $(id).append(empty("暂无记录"));
  $("newday").disabled = $("newpromise").disabled = !canControl(state);
}
function edit(op, x = {}) {
  if (!canControl(state) || saving || pinBusy || busy) return;
  const view = state;
  const confirm = ["移除日期", "取消", "完成", "确认失约", "撤销失约", "补救完成"].includes(op);
  $("confirm").textContent = confirm ? "确认" + op + " · " + x.body : "";
  $("limitBox").hidden = !["约定", "修改"].includes(op);
  $("limitTime").value = "";
  $("editText").hidden = confirm;
  $("editTitle").textContent = fish[view.panelTarget] + " · " + (op === "取消" ? "取消约定" : op);
  $("edit").querySelector(".primary").textContent = confirm ? "确认" : "保存";
  $("editDay").hidden = op !== "添加日期";
  $("editDay").value = x.day || "";
  $("editText").maxLength = op === "添加日期" ? 40 : 120;
  $("editText").value = x.body || "";
  $("edit").returnValue = "";
  $("edit").querySelector("form").onsubmit = (ev) => {
    ev.preventDefault();
    if (!$("edit").open) return;
    const save = ev.submitter?.value === "save";
    $("edit").close(save ? "save" : "cancel");
    if (!save) return;
    const data = { op };
    if (x.id) data.id = x.id;
    if (["约定", "修改", "添加日期", "移除日期"].includes(op)) data.text = $("editText").value;
    if (["约定", "修改"].includes(op)) data.deadline = $("limitTime").value;
    if (["添加日期", "移除日期"].includes(op)) data.day = $("editDay").value;
    manage(data, view);
  };
  $("edit").showModal();
}
$("newday").onclick = () => edit("添加日期");
$("newpromise").onclick = () => edit("约定");
const diary = (() => {
  "use strict";
  const $ = (id) => document.getElementById("j-" + id);
  const page = document.getElementById("j-entry");
  let serial = 0,
    entry = {},
    raw = false,
    hits = [],
    index = -1,
    busy = false;
  function jump() {
    if (!hits.length) return;
    hits[index]?.classList.remove("active");
    index = (index + 1) % hits.length;
    const el = hits[index];
    el.classList.add("active");
    el.scrollIntoView({ block: "center" });
    $("hits").textContent = index + 1 + "/" + hits.length;
  }
  function render() {
    page.replaceChildren();
    const term = $("find").value.trim();
    hits = [];
    index = -1;
    const text = entry.text || (entry.date ? "这一天的日记还是空的。" : "");
    const lines = raw ? [text] : text.split(/\r?\n/);
    for (const line of lines) {
      const header = !raw && /^(#{1,3})\s+(.+)/.exec(line);
      const block = document.createElement(header ? "h" + (header[1].length + 1) : "p");
      const value = header ? header[2] : line;
      if (!term) block.textContent = value;
      else {
        const parts = value.split(term);
        block.append(parts.shift());
        for (const part of parts) {
          const mark = document.createElement("mark");
          mark.textContent = term;
          hits.push(mark);
          block.append(mark, part);
        }
      }
      page.append(block);
    }
    $("raw").textContent = raw ? "排版阅读" : "看原文";
    $("hits").textContent = term ? hits.length + " 处" : "";
    $("jump").disabled = !hits.length;
  }
  function controls() {
    const idx = entry.dates?.indexOf(entry.date) ?? -1;
    $("days").disabled = busy || !entry.dates?.length;
    $("prev").disabled = busy || idx < 0 || idx >= entry.dates.length - 1;
    $("next").disabled = busy || idx < 1;
    $("latest").disabled = $("refresh").disabled = busy;
    $("find").disabled = $("raw").disabled = busy || !entry.date;
  }
  async function load(date = "") {
    if (busy || !state || !isAvailable("diary", state)) return;
    const ticket = ++serial,
      remote = peerRead();
    busy = true;
    controls();
    $("find").value = "";
    $("count").textContent = "读取中…";
    page.replaceChildren();
    $("jump").disabled = true;
    try {
      const bridge = window.AstrBotPluginView;
      await bridge.ready();
      if (ticket !== serial) return;
      const data = remote
        ? await bridge.apiGet("paired", { diary: "1", date })
        : await bridge.apiGet("day", { date });
      if (ticket !== serial) return;
      const reply = data.data ?? data;
      if (remote && !reply.online) throw Error("Unavailable");
      entry = remote ? reply.view : reply;

      $("name").textContent = entry.name ? entry.name + "的日记" : "潮间日记";
      $("days").replaceChildren(
        ...(entry.dates || []).map(
          (d) => new Option(d + "  周" + "日一二三四五六"[new Date(d + "T12:00").getDay()], d),
        ),
      );
      $("days").value = entry.date || "";
      $("count").textContent =
        entry.error ||
        (entry.date
          ? "共 " + entry.dates.length + " 天 · 本篇 " + entry.text.replace(/\s/g, "").length + " 字"
          : "还没有按天记录的日记");
    } catch {
      if (ticket !== serial) return;
      entry = {};
      $("days").replaceChildren();
      $("count").textContent = "读取失败，请用管理账号进入插件面板后刷新。";
    } finally {
      if (ticket === serial) {
        busy = false;
        render();
        controls();
      }
    }
  }
  $("days").onchange = (e) => load(e.target.value);
  $("prev").onclick = () => load(entry.dates[$("days").selectedIndex + 1]);
  $("next").onclick = () => load(entry.dates[$("days").selectedIndex - 1]);
  $("refresh").onclick = () => load(entry.date);
  $("latest").onclick = () => load();
  $("raw").onclick = () => {
    raw = !raw;
    render();
  };
  $("find").oninput = render;
  $("find").onkeydown = (e) => {
    if (e.key === "Enter") jump();
  };
  $("jump").onclick = jump;

  function clear() {
    serial++;
    busy = false;
    entry = {};
    hits = [];
    index = -1;
    raw = false;
    $("find").value = "";
    $("name").textContent = "潮间日记";
    $("days").replaceChildren();
    $("count").textContent = $("hits").textContent = "";
    $("raw").textContent = "看原文";
    $("jump").disabled = true;
    page.replaceChildren();
    controls();
  }
  return {
    clear,
    open() {
      clear();
      $("name").textContent = fish[focusRole] + "的日记";
      return load();
    },
  };
})();
paths.expand = "M14 4H20V10M20 4L13 11M4 14V20H10M4 20L11 13";
paths.cross = "M6 6L18 18M18 6L6 18";
paths.pin = "M9 4H15L14 11L18 15H6L10 11ZM12 15V21";
paths.wallet = "M20 8H5A2 2 0 0 1 5 4H17V8M3 6V18Q3 20 5 20H20V8M20 12H15V16H20";
const sheet = $("sheet"),
  shelf = $("shelf"),
  parts = new Map();
const container = (id) => $(id).closest("article");
const folded = { stress: "joy", drives: "joy", talk: "mood", lessons: "promises" };
const groups = {
  joy: [
    ["开心趋势", container("joy")],
    ["心境压力", $("companionPressure"), $("worldPressure")],
    ["心境各维度", container("drives")],
  ],
  mood: [
    ["此刻心境", document.querySelector(".mind"), $("crossState"), $("origin")],
    ["互动记录", container("people"), container("rows")],
  ],
  promises: [
    ["约定进度", container("promises")],
    ["经历与习惯", $("patterns")],
  ],
};

paths.globe = "M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20q9-10 0-20";
paths.coat = "M8 3 2 7l3 5 2-1v10h10V11l2 1 3-5-6-4q-4 7-8 0Z";
const worldPanels = Object.fromEntries(
  ["world", "gear", "labor", "audit"].map((k) => [k, el("article", "", "ocean")]),
);
const marks = {
  wake: "唤醒",
  sys: "面板",
  talk: "交谈",
  message: "消息",
  board: "公告",
  note: "留言",
  done: "完成",
  arrive: "到达",
  outfit: "穿搭",
  world: "世界",
  her: "动态",
  work: "上工",
  buy: "购入",
  salary: "工资",
  friend: "好友",
  fare: "车费",
  tip: "小费",
};
const oceanTime = (t) =>
  typeof t === "string" && t.includes(":")
    ? t.match(/\d\d:\d\d/)?.[0] || "—"
    : Number(t) > 0 && Number(t) < 1e11
      ? stamp(Number(t))
      : "—";
const bells = (w) => (w.enabled === false ? "自动唤醒关闭" : w.paused ? "自动唤醒暂停" : "自动唤醒开启");
const coins = (n) => (Number.isFinite(n) ? n + " 贝" : "—");
const listOf = (x) => (Array.isArray(x) ? x.filter(Boolean) : []);
function oceanSummary(s) {
  const w = s.world_live,
    b = s.balance || {};
  if (!w) return Object.fromEntries(Object.keys(worldPanels).map((k) => [k, ["待接入", "未收到世界状态"]]));
  const old = !w.at || s.at - w.at > 180;
  const gear = String(w.body || "")
    .split(/[·，。]/)[0]
    ?.trim();
  const task = w.work_pending ? "上工待核" : old ? "等待同步" : w.working ? "正在上班" : "未在班";
  const recent = actionRows(w)
    .slice()
    .sort((a, b) => b.at - a.at)[0];
  const latest = recent
    ? [oceanTime(recent.at).slice(-5), marks[recent.kind] || recent.kind || "回执", recent.text].join(" · ")
    : "暂无近期回执";
  return {
    world: [
      w.where || "等待同步",
      w.error
        ? "同步异常 · " + oceanTime(w.at)
        : old
          ? "上次观测 · " + oceanTime(w.at)
          : [w.doing || (w.asleep ? "睡眠中" : w.status), w.weather].filter(Boolean).join(" · ") || bells(w),
    ],
    gear: [
      gear || w.outfit || "等待观测",
      old
        ? "上次观测 · " + oceanTime(w.at)
        : [w.outfit, w.weather].filter(Boolean).join(" · ") || "查看近期穿用与购入",
    ],
    labor: [task, "工钱 " + coins(b.income) + " · 好友 " + (w.friend_count ?? "—")],
    audit: [actionRows(w).length + " 条记录", latest],
  };
}
function oceanDatum(panel, rows) {
  const box = el("div", "", "oceanData");
  for (const [k, v] of rows) {
    const cell = el("div");
    cell.append(el("small", k), el("b", v == null || v === "" ? "—" : v));
    box.append(cell);
  }
  panel.append(box);
}
function oceanTags(panel, title, values) {
  const tags = el("div", "", "oceanTags");
  for (const value of values) tags.append(el("span", value));
  panel.append(el("h3", title), values.length ? tags : el("small", "暂无记录"));
}
function actionRows(w) {
  return listOf(w.actions).filter((x) => typeof x === "object" && x.at && x.text);
}
function oceanFeed(panel, rows) {
  if (!rows.length) {
    panel.append(el("small", "暂无记录"));
    return;
  }
  const list = el("ol", "", "oceanFeed");
  for (const row of [...rows].sort((a, b) => b.at - a.at).slice(0, 120)) {
    const entry = el("li"),
      kind = row.kind || row.src || "事件";
    entry.append(
      el("time", oceanTime(row.at)),
      el("small", marks[kind] || kind),
      el("span", row.text || "—"),
    );
    if (row.amount > 0) entry.append(el("b", coins(row.amount)));
    list.append(entry);
  }
  panel.append(list);
}
let oceanFilter = "全部";
const wakeUntil = { local: 0, peer: 0 };
function oceanControls(panel, w, s) {
  if (!canControl(s)) return;
  const role = s.panelTarget;
  const bar = el("div", "", "oceanTools"),
    note = el("small");
  note.setAttribute("role", "status");
  const sdk = window.AstrBotPluginView;
  for (const [label, op] of [
    ["仅刷新状态", "世界刷新"],
    w.paused ? ["恢复自动唤醒", "世界恢复"] : ["暂停自动唤醒", "世界暂停"],
    ["手动唤醒", "世界唤醒"],
  ]) {
    if (op === "世界唤醒" && w.wake_authorized !== true) {
      note.textContent = "如需手动唤醒，请先在插件配置中允许世界唤醒向绑定私聊输出。";
      continue;
    }
    const button = el("button", label);
    button.type = "button";
    button.dataset.act = op;
    button.disabled = !!s.demo || !sdk || saving;
    button.onclick = async () => {
      if (saving || busy || !sheet.open || !canControl(s) || pinBusy || state !== s || s.demo || !sdk) return;
      if (op === "世界唤醒") {
        if (Date.now() < wakeUntil[role]) {
          note.textContent = "刚请求过唤醒，请先查看最新状态。";
          return;
        }
        if (!button.dataset.confirm) {
          button.dataset.confirm = String(Date.now());
          button.textContent = "确认唤醒";
          note.textContent =
            "会触发" + fish[role] + "的一次观测，可能向绑定私聊发送回复、工具动态或错误提示。再次点击确认。";
          setTimeout(() => {
            if (button.dataset.confirm && !saving) {
              delete button.dataset.confirm;
              button.textContent = label;
              note.textContent = "";
            }
          }, 5000);
          return;
        }
        if (Date.now() - Number(button.dataset.confirm) < 500) return;
        delete button.dataset.confirm;
        button.textContent = label;
        wakeUntil[role] = Date.now() + 60000;
      }
      saving = true;
      for (const node of bar.children) node.disabled = true;
      note.textContent = "处理中…";
      try {
        const result = await submitControl(sdk, { op }, s);
        if (!result?.ok) throw Error(result?.error || result?.message || "未取得确认，请核实当前状态。");
        saving = false;
        await load();
        if (sheet.open && focusRole === role && sheet.dataset.current === "world") {
          const msg = worldPanels.world.querySelector("[role=status]");
          if (msg) msg.textContent = result.message || label + " · 请求已处理";
        }
      } catch (e) {
        note.textContent = String(e.message || "未取得确认，未自动重试。");
      } finally {
        saving = false;
        for (const node of bar.children) node.disabled = false;
      }
    };
    bar.append(button);
  }
  panel.append(bar, note);
}

function oceanDetail(key, s) {
  const panel = worldPanels[key],
    w = s.world_live,
    b = s.balance || {};
  if (!panel) return;
  const visitOpen = panel.querySelector(".publicVisits")?.open;
  const socialOpen = panel.querySelector(".socialLedger")?.open;
  panel.replaceChildren();
  if (!w) {
    panel.append(empty("未收到外部世界的状态，请稍后刷新。"));
    return;
  }
  const fresh = w.at && s.at - w.at <= 180;
  const heading = el("div", "", "oceanHead");
  const status = w.error ? "同步异常" : fresh ? "最新观测" : w.at ? "历史快照" : "等待同步";
  heading.append(
    el("span", status, fresh && !w.error ? "pos" : "neg"),
    el("small", "世界时间 " + oceanTime(w.time) + " · 观测于 " + oceanTime(w.at)),
  );
  panel.append(heading);
  if (w.error) panel.append(el("p", w.error, "neg"));
  if (w.at && !fresh) panel.append(el("p", "现场已超过 3 分钟没有更新，下方展示上次观测。"));
  if (key === "world") {
    const task = [
      w.doing || w.status || (w.asleep ? "睡眠中" : "待观察"),
      w.until ? "至 " + oceanTime(w.until) : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const unread = Object.entries(w.unread || {})
      .filter(([, n]) => Number(n) > 0)
      .map(([k, n]) => (marks[k] || { friend_request: "好友申请" }[k] || k) + " " + n)
      .join(" · ");
    const presence = w.asleep
      ? "睡眠中"
      : { active: "在线", idle: "空闲", offline: "离线" }[w.presence] || w.status;
    const intro = el("div", "", "oceanHero");
    intro.append(icon("globe", 30), el("strong", w.where || "尚无位置"), el("span", task));
    panel.append(intro);
    oceanDatum(panel, [
      ["状态", presence],
      ["天气", w.weather],
      ["钱包", coins(w.cash)],
      ["同行", listOf(w.companions).join("、")],
      ["未读", unread || (w.unread ? "暂无" : "—")],
      ["上次活动", oceanTime(w.last_call)],
    ]);
    panel.append(el("h3", bells(w)));
    oceanDatum(panel, [
      ["今日唤醒", (w.wakes ?? "—") + " / " + (w.cap ?? "—")],
      ["常规间隔", w.gap == null ? "—" : w.gap + " 分钟"],
      ["上次唤醒", oceanTime(w.last_wake)],
    ]);
    oceanControls(panel, w, s);
    panel.append(el("h3", "最近动态"));
    const filters = el("div", "", "oceanTools"),
      content = el("div");
    panel.append(filters, content);
    for (const label of ["全部", "活动", "社交", "唤醒"]) {
      const button = el("button", label);
      button.type = "button";
      button.setAttribute("aria-pressed", String(label === oceanFilter));
      button.onclick = () => {
        oceanFilter = label;
        draw();
      };
      filters.append(button);
    }
    function draw() {
      const group = (row) =>
        ["wake", "sys"].includes(row.src) || row.kind === "wake"
          ? "唤醒"
          : ["talk", "message", "note", "friend", "friend_request", "gift"].includes(row.kind)
            ? "社交"
            : "活动";
      for (const btn of filters.children)
        btn.setAttribute("aria-pressed", String(btn.textContent === oceanFilter));
      content.replaceChildren();
      oceanFeed(
        content,
        listOf(w.events).filter((row) => oceanFilter === "全部" || group(row) === oceanFilter),
      );
    }
    draw();
  } else if (key === "gear") {
    oceanDatum(panel, [
      ["身体感受", w.body],
      ["穿着", w.outfit],
      ["天气", w.weather],
      ["游戏作息", w.asleep == null ? "—" : w.asleep ? "睡眠中" : "清醒"],
    ]);
    panel.append(el("p", "下方是近期购买和穿用的记录。物品可能已经消耗、转赠或送洗，现有库存以游戏为准。"));
    oceanTags(panel, "近期使用与购买", listOf(w.items));
    if (listOf(b.worn).length) oceanTags(panel, "近 7 天穿过", b.worn);
    const purchases = Object.entries(b.purchases || {}).sort((a, b) => b[1] - a[1]);
    if (purchases.length) {
      panel.append(el("h3", "近 7 天购入记录"));
      for (const [item, count] of purchases) {
        const line = el("div", "", "oceanPurchase");
        line.append(el("span", item), el("small", count + " 笔"), el("b", coins(b.bought_cost?.[item])));
        if (count > 1) line.classList.add("repeat");
        panel.append(line);
      }
      panel.append(el("small", "同名商品按交易笔数汇总，多次购买不代表重复扣款。"));
    }
  } else if (key === "labor") {
    panel.append(
      el(
        "h3",
        w.work_pending
          ? "上工回执待核实"
          : w.working
            ? "上次观测时正在工作"
            : fresh
              ? "未在班"
              : "在班状态待同步",
      ),
    );
    if (w.work_pending)
      panel.append(el("p", "已暂停新增低收入压力，保留此前累计。没有结算依据时不预记工钱。"));
    if (w.working)
      panel.append(
        el("p", [w.doing, w.until ? "预计结束 " + oceanTime(w.until) : ""].filter(Boolean).join(" · ")),
      );
    oceanDatum(panel, [
      ["24 小时工钱", coins(b.income)],
      ["24 小时小费", coins(b.tips)],
      ["24 小时低保", coins(b.subsidy)],
      ["近 7 天已结算", b.shifts_seen?.[0] == null ? "—" : b.shifts_seen[0] + " 班"],
      ["近 7 天工时", b.work_minutes == null ? "—" : b.work_minutes + " 分钟"],
      ["近 7 天工钱", coins(b.earnings)],
    ]);
    panel.append(el("small", "工钱只统计已结算的回执。小费和低保分开计算。"));
    if (Array.isArray(s.visits)) {
      const box = el("details", "", "publicVisits");
      box.open = !!visitOpen;
      box.append(
        el("summary", "外吧阅读 · 只读" + (s.visits.length ? " · 最近 " + s.visits[0].bar + "吧" : "")),
      );
      box.append(el("p", "由她自己选吧。只展示最近六次阅读和自愿留下的观察，帖子原文不进个人经历。"));
      for (const r of s.visits) {
        const card = el("div", "", "socialContact");
        card.append(
          el("strong", r.bar + "吧"),
          el("span", r.status),
          el("small", stamp(r.at) + " · " + r.threads + " 篇摘要 · " + r.floors + " 段发言"),
        );
        if (r.note) card.append(el("small", "她的观察 · " + r.note));
        box.append(card);
      }
      if (!s.visits.length) box.append(el("p", "还没有外吧阅读记录。"));
      panel.append(box);
    }
    const social = s.social;
    if (social) {
      const box = el("details", "", "socialLedger");
      box.open = !!socialOpen;
      const title = el(
        "summary",
        "交往与安全 · " + social.total + " 位接触 · " + social.mutual + " 位有来回",
      );
      box.append(
        title,
        el(
          "p",
          "近 180 天按游戏编号核对。谈得来不代表已验证身份。近 24 小时有 " +
            social.cautions +
            " 位涉及安全暂缓，暂缓不代表对方行骗。",
        ),
      );
      for (const r of social.people || []) {
        const card = el("div", "", "socialContact");
        card.append(
          el("strong", (r.names?.[0] || "未记录名字") + " #" + r.id),
          el("span", r.kin ? "配对方" : r.level),
          el(
            "small",
            r.days +
              " 天有来回 · 发出 " +
              r.out +
              " / 收到 " +
              r.incoming +
              (r.names.length > 1 ? " · 曾用其他名字" : "") +
              (r.hold ? " · 保护记录 " + stamp(r.hold) : ""),
          ),
        );
        box.append(card);
      }
      if (!social.people?.length) box.append(el("p", "等待可核对的交谈记录。"));
      panel.append(box);
    }
    panel.append(el("h3", "朋友与同行"));
    oceanDatum(panel, [
      ["好友人数", w.friend_count ?? "待核实"],
      ["名单核对", oceanTime(w.friend_at)],
      ["同行", listOf(w.companions).join("、")],
      ["来访", listOf(w.guests).join("、")],
    ]);
    if (listOf(b.social).length) {
      panel.append(el("h3", "近 7 天互助"));
      for (const [when, what, value] of [...b.social].reverse())
        panel.append(
          el("p", String(when).slice(5) + " · " + what + (value == null ? "" : " · " + coins(value))),
        );
    }
  } else {
    panel.append(el("p", "这里只展示已记录的行动与回执。未收到回执时，不能判断是否成功，也不会自动重发。"));
    panel.append(el("h3", "最近的行动与回执 · 独立记录"));
    oceanFeed(panel, actionRows(w));
  }
}

const sharedPane = el("section", "", "sharedPane");
const sharedNames = { local: "本地", peer: "配对端", together: "共同记录", unread: "未读" };
const beijingToday = () => new Date(Date.now() + 28800000).toISOString().slice(0, 10);
let sharedTicket = 0;
function clearReading() {
  diary.clear();
  sharedTicket++;
  sharedPane.replaceChildren();
}
sheet.addEventListener("close", () => {
  if (!sheet.open) clearReading();
});
function openShared() {
  const tabs = el("div", "", "sharedTabs"),
    dates = el("div", "", "sharedDates");
  const date = el("input"),
    stateLabel = el("small", "", "sharedState"),
    list = el("div", "", "sharedList");
  const pages = el("div", "", "sharedPages"),
    status = el("span"),
    foot = el("small", "仅预览 · 不标记已读 · 不含私人日记");
  let view = "together",
    offset = 0,
    next = null;
  const btn = (label, action) => {
    const b = el("button", label);
    b.type = "button";
    b.onclick = action;
    return b;
  };
  const refresh = btn("刷新", () => loadPage(offset, true)),
    back = btn("上一页", () => loadPage(offset - 8)),
    more = btn("下一页", () => loadPage(next));
  const shift = (n) => {
    date.valueAsNumber += 86400000 * n;
    loadPage(0);
  };
  const prev = btn("前一天", () => shift(-1)),
    after = btn("后一天", () => shift(1));
  date.type = "date";
  date.max = beijingToday();
  date.value = date.max;
  date.setAttribute("aria-label", "选择北京时间日期");
  date.onchange = () => {
    if (date.value && date.value <= date.max) loadPage(0);
  };
  dates.append(prev, date, after, refresh);
  pages.append(back, status, more);
  stateLabel.setAttribute("role", "status");
  const world = hasWorld(state);
  for (const [key, label] of Object.entries(sharedNames)) {
    if (!world && !["together", "unread"].includes(key)) continue;
    const tab = btn(label, () => {
      view = key;
      loadPage(0);
    });
    tab.dataset.key = key;
    tabs.append(tab);
  }
  sharedPane.replaceChildren(tabs, dates, stateLabel, list, pages, foot);
  function entry(r) {
    const who = r.author || r.actor,
      box = el("article", "", "sharedRow " + who);
    const title = el("div", "", "sharedMeta");
    title.append(el("b", sharedNames[who]), el("time", stamp(r.at)));
    if (r.actor) {
      title.append(el("small", r.source));
      box.append(title, el("strong", r.phase + " · " + r.activity));
      return box;
    }
    const action = { create: "发起", add: "合写", reply: "回应" }[r.original];
    title.append(el("small", action + (r.op === "edit" ? " · 已更正" : "")));
    if (r.joint) title.append(el("span", "共同记录", "sharedBadge"));
    if (r.unread) title.append(el("span", "未读", "sharedUnread"));
    box.append(title, el("p", r.body));
    const refs = [r.original === "create" ? "作者自述 · 未经核实" : "关于「" + r.subject + "」"];
    if (r.original !== "create") refs.push("作者自述 · 未经核实");
    if (r.original === "reply" && r.to) refs.push("回应" + sharedNames[r.to]);
    if (r.ref) refs.push("活动 " + r.ref.slice(0, 7));
    box.append(el("small", refs.join(" · ")));
    if (r.versions?.length) {
      const hist = el("details");
      hist.append(el("summary", "修改历史 · " + r.versions.length + " 个旧版本"));
      for (const old of r.versions) hist.append(el("small", stamp(old.at)), el("p", old.body));
      box.append(hist);
    }
    return box;
  }
  async function loadPage(start, force = false) {
    const ticket = ++sharedTicket;
    offset = Math.max(0, start || 0);
    date.max = beijingToday();
    for (const tab of tabs.children) tab.setAttribute("aria-pressed", String(tab.dataset.key === view));
    const inbox = view === "unread";
    for (const n of [date, prev, after]) n.hidden = inbox;
    after.disabled = date.value >= date.max;
    refresh.disabled = true;
    pages.hidden = true;
    stateLabel.textContent = "正在查看…";
    list.replaceChildren();
    try {
      const api = window.AstrBotPluginView;
      const response = await api.apiGet("together", {
        view,
        day: date.value,
        offset: String(offset),
        refresh: force ? "1" : "0",
      });
      if (sharedTicket !== ticket) return;
      const data = response.data ?? response;
      if (data.error || !Array.isArray(data.rows) || data.view !== view) throw Error();
      const log = view === "together" || inbox;
      const link =
        data.online === false
          ? "暂未连通 · " + (data.last ? "上次同步 " + stamp(data.last) : "尚未同步")
          : data.online
            ? "已连接"
            : "本机";
      stateLabel.textContent =
        link +
        "　" +
        (log
          ? sharedNames[data.local] + "有 " + data.unread + " 条未读" + (inbox ? " · 跨日期" : "")
          : "仅展示能核实的部分活动");
      if (log && data.online === false) stateLabel.textContent += " · 仅显示已保存的版本";
      const visibleRows = world ? data.rows : data.rows.filter((r) => !r.actor);
      list.replaceChildren(...visibleRows.map(entry));
      if (!visibleRows.length)
        list.append(
          empty(
            !log && data.online === false
              ? "对方离线，暂时无法查看"
              : inbox
                ? "没有未读留言"
                : log
                  ? "这天还没有人动笔"
                  : "这天暂无可展示的记录",
          ),
        );
      next = data.next;
      pages.hidden = !offset && next == null;
      back.disabled = offset === 0;
      more.disabled = next == null;
      status.textContent = 1 + Math.floor(offset / 8) + " / " + Math.max(1, Math.ceil(data.total / 8));
    } catch {
      if (sharedTicket === ticket) stateLabel.textContent = "暂时无法查看，请稍后刷新";
    } finally {
      if (sharedTicket === ticket) refresh.disabled = false;
    }
  }
  loadPage(0, true);
}

const blocks = [
  ["joy", "心境与压力", "pulse", "#9263df", []],
  ["mood", "心境与互动", "attachment", "#df7799", []],
  ["rest", "睡眠与行动", "moon", "#566cdb", [container("restWindow")]],
  ["money", "预算与收支", "wallet", "#1a9a80", [container("ledger")]],
  ["promises", "约定记录", "list", "#5279d8", []],
  ["together", "共同留言", "bubble", "#7c83ed", [sharedPane]],
  ["diary", "潮间日记", "book", "#a26944", [$("diaryPane")]],
  ["dates", "纪念日", "calendar", "#d36081", [container("dates")]],
  ["dreams", "梦境与分享", "waves", "#5871ba", [container("life")]],
  ["world", "世界实况", "globe", "#378cbf", [worldPanels.world]],
  ["gear", "身体与物品", "coat", "#cd7b5c", [worldPanels.gear]],
  ["labor", "工作与社交", "social", "#329e99", [worldPanels.labor]],
  ["audit", "行动回执", "duty", "#617fdd", [worldPanels.audit]],
];
function selectGroup(key, i) {
  const tabs = $("groups");
  [...tabs.children].forEach((node, j) => node.setAttribute("aria-pressed", String(i === j)));
  [...parts.get(key).detail.children].forEach((section, j) => (section.hidden = i !== j));
  if (key === "promises" && i === 1) $("patterns").open = true;
  $("sheetBody").scrollTop = 0;
}
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
function play(node, frames, seconds = 0.26, delay = 0) {
  if (!node?.animate || reduced.matches || document.hidden) return;
  const animation = node.animate(frames, {
    duration: seconds * 1000,
    delay: delay * 1000,
    fill: "backwards",
    easing: "cubic-bezier(.2,.72,.24,1)",
  });
  animation.finished.catch(() => {});
  return { cancel: () => animation.cancel(), then: (a, b) => animation.finished.then(a, b) };
}
function updateNumber(target, value) {
  target.textContent = String(value);
}

let transition,
  closing = false,
  firstDraw = true;
function zoom(back) {
  const from =
    (mode === "both"
      ? document.querySelector("." + focusRole + " [data-slot=" + sheet.dataset.current + "]")
      : parts.get(sheet.dataset.current).card
    )?.getBoundingClientRect() || sheet.getBoundingClientRect();
  const to = sheet.getBoundingClientRect();
  const dx = from.left + from.width / 2 - (to.left + to.width / 2),
    dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const small = matchMedia("(max-width:640px)").matches
    ? "translateY(95%) scale(1)"
    : "translate(" +
      dx +
      "px," +
      dy +
      "px) scale(" +
      Math.max(0.3, Math.min(0.85, from.width / to.width)) +
      ")";
  const full = "translate(0px,0px) scale(1)";
  transition?.cancel();
  transition = play(
    sheet,
    { opacity: back ? [1, 0] : [0, 1], transform: back ? [full, small] : [small, full] },
    back ? 0.18 : 0.3,
  );
}
function closeCard() {
  if (closing || !sheet.open) return;
  closing = true;
  zoom(true);
  const done = () => {
    if (!closing) return;
    closing = false;
    sheet.close();
    transition?.cancel();
    transition = null;
    sheet.style.removeProperty("opacity");
    sheet.style.removeProperty("transform");
  };
  if (transition) transition.then(done, done);
  else done();
}
sheet.addEventListener("cancel", (e) => {
  e.preventDefault();
  closeCard();
});
let pinned = [],
  pinBusy = false;
function readPins(val) {
  if (!Array.isArray(val)) val = [];
  const next = [
    ...new Set(
      val
        .map((k) => (hasWorld(state) ? folded[k] || k : k))
        .filter((k) => parts.has(k) && isAvailable(k, state)),
    ),
  ];
  if (next.join(",") !== pinned.join(",")) {
    pinned = next;
    reorder();
    if (sheet.open) pinLabel(sheet.dataset.current);
  }
}
function reorder() {
  const old = new Map([...parts].map(([k, p]) => [k, p.card.getBoundingClientRect()]));
  for (const key of [...pinned, ...blocks.map((b) => b[0]).filter((k) => !pinned.includes(k))]) {
    const card = parts.get(key).card;
    card.classList.toggle("fixed", pinned.includes(key));
    shelf.append(card);
  }
  for (const [key, part] of parts) {
    const a = old.get(key),
      b = part.card.getBoundingClientRect();
    if (a.width && (a.left !== b.left || a.top !== b.top))
      play(part.card, { translate: [a.left - b.left + "px " + (a.top - b.top) + "px", "0px 0px"] }, 0.32);
  }
}

function pinLabel(key) {
  const on = pinned.includes(key);
  $("pin").replaceChildren(icon("pin", 16), on ? "已置顶" : "置顶");
  $("pin").setAttribute("aria-pressed", on);
  $("pin").title = on ? "取消置顶" : "在总览置顶";
}
function showCard(key) {
  if (!state || !isAvailable(key, state)) return;
  const block = parts.get(key);
  for (const part of parts.values()) part.detail.hidden = part !== block;
  sheet.dataset.current = key;
  $("sheetTitle").replaceChildren(
    icon(block.symbol),
    key === "together" ? "共同记录" : fish[focusRole] + " · " + block.name,
  );
  pinLabel(key);
  const tabs = $("groups");
  tabs.replaceChildren();
  tabs.hidden = !groups[key];
  if (groups[key]) {
    groups[key].forEach(([name], i) => {
      if (key === "promises" && i === 1 && !hasWorld(state)) return;
      const tab = el("button", name);
      tab.type = "button";
      tab.onclick = () => selectGroup(key, i);
      tabs.append(tab);
    });
    tabs.hidden = tabs.childElementCount < 2;
    selectGroup(key, 0);
  }
  if (key === "money") $("ledger").closest("details").open = true;
  if (key === "together") openShared();
  if (key === "diary") diary.open();
  if (worldPanels[key]) {
    oceanFilter = "全部";
    oceanDetail(key, state);
  }
  $("sheetError").hidden = true;
  sheet.showModal();
  $("sheetBody").scrollTop = 0;
  zoom(false);
}
for (const [key, name, symbol, color, panels] of blocks) {
  const card = el("button", "", "widget");
  card.dataset.card = key;
  card.setAttribute("aria-haspopup", "dialog");
  card.style.setProperty("--tone", color);
  const title = el("span", "", "widgetTitle"),
    mark = el("span", "", "emblem"),
    right = el("span", "", "corner");
  mark.append(icon(symbol, 17));
  right.append(icon("expand", 15), icon("pin", 15));
  title.append(mark, name, right);
  const number = el("strong"),
    sub = el("span", "", "lineNote"),
    viz = el("span", "", "miniViz");
  card.append(title, number, sub, viz);
  const detail = el("section", "", "cardDetail");
  detail.hidden = true;
  if (groups[key]) {
    for (const [label, ...nodes] of groups[key]) {
      const section = el("div", "", "detailGroup");
      section.setAttribute("aria-label", label);
      section.append(...nodes);
      detail.append(section);
    }
  } else detail.append(...panels);
  if (key === "joy") {
    const pair = el("span", "", "pulsePair");
    for (const [code, label] of [
      ["joy", "开心"],
      ["stress", "心境压力"],
    ]) {
      const box = el("span", "", "pulseBox " + code),
        val = code === "joy" ? number : el("strong");
      val.id = "metric-" + code;
      const visual = code === "joy" ? viz : el("span", "", "pressureTrack");
      if (code === "stress") visual.append(el("i"));
      box.append(el("span", label), val, visual, code === "joy" ? sub : el("span", "", "pressureCaption"));
      pair.append(box);
    }
    card.append(pair, el("span", "", "pulseGrid"));
  }
  if (key === "mood") card.append(el("span", "", "recentLine"));
  $("sheetBody").append(detail);
  parts.set(key, { card, detail, number, sub, viz, name, symbol });
  card.onclick = () => {
    if (state && isAvailable(key, state)) showCard(key);
  };
}
reorder();
$("pin").onclick = async () => {
  if (
    !sheet.open ||
    !canControl(state) ||
    saving ||
    busy ||
    pinBusy ||
    !isAvailable(sheet.dataset.current, state)
  )
    return;
  const view = state;
  const k = sheet.dataset.current,
    previous = pinned;
  const next = pinned.includes(k) ? pinned.filter((x) => x !== k) : [k, ...pinned];
  const sdk = window.AstrBotPluginView;
  pinBusy = true;
  $("pin").disabled = true;
  readPins(next);
  try {
    if (sdk) {
      const r = await submitControl(sdk, { op: "layout", pins: next }, view);
      if (state !== view) return;
      if (!r?.ok) throw Error("未能保存置顶顺序");
      if (view.bridge) view.bridge.pinned = next;
      if (isPeer(view)) await load();
    } else throw Error("需要从 AstrBot 面板修改置顶顺序");
  } catch (e) {
    if (state === view) {
      readPins(previous);
      fail(e.message || "置顶未保存，请刷新核对");
    }
  } finally {
    pinBusy = false;
    $("pin").disabled = false;
  }
};

$("dismiss").append(icon("cross"));
$("dismiss").onclick = () => closeCard();
sheet.addEventListener("click", (e) => {
  if (e.target !== sheet) return;
  const r = sheet.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeCard();
});
sheet.addEventListener("close", () => parts.get(sheet.dataset.current)?.card.focus({ preventScroll: true }));
function isAvailable(key, s) {
  if (key === "together")
    return (
      snapshots.local?.peer_enabled === true &&
      snapshots.local?.shared_notes === true &&
      (!isPeer(s) || s.shared_notes === true)
    );
  if (key === "diary")
    return s.diary_enabled === true && (!isPeer(s) || snapshots.local?.peer_diary === true);
  if (key === "money" || worldPanels[key]) return hasWorld(s);
  return true;
}
function drawCards(s) {
  for (const [key, part] of parts) part.card.hidden = !isAvailable(key, s);

  $("peerTone").hidden = !s.peer_enabled;
  $("pin").hidden = !canControl(s);
  $("attentionPanel").hidden = !s.body?.quality;
  if (sheet.open && !isAvailable(sheet.dataset.current, s)) sheet.close();
  readPins(s.bridge?.pinned || []);
  if (firstDraw) {
    firstDraw = false;
    [...parts.values()].forEach(({ card }, i) =>
      play(card, { opacity: [0, 1], translate: ["0 9px", "0 0"] }, 0.29, i * 0.022),
    );
  }
  const b = s.balance || {},
    mood = s.outlook || {},
    c = s.capacity || {},
    drivers = s.drives || {},
    rows = s.life.items || [];
  const number = (x) => (Number.isFinite(x) ? Math.round(x) : "—");
  const promises = rows
    .filter((x) => ["约定", "串门约定"].includes(x.kind) && x.status === "待定")
    .sort((a, b) => (a.info?.due || Infinity) - (b.info?.due || Infinity));
  const latest = combined(s.events)[0],
    dates = s.life.dates || [],
    dreams = rows.filter((x) => x.kind === "梦境"),
    shares = rows.filter((x) => x.kind === "分享");
  const show = (key, value, info, rate) => {
    const { card, number, sub, viz, name } = parts.get(key);
    updateNumber(number, String(value), key);
    sub.textContent = info;
    sub.title = info;
    card.setAttribute("aria-label", name + "，" + value + "，" + info);
    if (!Number.isFinite(rate)) viz.replaceChildren();
    else {
      const bar = viz.querySelector("i") || el("i");
      bar.style.width = Math.max(0, Math.min(100, rate)) + "%";
      viz.append(bar);
    }
  };
  show("mood", mood.title || "待观察", b.inner?.words || mood.detail || "暂无近期感受");
  show("joy", Number(drivers.joy).toFixed(1), $("diff").textContent.trim() || "查看近期变化", drivers.joy);
  const values = s.events
    .filter((x) => x.kind === "result" && Number.isFinite(x.joy))
    .slice(0, 20)
    .reverse()
    .map((x) => x.joy);
  if (values.length > 2) {
    const chart = svg("svg", { viewBox: "0 0 120 24", preserveAspectRatio: "none", "aria-hidden": "true" }),
      lo = Math.min(...values),
      hi = Math.max(...values);
    chart.append(
      svg("polyline", {
        points: values
          .map((v, i) =>
            [(i * 120) / (values.length - 1), hi === lo ? 12 : 21 - (18 * (v - lo)) / (hi - lo)].join(","),
          )
          .join(" "),
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 2,
        "stroke-linejoin": "round",
        "vector-effect": "non-scaling-stroke",
      }),
    );
    parts.get("joy").viz.replaceChildren(chart);
  }
  const panel = parts.get("joy").card;
  const stress = number(drivers.stress);
  updateNumber($("metric-stress"), String(stress), "stress");
  panel.querySelector(".pressureTrack i").style.width = (Number(drivers.stress) || 0) + "%";
  panel.querySelector(".pressureCaption").textContent = b.review?.count
    ? b.review.count + " 项待补救"
    : hasWorld(s)
      ? "压力与奖惩"
      : "当前压力";
  const meters = Object.entries(s.names).filter(([k]) => !["joy", "stress", "fatigue"].includes(k));
  panel.querySelector(".pulseGrid").replaceChildren(
    ...meters.map(([key, label]) => {
      const row = el("span", "", "dimRow"),
        track = el("span"),
        fill = el("i");
      fill.style.width = (Number(drivers[key]) || 0) + "%";
      track.append(fill);
      row.append(el("span", label), track, el("b", number(drivers[key])));
      return row;
    }),
  );
  panel.setAttribute(
    "aria-label",
    "心境与压力，开心 " +
      drivers.joy.toFixed(1) +
      "，心境压力 " +
      stress +
      "，" +
      meters.map(([k, n]) => n + " " + number(drivers[k])).join("，"),
  );
  const sleepy = s.body?.sleepiness;
  const restriction = c.locked
    ? " · 工具暂停"
    : s.phase === "睡眠" && s.rest_plan?.end > s.at
      ? " · " + stamp(s.rest_plan.end).slice(-5) + " 起床"
      : "";
  show(
    "rest",
    s.phase === "睡眠" ? "睡眠中" : c.level || s.phase,
    "睡眠困倦 " + number(sleepy) + restriction,
    sleepy,
  );
  if (hasWorld(s))
    show(
      "money",
      b.fresh && b.cash != null ? b.cash + " 贝" : "待同步",
      (b.runway != null ? "目标 " + b.runway + " · " : "") +
        "24h 工钱 " +
        (b.income ?? "—") +
        " · 支出 " +
        (b.spent ?? "—") +
        " · 正餐 " +
        (b.dining?.count ?? "—"),
      b.fresh && b.runway ? (b.cash * 100) / b.runway : null,
    );
  const due = promises[0]?.info?.due,
    reviews = rows.filter((x) => x.status === "待复核").length;
  show(
    "promises",
    promises.length + " 项待办",
    reviews
      ? reviews + " 项待复核 · 免罚"
      : b.review?.count
        ? b.review.count + " 项待补救"
        : due
          ? "最近截止 " + stamp(due)
          : "暂无临期约定",
  );
  const recent = parts.get("mood").card.querySelector(".recentLine");
  recent.replaceChildren(
    icon("bubble", 15),
    el("span", latest ? latest.source + " · " + (latest.label || "等待结算") : "暂无互动"),
    el("small", latest ? stamp(latest.arrived || latest.t) : ""),
  );
  parts
    .get("mood")
    .card.setAttribute(
      "aria-label",
      parts.get("mood").card.getAttribute("aria-label") + "，最近互动 " + recent.textContent,
    );
  const n = (b.habits || []).filter((x) => x.stable).length;
  const tag = parts.get("promises").viz;
  tag.hidden = !hasWorld(s);
  tag.textContent = hasWorld(s) ? n + " 项经验可参考" : "";
  parts
    .get("promises")
    .card.setAttribute(
      "aria-label",
      parts.get("promises").card.getAttribute("aria-label") + "，" + tag.textContent,
    );
  show("together", "翻开共同记录", "查看留言与未读内容");
  show("diary", "翻阅日记", "按日期查找 · 只读");
  show(
    "dates",
    dates.length + " 个日子",
    dates.length ? dates[0].day + " · " + dates[0].name : "添加特别的日子",
  );
  show("dreams", dreams.length + " 条梦境", shares.length + " 条分享记录");
  if (hasWorld(s)) for (const [key, values] of Object.entries(oceanSummary(s))) show(key, ...values);

  if (hasWorld(s) && sheet.open && worldPanels[sheet.dataset.current]) oceanDetail(sheet.dataset.current, s);
  if (s.contact_enabled === false) $("contact").replaceChildren(icon("bubble", 16), "主动私聊已关闭");
}

const fish = { local: "本地", peer: "配对端" },
  snapshots = {},
  pending = new Set();
let mode = "local",
  focusRole = "local";
const peerRead = () => focusRole === "peer";
function brief(role, s) {
  const label = fish[role],
    paired = role === "peer",
    box = el("section", "", "twin " + role);
  const head = el("div", "", "twinHead");
  head.append(
    el("strong", label),
    el(
      "span",
      paired
        ? snapshots.local?.peer_allow_manage && s?.remote?.ticket && !usedViews.has(s)
          ? "可管理"
          : "只读"
        : "当前实例",
    ),
    el("small", s ? stamp(s.at).slice(-5) + " 更新" : pending.has(role) ? "连接中…" : "暂未连接"),
  );
  if (s) head.append(el("span", modeName(s), "pairedMode"));
  box.append(head);
  if (s?.mode_notice) box.append(el("p", s.mode_notice, "pairedNotice"));
  if (!s) {
    box.append(
      el(
        "div",
        pending.has(role)
          ? "正在同步" + label + "的近况…"
          : "未取得" + label + "的状态，请确认两端 AstrBot 都在运行后刷新。",
        "twinEmpty",
      ),
    );
    return box;
  }
  const b = s.balance || {},
    d = s.drives,
    life = s.life.items,
    dates = s.life.dates,
    sleepy = s.body?.sleepiness;
  const todos = life.filter((x) => ["约定", "串门约定"].includes(x.kind) && x.status === "待定");
  const soon = Math.min(...todos.map((x) => x.info?.due || Infinity));
  const recent = combined(s.events)[0];
  const cards = {
    ...(hasWorld(s) ? oceanSummary(s) : {}),
    joy: [
      "开心 " + d.joy.toFixed(1) + "　压力 " + Math.round(d.stress),
      Object.entries(s.names)
        .filter(([k]) => !["joy", "stress", "fatigue"].includes(k))
        .slice(0, 3)
        .map(([k, n]) => n + " " + Math.round(d[k]))
        .join(" · "),
      [d.joy, d.stress],
    ],
    mood: [
      s.outlook?.title || "待观察",
      b.inner?.words || s.outlook?.detail || "暂无近期感受",
      null,
      recent
        ? recent.source +
          " · " +
          (recent.label || "等待结算") +
          "　" +
          stamp(recent.arrived || recent.t).slice(-5)
        : "暂无互动",
    ],
    rest: [
      s.phase === "睡眠" ? "睡眠中" : s.capacity?.level || s.phase,
      "睡眠困倦 " + (sleepy ?? "—") + (s.capacity?.locked ? " · 工具暂停" : ""),
      [sleepy],
    ],
    money: !hasWorld(s)
      ? []
      : [
          b.fresh && b.cash != null ? b.cash + " 贝" : "待同步",
          (b.runway != null ? "目标 " + b.runway + " · " : "") +
            "24h 工钱 " +
            (b.income ?? "—") +
            " · 支出 " +
            (b.spent ?? "—") +
            " · 正餐 " +
            (b.dining?.count ?? "—"),
          b.fresh && b.runway ? [(100 * b.cash) / b.runway] : null,
        ],
    promises: [
      todos.length + " 项待办",
      life.some((x) => x.status === "待复核")
        ? "有待复核的约定 · 免罚"
        : Number.isFinite(soon)
          ? "最近截止 " + stamp(soon)
          : "暂无临期约定",
      null,
      hasWorld(s) ? (b.habits || []).filter((x) => x.stable).length + " 项经验可参考" : "",
    ],
    together: ["共同记录", "查看留言与未读内容"],
    diary: ["翻阅日记", "按日期查找 · 只读"],
    dates: [dates.length + " 个日子", dates.length ? dates[0].day + " · " + dates[0].name : "尚无纪念日"],
    dreams: [
      life.filter((x) => x.kind === "梦境").length + " 条梦境",
      life.filter((x) => x.kind === "分享").length + " 条分享记录",
    ],
  };
  const grid = el("div", "", "twinGrid");
  const primary = el("div", "", "vitals"),
    personal = el("div", "", "menuSet"),
    world = el("div", "", "menuSet");
  grid.append(primary, el("h3", "生活手记"), personal);
  box.dataset.world = String(hasWorld(s));
  if (hasWorld(s)) grid.append(el("h3", "世界观测"), world);
  for (const [key, title, sym, tone] of blocks) {
    if (!isAvailable(key, s)) continue;
    const [value, note, rates, footer] = cards[key],
      card = el("button"),
      tag = el("span", title);
    card.dataset.slot = key;
    card.style.setProperty("--tone", tone);
    tag.prepend(icon(sym, 16));
    tag.append(icon("expand", 13));
    card.setAttribute("aria-haspopup", "dialog");
    card.setAttribute("aria-label", [label, title, value, note, footer].filter(Boolean).join("，"));
    card.append(tag, el("strong", value), el("small", note));
    if (footer) card.append(el("small", footer));
    if (rates) {
      const tracks = el("div", "", "tinyTracks");
      for (const rate of rates) {
        const track = el("span"),
          fill = el("i");
        fill.style.width = Math.max(0, Math.min(100, rate || 0)) + "%";
        track.append(fill);
        tracks.append(track);
      }
      card.append(tracks);
    }
    card.onclick = () => {
      if (!snapshots[role] || saving || pinBusy) return;
      focusRole = role;
      paint();
      showCard(key);
    };
    (["joy", "mood", "rest", "money"].includes(key) ? primary : worldPanels[key] ? world : personal).append(
      card,
    );
  }
  box.append(grid);
  return box;
}
// Drop mode-specific values and invalidate pending reads before a new snapshot can be displayed.
function clearView() {
  for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
  transition?.cancel();
  transition = null;
  closing = false;
  clearReading();
  state = null;
  readPins([]);
  pinLabel("");
  oceanFilter = "全部";
  delete sheet.dataset.current;
  for (const id of ["edit", "budgetEdit"]) {
    const form = $(id).querySelector("form");
    form.onsubmit = null;
    form.reset();
  }
  $("budgetAmount").oninput = null;
  $("estimate").removeAttribute("aria-label");
  $("navigatorBox").querySelector("input").value = "";
  $("navigatorBox").querySelector("[data-nav-list]").replaceChildren();
  for (const key of ["money", ...Object.keys(worldPanels)]) {
    const { card, number, sub, viz } = parts.get(key);
    card.hidden = true;
    card.removeAttribute("aria-label");
    sub.removeAttribute("title");
    for (const item of [number, sub, viz]) item.replaceChildren();
  }
  $("patterns").open = false;
  $("worldPressure").hidden = true;
  $("twins").replaceChildren();
  for (const id of [
    "sheetTitle",
    "groups",
    "companionStats",
    "companionTotal",
    "modeNotice",
    "modeBadge",
    "estimate",
    "picks",
    "budgetTitle",
    "budgetExplain",
    "budgetAmountLabel",
    "confirm",
    "editTitle",
    "balanceAt",
    "habitCount",
    "restTrace",
    "habitRows",
    "bridgeStatus",
    "worldEvidence",
    "ledger",
    "exchange",
    "dining",
    "walletBudget",
    "accountability",
    "balanceNotes",
    "balanceStats",
    "horizon",
    "drive",
    "perspective",
    "tidePace",
    "balanceFocus",
  ])
    $(id).replaceChildren();
  for (const panel of Object.values(worldPanels)) panel.replaceChildren();
}
function paint() {
  const both = mode === "both";
  $("twMode").hidden = !snapshots.local?.peer_enabled;
  if (!sheet.open && !both) focusRole = mode;
  const chosen = snapshots[focusRole],
    s = chosen || (both && !sheet.open ? snapshots.local || snapshots.peer : null);
  if (!s && state) clearView();
  document.body.classList.toggle("peerRead", isPeer(s) && !canControl(s));
  controlNote(s);
  $("view").hidden = false;
  shelf.hidden = both || !chosen;
  $("twins").hidden = !both && !!chosen;
  const old = document.activeElement,
    slot = old?.dataset.slot,
    role = old?.closest(".twin")?.classList[1];
  $("twins").replaceChildren(
    ...(both ? Object.keys(fish) : chosen ? [] : [mode]).map((k) => brief(k, snapshots[k])),
  );
  if (slot && !sheet.open)
    document.querySelector("." + role + " [data-slot=" + slot + "]")?.focus({ preventScroll: true });

  document.querySelector(".hero").hidden = !s;
  if (s) {
    render(s);
    $("modeBadge").hidden = both;
    if (both) {
      $("modeNotice").hidden = true;
      $("phase").textContent = "双方近况";
      $("wakes").textContent = "同屏";
      for (const [id, k] of [
        ["night", "local"],
        ["contact", "peer"],
      ]) {
        const snap = snapshots[k];
        $(id).replaceChildren(
          icon("moon", 15),
          fish[k] +
            "　" +
            (snap
              ? snap.phase + " · " + (snap.outlook?.title || "待观察")
              : pending.has(k)
                ? "连接中"
                : "暂未连接"),
        );
      }
      $("notice").textContent = Object.values(snapshots).filter(Boolean).length + " / 2 已同步";
    } else $("wakes").textContent = fish[mode] + " · " + $("wakes").textContent;
  } else {
    $("modeBadge").hidden = true;
    $("modeNotice").hidden = true;
    $("notice").textContent = pending.size ? "同步中" : "未同步";
  }
  if ($("navigatorBox").open) $("navigatorBox").querySelector("input").dispatchEvent(new Event("input"));
  for (const btn of $("twMode").children) btn.setAttribute("aria-pressed", String(btn.dataset.mode === mode));
}
for (const btn of $("twMode").children)
  btn.onclick = () => {
    if (sheet.open || saving || pinBusy || busy) return;
    mode = btn.dataset.mode;
    focusRole = mode === "both" ? "local" : mode;
    limit = 10;
    if (mode === "local") delete snapshots.peer;
    paint();
    if (mode !== "local") load();
  };
sheet.addEventListener("close", () => {
  if (mode === "both")
    document
      .querySelector("." + focusRole + " [data-slot=" + sheet.dataset.current + "]")
      ?.focus({ preventScroll: true });
});
async function load() {
  if (busy || document.hidden) return;
  busy = true;
  $("refresh").disabled = true;
  try {
    const api = window.AstrBotPluginView;
    if (!api) throw Error("请从 AstrBot 管理面板打开潮汐。");
    await api.ready();
    const response = await api.apiGet("state");
    const local = response?.data ?? response;
    if (local?.configured === false || local?.ok === false) {
      clearView();
      delete snapshots.local;
      delete snapshots.peer;
      mode = focusRole = "local";
      $("error").hidden = true;
      $("view").hidden = true;
      $("setup").hidden = false;
      $("setupStatus").textContent = [local.error, local.mode_notice].filter(Boolean).join(" ");
      $("notice").textContent = "待配置";
      return;
    }
    if (!local?.portrait || !local.life || !local.drives) throw Error("暂时无法取得状态，请稍后刷新。");
    $("setup").hidden = true;
    const changed = snapshots.local && hasWorld(snapshots.local) !== hasWorld(local);
    if (changed) {
      clearView();
      delete snapshots.peer;
      if (mode === "both") focusRole = "local";
    }
    snapshots.local = snapshot(local, "local");
    fish.local =
      String(local.display_name || "本地")
        .trim()
        .slice(0, 24) || "本地";
    if (!local.peer_enabled || mode === "local") {
      if (focusRole === "peer" && sheet.open) sheet.close();
      mode = focusRole = "local";
      delete snapshots.peer;
    } else if (mode !== "local") {
      pending.add("peer");
      if (changed) paint();
      try {
        const result = await api.apiGet("paired");
        const obj = result?.data ?? result;
        const peer = obj?.online && obj.view;
        if (
          !peer?.portrait ||
          !peer.life ||
          !peer.drives ||
          (local.world_enabled === true) !== (peer.world_enabled === true)
        )
          throw Error("Unavailable");
        snapshots.peer = snapshot(peer, "peer");
      } catch {
        delete snapshots.peer;
      } finally {
        pending.delete("peer");
      }
    }
    paint();
  } catch {
    clearView();
    delete snapshots.local;
    delete snapshots.peer;
    mode = focusRole = "local";
    $("view").hidden = true;
    $("setup").hidden = true;
    fail("读取失败，请检查 DSH 的插件状态后刷新。");
  } finally {
    busy = false;
    $("refresh").disabled = false;
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !saving && !$("edit").open && !$("budgetEdit").open) load();
});
load();
setInterval(() => {
  if (!document.hidden && !saving && !pinBusy && !$("edit").open && !$("budgetEdit").open) load();
}, 30000);

function showDining(b) {
  const panel = $("dining"),
    open = panel.querySelector("details")?.open;
  panel.replaceChildren();
  const d = b?.dining;
  const head = el("div", null, "mealHead");
  head.append(el("h3", "饮食与人情"), el("span", d?.body || "体感待同步"));
  panel.append(head);
  if (!d) {
    panel.append(el("small", "等待当前角色的餐饮记录"));
    return;
  }
  const lines = d.meals || [],
    latest = lines.find((item) => item.kind === "正餐");
  const next = el("div", null, "mealStats");
  for (const [title, value] of [
    ["24 小时正餐", d.count + " 次"],
    [
      "最近正餐",
      latest ? stamp(latest.done || latest.at).slice(-5) + (latest.done ? " 吃完" : " 开始") : "暂无记录",
    ],
    ["即时压力", d.load ? "＋1" : "无新增"],
  ]) {
    const part = el("div");
    part.append(el("small", title), el("strong", value));
    next.append(part);
  }
  panel.append(next);
  if (d.repeat)
    panel.append(
      el(
        "p",
        "上次正餐结束后 90 分钟内又自费开始了一餐。" +
          (d.load ? "当时不饿且储备不足，周转负担暂时增加。" : "未额外计压。"),
        "mealCall",
      ),
    );
  for (const [name, pair] of Object.entries(b.hospitality || {}).sort(
    (a, b) => Math.abs(b[1][0] - b[1][1]) - Math.abs(a[1][0] - a[1][1]),
  )) {
    const row = el("div", null, "mealPeer"),
      ratio = el("div"),
      fill = el("i");
    fill.style.width = (100 * pair[0]) / Math.max(1, pair[0] + pair[1]) + "%";
    ratio.append(fill);
    row.append(el("b", name), el("small", "我请 " + pair[0] + " 次 · 对方请 " + pair[1] + " 次"), ratio);
    panel.append(row);
  }
  panel.append(el("small", "近 7 天只统计已接受的请客。相互照顾有很多方式，次数不代表欠款。"));
  for (const x of d.pending || [])
    panel.append(
      el(
        "p",
        stamp(x.at).slice(-5) +
          " 提议请" +
          x.item +
          " · " +
          x.cost +
          " 贝，未见接受凭据，可能已失效，不入账。",
        "mealCall",
      ),
    );
  const timeline = el("details");
  timeline.open = !!open;
  timeline.append(el("summary", "最近 24 小时 · 饮食明细"));
  if (!lines.length) timeline.append(el("small", "暂无可核实的个人进食记录"));
  for (const item of lines) {
    const row = el("div", null, "mealRow"),
      info = el("div");
    info.append(
      el("b", [item.item, ...item.extras].join(" · ")),
      el(
        "small",
        item.kind +
          (item.guest ? " · 被请客" : "") +
          " · " +
          (item.done
            ? stamp(item.done).slice(-5) + " 已结束"
            : item.planned
              ? "预计 " + stamp(item.planned).slice(-5) + " 结束，待确认"
              : "结束时间待核实"),
      ),
    );
    row.append(el("time", stamp(item.at)), info);
    timeline.append(row);
  }
  timeline.append(
    el("small", "最多列出 16 条。同餐加点合并展示，账本按实际扣款逐笔保留。餐别为估计，缺失回执不推断吃完。"),
  );
  panel.append(timeline);
}
