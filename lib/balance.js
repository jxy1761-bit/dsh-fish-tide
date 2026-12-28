/**
 * 潮汐 · 生活记录中的估算与回顾逻辑（由 AstrBot 潮汐 life.py 的 settle / recall / score / balance 移植）。
 * 只读取本插件作用域内的已确认回执，输出私密快照、压力估算与相关历史证据；不执行任何动作。
 * 时间参数统一为 Unix 秒（UTC+8），SQLite 表名/列名与 Python 原版一致。
 */
import { openDb, sha256 } from './db.js';
import { existsSync } from 'node:fs';
import { ZONE_OFFSET } from './tide.js';

/** 模拟预算默认储备线（对应 Python: budget.py BASE）。 */
export const BASE = 300;

const HEAVY = 90 * 60;
const RECOVERY = 30 * 60;

/** Python json.dumps 兼容序列化（默认分隔符 ', ' / ': '）。 */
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
function pyJsonDumps(v, { ensureAscii = false } = {}) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : (Number.isNaN(v) ? 'NaN' : (v > 0 ? 'Infinity' : '-Infinity'));
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string') return escapePyString(v, ensureAscii);
  if (Array.isArray(v)) return '[' + v.map((x) => pyJsonDumps(x, { ensureAscii })).join(', ') + ']';
  if (typeof v === 'object') return '{' + Object.keys(v).filter((k) => v[k] !== undefined).map((k) => escapePyString(k, ensureAscii) + ': ' + pyJsonDumps(v[k], { ensureAscii })).join(', ') + '}';
  return 'null';
}
/** Python len()：按 Unicode 码点计数。 */
function clen(s) { return [...String(s)].length; }
/** Python 字符串切片：按 Unicode 码点。 */
function cslice(s, start, end) {
  const arr = [...String(s)];
  if (end === undefined) return arr.slice(start).join('');
  return arr.slice(start, end).join('');
}
/** Python round() 的银行家舍入（0 位小数）。 */
function pyRound(x) {
  const fl = Math.floor(x);
  const diff = x - fl;
  if (diff > 0.5) return fl + 1;
  if (diff < 0.5) return fl;
  return fl % 2 === 0 ? fl : fl + 1;
}
/** 带正负号的整数格式化（对应 Python f"{x:+}"）。 */
function signed(n) { return n >= 0 ? '+' + n : String(n); }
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
function zonedTs(y, m, d, h = 0, min = 0) {
  if (!Number.isInteger(y) || y < 1 || y > 9999) throw new Error('date');
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  dt.setUTCHours(h, min, 0, 0);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || dt.getUTCHours() !== h || dt.getUTCMinutes() !== min) throw new Error('date');
  return dt.getTime() / 1000 - ZONE_OFFSET;
}
function parseYmdHm(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(s));
  if (!m) return null;
  try { return zonedTs(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])); } catch { return null; }
}
function dayOrdinal(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day));
  if (!m) throw new Error('bad date');
  return Math.floor(zonedTs(Number(m[1]), Number(m[2]), Number(m[3])) / 86400);
}
function addDays(day, n) {
  const dt = new Date(0);
  dt.setUTCFullYear(day.y, day.m - 1, day.d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}
function weekdayMonday0(day) {
  const dt = new Date(0);
  dt.setUTCFullYear(day.y, day.m - 1, day.d);
  return (dt.getUTCDay() + 6) % 7;
}

// ---------------------------------------------------------------- 约定辅助（agreements.py / accords.py / bridge.py 所需最小移植）
/** 解析显式日历表达为北京时间的独占截止点（对应 Python: agreements.py deadline）。 */
function deadline(raw, now) {
  if (!raw || /每天|每周|长期|下次/.test(raw)) return 0;
  raw = String(raw);
  const baseDate = new Date((now + ZONE_OFFSET) * 1000);
  const base = { y: baseDate.getUTCFullYear(), m: baseDate.getUTCMonth() + 1, d: baseDate.getUTCDate() };
  const match = /(?:(\d{4})[年-])?(\d{1,2})[月-](\d{1,2})日?|(下|本|这)?(?:周|星期)([一二三四五六日天])|今天|今日|今晚|今早|明天|明晚|明早|次日|大{0,2}后天/.exec(raw);
  try {
    let day;
    if (!match) day = base;
    else if (match[2]) {
      day = { y: Number(match[1] || base.y), m: Number(match[2]), d: Number(match[3]) };
      zonedTs(day.y, day.m, day.d); // 校验日期合法性（对应 datetime.replace 的 ValueError）
    } else if (match[5]) {
      const idx = '一二三四五六日天'.indexOf(match[5]);
      const shift = Math.min(6, idx) - weekdayMonday0(base);
      const nextWeek = match[4] === '下' || (!match[4] && shift < 0);
      day = addDays(base, shift + 7 * (nextWeek ? 1 : 0));
    } else {
      let days;
      if (match[0].includes('后天')) days = 2 + (match[0].match(/大/g) || []).length;
      else days = (match[0].includes('明') || match[0].includes('次日')) ? 1 : 0;
      day = addDays(base, days);
    }
    const alphabet = '零一二三四五六七八九';
    raw = raw.replace(/([零一二两三四五六七八九]?十[一二三四五六七八九]?|[零一二两三四五六七八九])(?=[点时])/g, (m, v0) => {
      const v = v0.replace(/两/g, '二');
      if (v.includes('十')) {
        const [left, right] = v.split('十');
        return String(alphabet.indexOf(left || '一') * 10 + alphabet.indexOf(right || '零'));
      }
      return String(alphabet.indexOf(v));
    });
    const clocks = [...raw.matchAll(/(?<![\d小])(\d{1,2})(?:点|时(?!间)|[:：])(半|\d{1,2})?/g)];
    const clock = clocks.length ? clocks[clocks.length - 1] : null;
    if (!clock && !match) return 0;
    const anchor = clock || match;
    const tail = raw.slice(anchor.index + anchor[0].length);
    if (/^\s*(?:起|开始|以后|之后|后)/.test(tail)) return 0;
    let h = 0, min = 0;
    if (clock) {
      h = Number(clock[1]);
      if (h < 12 && /下午|晚/.test(raw)) h += 12;
      min = clock[2] === '半' ? 30 : Number(clock[2] || 0);
    } else {
      day = addDays(day, 1);
    }
    let ts = zonedTs(day.y, day.m, day.d, h, min);
    if (!match && ts <= now) {
      day = addDays(day, 1);
      ts = zonedTs(day.y, day.m, day.d, h, min);
    }
    return ts > now ? ts : 0;
  } catch {
    return 0;
  }
}

function details(db, key) {
  const row = db.prepare('SELECT info FROM agreement_info WHERE id=?').get(key);
  return row ? JSON.parse(row.info) : {};
}
function save(db, key, info) {
  db.prepare('INSERT OR REPLACE INTO agreement_info VALUES(?,?)').run(key, pyJsonDumps(info, { ensureAscii: false }));
}
function similar(left, right) {
  const pieces = (s0) => {
    let s = String(s0 ?? '').replace(/[0-9年月日时点]/g, ' ');
    s = s.replace(/[^\p{L}\p{N}_]/gu, ' ');
    const arr = [...s];
    const out = new Set();
    for (let i = 0; i < arr.length - 2; i++) {
      const part = arr[i] + arr[i + 1] + arr[i + 2];
      if (!part.includes(' ')) out.add(part);
    }
    return out;
  };
  const a = pieces(left), b = pieces(right);
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n >= 2;
}
function covered(db, kind, info, now) {
  const at = Object.prototype.hasOwnProperty.call(info, 'committed') ? info.committed : now;
  const topic = info.answer || '';
  const rows = db.prepare("SELECT id,body,created FROM life WHERE kind='串门约定' AND created BETWEEN ? AND ?").all(at - 1800, at + 1800);
  for (const row of rows) {
    const old = details(db, row.id);
    if (!old.joint) continue;
    if (info.plan && old.local_review === info.plan) return true;
    if (kind === '串门约定' && (Math.abs(at - row.created) < 12 || similar(row.body, topic))) {
      if (!['原文转达', '到达报信', '现场回报'].includes(info.check)
        && (similar(row.body, topic) || similar(row.body, info.request || ''))) return true;
    }
  }
  return false;
}
function bridgeLimit(info, kind, body, at, legacy = false) {
  if (info.due && !legacy) return;
  if ((info.due ?? 0) > at) {
    if (!Object.prototype.hasOwnProperty.call(info, 'basis')) info.basis = '原约定时间';
    return;
  }
  info.count_from = at;
  const raw = info.time_text || (info.eta ? '' : body);
  let due = legacy ? 0 : deadline(raw, at);
  if (!due && !legacy) {
    const rel = /(\d{1,3})\s*(分钟|小时|天)(?:之?内|后)/.exec(String(raw ?? ''));
    if (rel && Number(rel[1])) due = at + Number(rel[1]) * { 分钟: 60, 小时: 3600, 天: 86400 }[rel[2]];
  }
  if (due) {
    info.due = due;
    info.basis = '约定原话';
  } else {
    const hours = info.level === '临时' ? 6 : (kind === '串门约定' ? 24 : 72);
    info.due = at + hours * 3600;
    info.basis = (legacy ? '旧记录重新计时' : '默认时限') + ` · ${hours}小时`;
  }
}
function bridgeCollect(db, ts, kind, fact, n = 0, receipt = null) {
  const sig = receipt || sha256(pyJsonDumps([Math.floor(ts / 60), kind, fact, n], { ensureAscii: true }));
  db.prepare('INSERT INTO tide_receipts VALUES(?,?,?,?,?) ON CONFLICT(k) DO UPDATE SET stamp=min(tide_receipts.stamp,excluded.stamp) WHERE tide_receipts.kind=\'到达\' AND excluded.kind=\'到达\' AND tide_receipts.fact=excluded.fact')
    .run(sig, ts, kind, fact, n);
}

// ---------------------------------------------------------------- 容量保护（capacity.py 最小移植）
function mergeRows(rows, start, end) {
  if (end <= start) return;
  if (rows.length && start <= rows[rows.length - 1][1]) rows[rows.length - 1][1] = Math.max(rows[rows.length - 1][1], end);
  else rows.push([start, end]);
}
function capacityAdvance(s, a, b, sleep, nightFlag) {
  if (!('attention' in s)) return;
  const x = s.attention;
  const protectedRows = x.spans ?? (x.spans = []);
  const lostRows = x.lost ?? (x.lost = []);
  let loss = x.debt ?? 0;
  if (!lostRows.length || a - lostRows[lostRows.length - 1][1] >= 86400) loss = 0;
  let until = x.blocked_to ?? 0;
  const locked = until > a;
  if (sleep) {
    if (locked) {
      const needed = Math.max(RECOVERY - (x.recovered ?? 0), loss - (HEAVY - RECOVERY));
      x.recovered = (x.recovered ?? 0) + (b - a);
      if (b - a >= needed) until = Math.min(until, a + Math.max(0, needed));
    }
    loss = Math.max(0, loss - (b - a));
  } else {
    const cutoff = Math.min(b, s.until, nightFlag ? b : (x.nap_end ?? 0));
    const missed = Math.max(0, cutoff - a);
    if (missed) {
      mergeRows(lostRows, a, cutoff);
      if (loss + missed >= HEAVY) {
        const start = a + Math.max(0, HEAVY - loss);
        until = Math.max(until, cutoff + 86400);
        if (!locked) {
          x.recovered = 0;
          mergeRows(protectedRows, start, b);
        }
      }
      loss = Math.min(4 * 3600, loss + missed);
    }
  }
  if (locked) mergeRows(protectedRows, a, Math.min(until, b));
  if (lostRows.length && b - lostRows[lostRows.length - 1][1] >= 86400) loss = 0;
  if (until <= b && until > 0) {
    until = 0;
    loss = Math.min(loss, HEAVY - RECOVERY);
  }
  x.debt = loss;
  x.blocked_to = until;
  x.lost = lostRows.filter((r) => r[1] > b - 86400);
  x.spans = protectedRows.filter((r) => r[1] > b - 93 * 86400);
}
function capacityOverlap(rows, start, end) {
  return rows.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(end, b) - Math.max(start, a)), 0);
}
function nightBed(t, bed) {
  const d = new Date((t + ZONE_OFFSET) * 1000);
  const dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000 - ZONE_OFFSET;
  const start = dayStart + bed * 60;
  return start <= t ? start : start - 86400;
}
function tidePhase(s, t, bed, span) {
  const nightFlag = t < nightBed(t, bed) + span * 60;
  if (t < s.until) return nightFlag ? '夜间清醒' : '清醒';
  const plan = s.rest_plan || {};
  if ((plan.start ?? 0) <= t && t < (plan.end ?? 0)) return plan.sleep ? '睡眠' : (nightFlag ? '夜间清醒' : '清醒');
  if (plan.sleep && plan.end <= t && t < plan.end + 900) return nightFlag ? '夜间清醒' : '清醒';
  return nightFlag ? '睡眠' : '清醒';
}
function capacityWindows(db, now) {
  if (!db.prepare("select 1 as x from sqlite_master where type='table' and name='snapshot'").get()) return [];
  const row = db.prepare('SELECT value FROM snapshot WHERE id=1').get();
  if (!row) return [];
  let s;
  try { s = JSON.parse(row.value); } catch { return []; }
  const x = s.attention;
  if (!x) return [];
  const bed = x.bed, span = x.span;
  let t = Math.max(now, s.at);
  let cursor = Math.max(s.at, t - 7 * 86400);
  const segments = s.sleep_spans ?? (s.sleep_spans = []);
  if (!s.world_enabled && s.rest_plan && s.rest_plan.world) delete s.rest_plan;
  const prior = s.rest_plan || {};
  if (t - cursor >= 3600 && prior.world && prior.sleep && tidePhase(s, cursor, bed, span) === '睡眠') {
    let dawn = nightBed(cursor, bed) + span * 60;
    if (dawn <= cursor && prior.end >= nightBed(cursor, bed) + 86400) dawn += 86400;
    if (cursor < dawn && prior.end < dawn) s.rest_plan = { ...prior, end: dawn };
  }
  const plan = s.rest_plan || {};
  if (!('tracked' in s)) { s.tracked = cursor; s.interruptions = []; }
  let guard = 0;
  while (cursor < t) {
    const night = nightBed(cursor, bed);
    const end = Math.min(...[t, night + 86400, night + span * 60, s.until ?? 0, plan.end ?? 0, plan.start ?? 0, (plan.end ?? 0) + 900].filter((v) => v > cursor));
    const asleep = tidePhase(s, cursor, bed, span) === '睡眠';
    capacityAdvance(s, cursor, end, asleep, cursor < night + span * 60);
    if (asleep) {
      if (segments.length && segments[segments.length - 1][1] === cursor) segments[segments.length - 1][1] = end;
      else segments.push([cursor, end]);
      if (tidePhase(s, end, bed, span) !== '睡眠') s.rise = end;
    }
    cursor = end;
    if (++guard > 50000) break;
  }
  s.sleep_spans = segments.filter((r) => r[1] > t - 86400);
  if (Array.isArray(s.interruptions)) s.interruptions = s.interruptions.filter((v) => v > t - 86400);
  const start = nightBed(t, bed);
  if (start !== s.night) { s.night = start; s.wakes = 0; }
  s.at = t;
  return x.spans || [];
}

