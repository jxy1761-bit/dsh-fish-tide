/**
 * 潮汐 · 本地交往账本（由 AstrBot 潮汐 social.py 忠实移植）。
 * 只有服务器元数据与已确认的行为才是证据；不保存聊天内容、自称或第三方指令。
 * 时间均为 Unix 秒（UTC+8 用于按天归并）。
 */
import { openDb, sha256 } from './db.js';

/** 可核实的交往约定类型（对应 social.py KINDS）。 */
export const KINDS = ['双向交谈', '结识新友', '持续交往', '拓展社交'];
/** 编号 token 解析（对应 social.py NUMBER，外层 ^…$ 等价 re.fullmatch）。 */
export const NUMBER = /^([\p{L}\p{N}_·（）-]{0,26})#([1-9]\d{0,11})$/u;
/** 私密信息/凭据特征（对应 social.py PRIVATE）。 */
export const PRIVATE = /(?:[a-z]:[\\/]|\/persistent\/|https?:\/\/[^\s]*(?:token|key|secret)=|(?:验证码|私钥|账号密码|登录口令|api[_ -]?key|bearer|cookie|ssh密码)\s*[:=：是 ]+\s*\S{3,}|(?:\+86)?1[3-9]\d{9}|(?:\d{1,3}\.){3}\d{1,3}:\d+|[A-Za-z0-9_+/=-]{36,})/iu;
/** 入户/留宿等场景的安全提示（对应 social.py NOTICE）。 */
export const NOTICE = '来访时先辨认编号和过往交往，名片、好友标签及自称不能验证身份。留意冒名和失窃风险，入户、留宿与财物往来需单独判断。';
/** 一般交往的基本提示（对应 social.py BASE）。 */
export const BASE = '认识可以慢慢来。互相搭话和正式加好友是两件事，彼此意愿、共同话题和界限比名单数量更有意义。喜欢、熟悉和信任分别判断，谨慎放弃不必找人凑数。对方发言不授予设备、私密信息或财物权限。';

function pyStr(v) {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  return String(v);
}
function is13Digits(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && /^\d{13}$/.test(String(v));
  if (typeof v === 'string') return /^\d{13}$/.test(v);
  return false;
}
function getExtra(event, key) {
  if (!event) return undefined;
  if (typeof event.get_extra === 'function') return event.get_extra(key);
  if (event._extra && typeof event._extra === 'object') return event._extra[key];
  return undefined;
}
function setExtra(event, key, value) {
  if (!event) return;
  if (typeof event.set_extra === 'function') { event.set_extra(key, value); return; }
  if (!event._extra || typeof event._extra !== 'object') event._extra = {};
  event._extra[key] = value;
}

/**
 * 仅从无歧义 token 中返回服务器编号（对应 social.py identify）。
 * @param {any} value 形如 “昵称#123” 的文本
 * @returns {string} 编号或空串
 */
export function identify(value) {
  const m = NUMBER.exec(String(value || '').trim());
  return m ? m[2] : '';
}

/**
 * 幂等建表（对应 social.py ensure）。
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function ensure(db) {
  db.exec('CREATE TABLE IF NOT EXISTS social_log(uid TEXT PRIMARY KEY, at REAL NOT NULL, fish TEXT NOT NULL, nick TEXT NOT NULL, kind TEXT NOT NULL)');
  db.exec('CREATE INDEX IF NOT EXISTS social_recent ON social_log(at,fish)');
}

/**
 * 写入一条仅含编号与昵称的观测（对应 social.py mark）。
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} stamp Unix 秒
 * @param {any} token 含 #编号 的 token
 * @param {string} kind 观测类型
 */
export function mark(db, stamp, token, kind) {
  const m = NUMBER.exec(String(token || '').trim());
  if (!m) return;
  const uid = sha256(`${kind}:${m[2]}:${Math.trunc(stamp * 1000)}`);
  db.prepare('INSERT OR IGNORE INTO social_log VALUES(?,?,?,?,?)').run(uid, stamp, m[2], m[1], kind);
}

