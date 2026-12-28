/**
 * 潮汐 · 局部注意力限制（由 AstrBot 潮汐 capacity.py 逐条移植）。
 * 不保存消息文本、模型输出或待执行命令；所有时间为 Unix 秒。
 */
import { nightStart } from './tide.js';

/** 短暂醒来锁定时长（秒）。对应 Python capacity.WAKE。 */
export const WAKE = 8 * 60;
/** 持续缺觉阈值（秒）。对应 Python capacity.HEAVY。 */
export const HEAVY = 90 * 60;
/** 恢复所需最短时长（秒）。对应 Python capacity.RECOVERY。 */
export const RECOVERY = 30 * 60;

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

/** 等价于 Python round(x)（无位数）：.5 取偶。 */
function pyRound(x) {
  const floor = Math.floor(x);
  if (x - floor === 0.5) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(x);
}

/**
 * 合并有序区间，包括重叠的对话保持区间。
 * 对应 Python capacity.merge。
 */
export function merge(rows, start, end) {
  if (end <= start) return;
  if (rows.length && start <= rows[rows.length - 1][1]) {
    rows[rows.length - 1][1] = Math.max(rows[rows.length - 1][1], end);
  } else {
    rows.push([start, end]);
  }
}

/**
 * 将真实流逝时间积分一次，与消息条数无关。
 * 对应 Python capacity.advance。
 */
export function advance(s, a, b, sleep, night) {
  if (!has(s, 'attention')) return;
  const x = s.attention;
  const protectedRows = x.spans;
  let loss = x.debt;
  const lost = x.lost;
  if (!truthy(lost) || a - lost[lost.length - 1][1] >= 86400) loss = 0;
  let until = x.blocked_to;
  const locked = until > a;
  if (sleep) {
    if (locked) {
      const needed = Math.max(RECOVERY - x.recovered, loss - (HEAVY - RECOVERY));
      x.recovered += b - a;
      if (b - a >= needed) until = Math.min(until, a + Math.max(0, needed));
    }
    loss = Math.max(0, loss - (b - a));
  } else {
    const cutoff = Math.min(dget(s, 'until', 0), b, night ? b : dget(x, 'nap_end', 0));
    const missed = Math.max(0, cutoff - a);
    if (missed) {
      merge(lost, a, cutoff);
      if (loss + missed >= HEAVY) {
        const start = a + Math.max(0, HEAVY - loss);
        until = Math.max(until, cutoff + 86400);
        if (!locked) x.recovered = 0;
        if (!locked) merge(protectedRows, start, b);
      }
      loss = Math.min(4 * 3600, loss + missed);
    }
  }
  if (locked) merge(protectedRows, a, Math.min(until, b));
  if (truthy(x.lost) && b - x.lost[x.lost.length - 1][1] >= 86400) loss = 0;
  if (until <= b && until > 0) {
    until = 0;
    loss = Math.min(loss, HEAVY - RECOVERY);
  }
  x.debt = loss;
  x.blocked_to = until;
  x.lost = lost.filter((r) => r[1] > b - 86400);
  x.spans = protectedRows.filter((r) => r[1] > b - 93 * 86400);
}

/**
 * 仅在真实被打断时启动短暂锁定，自然醒来不锁。
 * 对应 Python capacity.arrive。
 */
export function arrive(s, now, waking, source, bed, span) {
  if (!has(s, 'attention')) {
    s.attention = { debt: 0, lost: [], spans: [], blocked_to: 0, recovered: 0 };
  }
  const x = s.attention;
  x.bed = bed;
  x.span = span;
  if (waking) {
    x.wake = now;
    x.source = source;
    const plan = dget(s, 'rest_plan', {}) || {};
    x.nap_end = truthy(dget(plan, 'sleep', null)) ? dget(plan, 'end', 0) : 0;
    merge(x.spans, now, now + WAKE);
  }
}

/** 与 Python Tide._phase 相同的相位判定（供 intervals 投影）。 */
function projectPhase(s, t, bed, span) {
  const night = t < nightStart(t, bed) + span * 60;
  if (t < dget(s, 'until', 0)) return night ? '夜间清醒' : '清醒';
  const plan = dget(s, 'rest_plan', {}) || {};
  const start = dget(plan, 'start', 0);
  const end = dget(plan, 'end', 0);
  if (start <= t && t < end) {
    if (truthy(plan.sleep)) return '睡眠';
    return night ? '夜间清醒' : '清醒';
  }
  if (truthy(plan.sleep) && end <= t && t < end + 900) return night ? '夜间清醒' : '清醒';
  return night ? '睡眠' : '清醒';
}