/**
 * 提交已核实的约定变更（含过期目标校验、修订历史与递归复核），返回操作结果文本。
 * 对应 Python: life.py settle(db, key, change, now, kind="约定")。
 */
export function settle(db, key, change, now, kind = '约定') {
  const accepted = [];
  for (const decision of (change.reviews || [])) {
    const outcome = settle(db, key, decision, now, kind);
    if (outcome === '完成' || outcome === '已通知') accepted.push(outcome);
  }
  let op = change.op;
  if (!op) return accepted.join('、');
  const text = String(change.quote ?? '').trim();
  const ref = change.target ?? null;
  const info = { ...(change.info || {}) };
  if (op === '新增' || op === '修改') {
    if (db.prepare('select 1 as x from life where id=?').get(key) || covered(db, kind, info, now)) return '已关联';
    if (!text) return '';
    if (!info.due) info.due = deadline(change.due_text ?? '', now);
    const existing = db.prepare("SELECT id,body FROM life WHERE kind=? AND status='待定' AND expires>?").all(kind, now);
    for (const row of existing) {
      const ident = row.id, body = row.body;
      if (ref && ref.id === ident && op === '修改') continue;
      const previous = details(db, ident);
      const samePlan = Boolean(info.plan) && (info.scope ?? null) === (previous.scope ?? null) && info.plan === previous.plan;
      const sameRequest = Boolean(info.request) && info.request === previous.request;
      const sameSubject = Boolean(info.subject) && clen(info.subject) >= 6 && info.subject === previous.subject;
      if (info.plan && previous.plan && !samePlan) continue;
      const strip = (s) => String(s ?? '').replace(/[，。！、,!?？\s]/g, '');
      const sameWords = strip(text) === strip(body);
      if (
        (samePlan && op === '新增')
        || (
          (sameRequest || sameSubject || (sameWords && !(info.request && previous.request)))
          && ((previous.due ?? 0) === (info.due ?? 0) || (!info.due && String(previous.basis ?? '').includes('默认')))
        )
      ) {
        if (samePlan || sameRequest || sameSubject) {
          for (const [k, v] of Object.entries(info)) if (v && !previous[k]) previous[k] = v;
          save(db, ident, previous);
        }
        return '延续';
      }
    }
  }
  if (op !== '新增') {
    if (!ref) return '';
    const row = db.prepare("SELECT body,expires,status FROM life WHERE kind=? AND status IN ('待定','待复核') AND id=? AND expires>?")
      .get(kind, ref.id, now);
    if (!row || row.body !== ref.body || row.expires !== ref.expires) return '约定已变化，跳过';
    const old = details(db, ref.id);
    if (row.status === '待复核' && !['核收', '取消', '已通知'].includes(op)) return '';
    if (op === '核收' || op === '已通知') {
      const at = change.observed_at ?? 0;
      if (
        !change.evidence
        || !ref.created
        || !(Math.max(ref.created, old.start ?? 0) <= at && at <= now)
        || now > (old.due ?? now) + 7 * 86400
      ) return '';
      if (op === '已通知') {
        if (change.mode !== '通知') return '';
        if (old.check !== '到达通知' || at > (old.due ?? now)) return '';
        old.notified = at;
        old.observed = '通知已发送，等待匹配通知前的到达凭据';
        save(db, ref.id, old);
        return op;
      }
      const mode = change.mode;
      const check = old.check === undefined ? null : old.check;
      if (!(mode === '亲收' || mode === '亲见') || !(check === null || check === '' || check === '人工' || check === '自主挑选')) return '';
      op = '完成';
      old.settled = now;
      old.exempt = false;
      bridgeCollect(db, now, '兑现', String(ref.id).slice(0, 12), 1, null);
    }
    if (op === '修改') {
      db.prepare("UPDATE life SET status='已修订' WHERE id=?").run(ref.id);
      info.previous = ref.id;
      for (const field of ['scope', 'plan', 'due', 'category']) {
        if (!info[field] && old[field]) info[field] = old[field];
      }
    } else if (op === '失约' && old.no_fault) {
      return '仅供回顾，免罚';
    } else if (op === '失约' && change.proof) {
      if (['双向交谈', '结识新友', '持续交往', '拓展社交', '新增好友'].includes(old.check)) return '交往约定以往来凭据和人工复核为准，未追加处罚';
      if (old.partial || old.work_fault) return '已有部分凭据或遇到系统阻断，待核实，不自动追加处罚';
      if (capacityOverlap(capacityWindows(db, now), Math.max(old.start ?? 0, now - 1800), now + 0.001)) return '休息保护期间，待核实，不追加处罚';
      db.prepare("UPDATE life SET status='失约' WHERE id=?").run(ref.id);
      db.prepare('INSERT OR IGNORE INTO breaches VALUES(?,?,?)').run(ref.id, now, change.proof);
    } else if (op === '完成' || op === '取消') {
      db.prepare('UPDATE life SET status=? WHERE id=?').run(op, ref.id);
      old.proof = '对方核实 · ' + (change.evidence || '对方确认');
      old.exempt = false;
      save(db, ref.id, old);
    } else if (op === '延续') {
      if (info.plan && !old.plan) {
        for (const field of ['scope', 'plan', 'goal']) old[field] = info[field];
      }
      if (text) old.update = text;
      save(db, ref.id, old);
    }
  }
  if (op === '新增' || op === '修改') {
    let committed = Object.prototype.hasOwnProperty.call(info, 'committed') ? info.committed : now;
    if (typeof committed !== 'number' || Number.isNaN(committed) || !(0 < committed && committed <= now)) committed = now;
    bridgeLimit(info, kind, text, committed, false);
    db.prepare('INSERT INTO life VALUES(?,?,?,?,?,?)').run(
      key, kind, text, committed, Math.max(now + 14 * 86400, (info.due ?? 0) + 14 * 86400), '待定',
    );
    save(db, key, info);
  }
  return op;
}

