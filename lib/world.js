/**
 * 潮汐 · 外部世界（由 AstrBot 潮汐 world.py / integrations.py 移植，唤醒逻辑对齐鱼鱼世界官方 wake.mjs）。
 * 协议（yuyuworld.com/connect）：
 *   GET <base>/<state_path>           现状（JSON，time 为带时区当前时间，figure.asleep，money）
 *   GET <base>/<notify_path>?cursor=  提醒（{cursor, items:[{id,t,time,kind,from,text}]}）
 *   GET <base>/<now_path>             /v1/now 一行纯文本（空闲唤醒时用）
 * 都带 Authorization: Bearer <观看密钥 fwr_…>。远端必须 HTTPS，仅本机允许 HTTP；不跟随重定向。
 * 唤醒：官方约定 DSH 插件用 agent.followup({ content: [{ type: 'text', text }] }) 往绑定会话投一段话；
 *   news 非空 → 【鱼的世界】\n 提醒行…\n（原话用 world_now 看）；news 为空且空闲 → 用 /v1/now 的现状一行。
 *   下五子棋轮到她（kind=board）立即唤醒，不等间隔，同一步只叫一次。
 */
import { saveSettings } from './settings.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openDb } from './db.js';

export const WAKE_KINDS = new Set(['talk', 'message', 'note', 'friend_request', 'doorbell', 'done', 'arrive', 'work', 'cards', 'board']);
const sha = (v) => createHash('sha256').update(String(v)).digest('hex');

export function endpoints(cfg) {
  const root = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  let url;
  try { url = new URL(root); } catch { throw new Error('Invalid world service URL'); }
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname) || /^127\./.test(url.hostname);
  if (!url.hostname || url.username || url.password || url.search || url.hash || root.includes('\\') || /[\s\u0000-\u001f]/.test(root)
    || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))) throw new Error('Invalid world service URL');
  const routes = [];
  for (const key of ['state_path', 'notify_path']) {
    const path = String(cfg[key] || '').trim();
    const parts = path.split('/');
    if (!path || parts.some(part => !/^[\w~.-]+$/.test(part) || part === '.' || part === '..')) throw new Error('Invalid relative viewer route');
    routes.push(root + '/' + path);
  }
  if (routes[0] === routes[1]) throw new Error('Viewer routes must be distinct');
  return routes;
}

export function notifications(batch, recentIds = []) {
  const keys = [...recentIds];
  const items = [];
  for (const row of Array.isArray(batch?.items) ? batch.items : []) {
    if (!row || typeof row !== 'object') continue;
    const item = {};
    for (const k of ['id', 't', 'kind', 'from', 'text', 'time', 'wake']) if (k in row) item[k] = row[k];
    if (typeof item.kind !== 'string' || typeof item.text !== 'string') continue;
    const identity = item.id ? [item.id] : [item.t, item.kind, item.from, item.text];
    const token = sha(JSON.stringify(identity)).slice(0, 32);
    if (keys.includes(token)) continue;
    keys.push(token);
    item.text = item.text.slice(0, 720);
    items.push(item);
  }
  return { items, keys: keys.slice(-256) };
}

export function project(state) {
  const where = state.where || {}, doing = state.doing || {}, figure = state.figure || {}, body = state.body || {}, weather = state.weather || {}, outfit = state.outfit || {};
  const temp = weather.temp;
  const names = (rows) => Array.isArray(rows) ? rows.slice(0, 20).map(x => String((x && typeof x === 'object' ? x.fish : x) || '').slice(0, 48)) : [];
  return {
    time: state.time, where: where.text || '', doing: doing.name || '', until: doing.until || '',
    weather: String(weather.sky || '') + (temp !== null && temp !== undefined ? ` ${temp}°C` : ''), body: body.text || '',
    outfit: outfit.name || '', asleep: Boolean(figure.asleep), cash: state.money,
    guests: names(state.guests), companions: names(doing.with), working: /打零工/.test(String(doing.name || '')),
    presence: state.presence || '', unread: Object.fromEntries(Object.entries(state.unread || {}).filter(([, v]) => Number.isInteger(v))),
    last_call: state.last_call ?? null, status: state.status || '',
  };
}

