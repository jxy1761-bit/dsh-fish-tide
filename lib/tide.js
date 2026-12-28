/**
 * 潮汐 · 心境、作息与身体状态（由 AstrBot 潮汐 tide.py / life.py 的纯陪伴部分移植）。
 * 每个绑定会话一本本地 SQLite 手账：snapshot（当前状态）+ journal（事件去重与记录）。
 * 时间采用 UTC+8（与 AstrBot 潮汐一致）：固定作息 bedtime/wake 按 UTC+8 的 HH:MM 解释。
 */
import { openDb } from './db.js';
import { num } from './config.js';
import * as capacity from './capacity.js';

export const ZONE_OFFSET = 8 * 3600;
export const NAMES = { joy: '开心', stress: '压力', fatigue: '疲劳', social: '社交', attachment: '依恋', curiosity: '好奇', reflection: '反思', duty: '责任', intimacy: '亲近' };
export const BASE = { joy: 55, stress: 15, fatigue: 28, social: 48, attachment: 50, curiosity: 52, reflection: 48, duty: 50, intimacy: 50 };
export const HALF_LIFE = { attachment: 720, intimacy: 720, duty: 120, stress: 5, joy: 18, pressure: 6 };
/** 交流事件对九项驱动的影响（与 tide.py EFFECTS 一致）。 */
export const EFFECTS = {
  P: { joy: 2, stress: -1, attachment: 0.5 },
  C: { joy: 1.6, stress: -1.5, intimacy: 0.6, attachment: 0.5 },
  D: { joy: -2, stress: 1, reflection: 1 },
  R: { joy: -4, stress: 2, reflection: 2, duty: 1 },
  H: { joy: -5, stress: 4 },
  S: { reflection: 0.4 },
  A: { stress: -1 },
  F: { stress: -2, joy: 0.8 },
};
export const CODES = { N: '普通交谈', T: '调侃', B: '维护澄清', P: '肯定', C: '关心亲近', D: '对我失望', R: '责备我', H: '恶意攻击我', S: '对方在倾诉', A: '向我道歉', F: '冲突缓和', U: '拿不准' };
export const CODE_BY_LABEL = Object.fromEntries(Object.entries(CODES).map(([k, v]) => [v, k]));

const exp2 = (x) => 2 ** x;
const clip = (x) => Math.round(Math.max(0, Math.min(100, x)) * 10000) / 10000;

function date8(t) { return new Date((t + ZONE_OFFSET) * 1000); }
/** 给定时刻所在“夜晚”的起点（UTC+8 当日 00:00 + bed 分钟；若已过 0 点前的就寝时刻则取前一日）。 */
export function nightStart(t, bedMin) {
  const d = date8(t);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000 - ZONE_OFFSET;
  let start = midnight + bedMin * 60;
  if (start > t) start -= 86400;
  return start;
}
export function hm8(t) {
  const d = date8(t);
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}
export function minuteOfDay8(t) { const d = date8(t); return d.getUTCHours() * 60 + d.getUTCMinutes(); }

export function tweetPhaseLabel(phase) { return phase === '睡眠' ? '睡眠中' : '清醒'; }

/**  moods: config.mood 段落 → 引擎参数。 */
export function moodParams(mood = {}, schedule = {}) {
  const base = {};
  for (const k of Object.keys(BASE)) base[k] = num(mood['base_' + k], 0, 100, BASE[k]);
  const bedMin = schedule.bedtime && schedule.wake && /^\d{1,2}:\d{2}$/.test(schedule.bedtime) && /^\d{1,2}:\d{2}$/.test(schedule.wake) ? hmToMin(schedule.bedtime) : null;
  const wakeMin = bedMin === null ? null : hmToMin(schedule.wake);
  let span = 0, bed = 0;
  if (bedMin !== null && wakeMin !== null) {
    span = (wakeMin - bedMin + 1440) % 1440;
    if (span > 0) bed = bedMin; else span = 0;
  }
  const decay = {
    attachment: HALF_LIFE.attachment, intimacy: HALF_LIFE.intimacy, duty: HALF_LIFE.duty,
    stress: num(mood.stress_half, 1, 168, HALF_LIFE.stress),
    joy: num(mood.joy_half, 1, 168, HALF_LIFE.joy),
  };
  return {
    base, decay,
    gain: num(mood.fatigue_gain, 0, 20, 3), relief: num(mood.fatigue_relief, 1, 30, 10),
    strength: num(mood.mood_scale, 0, 200, 100) / 100,
    bed, span, hold: 60 * Math.min(120, Math.max(1, num(schedule.chat_minutes, 1, 120, 20))),
  };
}
function hmToMin(s) { const [h, m] = s.split(':').map(Number); return h * 60 + m; }

