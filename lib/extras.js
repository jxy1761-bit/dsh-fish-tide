import {saveSettings as saveJson} from './settings.js';
/**
 * 潮汐 · 收尾模块：
 *   Budget（模拟预算/收支摘要，由 budget.py 简化移植）
 *   Plans（计划架，由 agreements.plans / main._intentions 简化移植）
 *   Reading（只读社区适配器，由 reading.py 简化移植）
 *   buildLegacyView（供原版 AstrBot 潮汐面板 iframe 使用的快照适配）
 *   peerFetch / notes helpers（跨实例配对：面板、日记、共同留言、远程修改）
 */
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { openDb } from './db.js';
import { today8, parseDate8, nextOccurrence } from './dates.js';
import { format8 } from './agreements.js';

const sha = async (s) => (await import('node:crypto')).createHash('sha256').update(String(s)).digest('hex');

// ---------------------------------------------------------------- 模拟预算
export class Budget {
  constructor(path) {
    this.db = openDb(path);
    this.db.exec('CREATE TABLE IF NOT EXISTS budget(k TEXT PRIMARY KEY, v REAL, at REAL)');
  }
  close() { try { this.db.close(); } catch { /* ignore */ } }
  get(k, fallback) { const r = this.db.prepare('SELECT v FROM budget WHERE k=?').get(k); return r ? r.v : fallback; }
  set(k, v, now) { this.db.prepare('INSERT OR REPLACE INTO budget VALUES(?,?,?)').run(k, Number(v), now); }
  change(data, now) {
    let changed = false;
    if (data.op === '预算' || data.op === 'budget') {
      if (data.floor !== undefined && Number.isFinite(Number(data.floor))) { this.set('floor', Math.max(0, Math.min(100000, Math.round(Number(data.floor)))), now); changed = true; }
      if (data.daily_wage !== undefined && Number.isFinite(Number(data.daily_wage))) { this.set('daily_wage', Math.max(0, Math.min(100000, Math.round(Number(data.daily_wage)))), now); changed = true; }
      if (typeof data.note === 'string') { this.set('note', 0, now); this.db.prepare("INSERT OR REPLACE INTO budget VALUES('note_text',0,?)").run(now); }
      return changed;
    }
    return false;
  }
  /** 收支摘要：只用已验证回执（购入/工资/车费）与最近世界钱包。 */
  snapshot(now, receipts = [], worldLast = null) {
    const floor = this.get('floor', 0);
    const dailyWage = this.get('daily_wage', 0);
    let income = 0, spent = 0, workMinutes = 0, tips = 0;
    const dayStart = now - 86400;
    for (const r of receipts) {
      if (!r || r.stamp < dayStart) continue;
      if (r.kind === '工资') { income += r.amount || 0; tips += r.tip || 0; const [sh, sm] = (r.start || '0:0').split(':').map(Number); const [eh, em] = (r.end || '0:0').split(':').map(Number); const mins = (eh * 60 + em) - (sh * 60 + sm); if (mins > 0 && mins < 24 * 60) workMinutes += mins; }
      else if (r.kind === '购入' || r.kind === '车费') spent += r.amount || 0;
    }
    const cash = worldLast && Number.isFinite(worldLast.cash) ? worldLast.cash : null;
    return {
      cash, floor, daily_wage: dailyWage, income, spent, tips, work_minutes: workMinutes, earnings: income + tips,
      working: Boolean(worldLast && worldLast.working), work_fault: false, idle_minutes: 0,
      review: { count: 0 }, habits: [], perspective: null, inner: null,
      goal: floor > 0 ? Math.max(0, floor - (cash || 0)) : null,
    };
  }
}

