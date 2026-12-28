/**
 * 潮汐 · 本地预算策略与近期储蓄目标（由 AstrBot 潮汐 budget.py 逐条移植）。
 * SQLite 表 tide_bridge(k TEXT PRIMARY KEY, v TEXT) 与 Python bridge.read/put 一致；
 * 当 tide_bridge 尚未创建时读取视为空记录，写入时按原结构补建。
 */
import { openDb } from './db.js';

/** 基础储备下限（贝）。对应 Python budget.BASE。 */
export const BASE = 300;
/** 金额上限。对应 Python budget.MAX。 */
export const MAX = 9999999;
/** 规划工具名。对应 Python budget.NAME。 */
export const NAME = 'tide_budget';
/** tide_bridge 中的策略键名。对应 Python budget.KEY。 */
export const KEY = 'wallet_budget_v1';
/** 允许的操作及字段集合。对应 Python budget.FIELDS。 */
export const FIELDS = {
  调整储备: ['amount', 'revision'],
  近期目标: ['amount', 'days', 'label', 'revision'],
  结束目标: ['revision'],
};

function has(obj, key) {
  return obj !== null && obj !== undefined && Object.hasOwn(obj, key);
}

/** 等价于 Python dict.get(key, fallback)，只区分键缺失。 */
function dget(obj, key, fallback) {
  return has(obj, key) ? obj[key] : fallback;
}

/** 等价于 Python 的真值判断（空数组/空对象为假）。 */
function truthy(v) {
  if (v === null || v === undefined || v === false || v === 0 || v === '' || Number.isNaN(v)) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

/** 等价于 Python str.isprintable()。 */
function isPrintable(s) {
  for (const ch of String(s)) {
    if (ch === ' ') continue;
    if (/[\p{C}\p{Z}]/u.test(ch)) return false;
  }
  return true;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** UTC+8 的 %Y-%m-%d %H:%M。 */
function format8Minute(t) {
  const d = new Date((t + 8 * 3600) * 1000);
  return (
    String(d.getUTCFullYear()).padStart(4, '0') +
    '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
    ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
  );
}

/** 与 Python bridge.read 相同：读取 tide_bridge 中的 JSON 小检查点。 */
function readBridge(db, key) {
  const exists = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='tide_bridge'").get();
  if (!exists) return {};
  const row = db.prepare('SELECT v FROM tide_bridge WHERE k=?').get(key);
  return row ? JSON.parse(row.v) : {};
}

/** 与 Python bridge.put 相同：写入 tide_bridge，必要时按原结构建表。 */
function putBridge(db, key, value) {
  db.exec('CREATE TABLE IF NOT EXISTS tide_bridge(k TEXT PRIMARY KEY, v TEXT)');
  db.prepare('INSERT OR REPLACE INTO tide_bridge(k,v) VALUES(?,?)').run(key, JSON.stringify(value));
}

/**
 * 读取当前预算策略，不因读取而写库，过期项仅保留 floor/rev/base_at。
 * 对应 Python budget.snapshot。
 */
export function snapshot(path, now, { connection = null } = {}) {
  const own = connection === null || connection === undefined;
  const db = own ? openDb(path) : connection;
  let item;
  try {
    item = readBridge(db, KEY);
  } finally {
    if (own) db.close();
  }
  if (dget(item, 'until', 0) <= now) {
    const kept = {};
    for (const k of ['floor', 'rev', 'base_at']) {
      if (has(item, k)) kept[k] = item[k];
    }
    item = kept;
  }
  return {
    floor: BASE,
    rev: 0,
    goal: 0,
    until: 0,
    label: '',
    source: '',
    days: 0,
    base_at: 0,
    ...item,
  };
}

/**
 * 在期望 revision 上更新本地预算计划；不写游戏或分数。
 * 对应 Python budget.change。
 */
export function change(path, data, now, { personal = false, connection = null } = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const op = dget(data, 'op', null);
  if (typeof op !== 'string' || !Object.hasOwn(FIELDS, op)) return false;
  const fields = FIELDS[op];
  const allowed = new Set(['op', ...fields]);
  const keys = Object.keys(data);
  if (keys.length !== allowed.size || keys.some((k) => !allowed.has(k))) return false;
  if (personal && op === '调整储备') return false;
  for (const field of fields) {
    if (field === 'label') continue;
    const value = data[field];
    if (typeof value !== 'string' || !/^[0-9]{1,12}$/.test(value)) return false;
  }
  const amount = parseInt(dget(data, 'amount', '0'), 10);
  if (!(amount >= 0 && amount <= MAX)) return false;
  if (op === '近期目标') {
    const label = data.label;
    const days = parseInt(data.days, 10);
    if (
      !amount ||
      !(days >= 1 && days <= 365) ||
      typeof label !== 'string' ||
      [...label].length > 32 ||
      !isPrintable(label)
    ) {
      return false;
    }
  }

  const own = connection === null || connection === undefined;
  const db = own ? openDb(path) : connection;
  let txOpen = false;
  try {
    if (own) {
      db.exec('BEGIN IMMEDIATE');
      txOpen = true;
    }
    const apply = () => {
      const item = snapshot(path, now, { connection: db });
      const revision = parseInt(data.revision, 10);
      if (item.rev !== revision) return false;
      if (op === '调整储备') {
        if (item.floor === amount) return true;
        item.floor = amount;
        item.base_at = now;
      } else if (op === '结束目标') {
        if (!truthy(item.goal)) return false;
        item.goal = 0;
        item.days = 0;
        item.until = 0;
        item.label = '';
        item.source = '';
      } else {
        const days = parseInt(data.days, 10);
        item.goal = amount;
        item.days = days;
        item.until = now + days * 86400;
        item.label = data.label.trim();
        item.source = personal ? '自己' : '面板';
      }
      item.rev += 1;
      putBridge(db, KEY, item);
      return true;
    };
    const result = apply();
    if (own) {
      db.exec('COMMIT');
      txOpen = false;
    }
    return result;
  } catch (err) {
    if (own && txOpen) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    }
    throw err;
  } finally {
    if (own) db.close();
  }
}

/**
 * 生成预算策略的中文摘要，不把用户标签当成指令。
 * 对应 Python budget.summary。
 */
export function summary(policy) {
  const lead = `基础储备${policy.floor}贝`;
  if (!truthy(policy.goal)) return lead + '，暂无个人近期目标。';
  const end = format8Minute(policy.until);
  return (
    lead +
    `，近期希望钱包合计达到${policy.goal}贝，至北京时间${end}。` +
    '和长期规划取较高值，不重复相加。'
  );
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = canonical(value[k]);
    return out;
  }
  return value;
}

