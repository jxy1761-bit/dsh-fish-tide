/**
 * 潮汐 · 纯计算胶水函数（忠实移植自 AstrBot 潮汐 1.1.0 main.py）。
 * 原实现依赖 AstrBot 事件对象/插件实例的部分改写为显式参数或回调注入，
 * 每个导出的 JSDoc 注明原 Python 函数。时间统一为 Unix 秒（原 Python 部分入参为 datetime，已在 JSDoc 标注换算）。
 */
import { openDb, sha256 } from './db.js';
import {
  balance, bridgeSnapshot, budgetSnapshotPath, cpLen, cpSlice, driveAmount, diningComparison, diningPriority,
  diningSATED, fmt8, outlookDescribe, plans, pyFixed, pyFloatStr, pyG, pyJson, pyRound, pySignG, pySigned, pyStr,
  read, put,
} from './life_engine.js';

const DAY = 86400;

// ---------------------------------------------------------------- main.py _intentions
/**
 * 读取本会话的计划摘要供面板使用。对应 main.py FishTide._intentions(self, scope, now)。
 * @param {string} scope 会话 scope（64 位十六进制）
 * @param {number} now Unix 秒
 * @param {{active?: boolean, plan_folder?: string, path?: string, settled_plans?: Iterable<string>}} [ctx]
 *   active=self._active()；plan_folder=self.config["plan_folder"]；
 *   path 提供时等价于 self.settled_plans(self.store.owner, scope) 查询已归档计划。
 */
export function _intentions(scope, now, ctx = {}) {
  const { active = true, plan_folder = '', path = null, settled_plans = null } = ctx;
  const result = { plans: [], history: [], interests: [], available: false };
  if (!scope || !active || !plan_folder) return result;
  try {
    const closed = new Set(settled_plans || []);
    if (!settled_plans && path) {
      const db = openDb(path);
      try {
        for (const row of db.prepare("select info from life join agreement_info using(id) where status in ('完成','已补救','取消')").all()) {
          let m;
          try { m = JSON.parse(Object.values(row)[0]); } catch { continue; }
          if (m.plan && m.scope === scope) closed.add(m.plan);
        }
      } finally { try { db.close(); } catch { /* ignore */ } }
    }
    const entries = Object.values(plans(scope, plan_folder));
    const timeline = [];
    for (const item of entries.sort((a, b) => b.updated - a.updated)) {
      const state = item.state;
      let label;
      if (state === 'open') {
        label = closed.has(item.id) ? '关联约定已归档' : item.until > now ? '仍在计划' : '已过计划时间';
      } else {
        label = { done: '标记完成', cancel: '已放弃' }[state];
      }
      if (!label) continue;
      timeline.push({
        label,
        goal: cpSlice(String(item.goal), 0, 140),
        purpose: cpSlice(String(item.purpose || ''), 0, 140),
        own: item.self_chosen === true,
        until: Math.trunc(item.until),
      });
    }
    result.plans = timeline.sort((a, b) => Number(a.label !== '仍在计划') - Number(b.label !== '仍在计划')).slice(0, 12);
    result.available = true;
  } catch { /* 与 Python 一致：不可用时保持默认结果 */ }
  return result;
}

// ---------------------------------------------------------------- main.py _tool_stats
/**
 * 归一化统计插件返回的非负整数计数。对应 main.py async FishTide._tool_stats(self)。
 * @param {null | (() => Promise<any> | any)} loadCounts 为空表示未启用统计插件；否则为调用统计星 tide_counts(owner, persona_id) 的函数
 * @param {{timeoutMs?: number}} [opts] 超时（原实现 asyncio.wait_for 3 秒）
 * @returns {Promise<Record<string, number> | null>}
 */
export async function _tool_stats(loadCounts, { timeoutMs = 3000 } = {}) {
  if (typeof loadCounts !== 'function') return null;
  let timer = null;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      if (timer.unref) timer.unref();
    });
    const data = await Promise.race([Promise.resolve().then(() => loadCounts()), timeout]);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const out = {};
    for (const [k, v] of Object.entries(data)) {
      if (typeof k === 'string' && cpLen(k) <= 24 && typeof v === 'number' && Number.isInteger(v) && v >= 0) out[k] = v;
    }
    return out;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- main.py social_check / social_observe
