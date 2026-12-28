/**
 * 潮汐 · 内部信号（由 AstrBot 潮汐 inner.py 逐条移植）。
 * 只保留量化观测、影响词表与可重启的尝试记录；不保存消息原文、操作指令或模型编造的事实。
 * 时间统一使用 Unix 秒（UTC+8 计算日期），SQLite 表名/列名与 Python 原版一致。
 */
import { openDb, sha256 } from './db.js';
import { existsSync } from 'node:fs';
import { ZONE_OFFSET } from './tide.js';

/** Python json.dumps 兼容序列化（默认分隔符 ', ' / ': '，可选 sort_keys 与 ensure_ascii）。 */
function escapePyString(s, ensureAscii) {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const code = s.charCodeAt(i);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20) out += '\\u' + code.toString(16).padStart(4, '0');
    else if (ensureAscii && code >= 0x7f) out += '\\u' + code.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + '"';
}
function cmpCodePoints(a, b) {
  const ca = [...a], cb = [...b];
  const n = Math.min(ca.length, cb.length);
  for (let i = 0; i < n; i++) {
    const d = ca[i].codePointAt(0) - cb[i].codePointAt(0);
    if (d) return d;
  }
  return ca.length - cb.length;
}
function pyJsonDumps(v, { ensureAscii = false, sortKeys = false } = {}) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : (Number.isNaN(v) ? 'NaN' : (v > 0 ? 'Infinity' : '-Infinity'));
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string') return escapePyString(v, ensureAscii);
  if (Array.isArray(v)) return '[' + v.map((x) => pyJsonDumps(x, { ensureAscii, sortKeys })).join(', ') + ']';
  if (typeof v === 'object') {
    let keys = Object.keys(v).filter((k) => v[k] !== undefined);
    if (sortKeys) keys = keys.sort(cmpCodePoints);
    return '{' + keys.map((k) => escapePyString(k, ensureAscii) + ': ' + pyJsonDumps(v[k], { ensureAscii, sortKeys })).join(', ') + '}';
  }
  return 'null';
}

/** Python round() 的银行家舍入（round half to even），0 位小数。 */
function pyRound(x) {
  const fl = Math.floor(x);
  const diff = x - fl;
  if (diff > 0.5) return fl + 1;
  if (diff < 0.5) return fl;
  return fl % 2 === 0 ? fl : fl + 1;
}
/** Python len() 语义：按 Unicode 码点计数。 */
function clen(s) { return [...String(s)].length; }
/** Python 字符串切片语义：按 Unicode 码点切片。 */
function cslice(s, start, end) {
  const arr = [...String(s)];
  if (end === undefined) return arr.slice(start).join('');
  return arr.slice(start, end).join('');
}
/** UTC+8 时间格式化为 YYYY-MM-DD HH:MM。 */
function format8(sec) {
  const d = new Date((sec + ZONE_OFFSET) * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
/** UTC+8 日期字符串 YYYY-MM-DD。 */
function date8(sec) {
  const d = new Date((sec + ZONE_OFFSET) * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}
/** 构造 UTC+8 本地时间对应的 Unix 秒，参数非法时抛错（等价 Python datetime 的 ValueError）。 */
function zonedTs(y, m, d, h = 0, min = 0) {
  if (!Number.isInteger(y) || y < 1 || y > 9999) throw new Error('date');
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  dt.setUTCHours(h, min, 0, 0);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || dt.getUTCHours() !== h || dt.getUTCMinutes() !== min) throw new Error('date');
  return dt.getTime() / 1000 - ZONE_OFFSET;
}
/** 解析 "YYYY-MM-DD HH:MM"（UTC+8），失败返回 null（等价 strptime ValueError）。 */
function parseYmdHm(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(s));
  if (!m) return null;
  try { return zonedTs(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])); } catch { return null; }
}
/** 日期字符串 YYYY-MM-DD 的序数（用于日差计算）。 */
function dayOrdinal(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day));
  if (!m) throw new Error('bad date');
  return Math.floor(zonedTs(Number(m[1]), Number(m[2]), Number(m[3])) / 86400);
}
/** Python 字典深比较（对象键顺序无关、数组顺序敏感）。 */
function jsonEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => jsonEqual(v, b[i]));
  }
  if (typeof a !== 'object') return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && jsonEqual(a[k], b[k]));
}