/** 补齐 capacity 引擎所需的注意力时钟字段（兼容旧快照只含 { debt } 的情况）。 */
function ensureClock(s) {
  if (!s.attention || typeof s.attention !== 'object' || Array.isArray(s.attention)) s.attention = {};
  const a = s.attention;
  if (typeof a.debt !== 'number' || !Number.isFinite(a.debt)) a.debt = Number.isFinite(Number(a.debt)) ? Number(a.debt) : 0;
  if (!Array.isArray(a.lost)) a.lost = [];
  if (!Array.isArray(a.spans)) a.spans = [];
  if (typeof a.blocked_to !== 'number' || !Number.isFinite(a.blocked_to)) a.blocked_to = 0;
  if (typeof a.recovered !== 'number' || !Number.isFinite(a.recovered)) a.recovered = 0;
}

export class Tide {
  constructor(path, params, owner, now) {
    this.path = path;
    this.params = params;
    this.owner = owner;
    this.db = openDb(path);
    this.db.exec('CREATE TABLE IF NOT EXISTS snapshot(id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    this.db.exec('CREATE TABLE IF NOT EXISTS journal(id INTEGER PRIMARY KEY, k TEXT UNIQUE, entry TEXT NOT NULL)');
    const row = this.db.prepare('SELECT value FROM snapshot WHERE id=1').get();
    if (row) {
      const data = JSON.parse(row.value);
      if (data.owner !== owner) throw new Error('Tide account mismatch');
      this.state = data;
      ensureClock(this.state);
      if (!this.state.series || typeof this.state.series !== "object" || Array.isArray(this.state.series)) this.state.series = {};
      if (!Array.isArray(this.state.interruptions)) this.state.interruptions = [];
      if (typeof this.state.last !== 'number') this.state.last = 0;
      if (typeof this.state.quiet !== 'number') this.state.quiet = 0;
      const clock = this.state.attention;
      if (clock.bed !== this.params.bed || clock.span !== this.params.span) {
        try { capacity.arrive(this.state, now, false, '', this.params.bed, this.params.span); this.save(); } catch { /* 引擎失败不阻断加载 */ }
      }
    } else {
      const drives = {};
      for (const k of Object.keys(BASE)) drives[k] = clip(params.base[k]);
      this.state = {
        owner, drives, at: now, last_arrival: 0, last: 0, until: 0, quiet: 0, paused: false,
        pressure: {}, imprint: {}, sleep_spans: [], series: {}, interruptions: [], tracked: now, night: 0, wakes: 0, rise: 0,
        attention: { debt: 0 }, breaches: 0, breach_points: 0,
      };
      ensureClock(this.state);
      try { capacity.arrive(this.state, now, false, '', this.params.bed, this.params.span); } catch { /* 引擎失败不阻断创建 */ }
      this.save();
    }
  }
  close() { try { this.db.close(); } catch { /* ignore */ } }
  save() { this.db.prepare('INSERT OR REPLACE INTO snapshot(id,value) VALUES(1,?)').run(JSON.stringify(this.state)); }

  journalHas(key) { return Boolean(this.db.prepare('SELECT 1 AS x FROM journal WHERE k=?').get(key)); }
  journalAdd(key, entry) {
    try { this.db.prepare('INSERT OR IGNORE INTO journal(k,entry) VALUES(?,?)').run(key, JSON.stringify(entry)); return true; } catch { return false; }
  }

  /** 相位：外部世界观测到入睡、或自主休息计划、或固定作息就寝时段内为“睡眠”，其余“清醒”。 */
  phase(s, t) {
    if (s.world_asleep) return '睡眠';
    const plan = s.rest_plan;
    if (plan && plan.sleep && t >= plan.start && t < plan.end) return '睡眠';
    if (!this.params.span) return '清醒';
    const night = nightStart(t, this.params.bed);
    if (t >= night + this.params.span * 60) return '清醒';
    return (s.until || 0) > t ? '夜间清醒' : '睡眠';
  }
  /** 外部世界观测到的入睡/醒来：只影响睡眠区间与醒来时刻，情绪由交流事件驱动。 */
  applyWorldAsleep(now, asleep) {
    const s = this.state;
    this.advance(s, now);
    if (asleep && !s.world_asleep) s.world_asleep = true;
    if (!asleep && s.world_asleep) {
      s.world_asleep = false;
      if (s.sleep_spans.length && s.sleep_spans[s.sleep_spans.length - 1][1] >= now - 120) s.sleep_spans[s.sleep_spans.length - 1][1] = now;
      s.rise = now;
    }
    this.save();
  }
  /** 自主休息计划（rest_enabled）：从现在睡到指定时刻。 */
  planRest(now, sleep, until) {
    const s = this.state;
    this.advance(s, now);
    if (sleep && until > now) s.rest_plan = { sleep: true, start: now, end: until };
    else delete s.rest_plan;
    this.save();
  }

  /** 把状态推进到 t：疲劳按清醒/睡眠线性变化，其余驱动按半衰期回落，互动压力按 6 小时半衰期衰减。 */
  advance(s, t) {
    t = Math.max(t, s.at);
    ensureClock(s);
    if (!Array.isArray(s.sleep_spans)) s.sleep_spans = [];
    if (s.tracked === undefined) s.tracked = Math.min(s.at, t);
    let cursor = Math.max(s.at, t - 7 * 86400);
    let guard = 0;
    while (cursor < t && guard++ < 80) {
      const night = nightStart(cursor, this.params.bed);
      const cands = [t, night + 86400];
      if (this.params.span) cands.push(night + this.params.span * 60);
      if ((s.until || 0) > cursor) cands.push(s.until);
      const plan = s.rest_plan;
      if (plan) { for (const v of [plan.start, plan.end]) if (v > cursor) cands.push(v); }
      const end = Math.min(...cands.filter(v => v > cursor));
      const asleep = this.phase(s, cursor) === '睡眠';
      try { capacity.advance(s, cursor, end, asleep, cursor < night + this.params.span * 60); } catch { /* 引擎失败不阻断心境推进 */ }
      if (asleep) {
        if (s.sleep_spans.length && s.sleep_spans[s.sleep_spans.length - 1][1] === cursor) s.sleep_spans[s.sleep_spans.length - 1][1] = end;
        else s.sleep_spans.push([cursor, end]);
        if (this.phase(s, end) !== '睡眠') s.rise = end;
      }
      const hrs = (end - cursor) / 3600;
      for (const k of Object.keys(s.drives)) {
        const v = s.drives[k];
        if (k === 'fatigue') s.drives[k] = clip(v + hrs * (asleep ? -this.params.relief : this.params.gain));
        else {
          const half = this.params.decay[k] ?? 48;
          s.drives[k] = clip(this.params.base[k] + (v - this.params.base[k]) * exp2(-hrs / half));
        }
      }
      const p = {};
      for (const [k, v] of Object.entries(s.pressure || {})) p[k] = Math.round(v * exp2(-hrs / HALF_LIFE.pressure) * 10000) / 10000;
      s.pressure = p;
      cursor = end;
    }
    if (s.rest_plan && t >= s.rest_plan.end) delete s.rest_plan;
    s.sleep_spans = s.sleep_spans.filter(x => x[1] > t - 86400);
    const start = nightStart(t, this.params.bed);
    if (start !== s.night) { s.night = start; s.wakes = 0; }
    s.at = t;
  }

  /** 记录一次用户来信（幂等）。返回是否首次。 */
  arrival(now, mid, first = false) {
    const s = this.state;
    this.advance(s, now);
    const key = 'arrival:' + (mid || now);
    if (this.journalHas(key)) return false;
    this.journalAdd(key, { kind: 'arrival', t: now, mid, joy: s.drives.joy, before: s.drives.joy });
    const waking = this.phase(s, now) === '睡眠';
    try {
      capacity.arrive(s, now, waking, '用户', this.params.bed, this.params.span);
      if (waking) {
        if (!Array.isArray(s.interruptions)) s.interruptions = [];
        s.interruptions.push(now);
        s.interrupted = now;
        s.wakes = (s.wakes || 0) + 1;
      }
      if (s.rest_plan && s.rest_plan.sleep) delete s.rest_plan;
    } catch { /* 引擎失败不阻断到达 */ }
    if (first) { s.last_arrival = now; s.pressure['用户'] = Math.min(30, (s.pressure['用户'] || 0) + 0.35); }
    s.last = now; s.last_source = '用户';
    s.until = Math.max(s.until || 0, now + this.params.hold);
    this.save();
    return true;
  }

  /** 应用一次交流事件（P/C/D/R/H/S/A/F）的情绪影响，并更新“上一段互动”印记。 */
  interact(now, code, force = false) {
    const s = this.state;
    this.advance(s, now);
    if (!code || code === 'N' || code === 'T' || code === 'B' || code === 'U') return 0;
    const eff = EFFECTS[code];
    if (!eff) return 0;
    const k = this.params.strength;
    for (const [key, delta] of Object.entries(eff)) {
      if (s.drives[key] === undefined) continue;
      s.drives[key] = clip(s.drives[key] + delta * k * (force ? 1 : 1));
    }
    const prev = s.imprint['用户'];
    const severe = ['D', 'R', 'H'].includes(code);
    const count = prev && prev.code === code && now - prev.at < 10800 ? prev.count + 1 : 1;
    s.imprint['用户'] = { code, at: now, count };
    if (severe) s.pressure['用户'] = Math.min(30, (s.pressure['用户'] || 0) + 0.6);
    try {
      const trend = severe ? '批评' : code === 'P' ? '表扬' : '';
      const series = s.series && typeof s.series === 'object' ? s.series : (s.series = {});
      if (trend) {
        const prior = series['用户'] || {};
        const same = prior.trend === trend && typeof prior.at === 'number' && now - prior.at >= 0 && now - prior.at <= 900;
        series['用户'] = { at: now, trend, count: same ? (prior.count || 0) + 1 : 1 };
      } else if (['C', 'F', 'A', 'S', 'B', 'T'].includes(code)) delete series['用户'];
    } catch { /* 引擎失败不阻断互动 */ }
    this.save();
    return code;
  }

  /** 失约确认/撤销时调整压力与累计点数（上限 24 点）。 */
  adjustBreach(now, deltaPoints) {
    const s = this.state;
    this.advance(s, now);
    if (deltaPoints > 0) {
      const room = Math.max(0, 24 - (s.breach_points || 0));
      const used = Math.min(room, deltaPoints);
      s.breach_points = (s.breach_points || 0) + used;
      s.drives.stress = clip(s.drives.stress + used * this.params.strength);
      this.save();
      return used;
    }
    const back = Math.min(s.breach_points || 0, -deltaPoints);
    s.breach_points = (s.breach_points || 0) - back;
    s.drives.stress = clip(s.drives.stress - back * this.params.strength);
    this.save();
    return back;
  }

  /** 睡眠压力与困意（由 tide.py body() 移植的简化版）。 */
  body(s, now) {
    const spans = s.sleep_spans.map(([a, b]) => b - Math.max(a, now - 86400));
    const mins = Math.trunc(spans.reduce((x, y) => x + y, 0) / 60);
    const elapsed = now - s.tracked;
    const breaks = Array.isArray(s.interruptions) ? s.interruptions.length : 0;
    const shortage = elapsed >= 86400 && this.params.span ? Math.max(0, this.params.span - mins) : 0;
    const last = Math.max(s.rise || 0, s.interrupted || 0, 0);
    const asleep = this.phase(s, now) === '睡眠';
    const inertia = last && !asleep ? Math.max(0, 1 - (now - last) / 1800) : 0;
    const night = this.params.span ? now < nightStart(now, this.params.bed) + this.params.span * 60 : false;
    const fatigue = s.drives.fatigue;
    const need = clip(fatigue + Math.max(Math.min(20, shortage / 15), Math.min(12, breaks * 1.5), Math.min(22, (s.attention?.debt || 0) / 300)) + (night ? 14 : 0));
    const sleepiness = clip(need + inertia * 8);
    const quality = !mins ? '记录中' : breaks >= 2 ? '多次中断' : breaks ? '有中断' : '连续';
    let feel = sleepiness >= 70 ? '困意明显' : sleepiness >= 48 ? '有些困' : '困意较轻';
    if (inertia) feel += now - last < 300 ? '，刚睡醒' : '，醒后困意逐渐消退';
    if (breaks) feel += `，近24小时睡眠中断${breaks}次`;
    if (shortage) feel += '，近24小时休息偏少';
    return { minutes: mins, longest: Math.trunc(Math.max(0, ...spans) / 60), breaks, partial: elapsed < 86400, quality, feel, need: Math.round(need), inertia: Math.round(inertia * 8 * 10) / 10, settling: Boolean(last && now - last < 900 && !asleep), sleepiness: Math.round(sleepiness), shortage, night };
  }

  /** 心境概述与“面对当前对象”的语气（由 tide.py outlook() 移植，仅“用户”一侧）。 */
  outlook(s, now) {
    const d = s.drives;
    const j = d.joy, stress = d.stress;
    const title = stress >= 50 ? '紧绷' : j < 38 ? '低落' : j < 49 ? '有些低落' : j >= 70 ? '愉悦' : j >= 61 ? '轻快' : stress >= 25 ? '略有压力' : '平稳';
    const notes = [];
    if (stress >= 25 && !['紧绷', '略有压力'].includes(title)) notes.push('有些压力');
    if (title === '紧绷' && j >= 61) notes.push('也有开心的感觉');
    if (d.fatigue >= 60) notes.push('有些疲惫'); else if (d.fatigue <= 20) notes.push('精力充足');
    if (d.social >= 65) notes.push('社交意愿较高'); else if (d.social < 32) notes.push('社交意愿较低');
    if (d.reflection >= 56) notes.push('思绪较多');
    if (d.curiosity >= 65) notes.push('好奇心活跃');
    if (d.duty >= 60) notes.push('责任感较强');
    const level = (s.pressure && s.pressure['用户']) || 0;
    const parts = [];
    if (d.intimacy >= 60) parts.push('有亲近感');
    if (d.attachment >= 60) parts.push('依恋较深');
    if (level >= 2) parts.push(level >= 14 ? '互动压力较强' : level >= 6 ? '仍有些互动压力' : '略有互动压力');
    const item = (s.imprint && s.imprint['用户']) || {};
    const age = s.at - (item.at || 0);
    const recent = age >= 0 && age < 10800 && CODES[item.code];
    let cause = '';
    if (recent) {
      const n = item.count || 1;
      cause = (['D', 'H', 'R'].includes(item.code) ? '连续受到批评' : '连续受到肯定') + (n > 1 ? `（${n}次）` : '') ;
      if (n <= 1) cause = CODES[item.code];
    }
    let tension = 0;
    if (recent && ['D', 'H', 'R'].includes(item.code)) {
      tension = Math.min(1, (0.25 + Math.min(3, item.count) * 0.12 + Math.min(10, level) * 0.03) * exp2(-age / 1800));
      if (tension >= 0.25) parts.push(tension < 0.6 ? '在意对方的看法，也有点受挫' : '被否定后的挫败感还在，可能既在意又委屈');
    }
    const contact = {
      setback: recent && ['R', 'D', 'H'].includes(item.code) ? item.at : 0,
      focused: tension >= 0.25 && age <= 900,
      tone: parts.join('，') || '互动压力较低', cause, time: recent ? item.at : null,
    };
    return { title, detail: notes.join('，'), contacts: { 用户: contact } };
  }

  /** 当前完整快照（面板与上下文注入共用）。 */
  view(now) {
    const s = this.state;
    this.advance(s, now);
    this.save();
    const phase = this.phase(s, now);
    const body = this.body(s, now);
    const outlook = this.outlook(s, now);
    let cap = { locked: false, level: '', loss: 0, until: 0, attention: 0 };
    try { cap = capacity.describe(s, body); } catch { /* 引擎失败时保留默认 */ }
    let pendingSleep = false;
    try {
      const row = this.db.prepare("SELECT v FROM tide_bridge WHERE k='rest_pending'").get();
      if (row) { const p = JSON.parse(row.v); pendingSleep = Boolean(p && p.action === 'sleep' && 0 <= now - (p.at || 0) && now - (p.at || 0) < 180); }
    } catch { /* 无桥表时视为无待确认作息 */ }
    const drives = Object.fromEntries(Object.entries(s.drives).map(([k, v]) => [k, Math.round(v * 10) / 10]));
    return {
      drives, at: now, phase, body, outlook, capacity: cap, paused: Boolean(s.paused), until: s.until || 0,
      bed: this.params.bed, span: this.params.span,
      schedule: this.params.span ? { bedtime: minToHm(this.params.bed), wake: minToHm((this.params.bed + this.params.span) % 1440) } : null,
      sleep_spans: (s.sleep_spans || []).map(([a, b]) => [a, b]),
      breach_points: s.breach_points || 0, at_time: hm8(now),
      world_asleep: Boolean(s.world_asleep), rest_plan: s.rest_plan ? { ...s.rest_plan } : null, rise: s.rise || 0, last_arrival: s.last_arrival || 0,
      quiet: s.quiet || 0, last: s.last || 0, last_source: s.last_source || '', wakes: s.wakes || 0, interrupted: s.interrupted || 0,
      pressure: s.pressure || {}, series: s.series || {}, pending_sleep: pendingSleep,
    };
  }
  setPaused(now, paused) { const s = this.state; this.advance(s, now); s.paused = Boolean(paused); this.save(); }
}
export function minToHm(m) { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