function dictEqual(a, b) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function nowSec() {
  return Date.now() / 1000;
}

function attachHint(request, text) {
  if (!text) return;
  const previous = request.extra_user_content_parts || [];
  request.extra_user_content_parts = [...previous, { text, temp: true }];
}

/**
 * 将本地规划工具绑定到一次符合条件的回合；AstrBot FunctionTool 以同形普通对象替代。
 * 对应 Python budget.offer。
 */
export async function offer(tide, event, request, blocked) {
  const isBlocked = blocked instanceof Set
    ? blocked.has(NAME)
    : Array.isArray(blocked)
      ? blocked.includes(NAME)
      : Boolean(blocked && has(blocked, NAME));
  if (
    isBlocked ||
    !tide._active() ||
    !request.func_tool ||
    request.func_tool.get_tool(NAME) ||
    event.get_extra('fish_lan') ||
    event._tide_model_lock ||
    !tide.space.permits(event, { shared: false })
  ) {
    return null;
  }
  const store = tide.store;
  const start = snapshot(store.path, nowSec());
  let changed = false;
  let tool = null;

  async function use(caller, action = 'read', amount = null, days = null, label = '') {
    if (
      caller !== event ||
      tide.store !== store ||
      !tide._active() ||
      event.get_extra('_tide_budget_bound') !== tool ||
      event.get_extra('fish_lan') ||
      event._tide_model_lock ||
      !tide.space.permits(event, { shared: false })
    ) {
      return '此处不能调整预算。';
    }
    const current = snapshot(store.path, nowSec());
    if (action === 'read') {
      const view = await tide._panel_balance();
      let detail = '';
      if (view && dictEqual(dget(view, 'budget', null), current)) {
        detail =
          `长期参考${view.long_term}贝，含周转${view.buffer}贝和` +
          `计划预留${dget(view, 'reserve', null) || 0}贝。当前目标${view.runway}贝。`;
        if (truthy(dget(view, 'fresh', false)) && dget(view, 'cash', null) !== null && view.cash !== undefined) {
          detail += `已观测钱包${view.cash}贝。`;
        }
      }
      return summary(current) + detail;
    }
    if (action !== 'set' && action !== 'clear') return '只支持读取、设定和结束。';
    if (changed || current.rev !== start.rev) {
      return '本轮已修改或预算有更新，未覆盖。' + summary(current);
    }
    const data = { revision: String(start.rev), op: '结束目标' };
    if (action === 'set') {
      if (
        typeof amount !== 'number' ||
        !Number.isInteger(amount) ||
        !(amount >= 1 && amount <= MAX) ||
        typeof days !== 'number' ||
        !Number.isInteger(days) ||
        !(days >= 1 && days <= 365) ||
        typeof label !== 'string' ||
        [...label].length > 32 ||
        !isPrintable(label)
      ) {
        return '请用正整数指定钱包总目标和有效天数（1 到 365 天）。';
      }
      if (
        current.goal === amount &&
        current.days === days &&
        current.label === label.trim()
      ) {
        return '已是这项目标，未重新计时。' + summary(current);
      }
      data.op = '近期目标';
      data.amount = String(amount);
      data.days = String(days);
      data.label = label;
    } else if (amount !== null || days !== null || truthy(label)) {
      return '结束目标不需要金额或期限。';
    }
    changed = true;
    const ok = change(store.path, data, nowSec(), { personal: true });
    const latest = snapshot(store.path, nowSec());
    return (
      ok ? '已更新自己的预算计划，钱包没有变动。' : '没有变更，请以现有计划为准。'
    ) + summary(latest);
  }

  tool = {
    name: NAME,
    handler: use,
    handler_module_path: 'budget_engine.js',
    description: '只管理自己近期希望攒到的总余额，read 查看，set 制定或调整，clear 提前结束。与长期规划取高，不改基础储备、不转账。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['read', 'set', 'clear'] },
        amount: {
          type: 'integer',
          minimum: 1,
          maximum: MAX,
          description: 'set 时填钱包总目标（贝）',
        },
        days: {
          type: 'integer',
          minimum: 1,
          maximum: 365,
          description: 'set 时填有效天数',
        },
        label: {
          type: 'string',
          maxLength: 32,
          description: '可选用途，供面板查看',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  };
  event.set_extra('_tide_budget_bound', tool);
  if (event.isolated_task) {
    attachHint(
      request,
      '\n' +
      summary(start) +
      '有自己的近期开销打算时可用 tide_budget 调整近期总目标，随时可结束，是否设定由自己决定。\n',
    );
  }
  return tool;
}
