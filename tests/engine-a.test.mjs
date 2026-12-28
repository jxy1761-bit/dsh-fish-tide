import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from '../lib/db.js';
import * as budget from '../lib/budget_engine.js';
import * as capacity from '../lib/capacity.js';
import * as drive from '../lib/drive.js';

const TMP = join(process.cwd(), 'tests', '.tmp', 'engine-a');
mkdirSync(TMP, { recursive: true });

function freshPath(name) {
  const path = join(TMP, name + '.sqlite3');
  for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
  return path;
}

function openBridgeDb(name) {
  const path = freshPath(name);
  const db = openDb(path);
  db.exec('CREATE TABLE IF NOT EXISTS tide_bridge(k TEXT PRIMARY KEY, v TEXT)');
  return { path, db };
}

function readBridgeRow(db, key) {
  const row = db.prepare('SELECT v FROM tide_bridge WHERE k=?').get(key);
  return row ? JSON.parse(row.v) : null;
}

function putBridgeRow(db, key, value) {
  db.prepare('INSERT OR REPLACE INTO tide_bridge(k,v) VALUES(?,?)').run(key, JSON.stringify(value));
}

function putSnapshot(db, state) {
  db.exec('CREATE TABLE IF NOT EXISTS snapshot(id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
  db.prepare('INSERT OR REPLACE INTO snapshot(id,value) VALUES(1,?)').run(JSON.stringify(state));
}

test('预算：常量、快照、校验、变更与摘要', () => {
  assert.equal(budget.BASE, 300);
  assert.equal(budget.MAX, 9999999);
  assert.equal(budget.NAME, 'tide_budget');
  assert.equal(budget.KEY, 'wallet_budget_v1');
  assert.deepEqual(budget.FIELDS['调整储备'], ['amount', 'revision']);
  assert.deepEqual(budget.FIELDS['近期目标'], ['amount', 'days', 'label', 'revision']);
  assert.deepEqual(budget.FIELDS['结束目标'], ['revision']);

  const { path, db } = openBridgeDb('budget-main');
  try {
    const now = 1767225600;
    assert.deepEqual(budget.snapshot(path, now), {
      floor: 300, rev: 0, goal: 0, until: 0, label: '', source: '', days: 0, base_at: 0,
    });
    // 过期：仅保留 floor/rev/base_at
    putBridgeRow(db, budget.KEY, {
      floor: 420, rev: 5, goal: 1000, days: 10, until: now - 1, label: 'x', source: '面板', base_at: now - 50,
    });
    assert.deepEqual(budget.snapshot(path, now), {
      floor: 420, rev: 5, goal: 0, until: 0, label: '', source: '', days: 0, base_at: now - 50,
    });
    // until == now 也视为过期
    putBridgeRow(db, budget.KEY, {
      floor: 420, rev: 7, goal: 1000, days: 10, until: now, label: 'x', source: '面板', base_at: now - 50,
    });
    const expiredNow = budget.snapshot(path, now);
    assert.equal(expiredNow.goal, 0);
    assert.equal(expiredNow.rev, 7);
    assert.equal(expiredNow.floor, 420);
    // 未过期保留全部
    putBridgeRow(db, budget.KEY, {
      floor: 420, rev: 2, goal: 1000, days: 5, until: now + 100, label: '攒钱', source: '自己', base_at: 123,
    });
    assert.deepEqual(budget.snapshot(path, now), {
      floor: 420, rev: 2, goal: 1000, until: now + 100, label: '攒钱', source: '自己', days: 5, base_at: 123,
    });

    putBridgeRow(db, budget.KEY, { floor: 300, rev: 0, base_at: 0 });
    assert.equal(budget.change(path, { op: '其他', revision: '0' }, now), false);
    assert.equal(budget.change(path, { op: '调整储备', amount: '400' }, now), false);
    assert.equal(budget.change(path, { op: '调整储备', amount: '400', revision: '0', extra: '1' }, now), false);
    assert.equal(budget.change(path, { op: '调整储备', amount: 400, revision: '0' }, now), false);
    assert.equal(budget.change(path, { op: '调整储备', amount: '-1', revision: '0' }, now), false);
    assert.equal(budget.change(path, { op: '调整储备', amount: '1.5', revision: '0' }, now), false);
    assert.equal(budget.change(path, { op: '调整储备', amount: '1234567890123', revision: '0' }, now), false);
    assert.equal(budget.change(path, { op: '调整储备', amount: '10000000', revision: '0' }, now), false);
    assert.equal(budget.change(path, { op: '调整储备', amount: '400', revision: '1' }, now), false);
    assert.equal(budget.change(path, { op: '调整储备', amount: '400', revision: '0' }, now, { personal: true }), false);
    assert.equal(budget.change(path, null, now), false);

    assert.equal(budget.change(path, { op: '调整储备', amount: '420', revision: '0' }, now), true);
    let p = budget.snapshot(path, now);
    assert.equal(p.floor, 420);
    assert.equal(p.rev, 1);
    assert.equal(p.base_at, now);
    // 同额：返回 true 但不增 rev、不改 base_at
    assert.equal(budget.change(path, { op: '调整储备', amount: '420', revision: '1' }, now + 50), true);
    p = budget.snapshot(path, now + 50);
    assert.equal(p.rev, 1);
    assert.equal(p.base_at, now);
    // 调整储备允许 0
    assert.equal(budget.change(path, { op: '调整储备', amount: '0', revision: '1' }, now + 60), true);
    assert.equal(budget.snapshot(path, now + 60).floor, 0);
    assert.equal(budget.change(path, { op: '调整储备', amount: '420', revision: '2' }, now + 70), true);
    assert.equal(budget.snapshot(path, now + 70).rev, 3);

    // 近期目标校验
    const nl = String.fromCharCode(10);
    const tab = String.fromCharCode(9);
    assert.equal(budget.change(path, { op: '近期目标', amount: '0', days: '3', label: '', revision: '3' }, now), false);
    assert.equal(budget.change(path, { op: '近期目标', amount: '1000', days: '0', label: '', revision: '3' }, now), false);
    assert.equal(budget.change(path, { op: '近期目标', amount: '1000', days: '366', label: '', revision: '3' }, now), false);
    assert.equal(budget.change(path, { op: '近期目标', amount: '1000', days: '3', label: 'a'.repeat(33), revision: '3' }, now), false);
    assert.equal(budget.change(path, { op: '近期目标', amount: '1000', days: '3', label: 'x' + nl + 'y', revision: '3' }, now), false);
    assert.equal(budget.change(path, { op: '近期目标', amount: '1000', days: '3', label: 'x' + tab + 'y', revision: '3' }, now), false);
    assert.equal(budget.change(path, { op: '近期目标', amount: '1000', days: '3', label: 'x'.repeat(32), revision: '3' }, now), true);
    p = budget.snapshot(path, now);
    assert.equal(p.goal, 1000);
    assert.equal(p.days, 3);
    assert.equal(p.until, now + 3 * 86400);
    assert.equal(p.label, 'x'.repeat(32));
    assert.equal(p.source, '面板');
    assert.equal(p.rev, 4);

    // 结束目标
    assert.equal(budget.change(path, { op: '结束目标', revision: '4' }, now + 10), true);
    p = budget.snapshot(path, now + 10);
    assert.equal(p.goal, 0);
    assert.equal(p.days, 0);
    assert.equal(p.until, 0);
    assert.equal(p.label, '');
    assert.equal(p.source, '');
    assert.equal(p.rev, 5);
    assert.equal(p.floor, 420);
    assert.equal(budget.change(path, { op: '结束目标', revision: '5' }, now + 20), false);
    assert.equal(budget.snapshot(path, now + 20).rev, 5);

    // personal 来源与标签去除首尾空白
    assert.equal(budget.change(
      path,
      { op: '近期目标', amount: '1500', days: '7', label: '  旅行  ', revision: '5' },
      now + 30,
      { personal: true },
    ), true);
    p = budget.snapshot(path, now + 30);
    assert.equal(p.goal, 1500);
    assert.equal(p.label, '旅行');
    assert.equal(p.source, '自己');
    assert.equal(p.until, now + 30 + 7 * 86400);
    assert.equal(p.rev, 6);
    assert.equal(budget.change(path, { op: '结束目标', revision: '6' }, now + 40, { personal: true }), true);
    assert.equal(budget.snapshot(path, now + 40).rev, 7);

    // 传入现有连接时使用外层事务
    db.exec('BEGIN IMMEDIATE');
    assert.equal(budget.change(
      path,
      { op: '调整储备', amount: '500', revision: '7' },
      now + 50,
      { connection: db },
    ), true);
    db.exec('COMMIT');
    assert.equal(budget.snapshot(path, now + 50).floor, 500);
    assert.equal(budget.snapshot(path, now + 50).rev, 8);

    // 摘要（UTC+8）
    assert.equal(budget.summary({ floor: 420, goal: 0, until: 0 }), '基础储备420贝，暂无个人近期目标。');
    const until = Date.UTC(2026, 0, 1, 16, 30) / 1000;
    assert.equal(
      budget.summary({ floor: 300, goal: 1200, until }),
      '基础储备300贝，近期希望钱包合计达到1200贝，至北京时间2026-01-02 00:30。和长期规划取较高值，不重复相加。',
    );
  } finally {
    db.close();
  }
});

test('预算：offer 工具绑定与回合内更新', async () => {
  const { path, db } = openBridgeDb('budget-offer');
  try {
    putBridgeRow(db, budget.KEY, { floor: 300, rev: 0, base_at: 0 });
    const extras = new Map();
    const event = {
      isolated_task: false,
      get_extra: (k) => extras.get(k),
      set_extra: (k, v) => extras.set(k, v),
    };
    let active = true;
    const tide = {
      _active: () => active,
      store: { path },
      space: { permits: () => true },
      _panel_balance: async () => null,
    };
    const request = { func_tool: { get_tool: () => null } };
    assert.equal(await budget.offer(tide, event, request, new Set([budget.NAME])), null);
    active = false;
    assert.equal(await budget.offer(tide, event, request, new Set()), null);
    active = true;
    assert.equal(await budget.offer(tide, event, { func_tool: null }, new Set()), null);
    const tool = await budget.offer(tide, event, request, []);
    assert.ok(tool);
    assert.equal(tool.name, budget.NAME);
    assert.equal(event.get_extra('_tide_budget_bound'), tool);
    assert.deepEqual(tool.parameters.required, ['action']);
    assert.equal(tool.parameters.properties.amount.maximum, budget.MAX);
    assert.equal(tool.parameters.properties.days.maximum, 365);

    assert.match(await tool.handler(event, 'read'), /^基础储备300贝，暂无个人近期目标。$/);
    assert.equal(await tool.handler({}, 'read'), '此处不能调整预算。');
    assert.equal(
      await tool.handler(event, 'set', 0, 3, ''),
      '请用正整数指定钱包总目标和有效天数（1 到 365 天）。',
    );
    assert.equal(
      await tool.handler(event, 'set', 1000.5, 3, ''),
      '请用正整数指定钱包总目标和有效天数（1 到 365 天）。',
    );
    assert.equal(
      await tool.handler(event, 'set', 1000, 3, 'x' + String.fromCharCode(10)),
      '请用正整数指定钱包总目标和有效天数（1 到 365 天）。',
    );
    assert.equal(await tool.handler(event, 'clear', 10), '结束目标不需要金额或期限。');
    const setMsg = await tool.handler(event, 'set', 1000, 3, ' 旅行 ');
    assert.match(setMsg, /^已更新自己的预算计划，钱包没有变动。基础储备300贝/);
    let p = budget.snapshot(path, Date.now() / 1000);
    assert.equal(p.goal, 1000);
    assert.equal(p.days, 3);
    assert.equal(p.label, '旅行');
    assert.equal(p.source, '自己');
    assert.equal(p.rev, 1);
    // 本轮再次修改被拒绝
    assert.match(
      await tool.handler(event, 'set', 1200, 3, ''),
      /^本轮已修改或预算有更新，未覆盖。/,
    );

    const tool2 = await budget.offer(tide, event, request, new Set());
    assert.ok(tool2);
    assert.match(
      await tool2.handler(event, 'set', 1000, 3, ' 旅行 '),
      /^已是这项目标，未重新计时。基础储备300贝/,
    );
    assert.equal(await tool2.handler(event, 'other'), '只支持读取、设定和结束。');
    assert.match(
      await tool2.handler(event, 'clear'),
      /^已更新自己的预算计划，钱包没有变动。基础储备300贝，暂无个人近期目标。$/,
    );

    // 孤立任务附带提示
    putBridgeRow(db, budget.KEY, { floor: 300, rev: 0, base_at: 0 });
    const extras2 = new Map();
    const event2 = {
      isolated_task: true,
      get_extra: (k) => extras2.get(k),
      set_extra: (k, v) => extras2.set(k, v),
    };
    const request2 = { func_tool: { get_tool: () => null }, extra_user_content_parts: [] };
    const tool3 = await budget.offer(tide, event2, request2, new Set());
    assert.ok(tool3);
    assert.equal(request2.extra_user_content_parts.length, 1);
    assert.match(request2.extra_user_content_parts[0].text, /有自己的近期开销打算时可用 tide_budget/);
  } finally {
    db.close();
  }
});

test('注意力容量：merge、arrive、advance', () => {
  const rows = [];
  capacity.merge(rows, 10, 20);
  assert.deepEqual(rows, [[10, 20]]);
  capacity.merge(rows, 30, 30);
  assert.deepEqual(rows, [[10, 20]]);
  capacity.merge(rows, 15, 25);
  assert.deepEqual(rows, [[10, 25]]);
  capacity.merge(rows, 22, 26);
  assert.deepEqual(rows, [[10, 26]]);
  capacity.merge(rows, 30, 40);
  assert.deepEqual(rows, [[10, 26], [30, 40]]);
  capacity.merge(rows, 29, 45);
  assert.deepEqual(rows, [[10, 26], [30, 45]]);
  capacity.merge(rows, 50, 40);
  assert.deepEqual(rows, [[10, 26], [30, 45]]);

  const s = {};
  capacity.arrive(s, 1000, false, '', 1380, 480);
  assert.deepEqual(s, {
    attention: { debt: 0, lost: [], spans: [], blocked_to: 0, recovered: 0, bed: 1380, span: 480 },
  });
  const s2 = { rest_plan: { sleep: true, end: 5000 } };
  capacity.arrive(s2, 2000, true, '来信', 1380, 480);
  assert.equal(s2.attention.wake, 2000);
  assert.equal(s2.attention.source, '来信');
  assert.equal(s2.attention.nap_end, 5000);
  assert.deepEqual(s2.attention.spans, [[2000, 2480]]);
  capacity.arrive(s2, 2200, true, '再次', 1380, 480);
  assert.equal(s2.attention.wake, 2200);
  assert.equal(s2.attention.source, '再次');
  assert.deepEqual(s2.attention.spans, [[2000, 2680]]);
  const s3 = { rest_plan: { sleep: false, end: 5000 } };
  capacity.arrive(s3, 100, true, '', 0, 0);
  assert.equal(s3.attention.nap_end, 0);
  const s4 = {};
  capacity.advance(s4, 0, 100, false, true);
  assert.deepEqual(s4, {});

  const a = 1000000;
  // 锁定中睡眠恢复，分钟后刚好到 blocked_to 解锁
  const lock = { at: a, until: a + 10000, attention: { debt: 0, lost: [], spans: [], blocked_to: a + 1000, recovered: 0 } };
  capacity.advance(lock, a, a + 400, true, false);
  assert.equal(lock.attention.recovered, 400);
  assert.equal(lock.attention.blocked_to, a + 1000);
  assert.equal(lock.attention.debt, 0);
  assert.deepEqual(lock.attention.spans, [[a, a + 400]]);
  capacity.advance(lock, a + 400, a + 1000, true, false);
  assert.equal(lock.attention.recovered, 1000);
  assert.equal(lock.attention.blocked_to, 0);
  assert.deepEqual(lock.attention.spans, [[a, a + 1000]]);

  // 锁定中睡眠恢复达到 RECOVERY 提前解锁
  const early = { at: a, until: a + 10000, attention: { debt: 0, lost: [], spans: [], blocked_to: a + 5000, recovered: 0 } };
  capacity.advance(early, a, a + 1800, true, false);
  assert.equal(early.attention.recovered, 1800);
  assert.equal(early.attention.blocked_to, 0);
  assert.deepEqual(early.attention.spans, [[a, a + 1800]]);

  // 债务较大时 needed 取 debt-(HEAVY-RECOVERY)
  const heavyLock = { at: a, until: a + 10000, attention: { debt: 6000, lost: [[a - 10, a]], spans: [], blocked_to: a + 5000, recovered: 0 } };
  capacity.advance(heavyLock, a, a + 2000, true, false);
  assert.equal(heavyLock.attention.recovered, 2000);
  assert.equal(heavyLock.attention.blocked_to, a + 5000);
  assert.equal(heavyLock.attention.debt, 4000);
  assert.deepEqual(heavyLock.attention.spans, [[a, a + 2000]]);

  // 清醒夜间缺失达到 HEAVY：启动 24h 锁定并产生保护区间
  const missed = { at: a, until: a + 10000, attention: { debt: 0, lost: [], spans: [], blocked_to: 0, recovered: 99 } };
  capacity.advance(missed, a, a + 6000, false, true);
  assert.deepEqual(missed.attention.lost, [[a, a + 6000]]);
  assert.equal(missed.attention.debt, 6000);
  assert.equal(missed.attention.blocked_to, a + 6000 + 86400);
  assert.equal(missed.attention.recovered, 0);
  assert.deepEqual(missed.attention.spans, [[a + 5400, a + 6000]]);

  // nap_end 截断与 lost 区间延续
  const nap = { at: a, until: a + 10000, attention: { debt: 0, lost: [], spans: [], blocked_to: 0, recovered: 0, nap_end: a + 300 } };
  capacity.advance(nap, a, a + 200, false, false);
  assert.deepEqual(nap.attention.lost, [[a, a + 200]]);
  assert.equal(nap.attention.debt, 200);
  capacity.advance(nap, a + 200, a + 500, false, false);
  assert.deepEqual(nap.attention.lost, [[a, a + 300]]);
  assert.equal(nap.attention.debt, 300);
  assert.equal(nap.attention.blocked_to, 0);

  // 睡眠时债务衰减
  const decay = { at: a, until: a + 10000, attention: { debt: 1000, lost: [[a - 100, a]], spans: [], blocked_to: 0, recovered: 0 } };
  capacity.advance(decay, a, a + 300, true, false);
  assert.equal(decay.attention.debt, 700);
  assert.deepEqual(decay.attention.lost, [[a - 100, a]]);

  // 旧 lost 超过 24h 后清零并剔除
  const old = { at: a, until: a + 10000, attention: { debt: 900, lost: [[a - 100000, a - 86401]], spans: [], blocked_to: 0, recovered: 0 } };
  capacity.advance(old, a, a + 1, true, false);
  assert.equal(old.attention.debt, 0);
  assert.deepEqual(old.attention.lost, []);

  // spans 保留 93 天
  const keep = {
    at: a,
    until: a + 10000,
    attention: {
      debt: 0,
      lost: [],
      spans: [[a - 1000, a - 93 * 86400], [a - 500, a - 93 * 86400 + 1]],
      blocked_to: 0,
      recovered: 0,
    },
  };
  capacity.advance(keep, a, a, true, false);
  assert.deepEqual(keep.attention.spans, [[a - 500, a - 93 * 86400 + 1]]);
});

test('注意力容量：overlap 与 describe 相位/取整', () => {
  assert.equal(capacity.overlap([[10, 20], [30, 50]], 15, 40), 15);
  assert.equal(capacity.overlap([], 0, 10), 0);
  assert.equal(capacity.overlap([[10, 20]], 20, 30), 0);
  assert.equal(capacity.overlap([[10, 20]], 0, 100), 10);

  const now = 500000;
  const normal = capacity.describe({ at: now, until: now + 1000, attention: {} }, { need: 20, inertia: 0 });
  assert.deepEqual(normal, {
    level: '正常清醒',
    locked: false,
    until: 0,
    severe: false,
    loss: 0,
    continuous: 0,
    unrested: 0,
    source: '',
    wake: 0,
    remaining_sleep: 0,
    attention: 87,
  });
  // 无 attention 且 inertia 为真 -> 恢复中；92.5 半数取偶为 92
  const inertia = capacity.describe({ at: now, until: now + 1000 }, { need: 10, inertia: 1 });
  assert.equal(inertia.level, '恢复中');
  assert.equal(inertia.attention, 92);
  // 阈值相位
  assert.equal(capacity.describe({ at: now, until: now + 1000 }, { need: 70, inertia: 0 }).level, '明显疲惫');
  assert.equal(capacity.describe({ at: now, until: now + 1000 }, { need: 70, inertia: 0 }).attention, 54);
  assert.equal(capacity.describe({ at: now, until: now + 1000 }, { need: 69, inertia: 0 }).level, '轻度困倦');
  assert.equal(capacity.describe({ at: now, until: now + 1000 }, { need: 47, inertia: 0 }).level, '正常清醒');
  // 严重缺觉
  const severe = capacity.describe(
    {
      at: now,
      until: now + 3600,
      attention: {
        debt: 4000,
        recovered: 0,
        lost: [[now - 7200, now]],
        spans: [],
        blocked_to: now + 1800,
        wake: 0,
        source: '来信',
      },
    },
    { need: 80, inertia: 0 },
  );
  assert.equal(severe.level, '严重缺觉');
  assert.equal(severe.locked, true);
  assert.equal(severe.until, now + 1800);
  assert.equal(severe.severe, true);
  assert.equal(severe.loss, 120);
  assert.equal(severe.continuous, 120);
  assert.equal(severe.unrested, 66);
  assert.equal(severe.source, '来信');
  assert.equal(severe.remaining_sleep, 30);
  assert.equal(severe.attention, 26);
  // 刚被吵醒：brief 锁与 30 点扣减；24.5 半数取偶为 24
  const briefWake = now - 100;
  const brief = capacity.describe(
    {
      at: now,
      until: now + 10000,
      attention: { wake: briefWake, source: '来信', debt: 0, lost: [], blocked_to: 0, recovered: 0 },
    },
    { need: 70, inertia: 0 },
  );
  assert.equal(brief.level, '刚被吵醒');
  assert.equal(brief.locked, true);
  assert.equal(brief.until, briefWake + capacity.WAKE);
  assert.equal(brief.severe, false);
  assert.equal(brief.remaining_sleep, 0);
  assert.equal(brief.attention, 24);
});

test('注意力容量：intervals/windows 从 snapshot 投影且不写库', () => {
  const emptyPath = freshPath('capacity-empty');
  const empty = openDb(emptyPath);
  try {
    assert.deepEqual(capacity.intervals(empty, 1000), [[], []]);
    empty.exec('CREATE TABLE snapshot(id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    assert.deepEqual(capacity.intervals(empty, 1000), [[], []]);
    putSnapshot(empty, { at: 1000, until: 2000 });
    assert.deepEqual(capacity.intervals(empty, 1000), [[], []]);
  } finally {
    empty.close();
  }

  const { db } = openBridgeDb('capacity-snap');
  try {
    db.exec('CREATE TABLE IF NOT EXISTS snapshot(id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    const base = Date.UTC(2026, 0, 1, 12, 0) / 1000; // UTC+8 20:00
    const bed = 1380;
    const span = 480;
    const state = {
      at: base,
      until: base + 10000,
      night: 0,
      tracked: base,
      interruptions: [],
      sleep_spans: [],
      rest_plan: {},
      world_enabled: false,
      attention: { debt: 0, lost: [], spans: [], blocked_to: 0, recovered: 0, bed, span },
    };
    putSnapshot(db, state);
    const before = db.prepare('SELECT value FROM snapshot WHERE id=1').get().value;
    const now = base + 4 * 3600; // UTC+8 次日 00:00，跨入 23:00 夜间睡眠
    const [spans, sleeps] = capacity.intervals(db, now);
    assert.deepEqual(spans, []);
    assert.deepEqual(sleeps, [[base + 3 * 3600, base + 4 * 3600]]);
    assert.deepEqual(capacity.windows(db, now), []);
    assert.equal(db.prepare('SELECT value FROM snapshot WHERE id=1').get().value, before);

    // 锁定期投影出 spans
    const state2 = {
      at: base,
      until: base + 10000,
      night: 0,
      tracked: base,
      interruptions: [],
      sleep_spans: [],
      rest_plan: {},
      world_enabled: false,
      attention: { debt: 0, lost: [], spans: [], blocked_to: base + 1800, recovered: 0, bed, span },
    };
    putSnapshot(db, state2);
    const [spans2, sleeps2] = capacity.intervals(db, base + 600);
    assert.deepEqual(spans2, [[base, base + 600]]);
    assert.deepEqual(sleeps2, []);
    assert.deepEqual(capacity.windows(db, base + 600), [[base, base + 600]]);

    // rest_plan 自主睡眠投影
    const state3 = {
      at: base,
      until: base,
      night: 0,
      tracked: base,
      interruptions: [],
      sleep_spans: [],
      rest_plan: { sleep: true, start: base, end: base + 3600 },
      world_enabled: false,
      attention: { debt: 0, lost: [], spans: [], blocked_to: 0, recovered: 0, bed, span },
    };
    putSnapshot(db, state3);
    const [spans3, sleeps3] = capacity.intervals(db, base + 1800);
    assert.deepEqual(spans3, []);
    assert.deepEqual(sleeps3, [[base, base + 1800]]);
  } finally {
    db.close();
  }
});

test('drive：checkpoint 净压力、工钱结算与样本采样', () => {
  const { db } = openBridgeDb('drive-checkpoint');
  try {
    const now0 = 1800000000;
    const key = 'scopeA';
    drive.checkpoint(db, key, now0, { cash: 500, floor: 300, wage_events: [] }, 0, false);
    let st = readBridgeRow(db, 'progress:' + key);
    assert.deepEqual(st, {
      since: now0,
      seen: {},
      last: null,
      raw: 0,
      net: 0,
      samples: [[now0, 0, 500]],
      working: false,
    });
    assert.equal(Object.hasOwn(st, 'last'), true);

    const now1 = now0 + 60;
    const stamp = now1 - 20;
    drive.checkpoint(db, key, now1, { cash: 200, floor: 300, wage_events: [[stamp, 81]] }, 40, false);
    st = readBridgeRow(db, 'progress:' + key);
    const ident = String(Math.floor(stamp / 60));
    assert.deepEqual(st, {
      since: now0,
      seen: { [ident]: stamp },
      last: [stamp, 81, 18],
      raw: 40,
      net: 22,
      samples: [[now0, 0, 500], [now1, 22, 200]],
      working: false,
    });

    // 同分钟已见工钱不重复结算；样本值未变且间隔 <300 不追加
    const now2 = now1 + 10;
    drive.checkpoint(db, key, now2, { cash: 200, floor: 300, wage_events: [[stamp, 81]] }, 40, false);
    st = readBridgeRow(db, 'progress:' + key);
    assert.equal(st.net, 22);
    assert.equal(st.samples.length, 2);
    assert.deepEqual(st.last, [stamp, 81, 18]);
    assert.deepEqual(st.seen, { [ident]: stamp });

    // seen 过期过滤、无效工钱跳过、结算
    const keyC = 'scopeC';
    const now = 1800050000;
    putBridgeRow(db, 'progress:' + keyC, {
      since: now - 1000,
      seen: { old: now - 90000, recent: now - 100 },
      last: null,
      raw: 10,
      net: 20,
      samples: [[now - 200, 15, 50]],
      working: true,
    });
    drive.checkpoint(
      db,
      keyC,
      now,
      { cash: 50, floor: 300, wage_events: [[now - 200, 0], [now - 1000, 50], [now - 50, 100]] },
      40,
      false,
    );
    st = readBridgeRow(db, 'progress:' + keyC);
    assert.equal(st.seen.old, undefined);
    assert.equal(st.seen.recent, now - 100);
    assert.equal(st.seen[String(Math.floor((now - 50) / 60))], now - 50);
    assert.deepEqual(st.last, [now - 50, 100, 18]);
    assert.equal(st.net, 32);
    assert.equal(st.raw, 40);
    assert.equal(st.working, false);
    assert.equal(st.since, now - 1000);
    assert.equal(st.samples.length, 2);
    assert.equal(st.samples[1][1], 32);
    assert.equal(st.samples[1][2], 50);

    // 现金恢复至 floor 以上：net 归零且 since 重置
    const keyD = 'scopeD';
    putBridgeRow(db, 'progress:' + keyD, {
      since: now - 500,
      seen: {},
      last: null,
      raw: 0,
      net: 50,
      samples: [],
      working: false,
    });
    drive.checkpoint(db, keyD, now, { cash: 300, floor: 300, wage_events: [] }, 30, false);
    st = readBridgeRow(db, 'progress:' + keyD);
    assert.equal(st.net, 0);
    assert.equal(st.since, now);
    assert.deepEqual(st.samples, [[now, 0, 300]]);
  } finally {
    db.close();
  }
});

test('drive：project 样本窗口、缺口与最近结算', () => {
  const { db } = openBridgeDb('drive-project');
  try {
    const now = 1800000000;
    putBridgeRow(db, 'progress:p1', {
      raw: 80,
      net: 40,
      samples: [[now - 200, 30, 100], [now - 50, 40, 100]],
      last: [now - 1000, 36, 9],
    });
    const v1 = { cash: 100 };
    drive.project(db, 'p1', now, v1, 80);
    assert.deepEqual(v1.progress, {
      raw: 80,
      net: 40,
      delta: 10,
      minutes: 3,
      gap_change: 0,
      last: [now - 1000, 36, 9],
    });

    const v2 = { cash: 90 };
    drive.project(db, 'p1', now, v2, 90);
    assert.equal(v2.progress.net, 90);
    assert.equal(v2.progress.delta, 60);
    assert.equal(v2.progress.minutes, 3);
    assert.equal(v2.progress.gap_change, 10);

    putBridgeRow(db, 'progress:p2', {
      raw: 80,
      net: 40,
      samples: [[now - 400, 30, 100]],
      last: [now - 86400, 1, 2],
    });
    const v3 = { cash: 77 };
    drive.project(db, 'p2', now, v3, 80);
    assert.deepEqual(v3.progress, {
      raw: 80,
      net: 40,
      delta: null,
      minutes: 0,
      gap_change: null,
      last: null,
    });

    putBridgeRow(db, 'progress:p3', {
      raw: 80,
      net: 40,
      samples: [[now + 50, 10, 10], [now - 100, 30, 100]],
      last: [now + 10, 1, 2],
    });
    const v4 = {};
    drive.project(db, 'p3', now, v4, 80);
    assert.deepEqual(v4.progress, {
      raw: 80,
      net: 40,
      delta: 10,
      minutes: 1,
      gap_change: null,
      last: null,
    });

    putBridgeRow(db, 'progress:p4', { raw: 150, samples: [], last: null });
    const v5 = { cash: 50 };
    drive.project(db, 'p4', now, v5, 150);
    assert.equal(v5.progress.net, 100);
    assert.equal(v5.progress.delta, null);
    assert.equal(v5.progress.minutes, 0);
    assert.equal(v5.progress.gap_change, null);
    assert.equal(v5.progress.last, null);

    putBridgeRow(db, 'progress:p5', {
      raw: 20,
      net: 10,
      samples: [[now - 800, 10, 10], [now - 200, 20, 20]],
      last: null,
    });
    const v6 = { cash: 20 };
    drive.project(db, 'p5', now, v6, 20);
    assert.equal(v6.progress.delta, null);
    assert.equal(v6.progress.minutes, 0);
    assert.equal(v6.progress.gap_change, null);
  } finally {
    db.close();
  }
});

test('drive：amount 口径与 outlook 文本', () => {
  const v1 = { progress: { net: 12 }, recovery: 3, working: true, work_fault: false };
  assert.equal(drive.amount(v1), 8);
  assert.equal(v1.progress.temporary, 4);

  const v2 = { progress: { net: 12 }, recovery: 10, working: true, work_fault: true };
  assert.equal(drive.amount(v2), 12);
  assert.equal(v2.progress.temporary, 0);

  const v3 = { hours: [5, 2, 9], working: false };
  assert.equal(drive.amount(v3), 16);
  assert.equal(v3.progress, undefined);

  const v4 = { hours: [10], working: true };
  assert.equal(drive.amount(v4), 16);

  const view = {
    progress: { minutes: 20, delta: 0, last: [100, 81, 18] },
    cash: 200,
    floor: 300,
    extra: true,
    working: false,
    work_fault: false,
  };
  const expected = [
    '总负担未截断约120，超出量表20',
    '近20分钟资金压力变化+0点',
    '最近一笔确认工钱81贝，结算时缓解18点，不能再次领取',
    '这里暂未核实机会。若愿意改善，可查附近地点、利用已有资源或重新安排开销；比较路程、净收益和时间。若暂缓，什么变化值得重看？',
    '和别人商量与自己的进度可分别考虑。若已有可做的选择，区分先落实还是等答复；没有受理回执，进度仍是打算。',
  ].join('。');
  assert.equal(drive.outlook(view, 120.5, false), expected);
  assert.equal(
    drive.outlook(view, 120.5, true),
    [
      '总负担未截断约120，超出量表20',
      '近20分钟资金压力变化+0点',
      '最近一笔确认工钱81贝，结算时缓解18点，不能再次领取',
      '和别人商量与自己的进度可分别考虑。若已有可做的选择，区分先落实还是等答复；没有受理回执，进度仍是打算。',
    ].join('。'),
  );
  assert.equal(
    drive.outlook({ progress: { minutes: 14, delta: -5 }, cash: 400, floor: 300 }, 50, false),
    '',
  );
  assert.equal(
    drive.outlook({ progress: { minutes: 15, delta: -5 }, cash: 400, floor: 300 }, 50, false),
    '近15分钟资金压力变化-5点',
  );
  assert.equal(
    drive.outlook({ progress: {}, cash: 100, floor: 300, extra: true, working: true }, 50, false),
    '',
  );
  assert.equal(
    drive.outlook({ progress: {}, cash: 100, floor: 300, extra: true, working: false, work_fault: true }, 50, false),
    '',
  );
  assert.equal(
    drive.outlook({ progress: {}, cash: 100, floor: 300, extra: false }, 50, false),
    '',
  );
  assert.equal(
    drive.outlook({ progress: {}, cash: null, floor: 300, extra: true }, 50, false),
    '',
  );
  assert.equal(
    drive.outlook({ progress: {}, cash: 300, floor: 300, extra: true }, 50, false),
    '',
  );
  // 121.5 / 21.5 半数取偶 -> 122 / 22
  assert.equal(
    drive.outlook({ progress: {}, cash: 400, floor: 300 }, 121.5, false),
    '总负担未截断约122，超出量表22',
  );
});

test('drive：trace 时间线过滤与截断', () => {
  const plugin = { receipt_scope: 'scope1', _drive_trace: [] };
  drive.trace(plugin, 'scope1', '工具返回', 'hello', 100000);
  assert.deepEqual(plugin._drive_trace, [['scope1', 100000, '工具返回', 'hello']]);
  drive.trace(plugin, 'other', 'x', 'y', 100000);
  assert.equal(plugin._drive_trace.length, 1);

  const base = 200000;
  plugin._drive_trace = [
    ['scope1', base - 86400, 'a', 'old-eq'],
    ['scope1', base - 86401, 'a', 'old'],
    ['scope1', base + 1, 'a', 'future'],
    ['scope2', base - 1, 'a', 'otherkey'],
    ['scope1', base - 100, 'a', 'keep'],
  ];
  drive.trace(plugin, 'scope1', 'k', 'd', base);
  assert.deepEqual(plugin._drive_trace, [
    ['scope1', base - 100, 'a', 'keep'],
    ['scope1', base, 'k', 'd'],
  ]);

  const many = Array.from({ length: 70 }, (_, i) => ['scope1', base - 100 + i, 'k', 'v' + i]);
  plugin._drive_trace = many;
  drive.trace(plugin, 'scope1', 'k', 'last', base);
  assert.equal(plugin._drive_trace.length, 64);
  assert.equal(plugin._drive_trace[0][1], base - 93);
  assert.equal(plugin._drive_trace[63][3], 'last');

  const emoji = '😀'.repeat(300);
  drive.trace(plugin, 'scope1', 'k', emoji, base);
  const tail = plugin._drive_trace[plugin._drive_trace.length - 1];
  assert.equal([...tail[3]].length, 280);
  assert.equal(tail[3], '😀'.repeat(280));
});

test('drive：observed 回执分类与 actors 记录', () => {
  const { path, db } = openBridgeDb('drive-observed');
  try {
    const plugin = { receipt_scope: 'scopeO', store: { path }, _drive_trace: [] };
    const makeEvent = (key) => ({ get_extra: (k) => (k === '_world_key' ? key : undefined) });
    const result = (text, isError = false) => ({ content: [{ text }], isError });
    const last = () => plugin._drive_trace[plugin._drive_trace.length - 1];

    drive.observed(plugin, makeEvent('wrong'), 'mcp__world__world_go', {}, result('ok'));
    assert.equal(plugin._drive_trace.length, 0);

    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__world_go', {}, result('已到达'));
    assert.equal(last()[0], 'scopeO');
    assert.equal(last()[2], '工具返回');
    assert.equal(last()[3], '行程查询或出发，不代表已到达');
    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__world_find', {}, result('找到'));
    assert.equal(last()[3], '查找地点或机会');
    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__world_guide', {}, result('规则'));
    assert.equal(last()[3], '查询规则');
    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__world_say', {}, result('说了'));
    assert.equal(last()[3], '交流，不代表已执行或付款');
    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__other', {}, result('未知'));
    assert.equal(last()[3], '交流，不代表已执行或付款');

    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__world_do', {}, result('你执行了，未执行完全'));
    assert.equal(last()[2], '未核实');
    assert.equal(last()[3], '没有确认结果，不计改善');
    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__world_do', {}, result('正常结果', true));
    assert.equal(last()[2], '未核实');
    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__world_do', {}, result(''));
    assert.equal(last()[2], '未核实');

    const receiptText = '好的，你开始整理货架，花了 12 贝，还剩 188 贝。';
    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__world_do', {}, result(receiptText));
    assert.equal(last()[2], '本人回执');
    assert.equal(last()[3], '本人 · 整理货架 · 支出12贝');
    let rows = readBridgeRow(db, 'actors:scopeO').rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0][1], '本人 · 整理货架 · 支出12贝');
    assert.equal(rows[0][2], '188');
    assert.equal(typeof rows[0][0], 'number');

    // 180 秒内相同回执去重
    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__world_do', {}, result(receiptText));
    rows = readBridgeRow(db, 'actors:scopeO').rows;
    assert.equal(rows.length, 1);

    // 过滤 3 天前记录；ASCII 逗号也匹配；非数字现金存字符串
    const stamp = Math.trunc(Date.now() / 1000);
    putBridgeRow(db, 'actors:scopeO', {
      rows: [[stamp - 300000, 'old', '1'], [stamp - 100, 'recent', '2']],
    });
    drive.observed(plugin, makeEvent('scopeO'), 'mcp__world__world_do', {}, result('你买了面包，花了 5 贝,还剩 95 贝'));
    assert.equal(last()[3], '本人 · 面包 · 支出5贝');
    rows = readBridgeRow(db, 'actors:scopeO').rows;
    assert.equal(rows.length, 2);
    assert.equal(rows[0][1], 'recent');
    assert.equal(rows[1][1], '本人 · 面包 · 支出5贝');
    assert.equal(rows[1][2], '95');

    drive.observed(
      plugin,
      makeEvent('scopeO'),
      'mcp__world__world_do',
      { id: 'work' },
      result('你开始系统重启，花了 5 贝，还剩 10 贝。'),
    );
    assert.equal(last()[2], '工具返回');
    assert.equal(last()[3], '已尝试，结算另核');
    drive.observed(
      plugin,
      makeEvent('scopeO'),
      'mcp__world__world_do',
      {},
      result('你买了ABCDE工具，花了 5 贝，还剩 10 贝。'),
    );
    assert.equal(last()[2], '工具返回');
    assert.equal(last()[3], '现场操作返回，结果以回执为准');
  } finally {
    db.close();
  }
});

test('drive：diary 仅输出近三小时最近八条证据', () => {
  const { path, db } = openBridgeDb('drive-diary');
  try {
    const now = Date.UTC(2026, 0, 1, 12, 0) / 1000; // UTC+8 20:00
    assert.equal(drive.diary(path, '', now), '');
    putBridgeRow(db, 'actors:k1', {
      rows: [
        [now - 10801, 'r-old'],
        [now - 100, 'r1'],
        [now - 10800, 'r-edge'],
        [now - 5000, 'r2'],
        [now + 10, 'future'],
      ],
    });
    assert.equal(drive.diary(path, 'k1', now), '01-01 19:58 r1；01-01 18:36 r2');

    const boundary = Date.UTC(2025, 11, 31, 16, 0) / 1000; // UTC+8 2026-01-01 00:00
    putBridgeRow(db, 'actors:k2', { rows: [[boundary, 'midnight']] });
    assert.equal(drive.diary(path, 'k2', boundary + 100), '01-01 00:00 midnight');

    const manyRows = [];
    for (let i = 0; i < 9; i++) manyRows.push([now - 999 - i, 'r' + (i + 1)]);
    putBridgeRow(db, 'actors:k3', { rows: manyRows });
    assert.equal(
      drive.diary(path, 'k3', now),
      ['r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9'].map((x) => '01-01 19:43 ' + x).join('；'),
    );

    const emptyPath = freshPath('drive-diary-empty');
    assert.equal(drive.diary(emptyPath, 'nobody', now), '');
  } finally {
    db.close();
  }
});