function ensureBridge(db) {
  db.exec('CREATE TABLE IF NOT EXISTS tide_bridge(k TEXT PRIMARY KEY, v TEXT)');
}
function readBridge(db, k) {
  const row = db.prepare('select v from tide_bridge where k=?').get(k);
  return row ? JSON.parse(row.v) : {};
}
function putBridge(db, k, v) {
  db.prepare('insert or replace into tide_bridge values(?,?)').run(k, pyJsonDumps(v, { ensureAscii: false }));
}
function worldHistory(key, now, days, path) {
  if (!key || path === null || path === undefined) return [];
  let exists = false;
  try { exists = existsSync(String(path)); } catch { exists = false; }
  if (!exists) return [];
  const db = openDb(String(path));
  try {
    if (!db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='tide_world_history'").get()) return [];
    return db.prepare('SELECT id,stamp,fact FROM tide_world_history WHERE scope=? AND stamp>? AND stamp<=? ORDER BY stamp,rowid')
      .all(key, now - 86400 * days, now)
      .map((r) => ({ ...JSON.parse(r.fact), id: r.id, stamp: r.stamp }));
  } finally { db.close(); }
}

/** 感受词白名单（对应 Python: inner.py WORDS）。 */
export const WORDS = '平静 放松 轻快 欢喜 安稳 满足 踏实 宽慰 放心 自豪 期待 好奇 惊喜 感动 感激 亲近 想念 牵挂 犹豫 矛盾 犯难 不好意思 局促 忐忑 担忧 心疼 着急 失落 委屈 挫败 难过 低落 不甘 懊恼 内疚 遗憾 心虚 烦闷 疲惫 困倦 无奈 紧张 不安 茫然 失望 压抑 孤单 惋惜 敏感 坦然 释然 笃定 振奋 雀跃 温暖 惆怅 羞涩 踌躇'.split(' ');
/** 程度词白名单（对应 Python: inner.py LEVEL）。 */
export const LEVEL = ['一点', '有些', '明显', '强烈'];

/**
 * 读取两个睡眠入口共享的持久化交接状态。
 * 对应 Python: inner.py pending(path)。
 */
export function pending(path) {
  const db = openDb(path);
  try {
    ensureBridge(db);
    return readBridge(db, 'rest_pending');
  } finally { db.close(); }
}

/**
 * 暂存一次休息状态转换，直到世界观测确认其状态。
 * 对应 Python: inner.py reserve(path, action, at, source)。
 */
export function reserve(path, action, at, source) {
  const db = openDb(path);
  try {
    ensureBridge(db);
    putBridge(db, 'rest_pending', { action, at, source });
  } finally { db.close(); }
}

/**
 * 把带日期的世界回执折叠为每日计数，并按 30 天半衰期生成经验提示。
 * 对应 Python: inner.py learn(path, scope, now, *, world=False)。
 */
export function learn(path, scope, now, { world = false } = {}) {
  if (!world || !scope) return [];
  const rows = worldHistory(scope, now, 90, path).map((r) => format8(r.stamp) + ' ' + r.text);
  if (!Array.isArray(rows)) return [];
  const days = {};
  const shifts = new Set();
  const expenses = {};
  const SHIFT = /^(?:下班了|提前走了)：在([\p{L}\p{N}_ ·-]{1,30})打零工（(\d\d:\d\d–\d\d:\d\d)），处理了 (\d+) 件活、没顾上 (\d+) 件，拿到 (\d+) 贝工钱[^\n]{0,96}$/u;
  const BUY = /^(?:你)?买了\s*\d+\s*[件把辆份张本杯碗个盒只支双条块瓶袋套顶枚束根颗台串包]\s*([\p{L}\p{N}_·-]{1,24})，花了\s*(\d+)\s*贝。?$/u;
  for (const row of rows.slice(-6000)) {
    if (typeof row !== 'string' || clen(row) > 300) continue;
    const t = parseYmdHm(cslice(row, 0, 16));
    if (t === null) continue;
    if (!(0 <= now - t && now - t < 90 * 86400)) continue;
    const rest = cslice(row, 17);
    const m = SHIFT.exec(rest);
    const buy = BUY.exec(rest);
    if (buy) {
      const day = cslice(row, 0, 10);
      const bucket = Object.prototype.hasOwnProperty.call(expenses, day) ? expenses[day] : (expenses[day] = {});
      bucket[row] = [buy[1], Number(buy[2])];
    }
    if (!m || !Number(m[5])) continue;
    const ident = JSON.stringify([cslice(row, 0, 10), m[1], m[2]]);
    if (shifts.has(ident)) continue;
    shifts.add(ident);
    const day = cslice(row, 0, 10);
    const dayObj = days[day] ?? (days[day] = {});
    const pair = dayObj.shift ?? (dayObj.shift = [0, 0]);
    pair[Number(m[4]) > 0 ? 1 : 0] += 1;
  }
  for (const [day, rowsById] of Object.entries(expenses)) {
    const items = new Map();
    for (const [name, price] of Object.values(rowsById)) {
      if (!items.has(name)) items.set(name, []);
      items.get(name).push(price);
    }
    const counts = [0, 0];
    for (const prices of items.values()) {
      if (prices.reduce((s, x) => s + x, 0) >= 15) counts[prices.length > 1 ? 1 : 0] += 1;
    }
    if (counts[0] + counts[1]) (days[day] ?? (days[day] = {}))['repeat'] = counts;
  }
  let recent = {};
  let today = 0;
  const db = openDb(path);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const tag = 'habits:' + scope;
      const old = readBridge(db, tag);
      const settledRows = db.prepare(
        "select coalesce(json_extract(a.info,'$.settled'),b.stamp) as stamp,l.status as status from life l join agreement_info a on l.id=a.id left join breaches b on b.id=l.id where l.kind='约定' and (l.status='完成' and json_extract(a.info,'$.settled') is not null or l.status='失约' and b.stamp is not null)",
      ).all();
      for (const r of settledRows) {
        const stamp = r.stamp;
        if (!(0 <= now - stamp && now - stamp < 90 * 86400)) continue;
        const day = date8(stamp);
        const dayObj = days[day] ?? (days[day] = {});
        const pair = dayObj.deadline ?? (dayObj.deadline = [0, 0]);
        pair[r.status === '失约' ? 1 : 0] += 1;
      }
      today = dayOrdinal(date8(now));
      const allDays = new Set([...Object.keys(days), ...Object.keys(old)]);
      for (const day of allDays) {
        const age = today - dayOrdinal(day);
        if (age >= 0 && age < 90) {
          const counts = { ...(days[day] || {}) };
          for (const category of ['shift', 'repeat']) {
            if (!(category in counts) && old[day] && (category in old[day])) counts[category] = old[day][category];
          }
          if (Object.keys(counts).length) recent[day] = counts;
        }
      }
      if (!jsonEqual(recent, old)) putBridge(db, tag, recent);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
  } finally { db.close(); }

  const lessons = [];
  for (const [k, label, success, failure] of [
    ['repeat', '同日同名采购（合计至少15贝）', '单笔', '多笔'],
    ['shift', '有结算的班次', '处理完整', '漏单'],
    ['deadline', '有结果的限时约定', '按回执兑现', '失约未补救'],
  ]) {
    const counts = [];
    for (const [day, pair] of Object.entries(recent)) {
      if (k in pair) counts.push([today - dayOrdinal(day), pair[k]]);
    }
    const n = counts.reduce((s, [, pair]) => s + pair[0] + pair[1], 0);
    if (!n) continue;
    const pos = counts.reduce((s, [age, pair]) => s + pair[0] * (2 ** (-age / 30)), 0);
    const neg = counts.reduce((s, [age, pair]) => s + pair[1] * (2 ** (-age / 30)), 0);
    const ratio = pos / (pos + neg);
    const stable = counts.length >= 3 && pos + neg >= 4;
    let note;
    if (!stable) note = '样本还少，暂不推断习惯';
    else if (k === 'repeat') note = ratio >= 0.8 ? '同日多次添置并不多见' : '同日多次添置并不少见，库存、消耗和赠送情况可帮助区分补充与重复';
    else if (ratio >= 0.8) note = '过往多数处理完整，本次仍需看时间余量';
    else if (ratio <= 0.5) note = '以往多次没能按时处理完，再遇限时安排可比较并行和留出余量的代价';
    else note = '结果有好有坏，先看本次可用时间和干扰';
    lessons.push({
      label,
      days: counts.length,
      total: n,
      weighted: pyRound(ratio * 100),
      note,
      stable,
      detail: `${success}${counts.reduce((s, [, p]) => s + p[0], 0)}次，${failure}${counts.reduce((s, [, p]) => s + p[1], 0)}次`,
    });
  }
  return lessons;
}