/** 与 Python Tide._advance 相同的时间投影，只为 intervals 更新注意力与睡眠区间。 */
function projectAdvance(s, t, bed, span) {
  t = Math.max(t, s.at);
  let cursor = Math.max(s.at, t - 7 * 86400);
  if (!has(s, 'sleep_spans')) s.sleep_spans = [];
  const segments = s.sleep_spans;
  const plan0 = dget(s, 'rest_plan', null);
  if (!truthy(dget(s, 'world_enabled', false)) && plan0 && truthy(plan0.world)) {
    delete s.rest_plan;
  }
  const prior = dget(s, 'rest_plan', {}) || {};
  const priorEnd = dget(prior, 'end', 0);
  if (
    t - cursor >= 3600 &&
    truthy(dget(prior, 'world', null)) &&
    truthy(dget(prior, 'sleep', null)) &&
    projectPhase(s, cursor, bed, span) === '睡眠'
  ) {
    let dawn = nightStart(cursor, bed) + span * 60;
    if (dawn <= cursor && priorEnd >= nightStart(cursor, bed) + 86400) dawn += 86400;
    if (cursor < dawn && priorEnd < dawn) {
      s.rest_plan = { ...prior, end: dawn };
    }
  }
  const plan = dget(s, 'rest_plan', {}) || {};
  const planStart = dget(plan, 'start', 0);
  const planEnd = dget(plan, 'end', 0);
  if (!has(s, 'tracked')) {
    s.tracked = cursor;
    s.interruptions = [];
  }
  while (cursor < t) {
    const night = nightStart(cursor, bed);
    const vals = [
      t,
      night + 86400,
      night + span * 60,
      dget(s, 'until', 0),
      planEnd,
      planStart,
      planEnd + 900,
    ].filter((v) => v > cursor);
    const end = Math.min(...vals);
    const asleep = projectPhase(s, cursor, bed, span) === '睡眠';
    advance(s, cursor, end, asleep, cursor < night + span * 60);
    if (asleep) {
      if (segments.length && segments[segments.length - 1][1] === cursor) {
        segments[segments.length - 1][1] = end;
      } else {
        segments.push([cursor, end]);
      }
      if (projectPhase(s, end, bed, span) !== '睡眠') s.rise = end;
    }
    cursor = end;
  }
  s.sleep_spans = segments.filter((x) => x[1] > t - 86400);
  s.interruptions = (Array.isArray(s.interruptions) ? s.interruptions : []).filter((x) => x > t - 86400);
  const start = nightStart(t, bed);
  if (start !== dget(s, 'night', null)) {
    s.night = start;
    s.wakes = 0;
  }
  s.at = t;
}

/**
 * 投影与 runner 相同的时间区间，不写回快照。
 * 对应 Python capacity.intervals。
 */
export function intervals(db, now) {
  const table = db
    .prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='snapshot'")
    .get();
  if (!table) return [[], []];
  const row = db.prepare('SELECT value FROM snapshot WHERE id=1').get();
  if (!row) return [[], []];
  const s = JSON.parse(row.value);
  const x = dget(s, 'attention', null);
  if (!truthy(x)) return [[], []];
  projectAdvance(s, now, x.bed, x.span);
  return [x.spans, s.sleep_spans];
}

/**
 * 只取工具锁定与截止豁免使用的注意区间（不含正常睡眠）。
 * 对应 Python capacity.windows。
 */
export function windows(db, now) {
  return intervals(db, now)[0];
}

/**
 * 返回区间集合与统计窗口的交集总长度。
 * 对应 Python capacity.overlap。
 */
export function overlap(rows, start, end) {
  let total = 0;
  for (const [a, b] of rows) {
    total += Math.max(0, Math.min(end, b) - Math.max(start, a));
  }
  return total;
}

/**
 * 把能力状态与情绪分开描述，不脚本化回复或推断情绪。
 * 对应 Python capacity.describe。
 */
export function describe(s, body) {
  const now = s.at;
  const x = dget(s, 'attention', {}) || {};
  const wake = dget(x, 'wake', 0);
  const brief = truthy(wake) && now < wake + WAKE ? wake + WAKE : 0;
  const blockedTo = dget(x, 'blocked_to', 0);
  const severe = blockedTo > now;
  const lost = overlap(dget(x, 'lost', []) || [], now - 86400, now);
  const remaining = Math.max(brief, blockedTo);
  const locked = remaining > now;
  const phase = severe
    ? '严重缺觉'
    : brief
      ? '刚被吵醒'
      : truthy(body.inertia)
        ? '恢复中'
        : body.need >= 70
          ? '明显疲惫'
          : body.need >= 48
            ? '轻度困倦'
            : '正常清醒';
  const active = dget(x, 'lost', []) || [];
  const duration =
    active.length && active[active.length - 1][1] === now && now < dget(s, 'until', 0)
      ? now - active[active.length - 1][0]
      : 0;
  const debt = dget(x, 'debt', 0);
  const recovered = dget(x, 'recovered', 0);
  const remainingSleep = severe
    ? Math.max(
        0,
        Math.floor((Math.max(RECOVERY - recovered, debt - (HEAVY - RECOVERY)) + 59) / 60),
      )
    : 0;
  const attention = Math.max(
    0,
    pyRound(
      100 -
        body.need * 0.65 -
        body.inertia -
        Math.min(35, debt / 180) -
        (brief ? 30 : 0),
    ),
  );
  return {
    level: phase,
    locked,
    until: locked ? remaining : 0,
    severe,
    loss: Math.floor(lost / 60),
    continuous: Math.floor(duration / 60),
    unrested: Math.floor(debt / 60),
    source: dget(x, 'source', ''),
    wake,
    remaining_sleep: remainingSleep,
    attention,
  };
}