// ---------------------------------------------------------------- 计划架
function planFile(folder, scope) { return join(folder, scope + '.json'); }
export async function planAdd(folder, scope, { goal, purpose = '', until = 0, own = false }, now) {
  const g = String(goal || '').trim().slice(0, 140);
  if (!g || !/^[a-f0-9]{64}$/.test(scope)) return null;
  await mkdir(folder, { recursive: true });
  const file = planFile(folder, scope);
  let rows = [];
  try { rows = JSON.parse(await readFile(file, 'utf8')); if (!Array.isArray(rows)) throw Error('Invalid plan file'); } catch (e) { if(e.code!=='ENOENT')throw e; }
  if (rows.some(r => r.state === 'open' && r.goal === g)) return rows.find(r => r.state === 'open' && r.goal === g);
  const item = { id: (await sha(scope + ':' + g + ':' + now)).slice(0, 12), state: 'open', goal: g, purpose: String(purpose || '').slice(0, 140), until: Math.max(0, Number(until) || 0), self_chosen: own === true, updated: now };
  rows.push(item);
  await saveJson(file,rows.slice(-60));
  return item;
}
export async function planList(folder, scope) {
  try { const rows = JSON.parse(await readFile(planFile(folder, scope), 'utf8')); return Array.isArray(rows) ? rows : []; }
  catch { return []; }
}
export async function planSettle(folder, scope, id, state, now) {
  const rows = await planList(folder, scope);
  const target = rows.find(r => r.id === id && r.state === 'open');
  if (!target || !['done', 'cancel'].includes(state)) return false;
  target.state = state; target.updated = now;
  await saveJson(planFile(folder, scope),rows.slice(-60));
  return true;
}
export async function planShelf(folder, scope, now) {
  if (!folder) return { plans: [], history: [], interests: [], available: false };
  const rows = await planList(folder, scope);
  const plans = rows.filter(r => r.state === 'open').map(r => ({ label: !r.until || r.until > now ? '仍在计划' : '已过计划时间', id:r.id,goal: r.goal, purpose: r.purpose, own: r.self_chosen === true, until: r.until })).slice(0, 12);
  return { plans, history: [], interests: [], available: true };
}