/**
 * 把实时输入量化为离散观测档位；非世界模式不包含资金与外部负担。
 * 对应 Python: inner.py signals(state, v, *, world=False)。
 */
export function signals(state, v, { world = false } = {}) {
  const body = state.body;
  const link = state.outlook.contacts['用户'];
  const review = v.review;
  const values = {
    '开心档': Math.floor(state.drives.joy / 20),
    '睡眠需求档': Math.floor(body.need / 25),
    '中断': Math.min(3, body.breaks),
    '休息损失分钟': Math.floor((state.capacity?.loss ?? 0) / 15) * 15,
    '精力状态': state.capacity?.level ?? '未知',
    '最近互动': link.cause || '无近期评价',
    '待补救': Math.min(3, review.count),
    '临期': review.nearest !== null && review.nearest !== undefined && review.nearest <= 60,
  };
  if (!world) {
    values['压力档'] = Math.floor(state.drives.stress / 20);
    return values;
  }
  values['储备'] = (v.cash === null || v.cash === undefined) ? '未知' : (v.shortfall ? '未达' : (v.free < 0 ? '周转不足' : '有余量'));
  values['现实负担档'] = Math.min(5, Math.floor(v.perspective.load / 10));
  values['正反馈'] = Math.min(3, v.reward);
  values['请客差额'] = Math.max(-3, Math.min(3, Object.values(v.hospitality).reduce((s, [a, b]) => s + a - b, 0)));
  return values;
}