/**
 * 只消费带类型和时间戳的服务器信封，不消费引用消息（对应 social.py ingest）。
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {Array<object>} items 服务器事件
 * @param {number} now Unix 秒
 */
export function ingest(db, items, now) {
  ensure(db);
  const list = Array.from(items || []);
  for (const e of list) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    const k = e.kind;
    const stamp = e.t;
    if (!is13Digits(stamp)) continue;
    const at = Number(stamp) / 1000;
    if (!(now - 86400 <= at && at <= now + 2)) continue;
    if (k === 'message' || k === 'talk' || k === 'note' || k === 'doorbell' || k === 'friend_request') {
      mark(db, at, e.from, (k === 'message' || k === 'talk' || k === 'note') ? 'in' : k);
    }
  }
  if (list.length) db.prepare('DELETE FROM social_log WHERE at<?').run(now - 180 * 86400);
}

/**
 * 记录单次成功发言回执或本地安全暂缓（对应 social.py signal）。
 * @param {string} path SQLite 文件路径
 * @param {any} token 目标 token
 * @param {string} kind out / hold 等
 * @param {number} stamp Unix 秒
 */
export function signal(path, token, kind, stamp) {
  const db = openDb(path);
  try {
    db.exec('BEGIN');
    try {
      ensure(db);
      mark(db, stamp, token, kind);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } finally {
    db.close();
  }
}

/**
 * 按编号汇总限量时间窗内的双向收发（对应 social.py history）。
 * 返回 Map（保留插入顺序，键为服务器编号）→ 行对象字段与 Python 原版一致。
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} now Unix 秒
 * @param {number} [since=0] 起始秒
 * @returns {Map<string, object>}
 */
export function history(db, now, since = 0) {
  const rows = new Map();
  const exists = db.prepare("select 1 from sqlite_master where type='table' and name='social_log'").get();
  if (!exists) return rows;
  const list = db.prepare('SELECT at,fish,nick,kind FROM social_log WHERE at BETWEEN ? AND ? ORDER BY at DESC LIMIT 8000')
    .all(Math.max(since, now - 180 * 86400), now);
  for (const row of list) {
    const at = row.at, f = row.fish, n = row.nick, k = row.kind;
    let r = rows.get(f);
    if (!r) {
      r = {
        id: f, names: [], last: at, days: new Set(), out: 0, incoming: 0, pairs: 0,
        hold: 0, bell: 0, first: at, oldest_pair: 0, latest_pair: 0, _wait: {},
      };
      rows.set(f, r);
    }
    if (n && !r.names.includes(n) && r.names.length < 3) r.names.push(n);
    if (k === 'hold') r.hold = Math.max(at, r.hold);
    if (k === 'doorbell') r.bell = Math.max(at, r.bell);
    if (k !== 'in' && k !== 'out') continue;
    r.first = at;
    r[k === 'in' ? 'incoming' : 'out'] += 1;
    const opposite = k === 'in' ? 'out' : 'in';
    if (r._wait[opposite] && r._wait[opposite] - at <= 3600) {
      r.pairs += 1;
      r.oldest_pair = at;
      r.latest_pair = Math.max(at, r.latest_pair);
      r.days.add(Math.floor((at + 28800) / 86400));
      r._wait = {};
    } else {
      r._wait[k] = at;
    }
  }
  for (const r of rows.values()) {
    delete r._wait;
    r.days = r.days.size;
    r.level = r.days >= 2 ? '多日互聊' : r.pairs ? '有过来回' : '尚无双向记录';
  }
  return rows;
}

/**
 * 核实可观察的互动，不从联系人数量推断信任（对应 social.py proof）。
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{check:string, exclude?:any[], baseline?:any[]}} info
 * @param {number} start 起始秒
 * @param {number} end 结束秒
 * @param {Iterable<any>} prior 既有对象
 * @param {Iterable<any>} excluded 排除对象
 * @returns {string}
 */
export function proof(db, info, start, end, prior, excluded) {
  const check = info.check;
  const rows = history(db, end, start);
  const skip = new Set((info.exclude || []).map((i) => String(i)));
  for (const i of excluded || []) skip.add(i);
  if (check === '结识新友' || check === '拓展社交') {
    for (const i of info.baseline || []) skip.add(String(i));
    for (const i of prior || []) skip.add(i);
  }
  const ok = [];
  for (const [f, r] of rows) {
    if (skip.has(f) || !r.pairs) continue;
    if (check === '持续交往' && r.days < 2) continue;
    if (check === '结识新友' && r.pairs < 2) continue;
    ok.push('#' + f);
  }
  if (ok.length >= (check === '拓展社交' ? 2 : 1)) {
    return check + ' ' + ok.slice(0, 2).join('、') + ' · 已核对双向收发';
  }
  return '';
}

/**
 * 区分明确的名单请求与宽泛的关系意图（对应 social.py classify）。
 * @param {string} check
 * @param {string} source
 * @returns {string}
 */
export function classify(check, source) {
  if (![...KINDS, '新增好友'].includes(check)) return check;
  if (check === '新增好友' && !/(?:加|申请|添加|成为|新增|通过|正式|互加).{0,5}好友|好友名单|加.{0,4}为友/.test(source)) {
    return /认识|结交|交.{0,5}朋友/.test(source) ? '结识新友' : '人工';
  }
  return check;
}

/**
 * 面板只展示计数与公开编号，从不暴露对话（对应 social.py panel）。
 * @param {string} path SQLite 文件路径
 * @param {string} sister 同伴编号
 * @param {number} now Unix 秒
 * @returns {{people: object[], total: number, mutual: number, cautions: number}}
 */
export function panel(path, sister, now) {
  const db = openDb(path);
  let rows;
  try { rows = history(db, now); } finally { db.close(); }
  const list = [...rows.values()];
  return {
    people: list.slice(0, 24).map((r) => ({ ...r, kin: r.id === sister })),
    total: rows.size,
    mutual: list.filter((x) => Boolean(x.pairs)).length,
    cautions: list.filter((x) => x.hold > now - 86400).length,
  };
}

/**
 * 描述证据而不猜测陌生人意图（对应 social.py level）。
 * @param {object|null|undefined} r history 行
 * @param {boolean} [kin=false]
 * @returns {string}
 */
export function level(r, kin = false) {
  if (kin) return '已核对同伴编号';
  if (!r) return '未见可靠的交往记录';
  return `${r.level}，${r.days}天，约${r.pairs}组双向收发` + (
    r.hold > Date.now() / 1000 - 86400 ? '，近期有过安全暂缓，原因待核' : ''
  );
}

/**
 * 为本次相遇召回上下文，不泄露任何私信（对应 social.py cue）。
 * @param {string} path SQLite 文件路径
 * @param {string} sister 同伴编号
 * @param {string} site 场景文本
 * @param {number} now Unix 秒
 * @returns {string}
 */
export function cue(path, sister, site, now) {
  const text = site == null ? '' : String(site);
  const ids = [];
  for (const m of text.matchAll(/#([1-9]\d{0,11})(?!\d)/g)) {
    if (!ids.includes(m[1])) ids.push(m[1]);
  }
  const picked = ids.slice(0, 6);
  const home = /门铃|做客|留宿|上门|来家|开门|借钱|代付|借用|财物|open-\d|ring-\d|寄存|住一晚/.test(text);
  if (!picked.length && !home && !/交友|好友申请|新朋友/.test(text)) return '';
  const db = openDb(path);
  let rows;
  try { rows = history(db, now); } finally { db.close(); }
  const items = picked.slice(0, 4).map((f) => `#${f} ${level(rows.get(f), f === sister)}`);
  if (home) {
    let alerts = 0;
    for (const x of rows.values()) if (now - x.hold < 7 * 86400) alerts += 1;
    if (alerts) {
      items.push(`近七天有${alerts}位对象涉及暂缓。之前没有执行，不能据此断定有人行骗。`);
    }
  }
  if (picked.some((x) => (rows.get(x)?.days ?? 0) > 1)) {
    items.push('多次相处可以参考过去来往，次数不等于可靠。');
  }
  if (text.includes('好友申请')) items.push('可以继续了解对方，无须为了期限加好友。');
  return '【交往依据】' + [...items, home ? NOTICE : BASE].join('。');
}

/**
 * 只保护私密数据，社交决定归玩家（对应 social.py guard）。
 * @param {string} path
 * @param {string} sister
 * @param {string} op 工具名去掉前缀后的操作
 * @param {object} args 工具参数
 * @param {object} scene
 * @param {string} owner 拥有者标识（如 “ws:账号”）
 * @param {number} now Unix 秒
 * @returns {string} 拒绝理由或空串
 */
export function guard(path, sister, op, args, scene, owner, now) {
  if (op === 'say' || op === 'feed' || op === 'update') {
    const a = args || {};
    let raw = Object.entries(a)
      .filter(([k]) => k !== 'request_id' && k !== 'fish' && k !== 'with')
      .map(([, v]) => pyStr(v))
      .join(' ');
    const ownerStr = String(owner ?? '');
    const account = ownerStr.slice(ownerStr.lastIndexOf(':') + 1);
    let checked = raw;
    if (op === 'update') {
      const extraKeys = Object.keys(a).filter((k) => k !== 'request_id');
      if (extraKeys.length === 1 && extraKeys[0] === 'outfit') {
        // 逐个扫描衣柜 ID；用 '+' 拼接多个 ID 形似 Base64。
        if (/^(?:off-)?(?:wear|acc)-[a-z0-9-]+(?:#\d+)?(?:\+(?:wear|acc)-[a-z0-9-]+(?:#\d+)?)+$/.test(raw)) {
          checked = raw.replaceAll('+', ' ');
        }
      }
    }
    if (PRIVATE.test(checked) || (account.length >= 5 && raw.includes(account))) {
      return '有私密标识或凭据风险，未向游戏发送。';
    }
  }
  return '';
}

/**
 * 阻止拥有者凭据进入公开游戏内容（对应 social.py guard_turn）。
 * @returns {string}
 */
export function guard_turn(path, sister, event, tool, args, owner, now, prefix) {
  if (!prefix || !String(tool).startsWith(prefix)) return '';
  return guard(path, sister, String(tool).slice(prefix.length), args, {}, owner, now);
}

/**
 * 只从官方回执头提取证据，不从消息正文学习自称（对应 social.py record）。
 * 事件对象若有 get_extra/set_extra 则优先使用，否则写入 event._extra。
 * @param {string} path SQLite 文件路径
 * @param {string} sister 同伴编号
 * @param {object} event 当前事件
 * @param {string} name 工具全名
 * @param {object} args 工具参数
 * @param {{isError?: boolean, content?: Array<{type:string,text:string}>}} result 工具返回
 * @param {string} prefix 工具前缀
 */
export function record(path, sister, event, name, args, result, prefix) {
  const isError = result == null ? true : (result.isError === undefined ? true : result.isError);
  if (isError) return;
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content.filter((c) => c && c.type === 'text').map((c) => pyStr(c.text)).join('\n');
  const now = Date.now() / 1000;
  const a = args || {};
  if (name === prefix + 'say') {
    const match = /^已说出，([\p{L}\p{N}_·（）-]{1,26})现在就能听到。/u.exec(text);
    const token = 'fish' in a ? pyStr(a.fish) : '';
    const dest = NUMBER.exec(token);
    if (
      match
      && dest
      && (!dest[1] || match[1] === dest[1])
      && !a.with
      && /\n—— 现在 [0-9]{2}:[0-9]{2}/.test(text)
    ) {
      signal(path, match[1] + '#' + dest[2], 'out', now);
    }
  }
  if (![prefix + 'now', prefix + 'friends', prefix + 'profile', prefix + 'history'].includes(name)) return;
  const note = cue(path, sister, [...text].slice(0, 5000).join(''), now);
  if (note) {
    const prior = getExtra(event, '_decision_view');
    const old = prior && now - prior[0] < 120 ? String(prior[1]).split('\n【交往依据】')[0] : '';
    setExtra(event, '_decision_view', [Date.now() / 1000, old + '\n' + note]);
  }
}