// ---------------------------------------------------------------- 只读社区
export async function readingList(cfg, board) {
  const base = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('community adapter missing');
  const token = cfg.api_key_env && process.env[cfg.api_key_env] ? process.env[cfg.api_key_env] : '';
  const res = await fetch(base + '/threads?board=' + encodeURIComponent(board), { headers: token ? { authorization: 'Bearer ' + token } : {}, redirect:'error',signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('community http ' + res.status);
  const data = await res.json();
  const rows = Array.isArray(data) ? data : Array.isArray(data?.threads) ? data.threads : [];
  return rows.slice(0, 20).map(r => ({ id: String(r.id ?? ''), title: String(r.title ?? '').slice(0, 80), summary: String(r.summary ?? '').slice(0, 120) }));
}
export async function readingFloors(cfg, board, id) {
  const base = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  const token = cfg.api_key_env && process.env[cfg.api_key_env] ? process.env[cfg.api_key_env] : '';
  const res = await fetch(base + '/threads/' + encodeURIComponent(id) + '?board=' + encodeURIComponent(board), { headers: token ? { authorization: 'Bearer ' + token } : {}, redirect:'error',signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('community http ' + res.status);
  const data = await res.json();
  const posts = Array.isArray(data) ? data : Array.isArray(data?.posts) ? data.posts : Array.isArray(data?.floors) ? data.floors : [];
  return posts.slice(0, 40).map(p => String(typeof p === 'string' ? p : (p.text ?? p.content ?? '')).slice(0, 400));
}

// ---------------------------------------------------------------- 配对桥 HTTP 客户端
export function peerConfig(cfg) {
  const p = cfg.pairing || {};
  const token = p.token_env && process.env[p.token_env] ? process.env[p.token_env] : (p.token || '');
  const base = String(p.peer_url || '').trim().replace(/\/+$/, '');
  return { enabled: p.enabled === true, base, token: String(token || '').trim(), node: String(p.node_id || ''), peerNode: String(p.peer_node || ''), allowManage: p.allow_manage === true, peerDiary: p.peer_diary === true, sharedNotes: p.shared_notes === true, timeout: Math.max(1, Math.min(30, Number(p.timeout) || 5)) };
}
export async function peerGet(cfg, path, params = {}) {
  const pc = peerConfig(cfg);
  if (!pc.enabled || !pc.base || !pc.token) return null;
  const url = new URL(pc.base + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: pc.token ? { authorization: 'Bearer ' + pc.token } : {}, signal: AbortSignal.timeout(pc.timeout * 1000), redirect: 'manual' });
  if (!res.ok) throw new Error('peer http ' + res.status);
  return res.json();
}
export async function peerPost(cfg, path, body) {
  const pc = peerConfig(cfg);
  if (!pc.enabled || !pc.base || !pc.token) return null;
  const res = await fetch(pc.base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(pc.token ? { authorization: 'Bearer ' + pc.token } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(pc.timeout * 1000), redirect: 'manual' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && (data.error || data.message)) || 'peer http ' + res.status);
  return data;
}
export function tokenOk(cfg, req) {
  const pc = peerConfig(cfg);
  if (!pc.enabled || !pc.token) return false;
  return String(req.headers?.authorization || '') === 'Bearer ' + pc.token;
}

// ---------------------------------------------------------------- 原版面板快照适配
const STATUS_MAP = { 待定: '待定', 已完成: '完成', 已取消: '取消', 免罚待复核: '待复核', 已归档: '归档', 已失约: '失约', 已补救: '已补救' };
export function buildLegacyView({ st, view, cfg, worldLive, worldPanel, budgetSnap, visits, plans, pins, receiptScope, upcoming, social, life, balanceView, shared, leisure, toolResults, events, series, bridgeRest, worldRest }) {
  const now = view.at;
  const today = today8(now);
  const items = st.agreements.list(now).map(a => ({ id: a.id, kind: '约定', body: a.title, text: a.title, status: STATUS_MAP[a.status] || a.status, created: a.created, info: { ...(a.deadline ? {due:a.deadline,basis:a.manual?'面板指定':'对话原话'}:{}), check:a.verification||'人工', proof:a.evidence||'', points:a.points||0, review_until:a.review_until||0 } }));
  const dates = st.dates.list(now).map(d => ({ day: d.date.slice(5), name: d.title, distance: d.days >= 0 ? d.days : null }));
  for (const [key, label] of [['birthday', '角色生日'], ['met', '相识纪念日']]) {
    const iso = parseDate8(cfg.calendar[key]);
    if (!iso) continue;
    const occ = nextOccurrence(iso, true, today);
    dates.push({ day: iso.slice(5), name: label, distance: occ.days });
  }
  // 由引擎 + glue 组装旧版快照；未传入时回退到原有的简化字段，保持兼容。
  const balanceOut = balanceView !== undefined ? balanceView : (worldLive ? budgetSnap : null);
  const sharedOut = shared && typeof shared === 'object'
    ? shared
    : { fresh: Boolean(worldLive), world_at: worldPanel?.at || 0, work: Boolean(budgetSnap?.working), plans: '—', breaches: 0 };
  const budgetOut = worldLive
    ? (balanceOut && typeof balanceOut.budget === 'object' && balanceOut.budget
      ? balanceOut.budget
      : { floor: budgetSnap?.floor || 0, daily_wage: budgetSnap?.daily_wage || 0 })
    : null;
  return {
    names: { joy: '开心', stress: '压力', fatigue: '疲劳', social: '社交', attachment: '依恋', curiosity: '好奇', reflection: '反思', duty: '责任', intimacy: '亲近' },
    at: now, phase: view.phase, drives: view.drives, outlook: view.outlook, body: view.body,
    capacity: view.capacity && typeof view.capacity === 'object' ? view.capacity : { locked: false, level: '', loss: 0 },
    schedule: view.schedule ? view.schedule.bedtime + ' – ' + view.schedule.wake : null, rest_plan: view.rest_plan || {},
    quiet: view.quiet || 0, until: view.until || 0, wakes: view.wakes || 0,
    pressure: view.pressure || { 用户: 0, 串门: 0 },
    events: Array.isArray(events) ? events : [],
    series: series && typeof series === 'object' ? series : {},
    portrait: { role: 'blue', pose: view.phase === '睡眠' ? 'sleep' : (view.outlook?.title === '愉悦' || view.outlook?.title === '轻快' ? 'gaze' : 'stand') },
    display_name: cfg.binding.display_name || '', mode: cfg.binding.mode, mode_notice: '', world_enabled: Boolean(worldLive),
    diary_enabled: cfg.diary.enabled === true, peer_diary:cfg.pairing.peer_diary===true, peer_enabled: cfg.pairing.enabled === true, shared_notes: cfg.pairing.shared_notes === true,
    peer_allow_manage: cfg.pairing.allow_manage === true, contact_enabled: cfg.outreach.contact === true,
    life: {
      ...life,
      items: [...items, ...(life?.items || [])],
      dates: [...dates, ...(life?.dates || []).filter(x => !dates.some(d => x.day === d.day && x.name === d.name))],
    },
    intentions: plans || { plans: [], history: [], interests: [], available: false },
    visits: visits || [],
    balance: balanceOut, budget: budgetOut,
    bridge: { pinned: pins || [], pending: bridgeRest?.pending ?? null, confirmed: bridgeRest?.confirmed ?? null, rest: bridgeRest?.rest ?? null },
    ...(worldRest ? { world_rest: worldRest } : {}),
    shared: sharedOut,
    world_live: worldLive ? worldPanel : undefined,
    social: worldLive ? social : undefined,
    leisure: leisure && typeof leisure === 'object' ? leisure : { gap: 0, until: 0, push: 0, sleep: view.phase === '睡眠' },
    tool_results: toolResults && typeof toolResults === 'object' && !Array.isArray(toolResults) ? toolResults : {},
    diary_enabled_flag: undefined,
  };
}