// ---------------------------------------------------------------- 餐饮摘要（dining.py summarize 移植）
const DINING_ITEM = '[\\p{L}\\p{N}_·]{1,34}';
const DINING_START = new RegExp('^你(?:又)?(?:开始)?((?:吃|喝|加|点一)' + DINING_ITEM + ')(?:，|。|$)', 'u');
const DINING_GUEST = new RegExp('^([\\p{L}\\p{N}_-]{1,26})请我((?:吃|喝|加|点一)' + DINING_ITEM + ')，我已接受。$', 'u');
const DINING_END = /([0-2]\d:[0-5]\d) (?:结束|吃完|喝完)/;
const DINING_LIGHT = /蛋$|酸奶|甜点|水果|点心|曲奇|蛋糕|零食|饼干|冰淇淋|糖果|冰棍/;
const DINING_FULL = /饭|面条|碗面|粉|水饺|饺子|套餐|便当|粥|馄饨|盖浇|汉堡|包子/;
const DINING_SATED = /^(?:没感到饿|不觉得饿|不饿|没有饥饿感|没觉得饿|还不饿|不太饿|没感觉饿|没有感到饿|饱了|很饱|吃饱了|撑了|吃撑了|饱着)$/;

function diningSummarize(rows, now, body, events, invites, pairs, cash, floor = null) {
  const cutoff = now;
  const meals = [];
  let recentActivity = 0;
  for (const tx of rows) {
    const at = tx.stamp;
    if (!(0 <= cutoff - at && cutoff - at < 86400)) continue;
    const fact = tx.text;
    if (cutoff - at < 7200 && (tx.kind === '工资' || /^到了.{1,30}$/.test(fact))) recentActivity += 1;
    const guest = DINING_GUEST.exec(fact);
    const start = DINING_START.exec(fact);
    if (!guest && !start) continue;
    const item = guest ? guest[2] : start[1];
    if (item.startsWith('吃完') || item.startsWith('喝完') || item.startsWith('加班') || item.startsWith('加入')) continue;
    if (item.startsWith('加') && !/吃|喝|尝|加一/.test(fact)) continue;
    const d8 = new Date((at + ZONE_OFFSET) * 1000);
    const end = DINING_END.exec(fact);
    let planned = null;
    if (end && Number(end[1].slice(0, 2)) < 24) {
      const y = d8.getUTCFullYear(), mo = d8.getUTCMonth() + 1, da = d8.getUTCDate();
      let finish = zonedTs(y, mo, da, Number(end[1].slice(0, 2)), Number(end[1].slice(3, 5)));
      const atFloor = zonedTs(y, mo, da, d8.getUTCHours(), d8.getUTCMinutes());
      if (finish < atFloor) finish += 86400;
      if (0 <= finish - at && finish - at <= 10800) planned = finish;
    }
    const extra = item.startsWith('加');
    if (extra && fact.includes('接着') && meals.length) {
      const prev = meals[meals.length - 1];
      if (fact.includes(prev.item) && at - prev.at < 3600 && (!prev.planned || prev.planned >= at)) {
        prev.extras.push(item);
        prev.planned = planned || prev.planned;
        continue;
      }
    }
    const kind = item.startsWith('喝') ? '饮品' : (extra || DINING_LIGHT.test(item)) ? '小食' : (DINING_FULL.test(item) || (planned && planned - at >= 600)) ? '正餐' : '其他进食';
    meals.push({
      at,
      item,
      kind,
      planned,
      done: null,
      paid: !guest && /花了 *[1-9]\d* *贝/.test(fact),
      guest: Boolean(guest),
      extras: [],
    });
  }
  for (const e of events) {
    if (!e || e.src !== 'world' || e.kind !== 'done' || e.from || typeof e.t !== 'number') continue;
    const stamp = e.t > 1e11 ? e.t / 1000 : e.t;
    if (!(0 <= cutoff - stamp && cutoff - stamp < 86400)) continue;
    const label = String(e.text ?? '').replace(/^\d\d:\d\d\s+/, '').split('：')[0].split('，')[0].replace(/结束了$/, '');
    for (let i = meals.length - 1; i >= 0; i--) {
      const meal = meals[i];
      if (meal.item === label && 0 <= stamp - meal.at && stamp - meal.at < 10800) {
        if (!meal.planned || Math.abs(stamp - meal.planned) <= 120) meal.done = stamp;
        break;
      }
    }
  }
  const main = meals.filter((x) => x.kind === '正餐');
  const last = main.length ? main[main.length - 1] : null;
  let hunger = String(body ?? '').split(/[ ·，]/)[0];
  if (!DINING_SATED.test(hunger) && !/^[\u4e00-\u9fff]{0,7}饿[了得厉害慌]{0,4}$/.test(hunger)) hunger = '';
  const notes = [];
  if (hunger) notes.push('当前' + hunger);
  let since = 0;
  if (last && cutoff - last.at < 8 * 3600) {
    since = Math.floor((cutoff - (last.done || last.at)) / 60);
    notes.push(last.item + (last.done ? '已结束约' : '开始于约') + since + '分钟前' + (last.done ? '' : '，结束未确认'));
    if (recentActivity) notes.push(`两小时内有${recentActivity}条到达或下工记录，不能据此推断消耗`);
  }
  if (meals.length && meals[meals.length - 1] !== last && cutoff - meals[meals.length - 1].at < 14400) {
    const m = meals[meals.length - 1];
    notes.push(String(Math.floor((cutoff - m.at) / 60)) + '分钟前开始' + m.item + '（' + m.kind + '）');
  }
  if (DINING_SATED.test(hunger) && last && cutoff - last.at < 8 * 3600 && since < 240) {
    notes.push('没有明确饥饿需求。想见面与需要再吃一顿是不同的事，结合胃口、活动和其他打算取舍');
  } else if (hunger && !DINING_SATED.test(hunger)) {
    notes.push('以此刻身体需要为准，过去吃过不妨碍正常进食');
  }
  const pending = [];
  for (const [label, group] of Object.entries(invites)) {
    for (const [d, n] of group) {
      if (0 <= cutoff - d && cutoff - d < 3600) pending.push({ item: label, cost: n, at: d });
    }
  }
  if (pending.length) {
    notes.push('未确认的提议：' + pending.slice(-2).map((x) => x.item).join('、') + '，可能已失效，不当成已请或欠账，先核对，不重复下单');
  }
  const uneven = [];
  const sortedPairs = Object.entries(pairs).sort((a, b) => Math.abs(b[1][0] - b[1][1]) - Math.abs(a[1][0] - a[1][1]));
  for (const [person, [give, take]] of sortedPairs) {
    if (Math.abs(give - take) >= 2) {
      uneven.push(
        `近七天我请${person}${give}次，对方请我${take}次。`
        + (give > take
          ? `如果这次仍由我请，就是我请${give + 1}次。照顾对方也包括留足自己的生活费，别把歉意误作还款义务`
          : `再接受一次就由对方请到${take + 1}次。自己的费用省下了，对方却要再出钱。想想这样是否过意得去，顾及对方面子也能婉拒或分担`),
      );
    }
  }
  if (uneven.length) notes.push(...uneven.slice(0, 2));
  if (uneven.length || pending.length || sortedPairs.length) {
    notes.push('亲近、久等或道歉都不等于欠一顿饭。先想对方真正需要什么。还人情也可以花时间陪伴、分担难处、记住对方在意的小事。结合具体相处经历找自己的回应，选择在你。');
  }
  if (floor === null || floor === undefined) floor = BASE;
  if (cash !== null && cash < floor && (uneven.length || pending.length)) notes.push(`自己离储备线还差${floor - cash}贝`);
  const repeated = Boolean(
    main.length >= 2
    && main[main.length - 2].done
    && 0 <= last.at - main[main.length - 2].done && last.at - main[main.length - 2].done < 5400
    && last.paid
    && cutoff - last.at < 5400,
  );
  return {
    body: hunger,
    meals: meals.slice(-16).reverse(),
    count: main.length,
    pending: pending.slice(-4),
    hint: notes.join('。'),
    repeat: repeated,
    uneven: uneven.length,
  };
}