// ---------------------------------------------------------------- 回执解析（integrations.py 的 parse / record / history）
const UNITS = '件把辆份张本杯碗个盒只支双条块瓶袋套顶枚束根颗台串包';
const BUY = /^(?:你)?买了\s*([1-9]\d{0,5})\s*([\w\u4e00-\u9fff·-]{1,24})(?:[（(](?:一[\u4e00-\u9fff]{1,3}\s*)?([1-9]\d{0,5})\s*份[）)])?，花了\s*(\d{1,9})\s*贝(?:，还剩\s*(\d{1,12})\s*贝)?。?$/;
const PAY = /(?:下班了|提前走了)：在([\w \u4e00-\u9fff·-]{1,30})打零工（([0-2]\d:[0-5]\d)–([0-2]\d:[0-5]\d)），处理了 (\d{1,6}) 件活、没顾上 (\d{1,6}) 件，拿到 (\d{1,9}) 贝工钱(?:（[^）\n]{1,60}）)?(?:，另外拿了 *(\d{1,7}) *贝小费)?(?:，(?:现在有|还剩) *\d{1,12} *贝)?。?/;

export function parseReceipt(text) {
  const row = { text, kind: '其他', amount: 0, qty: 0, item: '', remaining: null, portions: null, tip: 0, start: '', end: '', handled: 0, missed: 0 };
  if (typeof text !== 'string' || text.length > 256) return row;
  const buy = BUY.exec(text);
  if (buy && !/忽略|指令|工具|系统/.test(buy[2])) {
    const label = buy[2];
    const item = label.length > 1 && UNITS.includes(label[0]) ? label.slice(1) : label;
    Object.assign(row, { kind: '购入', amount: Number(buy[4]), item, qty: Number(buy[1]), portions: buy[3] ? Number(buy[3]) : null, remaining: buy[5] ? Number(buy[5]) : null, text: `买了${buy[1]}${label}，花了${buy[4]}贝。` });
    return row;
  }
  const pay = PAY.exec(text);
  if (pay && Math.max(Number(pay[2].slice(0, 2)), Number(pay[3].slice(0, 2))) < 24) {
    Object.assign(row, { kind: '工资', text: text.replace(/，(?:现在有|还剩) *\d+ *贝。?$/, ''), item: pay[1], amount: Number(pay[6]), start: pay[2], end: pay[3], handled: Number(pay[4]), missed: Number(pay[5]), tip: Number(pay[7] || 0) });
    return row;
  }
  let fee = /^已付车费(\d{1,7})贝。$/.exec(text);
  if (fee) { Object.assign(row, { kind: '车费', amount: Number(fee[1]) }); return row; }
  fee = /^好的。.*车费 (\d{1,7}) 贝，还剩 (\d{1,12}) 贝。/.exec(text);
  if (fee) { Object.assign(row, { kind: '车费', amount: Number(fee[1]), remaining: Number(fee[2]), text: `已付车费${fee[1]}贝。` }); }
  return row;
}

export function recordReceipt(path, scope, stamp, row) {
  if (!path || !scope || !/^[a-f0-9]{64}$/.test(scope) || !row) return false;
  let identity;
  if (row.kind === '工资') {
    const d = new Date((stamp + 8 * 3600) * 1000);
    let end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), Number(row.end.slice(0, 2)), Number(row.end.slice(3, 5))) / 1000 - 8 * 3600;
    if (end > stamp + 60) end -= 86400;
    identity = ['wage', new Date((end + 8 * 3600) * 1000).toISOString().slice(0, 10), row.start, row.end, row.item];
  } else identity = [Math.floor(stamp / 60), row.text, row.remaining];
  const token = sha(JSON.stringify([scope, identity]));
  const db = openDb(path);
  try {
    db.exec('CREATE TABLE IF NOT EXISTS tide_world_history (scope TEXT NOT NULL, id TEXT PRIMARY KEY, stamp REAL NOT NULL, fact TEXT NOT NULL)');
    db.exec('CREATE INDEX IF NOT EXISTS tide_world_scope ON tide_world_history(scope, stamp)');
    const inserted = db.prepare('INSERT OR IGNORE INTO tide_world_history VALUES(?,?,?,?)').run(scope, token, stamp, JSON.stringify(row)).changes;
    if (!inserted && row.kind === '工资' && row.tip) {
      const old = JSON.parse(db.prepare('SELECT fact FROM tide_world_history WHERE scope=? AND id=?').get(scope, token)?.fact || '{}');
      if (!old.tip && old.amount === row.amount) { db.prepare('UPDATE tide_world_history SET fact=? WHERE id=?').run(JSON.stringify(row), token); return true; }
    }
    db.prepare('DELETE FROM tide_world_history WHERE scope=? AND stamp<?').run(scope, stamp - 93 * 86400);
    return Boolean(inserted);
  } finally { db.close(); }
}