/**
 * 为观测值生成稳定签名，事实变化时使旧解读失效。
 * 对应 Python: inner.py signature(values)。
 */
export function signature(values) {
  return sha256(pyJsonDumps(values, { ensureAscii: true, sortKeys: true }));
}

/**
 * 只接受影响词与程度词组成的 1~3 组 JSON 数组，自由文本一律拒绝。
 * 对应 Python: inner.py interpret(text)。
 */
export function interpret(text) {
  if (typeof text !== 'string') return '';
  let obj;
  try { obj = JSON.parse(text); } catch { return ''; }
  if (!Array.isArray(obj) || obj.length < 1 || obj.length > 3) return '';
  const out = [];
  for (const x of obj) {
    if (!Array.isArray(x) || x.length !== 2 || !WORDS.includes(x[0]) || !LEVEL.includes(x[1]) || out.some((a) => a.endsWith(x[0]))) return '';
    out.push(x[1] + x[0]);
  }
  return out.join('、');
}

async function withTimeout(promise, seconds) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), seconds * 1000); }),
    ]);
  } finally { clearTimeout(timer); }
}
async function generate(provider, messages, maxTokens, timeout = 30) {
  const [system, user] = messages;
  const fn = typeof provider === 'function' ? provider : (provider && (provider.text_chat || provider.textChat));
  if (typeof fn !== 'function') return '';
  const request = { prompt: user.content, system_prompt: system.content, contexts: [], func_tool: null, max_tokens: maxTokens, request_max_retries: 0 };
  const response = await withTimeout(typeof provider === 'function' ? provider(request) : fn.call(provider, request), timeout);
  if (typeof response === 'string') return response.trim();
  if (!response || response.role !== 'assistant' || response.tools_call_name || response.is_chunk || typeof response.completion_text !== 'string') return '';
  return response.completion_text.trim();
}