/**
 * 从已确认的本地回执中按词项重合度与追问上下文挑选带日期的证据，最多 7 条。
 * 对应 Python: life.py recall(raw, query, topics, now)。
 */
export function recall(raw, query, topics, now) {
  const lines = [];
  const items = Array.isArray(raw) ? raw.slice(-160) : [...String(raw ?? '')].slice(-160);
  for (const line of items) {
    if (typeof line !== 'string' || clen(line) > 180 || !/^\d{4}-\d\d-\d\d \d\d:\d\d [^<>\r\n]+$/.test(line)) continue;
    const at = parseYmdHm(cslice(line, 0, 16));
    if (at === null) continue;
    if (0 <= now - at && now - at <= 14 * 86400) lines.push(line);
  }
  if (!lines.length) return '';
  const followup = clen(query) < 46 && /这|那|怎么|咋|然后|所以|以后|接着|打算|之前|还记得|后来/.test(query);
  const focus = cslice(query, 0, 300) + ' ' + (followup ? cslice(topics, -480) : '');
  const hits = lines.map((line, idx) => [score(focus, line), idx]);
  const sortedHits = [...hits].sort((a, b) => (b[0] - a[0]) || (b[1] - a[1]));
  const indices = new Set();
  for (const [n, idx] of sortedHits.slice(0, 3)) if (n) indices.add(idx);
  if (indices.size) {
    for (const idx of [...indices].sort((a, b) => b - a)) {
      const related = [];
      for (let j = 0; j < lines.length; j++) {
        if (j > idx && score(cslice(lines[idx], 17), lines[j]) >= 1) related.push(j);
      }
      if (related.length) indices.add(related[related.length - 1]);
    }
  }
  if (/账|开销|买|钱|消费|花费|预算|物资|库存|支出|装备|转赠|礼物|卖掉/.test(focus)) {
    const receipts = [];
    lines.forEach((line, idx) => { if (/(?:买了|卖了|收下|送出|退回|转赠)/.test(line)) receipts.push(idx); });
    for (const idx of receipts.slice(-4)) indices.add(idx);
  }
  if (!indices.size) return '';
  const picked = [...indices].sort((a, b) => a - b).slice(-7).map((i) => lines[i]);
  return '\n[相关历史回执，按时间排列，仅是已发生事件，不代表当前持有或授权] '
    + pyJsonDumps(picked, { ensureAscii: false })
    + '。历史计划不能推翻回执；转出后不据购买记录推断仍持有。当前情况不清楚时以最新状态为准，切勿为核实而重做消费。';
}