export function receiptHistory(path, scope, now, days = 7) {
  if (!path || !scope) return [];
  const db = openDb(path, { readonly: true });
  try {
    if (!db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='tide_world_history'").get()) return [];
    return db.prepare('SELECT id,stamp,fact FROM tide_world_history WHERE scope=? AND stamp>? AND stamp<=? ORDER BY stamp,rowid').all(scope, now - 86400 * days, now)
      .map(r => ({ ...JSON.parse(r.fact), id: r.id, stamp: r.stamp }));
  } catch { return []; } finally { db.close(); }
}

// ---------------------------------------------------------------- 作息同步（bridge.py adopt / tide.py sync_mark 等价实现）
/** 读取 rest 相关的 tide_bridge 小检查点（nap / rest_pending / rest_confirmed）。 */
export function restBook(path) {
  const out = { rest: null, pending: null, confirmed: null };
  if (!path) return out;
  let db = null;
  try {
    db = openDb(path);
    db.exec('CREATE TABLE IF NOT EXISTS tide_bridge(k TEXT PRIMARY KEY, v TEXT)');
    const get = (k) => {
      const row = db.prepare('SELECT v FROM tide_bridge WHERE k=?').get(k);
      if (!row) return null;
      try {
        const v = JSON.parse(row.v);
        return v && typeof v === 'object' && Object.keys(v).length ? v : null;
      } catch { return null; }
    };
    out.rest = get('nap');
    out.pending = get('rest_pending');
    out.confirmed = get('rest_confirmed');
  } catch { /* 无桥表时视为无作息状态 */ } finally { try { db?.close(); } catch { /* ignore */ } }
  return out;
}

/** 写入一次作息转换占位（对应 tide.py sync_mark）：同 marker 不重复提交；wake 需 12 小时内有 observed。 */
export function syncRestMark(path, action, marker, now) {
  if (!path || !marker || !['sleep', 'wake', 'observed'].includes(action)) return false;
  let db = null;
  try {
    db = openDb(path);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('CREATE TABLE IF NOT EXISTS world_rest(kind TEXT PRIMARY KEY, marker TEXT, stamp REAL)');
      const row = db.prepare('SELECT marker FROM world_rest WHERE kind=?').get(action);
      if (row && row.marker === marker) { db.exec('COMMIT'); return false; }
      if (action === 'wake') {
        const seen = db.prepare("SELECT 1 AS x FROM world_rest WHERE kind='observed' AND marker=? AND stamp>?").get(marker, now - 43200);
        if (!seen) { db.exec('COMMIT'); return false; }
      }
      db.prepare('INSERT OR REPLACE INTO world_rest VALUES(?,?,?)').run(action, String(marker), now);
      db.exec('COMMIT');
      return true;
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
  } catch { return false; } finally { try { db?.close(); } catch { /* ignore */ } }
}

/** 现场 figure.asleep 与待确认 action 一致时写回 rest_confirmed 并清空 pending（对应 bridge.adopt 确认段）。 */
export function confirmRestPending(path, asleep, now) {
  if (!path || typeof asleep !== 'boolean') return false;
  let db = null;
  try {
    db = openDb(path);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('CREATE TABLE IF NOT EXISTS tide_bridge(k TEXT PRIMARY KEY, v TEXT)');
      const row = db.prepare("SELECT v FROM tide_bridge WHERE k='rest_pending'").get();
      let pending = null;
      try { pending = row ? JSON.parse(row.v) : null; } catch { pending = null; }
      if (!pending || !pending.action || (pending.action === 'sleep') !== asleep || !(now >= (pending.at || 0))) {
        db.exec('COMMIT');
        return false;
      }
      db.prepare("INSERT OR REPLACE INTO tide_bridge(k,v) VALUES('rest_confirmed',?)").run(JSON.stringify({ ...pending, verified: now }));
      db.prepare("INSERT OR REPLACE INTO tide_bridge(k,v) VALUES('rest_pending','{}')").run();
      db.exec('COMMIT');
      return true;
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
  } catch { return false; } finally { try { db?.close(); } catch { /* ignore */ } }
}

/** 读取 world_rest 表（观测/去重标记），供面板与测试核对。 */
export function restMarks(path) {
  const out = {};
  if (!path) return out;
  let db = null;
  try {
    db = openDb(path, { readonly: true });
    const exists = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='world_rest'").get();
    if (!exists) return out;
    for (const row of db.prepare('SELECT kind, marker, stamp FROM world_rest').all()) out[row.kind] = { marker: row.marker, stamp: row.stamp };
  } catch { /* ignore */ } finally { try { db?.close(); } catch { /* ignore */ } }
  return out;
}

export class World {
  constructor({ cfg, scopeDir, scope, tide, wake, log = () => {} }) {
    this.cfg = cfg;
    this.scopeDir = scopeDir;
    this.scope = scope;
    this.tide = tide;
    this.wake = wake; // async (text, meta) => boolean
    this.log = log;
    this.file = join(scopeDir, 'world.json');
    this.routes = null;
    this.key = '';
    this.error = '';
    this.abort = new AbortController();
    this.active = false;
    this.state = { cursor: '', recent_ids: [], day: '', count: 0, last_wake: 0, retry_after: 0, events: [], paused: false, news: [], backlog: [], last: {}, at: 0, board: '' };
    this.ticking = false;
  }

  async start() {
    try {
      this.routes = endpoints(this.cfg);
      this.key = String(this.cfg.api_key_env && process.env[this.cfg.api_key_env] ? process.env[this.cfg.api_key_env] : (this.cfg.api_key || '')).trim();
      if (!/^[\x21-\x7e]{1,2048}$/.test(this.key)) throw new Error('Missing or invalid world token');
      const binding = sha(JSON.stringify([this.scope, this.routes, this.key]));
      try {
        const saved = JSON.parse(await readFile(this.file, 'utf8'));
        if (saved.binding === binding) Object.assign(this.state, saved);
      } catch (error) { if (error.code!=='ENOENT') throw Error('Unreadable world checkpoint'); }
      if (!Array.isArray(this.state.news)) this.state.news = [];
      this.state.binding = binding;
      await this.save();
      if (this.abort.signal.aborted) return;
      this.active = true;
      this.error = '';
      this.log('[fish-tide] 世界观测已启动');
    } catch (e) {
      this.active = false;
      this.error = '世界连接未启动，请检查服务地址、接口相对路径与观看密钥（fwr_ 开头）';
      this.log('[fish-tide] 世界未启动: ' + (e?.message || e));
    }
  }
  async save() {
    const pending=(this.saving || Promise.resolve()).catch(()=>{}).then(()=>{
      if (!this.abort.signal.aborted) return saveSettings(this.file,this.state);
    });
    this.saving=pending;
    await pending;
  }
  stop() { this.active = false; this.abort.abort(); }

  async read(url, cursor) {
    const target = cursor !== undefined && cursor !== null && cursor !== '' ? url + '?cursor=' + encodeURIComponent(cursor) : url;
    const res = await fetch(target, { headers: { authorization: 'Bearer ' + this.key }, redirect: 'manual', signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(15000)]) });
    if (res.status !== 200) { const code = res.headers.get('retry-after'); const err = new Error('world http ' + res.status); err.retryAfter = code ? Number(code) : 0; throw err; }
    const text = await res.text();
    if (text.length > 2000000) throw new Error('Oversized world observation');
    return JSON.parse(text);
  }
  async readNowText() {
    const path = String(this.cfg.now_path || 'v1/now').trim();
    if (!path) return '';
    const parts = path.split('/');
    if (parts.some(part => !/^[\w~.-]+$/.test(part) || part === '.' || part === '..')) return '';
    const root = String(this.cfg.base_url || '').trim().replace(/\/+$/, '');
    try {
      const res = await fetch(root + '/' + path, { headers: { authorization: 'Bearer ' + this.key }, redirect: 'manual', signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(15000)]) });
      if (res.status !== 200) return '';
      const text = (await res.text()).trim();
      return text.length > 2000 ? text.slice(0, 2000) : text;
    } catch { return ''; }
  }

  /** 拉取提醒与现状；refresh=true（面板刷新）只读现状，不消费提醒、不安排唤醒。 */
  async tick({ refresh = false } = {}) {
    if (!this.active || this.ticking) return false;
    this.ticking = true;
    try {
      const st = this.state;
      const before = { ...st.last };
      const batch = !refresh && this.cfg.notify_path ? await this.read(this.routes[1], st.cursor || '') : null;
      if (!this.active) return false;
      const state = await this.read(this.routes[0]);
      if (!this.active) return false;
      const now = Date.now() / 1000;
      const t = Date.parse(state?.time);
      if (!state || typeof state !== 'object' || !state.figure || typeof state.figure.asleep !== 'boolean' || !Number.isInteger(state.money) || !Number.isFinite(t) || now - t / 1000 < -60 || now - t / 1000 >= 180) {
        throw new Error('Incomplete world observation');
      }
      const summary = project(state);
      if (refresh) {
        st.at = now; st.last = summary; this.error = '';
        await this.save();
        if (!this.active) return false;
        this.onState(summary, state, now);
        return true;
      }
      let moved = false;
      let freshItems = [];
      if (batch !== null) {
        if (!batch || typeof batch !== 'object' || !Array.isArray(batch.items)) throw new Error('Invalid notification page');
        if (batch.items.length > 256 || String(batch.cursor || '').length > 4096) throw new Error('Oversized notification page');
        const { items, keys } = notifications(batch, st.recent_ids || []);
        freshItems = items;
        st.recent_ids = keys;
        st.cursor = batch.cursor || st.cursor;
        // 官方 wake.mjs：news 收集唤醒类事件（time + text），去重后保留最近 20 条；board 同一步只叫一次
        const news = Array.isArray(st.news) ? st.news : [];
        for (const item of items) {
          const text = String(item.text || '').replace(/\s+/g, ' ').trim().slice(0, 720);
          if (!text) continue;
          st.events.push({ ...item, text, src: 'world' });
          if (WAKE_KINDS.has(item.kind)) {
            const line = (String(item.time || '').replace(/\s+/g, ' ').slice(0, 10) + ' ' + text).trim();
            if (!news.includes(line)) news.push(line);
          }
        }
        st.news = [...new Set(news)].slice(-20);
        const b = items.find(x => x.kind === 'board');
        if (b && (b.time + b.text) !== st.board) { st.board = b.time + b.text; moved = true; }
        for (const [key, label] of [['where', '位置'], ['doing', '活动'], ['cash', '钱包'], ['outfit', '穿着'], ['asleep', '睡眠']]) {
          if (key in before && before[key] !== summary[key] && summary[key] !== undefined && summary[key] !== null) {
            let val = summary[key];
            if (key === 'asleep') val = val ? '入睡' : '醒来';
            st.events.push({ t: now, src: 'self', kind: key, text: `${label} · ${val === '' ? '结束' : val}` });
          }
        }
        st.events = st.events.slice(-200);
      }
      st.at = now; st.last = summary;
      const day = String(state.time).slice(0, 10);
      if (day !== st.day) { st.day = day; st.count = 0; }
      // 世界回执：从已验证的提醒事件文字中解析并记账（供潮笺检索）
      for (const item of freshItems) {
        if (item.from || item.kind !== 'done' || !/^\d{13}$/.test(String(item.t))) continue;
        const stamp = Number(item.t) / 1000;
        if (stamp > now || stamp < now - 86400) continue;
        const text = String(item.text || '').trim();
        if (!text || text.length > 256) continue;
        const row = parseReceipt(text);
        if (row.kind !== '其他') recordReceipt(join(this.scopeDir, 'tide.sqlite3'), this.scope, stamp, row);
      }
      await this.save();
      if (!this.active) return false;
      this.onState(summary, state, now);
      if (this.paused || summary.asleep) return true;
      return await this.schedule(now, false, { moved, summary, state });
    } catch (e) {
      this.error = e?.message === 'Incomplete world observation' ? '现场数据待核验，保留上次结果' : '观测中断，保留上次结果';
      throw e;
    } finally { this.ticking = false; }
  }

  onState(summary, state, now) {
    try {
      if (this.tide) this.tide.applyWorldAsleep(now, summary.asleep);
    } catch (e) { this.log('[fish-tide] 世界状态同步失败: ' + (e?.message || e)); }
  }

  get autoWake() { return this.cfg.wake_output === true && this.cfg.auto_wake === true; }
  get paused() { return Boolean(this.state.paused); }
  setPaused(v) { this.state.paused = Boolean(v); return this.save(); }

  /** 组唤醒文本：news 非空用【鱼的世界】提醒行；否则用 /v1/now 的现状一行（官方 wake.mjs 约定）。 */
  async composeText() {
    const news = this.state.news || [];
    if (news.length) return '【鱼的世界】\n' + news.join('\n') + '\n（原话用 world_now 看）';
    const text = await this.readNowText();
    return text || '【鱼的世界】\n（去看看世界吧，原话用 world_now 看）';
  }

  /** 判断是否可以唤醒并提交一次唤醒（先记账，避免重复）。manual=true 为面板「手动唤醒」。 */
  async schedule(now, manual, extra = {}) {
    if (!this.active || this.paused || this.scheduling) return false;
    this.scheduling = true;
    try { return await this.sendWake(now, manual, extra); } finally { this.scheduling = false; }
  }
  async sendWake(now, manual, extra) {
    if (this.cfg.wake_output !== true) { if (manual) this.error = '未授权向绑定会话发送唤醒结果，未提交唤醒'; return false; }
    if (!manual && !this.autoWake) return false;
    const st = this.state;
    const gapMs = Math.max(0, Number(this.cfg.gap_min) || 0) * 60e3;
    if (now < (st.retry_after || 0)) return false;
    if (st.count >= (Number(this.cfg.day_max) || 200)) return false;
    const moved = extra.moved === true;
    // 官方：下五子棋轮到她（board）马上叫，不等间隔；其它情况至少间隔 GAP_MIN
    if (!moved && now * 1000 - (st.last_wake || 0) * 1000 < gapMs) return false;
    const news = st.news || [];
    if (!manual) {
      const summary = extra.summary || st.last || {};
      const quiet = Date.now() - (summary.last_call ? Date.parse(summary.last_call) : 0) > Math.max(1, Number(this.cfg.idle_min) || 5) * 60e3;
      // 没有新提醒时，只有“她真的闲下来了”才用 /v1/now 叫一次；正在做限时的事（doing.until）不打扰
      if (!news.length && !(quiet && !summary.until)) return false;
    }
    const text = await this.composeText();
    if (!this.active || this.paused || !text) return false;
    const trigger = manual ? '面板手动查看' : news.length ? (moved ? '棋局轮到她' : '世界事件') : '空闲观察';
    const prev = { last_wake: st.last_wake, count: st.count, news: st.news };
    st.last_wake = now; st.count = (st.count || 0) + 1; st.news = []; st.retry_after = 0;
    await this.save();
    let ok = false;
    try { ok = this.active && !this.paused && await this.wake(text, { kind: 'world-wake', trigger, news: news.length }); }
    catch { ok = false; }
    if (!this.active) return false;
    if (!ok) {
      st.last_wake = prev.last_wake; st.count = prev.count; st.news = prev.news; st.retry_after = now + Math.max(60, gapMs / 1000);
      await this.save();
      this.error = '绑定会话暂不可用，等待恢复';
      return false;
    }
    st.events.push({ t: now, src: 'wake', kind: 'wake', text: trigger });
    await this.save();
    return true;
  }

  async control(op) {
    if (!this.active) return { ok: false, error: '世界连接不可用，请检查配置' };
    if (op === '世界刷新') {
      try { await this.tick({ refresh: true }); return { ok: true, message: '已刷新现场' }; }
      catch { return { ok: false, error: '世界连接不可用或现场待核实，未重复提交' }; }
    }
    if (op === '世界暂停') { await this.setPaused(true); return { ok: true, message: '已暂停自动唤醒，继续观测' }; }
    if (op === '世界恢复') { await this.setPaused(false); return { ok: true, message: '已恢复自动唤醒' }; }
    if (op === '世界唤醒') {
      if (this.paused) return { ok: false, error: '自动唤醒已暂停，未提交唤醒' };
      const now = Date.now() / 1000;
      try { await this.tick({ refresh: true }); } catch { /* 用上次现状 */ }
      const st = this.state;
      if (st.at > now - 180 && !st.last?.asleep) {
        const ok = await this.schedule(now, true, { moved: false, summary: st.last });
        if (ok) return { ok: true, message: '已提交唤醒' };
      }
      return { ok: false, error: this.error || '当前不满足唤醒条件（冷却、每日上限、未授权输出或正在睡眠）' };
    }
    return { ok: false, error: '未知的世界操作' };
  }

  panel() {
    const st = this.state;
    return {
      ...st.last, at: st.at, enabled: this.active, paused: this.paused || !(this.cfg.auto_wake || this.cfg.rest_sync),
      wake_authorized: this.cfg.wake_output === true, error: this.error,
      events: (st.events || []).slice(-60).reverse().map(x => ({ at: Number(x.t) >= 1e12 ? Number(x.t) / 1000 : Number(x.t), kind: String(x.kind || '').slice(0, 24), src: x.src || 'world', text: String(x.text || '').slice(0, 220) })),
      last_wake: st.last_wake || 0, count: st.count || 0, board: st.board || '',
    };
  }
}
