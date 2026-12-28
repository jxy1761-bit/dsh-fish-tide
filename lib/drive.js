/**
 * 潮汐 · 基于证据的减负进度观测（由 AstrBot 潮汐 drive.py 逐条移植）。
 * 只投影与记录已观察到的结果，不派发动作也不改动钱包；SQLite 使用 tide_bridge(k,v)。
 */
import { openDb } from './db.js';
import { BASE } from './budget_engine.js';

function has(obj, key) {
  return obj !== null && obj !== undefined && Object.hasOwn(obj, key);
}

function dget(obj, key, fallback) {
  return has(obj, key) ? obj[key] : fallback;
}

/** 等价于 Python 的真值判断。 */
function truthy(v) {
  if (v === null || v === undefined || v === false || v === 0 || v === '' || Number.isNaN(v)) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

/** 与 Python bridge.read 相同。 */
function readBridge(db, key) {
  const exists = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='tide_bridge'").get();
  if (!exists) return {};
  const row = db.prepare('SELECT v FROM tide_bridge WHERE k=?').get(key);
  return row ? JSON.parse(row.v) : {};
}

/** 与 Python bridge.put 相同；必要时按原结构建表。 */
function putBridge(db, key, value) {
  db.exec('CREATE TABLE IF NOT EXISTS tide_bridge(k TEXT PRIMARY KEY, v TEXT)');
  db.prepare('INSERT OR REPLACE INTO tide_bridge(k,v) VALUES(?,?)').run(key, JSON.stringify(value));
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** UTC+8 的 %m-%d %H:%M （含末尾空格）。 */
function format8MonthDay(t) {
  const d = new Date((t + 8 * 3600) * 1000);
  return (
    pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
    ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ' '
  );
}

/** 等价于 Python f"{x:.0f}"（半数取偶）。 */
function pyFix0(x) {
  const floor = Math.floor(x);
  const n = x - floor === 0.5 ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(x);
  return String(n);
}

/** 等价于 Python f"{x:+}"。 */
function formatSigned(x) {
  return (x >= 0 ? '+' : '') + String(x);
}

/**
 * 原子提交一次时钟观测与先前未见的工钱结算。
 * 对应 Python drive.checkpoint。
 */
export function checkpoint(db, key, now, view, raw, working) {
  const tag = 'progress:' + key;
  const state = readBridge(db, tag);
  let since = dget(state, 'since', now);
  let net = Math.min(
    100,
    dget(state, 'net', Math.min(100, raw)) + Math.max(0, raw - dget(state, 'raw', raw)),
  );
  const seen = {};
  const seenIn = dget(state, 'seen', {}) || {};
  for (const [k, v] of Object.entries(seenIn)) {
    if (v >= now - 86400) seen[k] = v;
  }
  let settled = dget(state, 'last', null);
  const floor = dget(view, 'floor', BASE);
  for (const [stamp, amount] of dget(view, 'wage_events', [])) {
    const ident = String(Math.floor(stamp / 60));
    if (
      !(Math.max(since, now - 86400) < stamp && stamp <= now && amount > 0) ||
      Object.hasOwn(seen, ident)
    ) {
      continue;
    }
    seen[ident] = stamp;
    if (view.cash < floor) {
      const saved = Math.min(net, 18, Math.floor(amount / 2));
      net -= saved;
      settled = [stamp, amount, saved];
    }
  }
  if (view.cash >= floor) {
    net = 0;
    since = now;
  }
  let samples = (dget(state, 'samples', []) || []).filter((x) => x[0] >= now - 10800);
  const lastSample = samples[samples.length - 1];
  if (
    !samples.length ||
    now - lastSample[0] >= 300 ||
    lastSample.length !== 3 ||
    lastSample[1] !== net ||
    lastSample[2] !== view.cash
  ) {
    samples.push([Math.trunc(now), net, view.cash]);
  }
  putBridge(db, tag, {
    since,
    seen,
    last: settled,
    raw,
    net,
    samples: samples.slice(-48),
    working: truthy(working),
  });
}

/**
 * 读取可比较且有界的观测；缺失区间保持未知。
 * 对应 Python drive.project。
 */
export function project(db, key, now, view, raw) {
  const s = readBridge(db, 'progress:' + key);
  const defaultNet = Math.min(100, raw);
  const net = has(s, 'raw') && s.raw === raw ? dget(s, 'net', defaultNet) : defaultNet;
  const allSamples = dget(s, 'samples', []) || [];
  const recent = allSamples.filter((x) => 0 <= now - x[0] && now - x[0] <= 3900);
  let sample = recent.length && now - recent[0][0] <= 360 ? recent[0] : null;
  for (let i = 0; i + 1 < recent.length; i++) {
    if (recent[i + 1][0] - recent[i][0] > 480) {
      sample = null;
      break;
    }
  }
  const last = dget(s, 'last', null);
  const hasLast = last && !(Array.isArray(last) && last.length === 0);
  const cash = dget(view, 'cash', null);
  const hasCash = cash !== null && cash !== undefined;
  view.progress = {
    raw,
    net,
    delta: sample ? net - sample[1] : null,
    minutes: sample ? Math.floor((now - sample[0]) / 60) : 0,
    gap_change: sample && hasCash ? sample[2] - cash : null,
    last:
      hasLast && 0 <= now - last[0] && now - last[0] < 86400 ? last : null,
  };
}

/**
 * 在醒来、新查询与面板读取时使用同一净压力口径。
 * 对应 Python drive.amount。
 */
export function amount(view) {
  const p = dget(view, 'progress', {});
  let net;
  if (has(p, 'net')) {
    net = p.net;
  } else {
    const hours = dget(view, 'hours', []) || [];
    const weights = [2, 3];
    let sum = 0;
    const n = Math.min(hours.length, weights.length);
    for (let i = 0; i < n; i++) sum += hours[i] * weights[i];
    net = Math.min(100, sum);
  }
  const trial = truthy(dget(view, 'working', null)) && !truthy(dget(view, 'work_fault', null))
    ? Math.min(4, net)
    : 0;
  p.temporary = trial;
  return Math.max(dget(view, 'recovery', 0), net - trial);
}

/**
 * 描述可观察的取舍，不把想法转成自动任务。
 * 对应 Python drive.outlook。
 */
export function outlook(view, score, shift) {
  const p = dget(view, 'progress', {});
  const msgs = [];
  if (score > 100) {
    msgs.push(`总负担未截断约${pyFix0(score)}，超出量表${pyFix0(score - 100)}`);
  }
  const minutes = dget(p, 'minutes', 0);
  const delta = dget(p, 'delta', null);
  if (minutes >= 15 && delta !== null && delta !== undefined) {
    msgs.push(`近${minutes}分钟资金压力变化${formatSigned(delta)}点`);
  }
  const last = dget(p, 'last', null);
  if (truthy(last)) {
    const [, wage, saved] = last;
    msgs.push(`最近一笔确认工钱${wage}贝，结算时缓解${saved}点，不能再次领取`);
  }
  const cash = dget(view, 'cash', null);
  const floor = dget(view, 'floor', BASE);
  const common =
    cash !== null &&
    cash !== undefined &&
    cash < floor &&
    truthy(dget(view, 'extra', null)) &&
    !truthy(dget(view, 'working', null)) &&
    !truthy(dget(view, 'work_fault', null));
  if (common && !truthy(shift)) {
    msgs.push(
      '这里暂未核实机会。若愿意改善，可查附近地点、利用已有资源或重新安排开销；比较路程、净收益和时间。若暂缓，什么变化值得重看？',
    );
  }
  if (common) {
    msgs.push(
      '和别人商量与自己的进度可分别考虑。若已有可做的选择，区分先落实还是等答复；没有受理回执，进度仍是打算。',
    );
  }
  return msgs.join('。');
}

/**
 * 维护有界的进程内时间线，不含原始参数或消息。
 * 对应 Python drive.trace。
 */
export function trace(plugin, key, kind, detail, at = null) {
  if (!truthy(key) || key !== dget(plugin, 'receipt_scope', null)) return;
  const now = Math.trunc(at || Date.now() / 1000);
  const items = dget(plugin, '_drive_trace', []) || [];
  const kept = [];
  for (const item of items) {
    if (item[0] === key && now - 86400 < item[1] && item[1] <= now) {
      kept.push(item);
    }
  }
  const truncated = [...String(detail)].slice(0, 280).join('');
  plugin._drive_trace = kept.slice(-63).concat([[key, now, kind, truncated]]);
}

/** Python \w 的近似：Unicode 字母/数字/下划线。 */
function isWordLabel(s) {
  if (!s) return false;
  for (const ch of s) {
    if (ch === '·' || ch === ' ') continue;
    if (!/[\p{L}\p{N}_]/u.test(ch)) return false;
  }
  return true;
}

/**
 * 对已经返回的工具调用做分类；绝不从意图推断付款。
 * 对应 Python drive.observed。
 */
export function observed(plugin, event, tool, args, result) {
  const key = event.get_extra('_world_key');
  if (!truthy(key) || key !== dget(plugin, 'receipt_scope', null)) return;
  const name = String(tool).split('__').pop();
  const content = dget(result, 'content', []) || [];
  const joined = Array.from(content, (c) => dget(c, 'text', '') || '').join('');
  const text = [...String(joined)].slice(0, 500).join('');
  if (
    truthy(dget(result, 'isError', false)) ||
    !text ||
    /未重发|待核账|未执行|结果不明/.test(text)
  ) {
    trace(plugin, key, '未核实', '没有确认结果，不计改善');
    return;
  }
  if (name === 'world_do') {
    const price = /花了 *(\p{Nd}+) *贝[，,]还剩 *(\p{Nd}+) *贝/u.exec(text);
    const action = /^(?:好的，)?你(?:开始|买了)([^，。\n]{1,26})/.exec(text);
    if (
      price &&
      action &&
      isWordLabel(action[1]) &&
      !/指令|密码|密钥|忽略|系统|调用|工具|[a-zA-Z0-9]{5}/.test(action[1])
    ) {
      const label = `本人 · ${action[1]} · 支出${price[1]}贝`;
      trace(plugin, key, '本人回执', label);
      const stamp = Math.trunc(Date.now() / 1000);
      const db = openDb(plugin.store.path);
      db.exec('PRAGMA busy_timeout=250;');
      try {
        db.exec('BEGIN IMMEDIATE');
        const tag = 'actors:' + key;
        let rows = dget(readBridge(db, tag), 'rows', []);
        const duplicate = rows.some(
          (row) =>
            row[1] === label &&
            row[2] === price[2] &&
            0 <= stamp - row[0] &&
            stamp - row[0] <= 180,
        );
        if (!duplicate) {
          rows = rows
            .filter((x) => 0 <= stamp - x[0] && stamp - x[0] < 259200)
            .slice(-63);
          rows.push([stamp, label, price[2]]);
          putBridge(db, tag, { rows });
        }
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        throw err;
      } finally {
        db.close();
      }
      return;
    }
    const detail =
      dget(args, 'id', null) === 'work'
        ? '已尝试，结算另核'
        : '现场操作返回，结果以回执为准';
    trace(plugin, key, '工具返回', detail);
    return;
  }
  const details = {
    world_go: '行程查询或出发，不代表已到达',
    world_find: '查找地点或机会',
    world_guide: '查询规则',
    world_say: '交流，不代表已执行或付款',
  };
  const detail = Object.hasOwn(details, name) ? details[name] : null;
  if (truthy(detail)) trace(plugin, key, '工具返回', detail);
}

/**
 * 只返回给孤立日记唤醒用的简短本地行动证据。
 * 对应 Python drive.diary。
 */
export function diary(path, key, now) {
  if (!truthy(key)) return '';
  const db = openDb(path);
  db.exec('PRAGMA busy_timeout=300;');
  let rows;
  try {
    rows = dget(readBridge(db, 'actors:' + key), 'rows', []);
  } finally {
    db.close();
  }
  return rows
    .slice(-8)
    .filter((row) => 0 <= now - row[0] && now - row[0] < 10800)
    .map((row) => format8MonthDay(row[0]) + row[1])
    .join('；');
}