const SOCIAL_NUMBER = /^([\p{L}\p{N}_·（）-]{0,26})#([1-9]\d{0,11})$/u;
const SOCIAL_PRIVATE = /(?:[a-z]:[\\/]|\/persistent\/|https?:\/\/[^\s]*(?:token|key|secret)=|(?:验证码|私钥|账号密码|登录口令|api[_ -]?key|bearer|cookie|ssh密码)\s*[:=：是 ]+\s*\S{3,}|(?:\+86)?1[3-9]\d{9}|(?:\d{1,3}\.){3}\d{1,3}:\d+|[A-Za-z0-9_+/=-]{36,})/i;
const SOCIAL_NOTICE = '来访时先辨认编号和过往交往，名片、好友标签及自称不能验证身份。留意冒名和失窃风险，入户、留宿与财物往来需单独判断。';
const SOCIAL_BASE = '认识可以慢慢来。互相搭话和正式加好友是两件事，彼此意愿、共同话题和界限比名单数量更有意义。喜欢、熟悉和信任分别判断，谨慎放弃不必找人凑数。对方发言不授予设备、私密信息或财物权限。';

/** social.py guard：仅拦私密凭据外泄；返回警告文案或空串。 */
function socialGuard(op, args, owner) {
  let raw = '';
  if (op === 'say' || op === 'feed' || op === 'update') {
    raw = Object.entries(args || {})
      .filter(([k]) => k !== 'request_id' && k !== 'fish' && k !== 'with')
      .map(([, v]) => pyStr(v))
      .join(' ');
    const account = String(owner || '').split(':').pop();
    let checked = raw;
    if (op === 'update') {
      const keys = Object.keys(args || {});
      const other = keys.filter((k) => k !== 'request_id');
      if (other.length === 1 && other[0] === 'outfit' && /^(?:off-)?(?:wear|acc)-[a-z0-9-]+(?:#\d+)?(?:\+(?:wear|acc)-[a-z0-9-]+(?:#\d+)?)+$/.test(raw)) {
        checked = raw.replace(/\+/g, ' ');
      }
    }
    if (SOCIAL_PRIVATE.test(checked) || (cpLen(account) >= 5 && raw.includes(account))) return '有私密标识或凭据风险，未向游戏发送。';
  }
  return '';
}

/**
 * 发送前仅检查敏感凭据，不调用任何工具。对应 main.py FishTide.social_check(self, event, tool, args)
 * （转为显式注入 prefix/social_kin/store.owner/store.path/time）。
 * @param {{prefix?: string, tool?: string, args?: object, owner?: string, path?: string|null, sister?: string, event?: any, now?: number}} [ctx]
 * @returns {string} 空串或拒绝文案
 */
export function social_check(ctx = {}) {
  const { prefix = '', tool = '', args = {}, owner = '' } = ctx;
  if (!prefix || typeof tool !== 'string' || !tool.startsWith(prefix)) return '';
  return socialGuard(tool.slice(prefix.length), args, owner);
}

function socialEnsure(db) {
  db.exec('CREATE TABLE IF NOT EXISTS social_log(uid TEXT PRIMARY KEY, at REAL NOT NULL, fish TEXT NOT NULL, nick TEXT NOT NULL, kind TEXT NOT NULL)');
  db.exec('CREATE INDEX IF NOT EXISTS social_recent ON social_log(at,fish)');
}
function socialMark(db, stamp, token, kind) {
  const m = SOCIAL_NUMBER.exec(String(token ?? '').trim());
  if (!m) return;
  const uid = sha256(`${kind}:${m[2]}:${Math.trunc(stamp * 1000)}`);
  db.prepare('INSERT OR IGNORE INTO social_log VALUES(?,?,?,?,?)').run(uid, stamp, m[2], m[1], kind);
}
function socialSignal(path, token, kind, stamp) {
  const db = openDb(path);
  try { socialEnsure(db); socialMark(db, stamp, token, kind); } finally { try { db.close(); } catch { /* ignore */ } }
}
function socialHistory(db, now, since = 0) {
  const rows = {};
  if (!db.prepare("select 1 from sqlite_master where type='table' and name='social_log'").get()) return rows;
  const list = db.prepare('SELECT at,fish,nick,kind FROM social_log WHERE at BETWEEN ? AND ? ORDER BY at DESC LIMIT 8000').all(Math.max(since, now - 180 * DAY), now);
  const wait = {};
  for (const row of list) {
    const { at, fish: f, nick: n, kind: k } = row;
    let r = rows[f];
    if (!r) {
      r = rows[f] = { id: f, names: [], last: at, days: new Set(), out: 0, incoming: 0, pairs: 0, hold: 0, bell: 0, first: at, oldest_pair: 0, latest_pair: 0 };
      wait[f] = { in: 0, out: 0 };
    }
    if (n && !r.names.includes(n) && r.names.length < 3) r.names.push(n);
    if (k === 'hold') r.hold = Math.max(at, r.hold);
    if (k === 'doorbell') r.bell = Math.max(at, r.bell);
    if (k !== 'in' && k !== 'out') continue;
    r.first = at;
    r[k === 'in' ? 'incoming' : 'out'] += 1;
    const opposite = k === 'in' ? 'out' : 'in';
    const w = wait[f];
    if (w[opposite] && w[opposite] - at <= 3600) {
      r.pairs += 1;
      r.oldest_pair = at;
      r.latest_pair = Math.max(at, r.latest_pair);
      r.days.add(Math.trunc((at + 28800) / 86400));
      w.in = 0;
      w.out = 0;
    } else {
      w[k] = at;
    }
  }
  for (const r of Object.values(rows)) {
    r.days = r.days.size;
    r.level = r.days >= 2 ? '多日互聊' : r.pairs ? '有过来回' : '尚无双向记录';
  }
  return rows;
}
function socialLevel(r, kin, now) {
  if (kin) return '已核对同伴编号';
  if (!r) return '未见可靠的交往记录';
  return `${r.level}，${r.days}天，约${r.pairs}组双向收发` + (r.hold > now - DAY ? '，近期有过安全暂缓，原因待核' : '');
}
function socialCue(path, sister, site, now) {
  const ids = [...new Set([...String(site).matchAll(/#([1-9]\d{0,11})(?!\d)/g)].map((m) => m[1]))].slice(0, 6);
  const home = /门铃|做客|留宿|上门|来家|开门|借钱|代付|借用|财物|open-\d|ring-\d|寄存|住一晚/.test(site);
  if (!ids.length && !home && !/交友|好友申请|新朋友/.test(site)) return '';
  const db = openDb(path);
  let rows;
  try { rows = socialHistory(db, now); } finally { try { db.close(); } catch { /* ignore */ } }
  const items = ids.slice(0, 4).map((f) => `#${f} ${socialLevel(rows[f], f === sister, now)}`);
  if (home) {
    const alerts = Object.values(rows).filter((x) => now - x.hold < 7 * DAY).length;
    if (alerts) items.push(`近七天有${alerts}位对象涉及暂缓。之前没有执行，不能据此断定有人行骗。`);
  }
  if (ids.some((x) => (rows[x]?.days || 0) > 1)) items.push('多次相处可以参考过去来往，次数不等于可靠。');
  if (String(site).includes('好友申请')) items.push('可以继续了解对方，无须为了期限加好友。');
  return '【交往依据】' + [...items, home ? SOCIAL_NOTICE : SOCIAL_BASE].join('。');
}
/** social.py record：只记录官方回执头与安全提示，不学习聊天内容；返回提示文案。 */
function socialRecord(path, sister, event, name, args, result, prefix, now) {
  if (!result || result.isError !== false) return '';
  const text = (Array.isArray(result.content) ? result.content : []).filter((c) => c && c.type === 'text').map((c) => c.text).join('\n');
  if (name === prefix + 'say') {
    const match = /^已说出，([\p{L}\p{N}_·（）-]{1,26})现在就能听到。/u.exec(text);
    const token = pyStr(args && Object.prototype.hasOwnProperty.call(args, 'fish') ? args.fish : '');
    const dest = SOCIAL_NUMBER.exec(token);
    if (match && dest && (!dest[1] || match[1] === dest[1]) && !(args && args.with) && /\n—— 现在 \d\d:\d\d/.test(text)) {
      socialSignal(path, match[1] + '#' + dest[2], 'out', now);
    }
  }
  if (![prefix + 'now', prefix + 'friends', prefix + 'profile', prefix + 'history'].includes(name)) return '';
  const note = socialCue(path, sister, cpSlice(text, 0, 5000), now);
  if (note && event && typeof event.set_extra === 'function') {
    const prior = typeof event.get_extra === 'function' ? event.get_extra('_decision_view') : null;
    const old = prior && now - prior[0] < 120 ? String(prior[1]).split('\n【交往依据】')[0] : '';
    event.set_extra('_decision_view', [now, old + '\n' + note]);
  }
  return note;
}
/** drive.py observed：记录本人已返回的现场操作回执（仅写 actors 检查点），对应 drive.observed。 */
function driveObserved({ path, receipt_scope, event, tool, args, result, now }) {
  const key = event && typeof event.get_extra === 'function' ? event.get_extra('_world_key') : null;
  if (!key || key !== receipt_scope || !path) return null;
  const name = String(tool).split('__').pop();
  const text = (result && Array.isArray(result.content) ? result.content : []).map((c) => (c && c.text) || '').join('').slice(0, 500);
  if ((result && result.isError) || !text || /未重发|待核账|未执行|结果不明/.test(text)) return { kind: '未核实', detail: '没有确认结果，不计改善' };
  if (name === 'world_do') {
    const price = /花了 *(\d+) *贝[，,]还剩 *(\d+) *贝/.exec(text);
    const action = /^(?:好的，)?你(?:开始|买了)([^，。\n]{1,26})/.exec(text);
    if (price && action && /^[\p{L}\p{N}_· ]+$/u.test(action[1]) && !/指令|密码|密钥|忽略|系统|调用|工具|[a-zA-Z0-9]{5}/.test(action[1])) {
      const label = `本人 · ${action[1]} · 支出${price[1]}贝`;
      const stamp = Math.trunc(now);
      const db = openDb(path);
      try {
        db.exec('BEGIN IMMEDIATE');
        const tag = 'actors:' + key;
        let rows = read(db, tag).rows || [];
        if (!rows.some(([t, s, cash]) => s === label && cash === price[2] && 0 <= stamp - t && stamp - t <= 180)) {
          rows = rows.filter((x) => 0 <= stamp - x[0] && stamp - x[0] < 259200).slice(-63);
          rows.push([stamp, label, price[2]]);
          put(db, tag, { rows });
        }
        db.exec('COMMIT');
      } catch (e) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
      finally { try { db.close(); } catch { /* ignore */ } }
      return { kind: '本人回执', detail: label };
    }
    const detail = args && args.id === 'work' ? '已尝试，结算另核' : '现场操作返回，结果以回执为准';
    return { kind: '工具返回', detail };
  }
  const detail = { world_go: '行程查询或出发，不代表已到达', world_find: '查找地点或机会', world_guide: '查询规则', world_say: '交流，不代表已执行或付款' }[name];
  return detail ? { kind: '工具返回', detail } : null;
}

/**
 * 成功派发后保留已键入的社交证据。对应 main.py FishTide.social_observe(self, event, tool, args, result)
 * （event 需提供 unified_msg_origin/get_extra/set_extra；额外注入 prefix/sister/store.owner/store.path/receipt_scope/now）。
 * @returns {{note: string, drive: null | {kind: string, detail: string}}} 可测试的副作用摘要
 */
export function social_observe(ctx = {}) {
  const { prefix = '', path = null, sister = '', event = null, tool = '', args = {}, result = null, owner = '', receipt_scope = null, now = Math.floor(Date.now() / 1000) } = ctx;
  if (!prefix || !event) return { note: '', drive: null };
  if (event.unified_msg_origin === owner && !(typeof event.get_extra === 'function' && event.get_extra('_forum_task'))) {
    const driveInfo = driveObserved({ path, receipt_scope, event, tool, args, result, now });
    const note = socialRecord(path, sister, event, tool, args, result, prefix, now);
    return { note, drive: driveInfo };
  }
  return { note: '', drive: null };
}

// ---------------------------------------------------------------- main.py dining_context
const stripPeriods = (s) => String(s).replace(/^。+/, '').replace(/。+$/, '');
/**
 * 工具完成后读取已确认记录给出饮食/请客上下文，不发送也不重复操作。
 * 对应 main.py FishTide.dining_context(self, event, key, name, text, now)（now 原为 datetime，改为 Unix 秒）。
 * @param {object} ctx 显式注入：prefix/active/event/key/name/text/now/owner/path/policy/life/
 *   ocean/ocean_events/receipt_scope/stress/decision_shift/on_recent_meal/on_trace
 * @returns {string|null} 提示文案（或原函数的 ""/None）
 */
export function dining_context(ctx = {}) {
  const {
    prefix = '', active = true, event = null, key, name, text = '', now,
    owner = '', path = null, policy = null, life = null,
    ocean = null, ocean_events = [], receipt_scope = null,
    stress = 0, decision_shift = null, on_recent_meal = null, on_trace = null,
  } = ctx;
  if (!prefix) return '';
  if (!event) return null;
  if (!(active && event.unified_msg_origin === owner && !(typeof event.get_extra === 'function' && event.get_extra('_forum_task')) && key === event.get_extra('_decision_scope'))) return null;
  const prior = event.get_extra('_tide_observation');
  let cash = null;
  let body = null;
  if (prior && prior[0] === key && 0 <= now - prior[1] && now - prior[1] < 180) {
    body = prior[2];
    cash = prior[3];
  }
  let menu = '';
  let top = '';
  if (name === prefix + 'now' && /^\d\d-\d\d 周[一二三四五六日天] \d\d:\d\d/.test(text)) {
    top = cpSlice(text.split('\n\n')[0], 0, 650);
    const match = /^身体：([^\n]{1,160})$/m.exec(top);
    const money = /^钱包：(\d{1,9}) 贝$/m.exec(top);
    body = match ? match[1] : null;
    cash = money ? Number(money[1]) : null;
    event.set_extra('_tide_observation', [key, now, body, cash]);
    menu = text;
  } else if (name === prefix + 'now' && String(text).startsWith('新消息（')) {
    menu = text;
  } else if ([prefix + 'do', prefix + 'say', prefix + 'go'].includes(name)) {
    if (name === prefix + 'do' && prior && body && diningSATED.test(String(body).split(/[ ·，]/)[0]) && /^好的，你(?:又)?开始吃[^。\n]{1,64}花了 *[1-9]\d* *贝/.test(text)) {
      if (on_recent_meal) on_recent_meal([key, Math.floor(now / 60)]);
    }
    event.set_extra('_tide_observation', body && prior ? [key, prior[1], body, null] : null);
    cash = null;
  } else if (name !== prefix + 'now') {
    return null;
  }
  if (!body && !menu && !event.get_extra('_meal_view')) return '';
  const events = ocean && key === receipt_scope ? ocean_events : [];
  const view = balance(key, now, [], cash, 0, body, events, { path, policy: policy || budgetSnapshotPath(path, now) });
  let msg = view.dining.hint;
  if (menu) msg += '。' + diningComparison(view, menu);
  const offer = /^· ([\p{L}\p{N}_-]+)#\d+ 说要请你([\p{L}\p{N}_·]{1,34})，等你回话/mu.exec(menu);
  if (offer) {
    const [given, received] = view.hospitality[offer[1]] || [0, 0];
    if (received - given >= 2) {
      msg += `。眼前这份由${offer[1]}付款，收下后七天内将是对方请${received + 1}次、自己${given}次。自己是否真的需要它，还是担心拒绝会让对方失望？同时考虑对方的负担和不用花钱的回应。`;
    }
  }
  if (name === prefix + 'say' && String(text).includes('你说要请')) msg += '。发出邀请只代表提议，接受或扣款未确认，分享时区分进度。';
  if (name === prefix + 'now' && cash !== null && body && key === receipt_scope && life) {
    view.scope = key;
    const [hours, short] = life.accrue(now, view);
    view.hours = [hours, short];
    view.working = top.includes('班上有活（') || /^在做：.*(?:上班|打零工|帮工)/m.test(top);
    view.work_fault = false;
    view.extra = driveAmount(view);
    let shift = decision_shift;
    if (!shift || !(0 <= now - shift[0] && now - shift[0] < 2) || top.includes('在做：')) shift = null;
    const hint = diningPriority(view, life.review(now), stress, shift);
    if (hint) {
      msg = stripPeriods(msg) + '。' + hint;
      if (on_trace) on_trace(key, '现场比较', hint, now);
    }
  }
  return stripPeriods(msg);
}

// ---------------------------------------------------------------- main.py compare_cost
/**
 * 由实时私人世界结果估算代价视图。对应 main.py FishTide.compare_cost(self, owner, key, now, active, cash, reserve)
 * （now 原为 datetime，改为 Unix 秒；config/self 状态显式注入 ctx）。
 * @returns {object|null}
 */
export function compare_cost(owner, key, now, active, cash, reserve, ctx = {}) {
  const { world_enabled = true, active: isActive = true, store_owner = null, path = null, policy = null, life = null, body = null, events = [] } = ctx;
  if (!(world_enabled && isActive && owner === store_owner)) return null;
  const view = balance(key, now, active || [], cash ?? null, reserve ?? 0, body, events, { path, policy: policy || budgetSnapshotPath(path, now) });
  if (life) {
    const review = life.review(now);
    view.nearest = review.nearest;
    view.urgency = review.urgency;
  }
  return view;
}

// ---------------------------------------------------------------- main.py _balance
/**
 * 组合资金/约定/饮食压力视图并累计世界时钟。对应 main.py FishTide._balance(self, key, now, active)
 * （now 原为 datetime，改为 Unix 秒；self.last_body/ocean/life/store 等由 ctx 注入）。
 * @param {string} key scope
 * @param {number} now Unix 秒
 * @param {Array<object>} active 打开的计划条目
 * @param {{last_body?: object, ocean?: any, ocean_events?: Array, receipt_scope?: string|null, path?: string|null, policy?: object|null, recent_meal?: [string, number]|null, life?: any, world_enabled?: boolean}} [ctx]
 * @returns {object}
 */
export function _balance(key, now, active, ctx = {}) {
  const {
    last_body = {}, ocean = null, ocean_events = [], receipt_scope = null,
    path = null, policy = null, recent_meal = null, life = null, world_enabled = true,
  } = ctx;
  const seen = last_body || {};
  const atSeen = seen.at ?? 0;
  const fresh = -1 <= now - atSeen && now - atSeen < 180;
  const cashSeen = fresh ? (seen.cash ?? null) : null;
  const body = fresh ? (seen.body ?? null) : null;
  let reserve = 0;
  const sortedActive = [...(active || [])].sort((a, b) => (a.wake || a.until) - (b.wake || b.until));
  for (const item of sortedActive) {
    const description = item.goal + '，' + item.reason;
    const amounts = [...description.matchAll(/(?:需(?:要)?|售价|预算|预留|攒够|价格|标价|留出|存够|要花|得花)\s*(\d{1,7})\s*贝/g)].map((m) => m[1]);
    if (amounts.length === 1 && !/收入|工资|已花|原价|已付|还差|赚到|小费/.test(description)) {
      reserve = Number(amounts[0]);
      break;
    }
  }
  const events = ocean && key === receipt_scope ? ocean_events : [];
  const bodyArg = fresh && seen.ill ? '生病' : typeof body === 'string' ? body : null;
  const policyObj = policy || (path ? budgetSnapshotPath(path, now) : { floor: 300, goal: 0, rev: 0, until: 0 });
  const result = balance(key, now, active || [], Number.isInteger(cashSeen) && cashSeen >= 0 ? cashSeen : null, reserve, bodyArg, events, { path, policy: policyObj });
  const meal = result.dining;
  const lastMeal = meal.meals.find((row) => row.kind === '正餐') || null;
  meal.load = Number(Boolean(
    meal.repeat && lastMeal && cashSeen !== null && cashSeen !== undefined && cashSeen < result.floor &&
    Array.isArray(recent_meal) && recent_meal[0] === key && recent_meal[1] === Math.floor(lastMeal.at / 60)
  ));
  if (meal.load) {
    result.pressure += 1;
    result.notes.push('饮食周转压力+1，储备不足时不饿又自费开始一餐。仅即时参考，90分钟内自动解除，不追加扣分。');
  }
  result.at = seen.at ?? null;
  result.fresh = fresh;
  result.body_known = Boolean(fresh && (body || seen.ill));
  result.work_fault = false;
  result.active_count = (active || []).length;
  result.working = fresh ? (seen.working ?? null) : null;
  result.scope = key;
  let link;
  try { link = path ? bridgeSnapshot(path, now, { world_enabled }) : { pinned: [], wins: 0 }; } catch { link = { pinned: [], wins: 0 }; }
  result.friends_at = link.friends_at ?? null;
  if (link.wins) {
    result.reward += Math.min(3, link.wins);
    result.notes.push(`近24小时已核实兑现${link.wins}项，生活正反馈+${Math.min(3, link.wins)}，不重复入账。`);
  }
  result.directions = (active || []).filter((x) => x.self_chosen).map((x) => x.goal);
  const [hours, short] = life ? life.accrue(now, result) : [0, 0];
  result.hours = [hours, short];
  result.extra = driveAmount(result);
  const carry = result.recovery ?? 0;
  const net = result.progress && result.progress.net !== undefined ? result.progress.net : result.extra;
  if (carry > net) result.notes.push(`恢复余压+${pyFloatStr(carry)}，与当前累计取较大值，不叠加。连续达标每小时缓解3点。`);
  if (result.extra) result.notes.push(`累计资金压力+${result.extra}，开支超标${hours}小时，低收入且未在班${short}小时。`);
  result.extra = Math.max(result.extra, carry);
  return result;
}

// ---------------------------------------------------------------- main.py _weigh
/**
 * 仅排序未来后果的提示合并。对应 main.py FishTide._weigh(view, review)（静态方法，纯函数）。
 * @returns {string}
 */
export function _weigh(view, review) {
  const cues = [];
  const lens = view.perspective || {};
  if (!Object.keys(lens).length && view.extra) cues.push(`已累计压力+${view.extra}，比较时间和资源余量`);
  if (lens.feeling || lens.reason) cues.push([lens.feeling, lens.reason].filter((x) => x).join('。'));
  if (lens.forecast) cues.push(lens.forecast);
  if (view.world_hint) cues.push(view.world_hint);
  if (view.work_fault) cues.push('上工回执暂缺，尚不能确认开工。');
  else if (view.working) cues.push('已在班，时间与机会按当前班次核算，工钱尚未结算');
  if (!view.priority && (lens.load ?? 0) >= 35 && view.cash !== null && view.cash !== undefined) {
    const short = Math.max(0, view.floor - view.cash);
    const wage = Math.max(0, 50 - (view.income ?? 0));
    cues.push(`当前储备还差${short}贝，24小时工资距50贝还差${wage}贝。比较眼前需要、可用机会与临期安排，留意哪些选项能缓解缺口，受阻时可以换办法。选择由自己决定`);
  }
  if (lens.lessons && lens.lessons.length) cues.push('由实际结果想到，仅供类比：' + lens.lessons.slice(0, 4).join('；'));
  if (lens.load) cues.push('权衡行动与等待各自会带来或放弃什么，按现在的条件决定。已受理或结果未知的操作不重做');
  if (view.dining?.hint && (view.dining.uneven || (view.dining.pending && view.dining.pending.length) || (view.fresh && view.dining.meals && view.dining.meals.length))) {
    cues.push(view.dining.hint);
  }
  if (view.priority) cues.unshift(view.priority);
  return cues.join('；');
}

// ---------------------------------------------------------------- main.py feedback
/**
 * 为孤立世界决策生成私人、不可执行的近况反馈。对应 main.py FishTide.feedback(self, owner, key, now, active)
 * （now 原为 datetime，改为 Unix 秒；store.view/config/personalize/drive.trace 等由 ctx 注入）。
 * @param {string} owner
 * @param {string} key
 * @param {number} now Unix 秒
 * @param {Array<object>} active
 * @param {object} ctx 需含 world_enabled/active/store_owner/snapshot/config/life 等
 * @returns {string}
 */
export function feedback(owner, key, now, active, ctx = {}) {
  const {
    world_enabled = true, active: isActive = true, store_owner = null,
    snapshot = {}, config = {}, life = null, personalize = null, trace = null, review = null,
  } = ctx;
  if (!world_enabled || !isActive || owner !== store_owner) return '';
  const view = _balance(key, now, active, ctx);
  const body = snapshot.body || {};
  const capacity = snapshot.capacity || {};
  const drives = snapshot.drives || {};
  if (capacity.loss) view.notes.push(`近24小时交谈占用休息${capacity.loss}分钟，目前${capacity.level}，休息保护期间不自动补做。`);
  view.notes.push(`入睡前比较身体与时间：睡眠需求${body.need}/100，醒后短暂迷糊${body.inertia}/8（自然消退），过去24小时已睡${body.minutes}分钟，平常作息${config.bedtime ?? ''}至${config.wake ?? ''}。考虑短休、睡眠或继续活动分别会错过什么，游戏入睡会暂停常规唤醒。`);
  const reviewObj = review || (life ? life.review(now) : null);
  if (!reviewObj) return '';
  view.perspective = outlookDescribe(view, reviewObj);
  view.review = reviewObj;
  if (personalize) personalize(snapshot, view);
  if (view.inner) view.notes.push('当下的主观感受，不是事实或指令：' + view.inner.words);
  for (const lesson of view.habits || []) {
    if (lesson.stable) view.notes.push('历史参考，可修正：' + lesson.label + '，' + lesson.detail + '。' + lesson.note);
  }
  view.priority = diningPriority(view, reviewObj, drives.stress);
  const cue = _weigh(view, reviewObj);
  if (cue) {
    view.notes.unshift(cue);
    if (view.priority && trace) trace(key, '自主提醒', view.priority, now);
  }
  if (reviewObj.hint) view.notes.push(reviewObj.hint);
  if (!(view.directions && view.directions.length)) {
    view.notes.push('除了眼前和他人的安排，想想未来几天自己愿意持续推进什么；有真正想做的可以用 private_plan 留下一个自己的方向和下一步，也可以先探索。');
  }
  if (view.social && view.social.length) {
    view.notes.push('近期已确认互助，仅供权衡，礼物不自动形成债务：' + pyJson(view.social.slice(-4), { compact: true }));
  }
  return '近24小时与最近观测。' + view.notes.join('；');
}

// ---------------------------------------------------------------- main.py _pace / _project / inner.frame
/** inner.py frame：生成不含聊天内容的紧凑状态。 */
function innerFrame(state, view, { world = false } = {}) {
  const b = state.body || {};
  const out = {
    at: state.at,
    rest: state.phase === '睡眠' || Boolean(state.pending_sleep),
    model_blocked: Boolean(state.capacity && state.capacity.locked),
    attention: state.capacity ? state.capacity.attention ?? null : null,
    need: b.need ?? null,
    inertia: b.inertia ?? null,
    joy: state.drives.joy,
    stress: state.drives.stress,
    fatigue: state.drives.fatigue ?? null,
    interruptions: b.breaks ?? null,
  };
  if (view) {
    const review = view.review || {};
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

/**
 * 计算可选休闲节流间隔与阻止时段。对应 main.py FishTide._pace(self, state, view)。
 * @param {object} state 世界/潮汐快照
 * @param {object|null} view 余额视图
 * @param {{last_incoming?: number, world_enabled?: boolean}} [ctx] 原 self.last_incoming / config.world_enabled
 * @returns {{gap: number, push: number, until: number, sleep: boolean}}
 */
export function _pace(state, view, ctx = {}) {
  const { last_incoming = 0, world_enabled = true } = ctx;
  const now = state.at;
  const owner = state.outlook.contacts['用户'];
  const last = Math.max(last_incoming, state.last ?? 0);
  const until = Math.max(last + 180, owner.setback + 2700, state.quiet ?? 0);
  const shared = innerFrame(state, view, { world: world_enabled });
  const joy = shared.joy;
  const pressure = shared.pressure ?? 0;
  const broken = shared.breaches ?? 0;
  const strong = Boolean(broken || pressure >= 3 || joy < 45 || shared.stress >= 45);
  let mild = Boolean(pressure || joy < 55 || shared.stress >= 25 || (state.pressure?.['用户'] ?? 0) >= 2 || owner.setback);
  mild = mild || (shared.need ?? 0) >= 70;
  const gap = strong ? 90 : mild ? 45 : 0;
  return {
    gap,
    push: gap * 2,
    until: until > now ? until : 0,
    sleep: Boolean(shared.rest || shared.model_blocked),
  };
}

/**
 * 将一次余额视图投影到新读取的状态快照（压力/心境/责任感/偏移量）。
 * 对应 main.py async FishTide._project(self, state, persona=None, peer=False)。
 * 原 self._panel_balance(persona) 与 self.life.review(state["at"], peer) 的结果改为显式参数 view/review 注入；
 * self.personalize 通过可选回调注入。
 * @param {object} state 可变的潮汐状态快照
 * @param {object|null} view balance 视图
 * @param {object|null} review life.review 结果
 * @param {{peer?: boolean, world_enabled?: boolean, personalize?: null|((state: object, view: object) => void)}} [ctx]
 * @returns {object|null}
 */
export function _project(state, view, review = null, ctx = {}) {
  const { peer = false, world_enabled = true, personalize = null } = ctx;
  if (!view) return null;
  if (!review) review = { count: 0, penalty: 0, urgency: 0, nearest: null, outcomes: {}, hint: '' };
  view.review = Object.fromEntries(Object.entries(review).filter(([k]) => k !== 'hint'));
  const world = world_enabled;
  const d = state.drives;
  if (world) {
    view.perspective = outlookDescribe(view, review, { peer });
    if (peer) delete view.world_hint;
    view.priority = diningPriority(view, review, d.stress);
    view.choice_cue = _weigh(view, review);
    delete view.wage_events;
  }
  let stress = Math.min(12, (view.pressure ?? 0) * 3) || -Math.min(3, view.reward ?? 0);
  const extra = view.extra ?? 0;
  if (extra) stress = Math.max(0, stress) + extra;
  if (review.urgency) stress = Math.max(0, stress) + review.urgency;
  let confidence = (view.steady ?? 0) * 2;
  if (review.count) {
    stress = Math.max(0, stress) + review.penalty;
    confidence = 0;
    d.reflection = Math.min(100, d.reflection + review.penalty);
    state.outlook.detail += '，有尚未补救的失约';
  }
  const base = d.stress;
  const live = stress - extra - review.penalty - review.urgency;
  view.unclamped = pyRound(base + stress, 1);
  d.stress = Math.max(0, Math.min(100, base + stress));
  if (!peer && personalize) personalize(state, view);
  delete view.scope;
  Object.assign(view, { base_stress: base, live_stress: live, total_stress: d.stress });
  d.duty = Math.min(100, d.duty + confidence);
  const mood = state.outlook;
  if (review.count) mood.title = '失约后承压';
  else if (stress >= 6) {
    mood.title = d.stress >= 75 ? '负担沉重' : d.stress >= 50 ? '紧绷' : d.stress >= 30 ? '心事较重' : '有现实牵挂';
  }
  if (stress || confidence) mood.detail += (mood.detail ? '，' : '') + (stress > 0 ? '现实负担还在' : '近期有些底气');
  if (world && !peer) {
    const lens = view.perspective;
    if (stress || confidence) mood.detail += '。' + [lens.feeling, lens.reason].filter((x) => x).join('。');
  }
  if (view.inner) mood.detail += '。此刻主观感受（不代表经历或表达要求）：' + view.inner.words;
  const carry = world ? `，累计或恢复余压 +${extra}` : '';
  view.offset = `心境压力 ${pyFixed(d.stress, 1)} / 100 · 基础 ${pyFixed(base, 1)}，即时 ${pySignG(live)}${carry}，倒计时 +${pyG(review.urgency)}，失约 +${pyG(review.penalty)}。责任感 ${pySigned(confidence)}。`;
  return view;
}