/**
 * 请求一次私密感受向量（无工具、无历史、无助手回复），返回白名单校验后的文本。
 * 对应 Python: inner.py reflect(provider, persona, values)。
 */
export async function reflect(provider, persona, values) {
  const load = ('现实负担档' in values) ? '现实负担档' : '压力档';
  const content = await generate(provider, [
    { role: 'system', content: persona },
    {
      role: 'user',
      content: `此刻无人来信。依你自己的个性体会当下，允许并存或矛盾。只看下列结构化观测，不推测经历，不做决定，不说台词。开心档0至5，${load}0至5，睡眠需求档0至4，越大越高。`
        + (('请客差额' in values) ? '请客差额正值表示自己请得多。' : '')
        + '只输出JSON二维数组，按主次选1到3组，每组是[感受词,程度词]。感受可选'
        + WORDS.join('、')
        + '。程度可选'
        + LEVEL.join('、')
        + '。观测：'
        + pyJsonDumps(values, { ensureAscii: false }),
    },
  ], 2400, 30);
  return interpret(content || '[]');
}

/**
 * 跨重启与未变化情绪片段抑制重复尝试；按 token 使用 3600 秒 / 600 秒窗口。
 * 对应 Python: inner.py attempt(path, token, now)。
 */
export function attempt(path, token, now) {
  const db = openDb(path);
  try {
    ensureBridge(db);
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = readBridge(db, 'feeling_attempt');
      const threshold = old.token === token ? 3600 : 600;
      if (now - (old.at ?? 0) < threshold) { db.exec('COMMIT'); return false; }
      putBridge(db, 'feeling_attempt', { token, at: now });
      db.exec('COMMIT');
      return true;
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
  } finally { db.close(); }
}

/**
 * 生成不含聊天、用户标识或工具参数的紧凑状态帧。
 * 对应 Python: inner.py frame(state, view, *, world=False)。
 */
export function frame(state, view, { world = false } = {}) {
  const b = state.body ?? {};
  const out = {
    at: state.at,
    rest: state.phase === '睡眠' || (state.pending_sleep ?? false),
    model_blocked: state.capacity?.locked ?? false,
    attention: state.capacity?.attention ?? null,
    need: b.need ?? null,
    inertia: b.inertia ?? null,
    joy: state.drives.joy,
    stress: state.drives.stress,
    fatigue: state.drives.fatigue ?? null,
    interruptions: b.breaks ?? null,
  };
  if (view) {
    const review = view.review ?? {};
    Object.assign(out, {
      nearest: review.nearest ?? null,
      breaches: review.count ?? 0,
      urgency: review.urgency ?? 0,
      pressure: review.urgency ?? 0,
    });
    if (!world) return out;
    Object.assign(out, {
      cash: view.fresh ? (view.cash ?? null) : null,
      wages: view.income ?? null,
      spent: view.spent ?? null,
      friends_at: view.friends_at ?? null,
      work: view.working ?? null,
      world_at: view.at ?? null,
      fresh: view.fresh ?? false,
      body_known: view.body_known ?? false,
      plans: view.active_count ?? null,
      reserve: view.floor ?? null,
      pressure: (view.pressure ?? 0) + (view.extra ?? 0) + (review.urgency ?? 0),
    });
  }
  return out;
}