/**
 * 统计文本中的中文二元组有多少出现在回执正文（第 17 个字符起）中。
 * 对应 Python: life.py recall 内嵌 score(text, line)。
 */
export function score(text, line) {
  const s = String(text ?? '');
  const terms = new Set();
  for (const m of s.matchAll(/(?=([\u4e00-\u9fff]{2}))/gu)) terms.add(m[1]);
  const body = String(line ?? '').slice(17);
  let n = 0;
  for (const term of terms) if (body.includes(term)) n += 1;
  return n;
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

/**
 * 根据私密回执与实时需求估算临时的选择压力，返回近期结果与可逆压力快照。
 * 对应 Python: life.py balance(key, now, active, cash=None, reserve=0, body=None, events=(), *, policy=None, path=None)。
 */
export function balance(key, now, active, cash = null, reserve = 0, body = null, events = [], { policy: policyOpt = null, path = null } = {}) {
  const costs = [];
  const invites = {};
  const hospitality = {};
  const social = [];
  const ledger = [];
  const shifts = [];
  let workMinutes = 0, earnings = 0;
  const subsidies = new Set();
  const boughtCost = {};
  const paidShifts = new Set();
  let missedShifts = 0;
  const purchases = {};
  const worn = {};
  const actions = [];
  let hint = '';
  const transactions = worldHistory(key, now, 7, path);
  for (const tx of transactions) {
    const stampSec = tx.stamp;
    const stampDate = new Date((stampSec + ZONE_OFFSET) * 1000);
    const age = now - stampSec;
    const fact = tx.text;
    const row = format8(stampSec) + ' ' + fact;
    const outfit = /^你换上了([\u4e00-\u9fff]{1,18})。$/u.exec(fact);
    if (outfit) worn[outfit[1]] = row.slice(0, 16);
    if (tx.kind !== '其他') {
      actions.push({ at: tx.stamp, kind: tx.kind, amount: tx.amount, text: cslice(fact, 0, 180) });
    }
    if (tx.kind === '购入') {
      const item = tx.item;
      purchases[item] = (purchases[item] ?? 0) + 1;
      boughtCost[item] = (boughtCost[item] ?? 0) + tx.amount;
      if (age < 86400) {
        costs.push([age, tx.amount]);
        ledger.push([row.slice(0, 16), fact.split('，')[0], -tx.amount]);
        if (age < 3600) {
          hint = `${row.slice(11, 16)} 已核实购入${item}，支付${tx.amount}贝。购买记录只证明成交，不代表仍持有或已交付`;
        }
      }
      continue;
    }
    if (tx.kind === '工资') {
      paidShifts.add(tx.id);
      const worked = [tx.handled, tx.missed, tx.amount];
      missedShifts += worked[1] > 0 ? 1 : 0;
      if (age < 86400) {
        shifts.push(worked);
        ledger.push([row.slice(0, 16), '工钱', worked[2]]);
        if (tx.tip) ledger.push([row.slice(0, 16), '小费', tx.tip]);
      }
      if (fact.startsWith('下班了') && worked[2]) {
        const [h, m, endH, endM] = (tx.start + ':' + tx.end).split(':').map(Number);
        const duration = ((endH - h) * 60 + endM - m) % 1440;
        if (duration > 0 && duration <= 720) {
          workMinutes += duration;
          earnings += worked[2];
        }
      }
      continue;
    }
    if (age < 86400 && fact === '低保到账100贝。' && !subsidies.has(date8(stampSec))) {
      subsidies.add(date8(stampSec));
      ledger.push([row.slice(0, 16), '低保（非工资）', 100]);
    }
    const offer = /^我提出请(.{1,55})（(\d+)贝），当时待对方接受。$/u.exec(fact);
    if (offer) {
      if (!invites[offer[1]]) invites[offer[1]] = [];
      invites[offer[1]].push([stampSec, Number(offer[2])]);
    }
    const paid = /^我请(.{1,55})，对方已接受(?:，花了 *(\d+) *贝)?。$/u.exec(fact);
    let amount = null;
    if (paid) {
      const list = invites[paid[1]] || [];
      delete invites[paid[1]];
      const matches = list.filter(([date, n]) => 0 <= (stampSec - date) && (stampSec - date) < 3600).map(([, n]) => n);
      amount = paid[2] ? Number(paid[2]) : (matches.length === 1 ? matches[0] : null);
    }
    const guest = /^([\p{L}\p{N}_-]{1,26})请我.{1,48}，我已接受。$/u.exec(fact);
    const host = paid
      ? /^(?:([A-Za-z0-9_-]{1,26})(?=[\u4e00-\u9fff])|([\p{L}\p{N}_-]{1,26}?)(?=吃|喝|品尝|享用))/u.exec(paid[1])
      : null;
    if (host || guest) {
      const name = host ? (host[1] || host[2]) : guest[1];
      const pair = hospitality[name] ?? (hospitality[name] = [0, 0]);
      pair[host ? 0 : 1] += 1;
    }
    if (paid || /^(?:.{1,48}请我.{1,48}，我已接受。|.{1,36}已收下我送的.{1,32}。|我收下了.{1,48}送的.{1,32}。)$/u.test(fact)) {
      social.push([row.slice(0, 16), fact, amount]);
    }
    if (age >= 86400) continue;
    const fare = tx.kind === '车费';
    if (amount || fare) {
      const n = amount || tx.amount;
      costs.push([age, n]);
      ledger.push([row.slice(0, 16), amount ? '请客' : '交通', -n]);
    }
    const spent = /^(?:你开始|你又)[^。\n]{1,92}，花了 *([1-9]\d{0,6}) *贝。?$/u.exec(fact);
    if (spent) {
      costs.push([age, Number(spent[1])]);
      ledger.push([row.slice(0, 16), fact.split('，')[0], -Number(spent[1])]);
    }
  }
  const notes = [];
  let reward = Math.min(2, shifts.filter(([handled, missed, pay]) => handled && !missed && pay).length);
  const steady = reward;
  if (shifts.length) {
    notes.push(`近24小时已结算${shifts.length}班，实收${shifts.reduce((s, x) => s + x[2], 0)}贝`);
    if (shifts.some((x) => x[1])) notes.push('有未结成的活，可能涉及技术故障，不据此认定懈怠或追加处罚');
  }
  if (costs.length) notes.push(`识别到${costs.length}笔支出共${costs.reduce((s, [, n]) => s + n, 0)}贝`);
  const recent = costs.filter(([age]) => age < 10800).map(([, n]) => n);
  const recentSum = recent.reduce((s, n) => s + n, 0);
  if (recent.length >= 2) notes.push(`近3小时合计${recentSum}贝，考虑跨项目累计成本`);
  const policy = policyOpt || { floor: BASE, goal: 0, rev: 0 };
  const floor = policy.floor;
  let pressure = 0;
  const buffer = Math.min(300, Math.max(50, costs.reduce((s, [, n]) => s + n, 0)));
  const longTerm = floor + buffer + reserve;
  const runway = Math.max(longTerm, policy.goal);
  let typical = 0;
  if (policy.goal) {
    notes.push(`近期总目标${policy.goal}贝，至北京时间${format8(policy.until)}。与长期规划取高，不额外扣款或计罚。`);
  }
  if (cash !== null) {
    const spare = cash - runway;
    notes.push(`长期规划${longTerm}贝＝基础储备${floor}＋近期周转${buffer}＋计划预留${reserve}。当前参照${runway}贝，余量${signed(spare)}贝，低保未到账不预支。`);
    if (floor <= cash && cash < longTerm) {
      const points = 2 * (longTerm - cash) >= longTerm - floor ? 2 : 1;
      pressure += points;
      notes.push(`周转压力+${points}，过储备线仍差${longTerm - cash}贝周转空间。比较下一天的需求与想做的事，自主选择积累、探索或休息。`);
    }
    typical = costs.length >= 3 ? costs.map(([, n]) => n).sort((a, b) => a - b)[Math.floor((costs.length - 1) / 2)] : 0;
    const margin = cash - reserve;
    if (margin < 0) {
      pressure += 2;
      notes.push(`目标资金压力+2，差${-margin}贝，比较推迟、换方案或补足的代价`);
    } else if (margin === 0 || margin < typical) {
      pressure += 1;
      notes.push(`余量压力+1，可用余量${margin}贝` + (typical ? `，近期单笔参照${typical}贝` : ''));
    } else if (cash >= longTerm && typical && margin - floor >= typical * 2) {
      reward += 1;
      notes.push('尚有周转余量（+1）');
    }
    if (cash < floor) {
      const deficit = floor - cash;
      const points = Math.min(4, 2 + Math.floor((deficit - 1) / 100));
      pressure += points;
      notes.unshift(`储备压力+${points}，距个人储备线${floor}贝还差${deficit}贝，下一笔支出会扩大缺口。每日低保不算劳动收入。`);
    }
  }
  const physical = Boolean(body) && /(?:^| · )(?:很饿|饿得厉害|饥肠辘辘|精疲力尽|生病|发烧|感冒|很累|体感非常冷|体感非常热)(?: · |（|$)/.test(body);
  if (physical) {
    pressure += 2;
    notes.push('身体压力+2，负担较重，衡量继续活动和恢复的成本');
  }
  if ((active || []).some((i) => { const d = (i.at ?? 0) - now; return 0 < d && d <= 1800; })) {
    pressure += 1;
    notes.push('时间压力+1，半小时内有安排，留意耗时和切换损失');
  }
  if ((active || []).some((i) => (i.at ?? 0) > 0 && (i.at ?? 0) < now && i.reviewed && !i.write_attempt)) {
    notes.push('有已回顾但未确认结果的安排。遇到类似阻碍，可换方法、改期或放下；不确定是否执行过就先核实');
  }
  if (cash !== null && recent.length >= 2 && recentSum > Math.max(0, cash - reserve)) {
    pressure += 1;
    notes.push('累计压力+1，再来一轮同等开销将超过余量');
  }
  const effort = earnings ? Math.floor((recentSum * workMinutes + earnings - 1) / earnings) : null;
  if (effort) {
    notes.push(`按自己近七天有记录的工钱，近三小时支出约合${effort}分钟劳动，不代表现在能挣到`);
  }
  if (steady) {
    notes.push(`有${steady}次按班结算且无漏单，遇到其他限时安排也可比较能否留出连续时间`);
  }
  let focus;
  if (pressure) focus = '有压力时，比较拖延与可逆小步骤各自的代价。';
  else if (reward) focus = '回想哪些准备起了作用，条件变了也可以换做法。';
  else focus = '';
  return {
    dining: diningSummarize(transactions, now, body, events, invites, hospitality, cash, floor),
    wage_events: transactions.filter((tx) => tx.kind === '工资' && 0 <= now - tx.stamp && now - tx.stamp < 86400).map((tx) => [tx.stamp, tx.amount]),
    shifts_seen: [paidShifts.size, missedShifts],
    world_hint: hint,
    world_actions: actions.slice(-16).reverse(),
    ledger,
    social: social.slice(-10),
    hospitality,
    tips: ledger.filter((x) => x[1] === '小费').reduce((s, x) => s + x[2], 0),
    purchases: Object.fromEntries(Object.entries(purchases).slice(-10)),
    worn: Object.keys(worn).slice(-5),
    bought_cost: boughtCost,
    subsidy: 100 * subsidies.size,
    net: ledger.reduce((s, x) => s + x[2], 0),
    reward,
    pressure,
    floor,
    runway,
    budget: policy,
    long_term: longTerm,
    buffer,
    free: cash !== null ? cash - runway : null,
    shortfall: cash !== null ? Math.max(0, floor - cash) : null,
    cash,
    reserve: reserve || null,
    notes,
    focus,
    income: shifts.reduce((s, x) => s + x[2], 0),
    spent: costs.reduce((s, [, n]) => s + n, 0),
    count: costs.length,
    steady,
    work_minutes: workMinutes,
    earnings,
    recent_cost: recentSum,
    effort,
    financial: cash !== null && (
      cash < runway
      || cash - reserve <= 0
      || cash - reserve < typical
      || (recent.length >= 2 && recentSum > cash - reserve)
    ),
    body_load: physical,
  };
}
