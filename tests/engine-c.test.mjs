import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const TMP = join(process.cwd(), 'tests', '.tmp', 'engine-c');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

const inner = await import('../lib/inner.js');
const audit = await import('../lib/audit.js');
const bal = await import('../lib/balance.js');
const { openDb } = await import('../lib/db.js');

const NOW = Math.floor(Date.UTC(2026, 11, 28, 4, 0, 0) / 1000); // 2026-12-28 12:00 UTC+8
function withDb(path, fn) {
  const db = openDb(path);
  try { return fn(db); } finally { db.close(); }
}
function fmt8(sec) {
  const d = new Date((sec + 8 * 3600) * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

// ================================================================ inner

test('inner：WORDS/LEVEL、interpret 白名单与 signature 签名', () => {
  assert.ok(inner.WORDS.includes('欢喜'));
  assert.ok(!inner.WORDS.includes('开心'));
  assert.equal(inner.WORDS.length, 58);
  assert.deepEqual(inner.LEVEL, ['一点', '有些', '明显', '强烈']);
  assert.equal(inner.interpret('[["欢喜","一点"],["失落","明显"]]'), '一点欢喜、明显失落');
  assert.equal(inner.interpret('[["欢喜","一点"],["欢喜","强烈"]]'), '');
  assert.equal(inner.interpret('[["开心","一点"]]'), '');
  assert.equal(inner.interpret('[["欢喜","非常"]]'), '');
  assert.equal(inner.interpret('[]'), '');
  assert.equal(inner.interpret(JSON.stringify([['平静', '一点'], ['放松', '有些'], ['满足', '明显'], ['安稳', '强烈']])), '');
  assert.equal(inner.interpret(JSON.stringify([['平静', '一点', '多余']])), '');
  assert.equal(inner.interpret('not json'), '');
  assert.equal(inner.interpret(123), '');
  const expected = createHash('sha256').update('{"a": 1, "b": "\\u5f00\\u5fc3"}', 'utf8').digest('hex');
  assert.equal(inner.signature({ b: '开心', a: 1 }), expected);
  assert.equal(inner.signature({ a: 1, b: '开心' }), expected);
  assert.notEqual(inner.signature({ a: 2, b: '开心' }), expected);
  assert.equal(inner.signature({ flag: true, none: null, list: [1, '中'] }), createHash('sha256').update('{"flag": true, "list": [1, "\\u4e2d"], "none": null}', 'utf8').digest('hex'));
});

test('inner：signals 量化与 world 扩展', () => {
  const state = {
    at: NOW, phase: '清醒', pending_sleep: false,
    body: { need: 60, breaks: 5, inertia: 30 },
    drives: { joy: 45, stress: 85, fatigue: 12 },
    capacity: { loss: 47, level: '轻度困倦', locked: true, attention: 66 },
    outlook: { contacts: { '用户': { cause: '连续受到批评' } } },
  };
  const v = {
    review: { nearest: 60, count: 5, urgency: 2 },
    cash: 120, shortfall: 20, free: -30,
    perspective: { load: 55 }, reward: 7,
    hospitality: { 甲: [1, 0], 乙: [0, 2] },
  };
  const s1 = inner.signals(state, v);
  assert.deepEqual(s1, {
    '开心档': 2, '睡眠需求档': 2, '中断': 3, '休息损失分钟': 45,
    '精力状态': '轻度困倦', '最近互动': '连续受到批评', '待补救': 3, '临期': true, '压力档': 4,
  });
  const s2 = inner.signals(state, v, { world: true });
  assert.deepEqual(s2, {
    '开心档': 2, '睡眠需求档': 2, '中断': 3, '休息损失分钟': 45,
    '精力状态': '轻度困倦', '最近互动': '连续受到批评', '待补救': 3, '临期': true,
    '储备': '未达', '现实负担档': 5, '正反馈': 3, '请客差额': -1,
  });
  assert.equal(inner.signals(state, { ...v, cash: null, review: { nearest: null, count: 0, urgency: 0 } }, { world: true })['储备'], '未知');
  assert.equal(inner.signals(state, { ...v, cash: 500, shortfall: 0, free: -1 }, { world: true })['储备'], '周转不足');
  assert.equal(inner.signals(state, { ...v, cash: 500, shortfall: 0, free: 5 }, { world: true })['储备'], '有余量');
  assert.equal(inner.signals(state, { ...v, review: { nearest: 61, count: 1, urgency: 0 } })['临期'], false);
  assert.equal(inner.signals({ ...state, drives: { ...state.drives, joy: -1 } }, v)['开心档'], -1);
});

test('inner：frame 状态帧（含 view 非世界/世界）', () => {
  const state = {
    at: NOW, phase: '清醒', pending_sleep: true,
    body: { need: 50, inertia: 20, breaks: 2 },
    capacity: { locked: false, attention: 88 },
    drives: { joy: 60, stress: 30 },
  };
  const base = { at: NOW, rest: true, model_blocked: false, attention: 88, need: 50, inertia: 20, joy: 60, stress: 30, fatigue: null, interruptions: 2 };
  assert.deepEqual(inner.frame(state, null), base);
  assert.deepEqual(inner.frame({ ...state, phase: '睡眠', pending_sleep: false }, null), { ...base, rest: true });
  assert.deepEqual(inner.frame({ ...state, phase: '清醒', pending_sleep: false }, null), { ...base, rest: false });
  const view = {
    review: { nearest: 30, count: 2, urgency: 3 },
    fresh: true, cash: 500, income: 100, spent: 40, friends_at: 111, working: false,
    at: NOW - 5, body_known: true, active_count: 2, floor: 300, pressure: 4, extra: 2,
  };
  assert.deepEqual(inner.frame(state, view), { ...base, nearest: 30, breaches: 2, urgency: 3, pressure: 3 });
  assert.deepEqual(inner.frame(state, view, { world: true }), {
    ...base, nearest: 30, breaches: 2, urgency: 3, pressure: 9,
    cash: 500, wages: 100, spent: 40, friends_at: 111, work: false, world_at: NOW - 5,
    fresh: true, body_known: true, plans: 2, reserve: 300,
  });
  assert.equal(inner.frame(state, { ...view, fresh: false, cash: 999 }, { world: true }).cash, null);
  assert.equal(inner.frame({ at: NOW, phase: '清醒', drives: { joy: 0, stress: 0 } }, null).attention, null);
});

test('inner：pending/reserve/attempt SQLite 持久化', () => {
  const path = join(TMP, 'inner-bridge.sqlite3');
  assert.deepEqual(inner.pending(path), {});
  inner.reserve(path, '休息', 12345, 'world');
  assert.deepEqual(inner.pending(path), { action: '休息', at: 12345, source: 'world' });
  withDb(path, (db) => {
    const row = db.prepare("select v from tide_bridge where k='rest_pending'").get();
    assert.equal(row.v, '{"action": "休息", "at": 12345, "source": "world"}');
  });
  assert.equal(inner.attempt(path, 'a', 1000), true);
  assert.equal(inner.attempt(path, 'a', 4599), false);
  assert.equal(inner.attempt(path, 'b', 1599), false);
  assert.equal(inner.attempt(path, 'b', 1600), true);
  assert.equal(inner.attempt(path, 'b', 5199), false);
  assert.equal(inner.attempt(path, 'b', 5200), true);
  withDb(path, (db) => {
    assert.deepEqual(JSON.parse(db.prepare("select v from tide_bridge where k='feeling_attempt'").get().v), { token: 'b', at: 5200 });
  });
});

test('inner：learn 折叠每日回执与经验提示', () => {
  const path = join(TMP, 'inner-learn.sqlite3');
  const scope = 'a'.repeat(64);
  withDb(path, (db) => {
    db.exec('CREATE TABLE tide_bridge(k TEXT PRIMARY KEY, v TEXT)');
    db.exec('CREATE TABLE life(id TEXT PRIMARY KEY, kind TEXT, body TEXT, created REAL, expires REAL, status TEXT)');
    db.exec('CREATE TABLE agreement_info(id TEXT PRIMARY KEY,info TEXT NOT NULL)');
    db.exec('CREATE TABLE breaches(id TEXT PRIMARY KEY, stamp REAL, evidence TEXT)');
    db.exec('CREATE TABLE tide_world_history(scope TEXT NOT NULL, id TEXT PRIMARY KEY, stamp REAL NOT NULL, fact TEXT NOT NULL)');
    const add = (id, stamp, row) => db.prepare('INSERT INTO tide_world_history VALUES(?,?,?,?)').run(scope, id, stamp, JSON.stringify(row));
    const buyRow = { text: '买了 1 份饭团，花了 20 贝。', kind: '购入', amount: 20 };
    add('h1', NOW - 3600, buyRow);
    add('h2', NOW - 1000, { ...buyRow });
    const shiftRow = { text: '下班了：在码头打零工（08:00–10:00），处理了 4 件活、没顾上 0 件，拿到 40 贝工钱。', kind: '工资', amount: 40 };
    add('h3', NOW - 7200, shiftRow);
    add('h4', NOW - 7100, { ...shiftRow });
    add('h5', NOW - 7300, { text: 'x'.repeat(301) });
    add('h6', NOW - 7400, { text: '2026-02-30 10:00 买了 1 份饭团，花了 20 贝。' });
    add('h7', NOW - 100 * 86400, { text: '下班了：在码头打零工（08:00–10:00），处理了 4 件活、没顾上 0 件，拿到 40 贝工钱。' });
    const life = db.prepare('INSERT INTO life VALUES(?,?,?,?,?,?)');
    const info = db.prepare('INSERT INTO agreement_info VALUES(?,?)');
    const breach = db.prepare('INSERT INTO breaches VALUES(?,?,?)');
    life.run('ok1', '约定', 'a', NOW - 3600, NOW + 86400, '完成'); info.run('ok1', JSON.stringify({ settled: NOW - 3600 }));
    life.run('ok2', '约定', 'b', NOW - 4000, NOW + 86400, '完成'); info.run('ok2', JSON.stringify({ settled: NOW - 4000 }));
    life.run('ok3', '约定', 'c', NOW - 90000, NOW + 86400, '完成'); info.run('ok3', JSON.stringify({ settled: NOW - 90000 }));
    life.run('ok3b', '约定', 'e', NOW - 86400 - 3600, NOW + 86400, '完成'); info.run('ok3b', JSON.stringify({ settled: NOW - 86400 - 3600 }));
    life.run('bad1', '约定', 'd', NOW - 2 * 86400, NOW + 86400, '失约'); info.run('bad1', '{}'); breach.run('bad1', NOW - 2 * 86400, '超时');
    life.run('bad2', '约定', 'f', NOW - 86400 - 100, NOW + 86400, '失约'); info.run('bad2', '{}'); breach.run('bad2', NOW - 86400 - 100, '超时');
  });
  assert.deepEqual(inner.learn(path, scope, NOW), []);
  assert.deepEqual(inner.learn(path, scope, NOW, { world: false }), []);
  assert.deepEqual(inner.learn(path, '', NOW, { world: true }), []);
  const lessons = inner.learn(path, scope, NOW, { world: true });
  assert.equal(lessons.length, 3);
  const byLabel = Object.fromEntries(lessons.map((l) => [l.label, l]));
  assert.deepEqual(byLabel['同日同名采购（合计至少15贝）'], {
    label: '同日同名采购（合计至少15贝）', days: 1, total: 1, weighted: 0,
    note: '样本还少，暂不推断习惯', stable: false, detail: '单笔0次，多笔1次',
  });
  assert.deepEqual(byLabel['有结算的班次'], {
    label: '有结算的班次', days: 1, total: 1, weighted: 100,
    note: '样本还少，暂不推断习惯', stable: false, detail: '处理完整1次，漏单0次',
  });
  const d = byLabel['有结果的限时约定'];
  assert.equal(d.days, 3);
  assert.equal(d.total, 6);
  assert.equal(d.weighted, 67);
  assert.equal(d.stable, true);
  assert.equal(d.note, '结果有好有坏，先看本次可用时间和干扰');
  assert.equal(d.detail, '按回执兑现4次，失约未补救2次');
  withDb(path, (db) => {
    const row = db.prepare('select v from tide_bridge where k=?').get('habits:' + scope);
    const saved = JSON.parse(row.v);
    assert.ok(saved['2026-12-28']);
    assert.deepEqual(saved['2026-12-28'].repeat, [0, 1]);
    assert.deepEqual(saved['2026-12-28'].shift, [1, 0]);
    // 重放：删除历史回执后旧计数仍被沿用
    db.exec('DELETE FROM tide_world_history');
  });
  const replay = inner.learn(path, scope, NOW, { world: true });
  const replayByLabel = Object.fromEntries(replay.map((l) => [l.label, l]));
  assert.equal(replayByLabel['有结算的班次'].total, 1);
  assert.equal(replayByLabel['同日同名采购（合计至少15贝）'].total, 1);
  assert.equal(replayByLabel['有结果的限时约定'].total, 6);
});

test('inner：learn 稳定分支（多日全成功）', () => {
  const path = join(TMP, 'inner-learn2.sqlite3');
  const scope = 'c'.repeat(64);
  withDb(path, (db) => {
    db.exec('CREATE TABLE tide_bridge(k TEXT PRIMARY KEY, v TEXT)');
    db.exec('CREATE TABLE life(id TEXT PRIMARY KEY, kind TEXT, body TEXT, created REAL, expires REAL, status TEXT)');
    db.exec('CREATE TABLE agreement_info(id TEXT PRIMARY KEY,info TEXT NOT NULL)');
    db.exec('CREATE TABLE breaches(id TEXT PRIMARY KEY, stamp REAL, evidence TEXT)');
    db.exec('CREATE TABLE tide_world_history(scope TEXT NOT NULL, id TEXT PRIMARY KEY, stamp REAL NOT NULL, fact TEXT NOT NULL)');
    const add = (id, stamp, loc, start, end) => db.prepare('INSERT INTO tide_world_history VALUES(?,?,?,?)').run(
      scope, id, stamp,
      JSON.stringify({ text: `下班了：在${loc}打零工（${start}–${end}），处理了 3 件活、没顾上 0 件，拿到 30 贝工钱。`, kind: '工资', amount: 30 }),
    );
    add('s1', NOW - 3600, '码头', '08:00', '10:00');
    add('s2', NOW - 7200, '码头', '10:00', '11:00');
    add('s3', NOW - 86400 - 3600, '书店', '08:00', '09:00');
    add('s4', NOW - 2 * 86400 - 3600, '书店', '10:00', '11:00');
    add('s5', NOW - 1000, '书店', '12:00', '13:00');
  });
  const lessons = inner.learn(path, scope, NOW, { world: true });
  assert.equal(lessons.length, 1);
  assert.deepEqual(lessons[0], {
    label: '有结算的班次', days: 3, total: 5, weighted: 100,
    note: '过往多数处理完整，本次仍需看时间余量', stable: true, detail: '处理完整5次，漏单0次',
  });
});

test('inner：reflect 调用 provider、构造提示并校验输出', async () => {
  let captured = null;
  const provider = {
    text_chat: async (req) => {
      captured = req;
      return { role: 'assistant', completion_text: '  [["欢喜","有些"],["踏实","明显"]]  ', tools_call_name: null, is_chunk: false };
    },
  };
  const values = { '开心档': 2, '压力档': 3, '请客差额': 1 };
  const out = await inner.reflect(provider, '你是一条小鱼', values);
  assert.equal(out, '有些欢喜、明显踏实');
  assert.equal(captured.system_prompt, '你是一条小鱼');
  assert.equal(captured.max_tokens, 2400);
  assert.deepEqual(captured.contexts, []);
  assert.equal(captured.func_tool, null);
  assert.equal(captured.request_max_retries, 0);
  assert.ok(captured.prompt.includes('压力档0至5'));
  assert.ok(captured.prompt.includes('请客差额正值表示自己请得多。'));
  assert.ok(captured.prompt.includes('观测：{"开心档": 2, "压力档": 3, "请客差额": 1}'));
  assert.equal(await inner.reflect({ text_chat: async () => ({ role: 'assistant', completion_text: '[["开心","一点"]]', tools_call_name: null, is_chunk: false }) }, 'p', { '现实负担档': 0 }), '');
  assert.equal(await inner.reflect({ text_chat: async () => ({ role: 'assistant', completion_text: '[["欢喜","一点"]]', tools_call_name: ['x'], is_chunk: false }) }, 'p', {}), '');
  assert.equal(await inner.reflect({ text_chat: async () => ({ role: 'user', completion_text: '[["欢喜","一点"]]' }) }, 'p', {}), '');
  assert.equal(await inner.reflect(null, 'p', {}), '');
});

// ================================================================ audit

function auditDb(name) {
  const path = join(TMP, name);
  audit.setup(path);
  withDb(path, (db) => {
    db.exec('CREATE TABLE IF NOT EXISTS journal(id INTEGER PRIMARY KEY, k TEXT UNIQUE, entry TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS life(id TEXT PRIMARY KEY, kind TEXT, body TEXT, created REAL, expires REAL, status TEXT)');
    db.exec('CREATE TABLE IF NOT EXISTS agreement_info(id TEXT PRIMARY KEY,info TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS breaches(id TEXT PRIMARY KEY, stamp REAL, evidence TEXT)');
    db.exec('CREATE TABLE IF NOT EXISTS tide_receipts(k TEXT PRIMARY KEY,stamp REAL, kind TEXT, fact TEXT,amount INTEGER)');
  });
  return path;
}
function insertInbox(path, row) {
  withDb(path, (db) => {
    db.prepare('INSERT INTO tide_inbox VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      row.k, row.source ?? '用户', row.stamp, row.due, row.tries ?? 0, row.status ?? '排队',
      row.payload ?? '', row.issue ?? '', row.result ?? '', row.provider ?? '',
    );
  });
}
function inboxRow(path, k) {
  return withDb(path, (db) => db.prepare('select * from tide_inbox where k=?').get(k));
}

test('audit：setup/ident/put 与作用域校验', () => {
  const path = auditDb('audit-put.sqlite3');
  assert.match(audit.ident('用户', 42), /^[a-f0-9]{64}$/);
  assert.equal(audit.ident('用户', 42), createHash('sha256').update('用户|42', 'utf8').digest('hex'));
  const key = audit.ident('用户', 42);
  assert.equal(audit.put(path, ['用户', 42, '你好', '回复', [], NOW, 'c', [1, 2], NOW]), false);
  withDb(path, (db) => db.prepare('INSERT INTO journal(k,entry) VALUES(?,?)').run(key + 'arrival', JSON.stringify({ t: NOW })));
  const job = ['用户', 42, '你好', '回复', [{ role: 'user', content: 'x' }], NOW, 'chan', ['a', 'b'], NOW];
  assert.equal(audit.put(path, job), true);
  assert.equal(audit.put(path, job), false);
  const row = inboxRow(path, key);
  assert.equal(row.source, '用户');
  assert.equal(row.stamp, NOW);
  assert.equal(row.due, NOW + 90);
  assert.equal(row.tries, 0);
  assert.equal(row.status, '排队');
  assert.equal(row.issue, '');
  assert.equal(row.result, '');
  assert.equal(row.provider, '');
  assert.ok(row.payload.startsWith('["用户", "42", "你好", "回复", [{"role": "user", "content": "x"}], '));
  assert.deepEqual(JSON.parse(row.payload), ['用户', '42', '你好', '回复', job[4], NOW, 'chan', ['a', 'b'], NOW]);
  assert.equal(audit.put(path, ['系统', 1, 'x', 'y', [], NOW, 'c', [], NOW]), true);
  assert.equal(audit.put(path, ['用户', 43, 'x'.repeat(4001), 'y', [], NOW, 'c', [], NOW]), true);
  withDb(path, (db) => assert.equal(db.prepare('select count(*) as n from tide_inbox').get().n, 1));
  const key2 = audit.ident('串门', 'm1');
  withDb(path, (db) => {
    db.prepare('INSERT INTO journal(k,entry) VALUES(?,?)').run(key2 + 'arrival', '{}');
    db.prepare('INSERT INTO journal(k,entry) VALUES(?,?)').run(key2 + 'result', '{}');
  });
  assert.equal(audit.put(path, ['串门', 'm1', 't', 'r', [], NOW, 'c', [], NOW]), false);
});

test('audit：take 租约、超窗、上限与已判断', () => {
  const path = auditDb('audit-take.sqlite3');
  insertInbox(path, { k: 'old-week', stamp: NOW - 8 * 86400, due: NOW - 100, payload: '["old"]' });
  insertInbox(path, { k: 'stale', stamp: NOW - 90000, due: NOW - 10, payload: '["s"]' });
  insertInbox(path, { k: 'capped', stamp: NOW - 100, due: NOW - 5, tries: 4, payload: '["c"]' });
  insertInbox(path, { k: 'judged', stamp: NOW - 100, due: NOW - 3, payload: '["j"]', status: '排队' });
  insertInbox(path, { k: 'normal', stamp: NOW - 100, due: NOW - 1, tries: 1, payload: '["n"]' });
  withDb(path, (db) => {
    db.prepare('INSERT INTO journal(k,entry) VALUES(?,?)').run('judgedresult', JSON.stringify({ status: '已判断' }));
    db.exec('CREATE TABLE tide_sights(at REAL)');
    db.prepare('INSERT INTO tide_sights VALUES(?)').run(NOW - 90000);
    db.prepare('INSERT INTO tide_sights VALUES(?)').run(NOW - 100);
  });
  assert.equal(audit.take(path, NOW), null); // capped 达到上限 → 待人工核对
  assert.equal(inboxRow(path, 'capped').status, '待人工核对');
  assert.equal(inboxRow(path, 'capped').issue, '补审已达上限，免罚');
  assert.equal(inboxRow(path, 'capped').payload, '');
  assert.equal(audit.take(path, NOW), null); // judged 回执已判断
  assert.equal(inboxRow(path, 'judged').status, '已判断');
  assert.equal(inboxRow(path, 'judged').payload, '');
  assert.deepEqual(audit.take(path, NOW), ['n']);
  let n = inboxRow(path, 'normal');
  assert.equal(n.tries, 2);
  assert.equal(n.due, NOW + 180);
  assert.equal(n.payload, '["n"]');
  assert.equal(audit.take(path, NOW), null);
  assert.equal(inboxRow(path, 'old-week'), undefined);
  assert.equal(inboxRow(path, 'stale').status, '待人工核对');
  assert.equal(inboxRow(path, 'stale').issue, '超出补审窗口，免罚');
  assert.equal(inboxRow(path, 'stale').payload, '');
  withDb(path, (db) => {
    assert.equal(db.prepare('select count(*) as n from tide_sights').get().n, 1);
    db.prepare("UPDATE tide_inbox SET due=? WHERE k='normal'").run(NOW);
  });
  assert.deepEqual(audit.take(path, NOW), ['n']); // 中断后可再次领取
  assert.equal(inboxRow(path, 'normal').tries, 3);
});

test('audit：finish 非恢复分支（延后、上限、回执）', () => {
  const path = auditDb('audit-finish1.sqlite3');
  insertInbox(path, { k: 'k1', stamp: NOW - 100, due: NOW - 50, tries: 1, payload: '["p"]' });
  assert.equal(audit.finish(path, 'k1', ['U', '已判断'], {}, 'provA', false, NOW), null);
  let r = inboxRow(path, 'k1');
  assert.equal(r.status, '等候补审');
  assert.equal(r.due, NOW + 240);
  assert.equal(r.provider, 'provA');
  assert.equal(r.payload, '["p"]');
  assert.equal(r.issue, '');

  insertInbox(path, { k: 'k2', stamp: NOW - 10, due: NOW - 5, tries: 0, payload: '["p"]' });
  audit.finish(path, 'k2', ['P', '已判断'], { ambiguous: true }, 'provA', false, NOW);
  r = inboxRow(path, 'k2');
  assert.equal(r.status, '等候补审');
  assert.equal(r.issue, '责任与登记结果不一致');
  assert.equal(r.due, NOW + 60);

  insertInbox(path, { k: 'k3', stamp: NOW - 50, due: NOW - 5, tries: 4, payload: '["p"]' });
  audit.finish(path, 'k3', ['U', '已判断'], {}, 'provC', false, NOW);
  r = inboxRow(path, 'k3');
  assert.equal(r.status, '待人工核对');
  assert.equal(r.payload, '');
  assert.equal(r.result, '');
  assert.equal(r.provider, 'provC');

  insertInbox(path, { k: 'k4', stamp: NOW - 86500, due: NOW - 5, tries: 0, payload: '["p"]' });
  audit.finish(path, 'k4', ['U', '已判断'], {}, 'provD', false, NOW);
  r = inboxRow(path, 'k4');
  assert.equal(r.status, '待人工核对');
  assert.equal(r.payload, '');

  insertInbox(path, { k: 'k5', stamp: NOW - 50, due: NOW - 5, tries: 0, payload: '["p"]', issue: '旧' });
  withDb(path, (db) => db.prepare('INSERT INTO journal(k,entry) VALUES(?,?)').run('k5result', JSON.stringify({ status: '已判断', promise: '已记录约定' })));
  audit.finish(path, 'k5', ['P', '已判断'], {}, 'provB', false, NOW);
  r = inboxRow(path, 'k5');
  assert.equal(r.status, '已判断');
  assert.equal(r.result, '已记录约定');
  assert.equal(r.payload, '');
  assert.equal(r.provider, 'provB');
  assert.equal(r.issue, '旧');

  insertInbox(path, { k: 'k6', stamp: NOW - 50, due: NOW - 5, tries: 0, payload: '["p"]' });
  audit.finish(path, 'k6', ['P', '待复核'], {}, 'provE', false, NOW);
  r = inboxRow(path, 'k6');
  assert.equal(r.status, '待复核');
  assert.equal(r.issue, '待复核');
  assert.equal(r.payload, '');

  assert.equal(audit.finish(path, 'missing', ['P', '已判断'], {}, 'p', false, NOW), null);
  insertInbox(path, { k: 'k7', stamp: NOW - 50, due: NOW - 5, payload: '' });
  assert.equal(audit.finish(path, 'k7', ['P', '已判断'], {}, 'p', false, NOW), null);
  assert.equal(inboxRow(path, 'k7').status, '排队');
});

test('audit：finish 恢复分支（调用 settle、防覆盖与人工核对）', () => {
  const path = auditDb('audit-finish2.sqlite3');
  // 成功补审新增
  insertInbox(path, { k: 'r1', stamp: NOW - 100, due: NOW - 50, payload: '["x"]' });
  const change = { op: '新增', quote: '明天一起看书', due_text: '明天晚上八点前', info: { subject: '看书' } };
  assert.equal(audit.finish(path, 'r1', ['N', '已判断'], change, 'prov', true, NOW), null);
  let r = inboxRow(path, 'r1');
  assert.equal(r.status, '已补审');
  assert.equal(r.issue, '');
  assert.equal(r.result, '新增');
  assert.equal(r.payload, '');
  assert.equal(r.provider, 'prov');
  const dueTs = Math.floor(Date.UTC(2026, 11, 29, 12, 0, 0) / 1000); // 2026-12-29 20:00 UTC+8
  assert.equal(change.info.recovered, true);
  assert.equal(change.info.level, '临时');
  assert.equal(change.info.no_fault, true);
  withDb(path, (db) => {
    const life = db.prepare("select * from life where id='r1'").get();
    assert.equal(life.kind, '约定');
    assert.equal(life.body, '明天一起看书');
    assert.equal(life.created, NOW);
    assert.equal(life.expires, Math.max(NOW + 14 * 86400, dueTs + 14 * 86400));
    assert.equal(life.status, '待定');
    assert.deepEqual(JSON.parse(db.prepare("select info from agreement_info where id='r1'").get().info), {
      subject: '看书', recovered: true, level: '临时', no_fault: true, due: dueTs,
    });
  });
  // 已存在的生活记录
  insertInbox(path, { k: 'r2', stamp: NOW - 100, due: NOW - 50, payload: '["x"]' });
  withDb(path, (db) => db.prepare("INSERT INTO life VALUES('r2','约定','旧内容',?,?,'待定')").run(NOW - 500, NOW + 86400));
  audit.finish(path, 'r2', ['N', '已判断'], { op: '新增', quote: '新内容', info: {} }, 'p', true, NOW);
  r = inboxRow(path, 'r2');
  assert.equal(r.status, '已补审');
  assert.equal(r.result, '已存在');
  withDb(path, (db) => assert.equal(db.prepare("select body from life where id='r2'").get().body, '旧内容'));
  // 修改/取消/失约或 U：不改旧约或追罚
  insertInbox(path, { k: 'r3', stamp: NOW - 100, due: NOW - 50, payload: '["x"]' });
  audit.finish(path, 'r3', ['N', '已判断'], { op: '修改', quote: '改', target: {}, info: {} }, 'p', true, NOW);
  r = inboxRow(path, 'r3');
  assert.equal(r.status, '待人工核对');
  assert.equal(r.issue, '延迟结果不改旧约或追罚');
  assert.equal(r.result, '');
  insertInbox(path, { k: 'r3b', stamp: NOW - 100, due: NOW - 50, payload: '["x"]' });
  audit.finish(path, 'r3b', ['U', '已判断'], { op: '新增', quote: '待定', info: {} }, 'p', true, NOW);
  r = inboxRow(path, 'r3b');
  assert.equal(r.status, '待人工核对');
  assert.equal(r.issue, '延迟结果不改旧约或追罚');
  // 已有后续安排
  insertInbox(path, { k: 'r4', stamp: NOW - 100, due: NOW - 50, payload: '["x"]' });
  withDb(path, (db) => db.prepare("INSERT INTO life VALUES('other','约定','后续安排',?,?,'待定')").run(NOW - 50, NOW + 86400));
  audit.finish(path, 'r4', ['N', '已判断'], { op: '新增', quote: '新约定', info: {} }, 'p', true, NOW);
  r = inboxRow(path, 'r4');
  assert.equal(r.status, '待人工核对');
  assert.equal(r.issue, '已有后续安排，避免旧约覆盖或重建');
  assert.equal(r.result, '');
  // 串门来源写入串门约定
  insertInbox(path, { k: 'r5', source: '串门', stamp: NOW - 100, due: NOW - 50, payload: '["x"]' });
  audit.finish(path, 'r5', ['N', '已判断'], { op: '新增', quote: '串门约定内容', info: {} }, 'p', true, NOW);
  r = inboxRow(path, 'r5');
  assert.equal(r.status, '已补审');
  assert.equal(r.result, '新增');
  withDb(path, (db) => {
    const life = db.prepare("select * from life where id='r5'").get();
    assert.equal(life.kind, '串门约定');
    assert.equal(life.body, '串门约定内容');
  });
});

test('audit：panel 汇总、历史未判定与最近列表', () => {
  const path = auditDb('audit-panel.sqlite3');
  const realNow = Date.now() / 1000;
  insertInbox(path, { k: 'p1', stamp: realNow - 10, due: realNow, status: '排队', provider: '' });
  insertInbox(path, { k: 'p2', stamp: realNow - 20, due: realNow, status: '等候补审', provider: 'modelA' });
  insertInbox(path, { k: 'p3', stamp: realNow - 30, due: realNow, status: '已补审', result: '新增', provider: '' });
  insertInbox(path, { k: 'p4', stamp: realNow - 40, due: realNow, status: '待人工核对', issue: 'x', provider: '' });
  insertInbox(path, { k: 'p5', stamp: realNow - 50, due: realNow, status: '已判断', result: '', provider: '' });
  insertInbox(path, { k: 'p6', stamp: realNow - 60, due: realNow, status: '已判断', result: '承诺', provider: '' });
  insertInbox(path, { k: 'p7', stamp: realNow - 2 * 86400, due: realNow, status: '排队', provider: '' });
  const existingKey = 'd'.repeat(64);
  insertInbox(path, { k: existingKey, stamp: realNow - 70, due: realNow, status: '已判断', result: '承诺', provider: '' });
  withDb(path, (db) => {
    const entry = (extra) => JSON.stringify({ source: '用户', t: realNow - 10, kind: 'result', label: '未判定', status: '普通', ...extra });
    db.prepare('INSERT INTO journal(k,entry) VALUES(?,?)').run('a'.repeat(64) + 'result', entry({}));
    db.prepare('INSERT INTO journal(k,entry) VALUES(?,?)').run(existingKey + 'result', entry({ source: '串门' }));
    db.prepare('INSERT INTO journal(k,entry) VALUES(?,?)').run('b'.repeat(64) + 'result', JSON.stringify({ source: '用户', t: realNow - 2 * 86400, kind: 'result', label: '未判定' }));
    db.prepare('INSERT INTO journal(k,entry) VALUES(?,?)').run('c'.repeat(64) + 'result', JSON.stringify({ source: '用户', t: realNow - 10, kind: 'result', label: '其他', status: '普通' }));
  });
  const p = audit.panel(path);
  assert.equal(p.total, 7);
  assert.equal(p.waiting, 2);
  assert.equal(p.fixed, 1);
  assert.equal(p.review, 1);
  assert.equal(p.legacy, 1);
  assert.equal(p.provider, 'modelA');
  assert.equal(p.recent.length, 7);
  assert.equal(p.recent[0].source, '用户');
  assert.equal(p.recent[0].stamp, realNow - 10);
  assert.equal(p.recent[0].tries, 0);
  assert.equal(p.recent[0].issue, '');
  assert.equal(p.recent[0].result, '');
  assert.equal(p.recent[0].provider, '');
  assert.equal(p.recent[0].due, realNow);
  assert.ok(!p.recent.some((x) => x.status === '已判断' && !x.result));
  assert.deepEqual(p.recent[6], { source: '用户', stamp: realNow - 10, issue: '普通', status: '历史未判定' });
  assert.equal(Object.keys(p.recent[6]).length, 4);
});

// ================================================================ balance / life

test('balance：score 与 recall 证据选择', () => {
  const lines = [
    '2026-12-28 09:00 去了海边书店挑书',
    '2026-12-28 10:00 书店关门了，没买到',
    '2026-12-25 08:00 在家煮了粥',
    '2026-12-24 08:00 买了 1 份饭团，花了 20 贝',
    '2026-12-23 08:00 转赠了旧外套',
    '2026-12-20 08:00 收到朋友消息',
    '2026-12-18 08:00 散步到码头',
  ];
  assert.equal(bal.score('海边', lines[0]), 1);
  assert.equal(bal.score('你好世界', '2026-12-28 10:00 你好世界'), 3);
  assert.equal(bal.score('abc', lines[0]), 0);
  const PREFIX = '\n[相关历史回执，按时间排列，仅是已发生事件，不代表当前持有或授权] ';
  const MARK = '。历史计划不能推翻回执';
  const parseRecall = (out) => JSON.parse(out.slice(PREFIX.length, out.indexOf(MARK)));
  const out = bal.recall([...lines], '书店', '', NOW);
  assert.ok(out.startsWith(PREFIX));
  assert.ok(out.endsWith('。历史计划不能推翻回执；转出后不据购买记录推断仍持有。当前情况不清楚时以最新状态为准，切勿为核实而重做消费。'));
  assert.deepEqual(parseRecall(out), [lines[0], lines[1]]);
  assert.equal(bal.recall([...lines], '今天天气如何', '海边书店', NOW), '');
  assert.deepEqual(parseRecall(bal.recall([...lines], '然后呢', '海边', NOW)), [lines[0], lines[1]]);
  assert.deepEqual(parseRecall(bal.recall([...lines], '钱', '', NOW)), [lines[3], lines[4]]);
  const bad = [
    123,
    '2026-02-30 10:00 无效日期',
    '2026-12-28 10:00 含<标签>',
    '2026-12-28 10:00 ' + '长'.repeat(165),
    '2026-11-01 10:00 书店太旧',
    '2027-01-05 10:00 未来书店',
    '2026-12-28 10:00 书店正常',
  ];
  assert.deepEqual(parseRecall(bal.recall(bad, '书店', '', NOW)), ['2026-12-28 10:00 书店正常']);
  assert.equal(bal.recall('2026-12-28 10:00 书店', '书店', '', NOW), '');
  const many = [];
  for (let i = 0; i < 170; i++) many.push('2026-12-28 10:00 普通记录' + i);
  many[0] = '2026-12-28 10:00 唯一书店';
  assert.equal(bal.recall(many, '唯一', '', NOW), '');
});

test('balance：settle 约定新增/延续/修改/完成/取消/失约/核收/已通知', () => {
  const path = join(TMP, 'settle.sqlite3');
  withDb(path, (db) => {
    db.exec('CREATE TABLE life(id TEXT PRIMARY KEY, kind TEXT, body TEXT, created REAL, expires REAL, status TEXT)');
    db.exec('CREATE TABLE agreement_info(id TEXT PRIMARY KEY,info TEXT NOT NULL)');
    db.exec('CREATE TABLE breaches(id TEXT PRIMARY KEY, stamp REAL, evidence TEXT)');
    db.exec('CREATE TABLE tide_receipts(k TEXT PRIMARY KEY,stamp REAL, kind TEXT, fact TEXT,amount INTEGER)');

    assert.equal(bal.settle(db, 'k1', { op: '新增', quote: '早点休息', due_text: '今晚十点前', info: {} }, NOW), '新增');
    const life1 = db.prepare("select * from life where id='k1'").get();
    const due1 = Math.floor(Date.UTC(2026, 11, 28, 14, 0, 0) / 1000); // 22:00 UTC+8
    assert.equal(life1.body, '早点休息');
    assert.equal(life1.kind, '约定');
    assert.equal(life1.created, NOW);
    assert.equal(life1.expires, due1 + 14 * 86400);
    assert.equal(life1.status, '待定');
    assert.deepEqual(JSON.parse(db.prepare("select info from agreement_info where id='k1'").get().info), { due: due1 });

    // 同义文本 + 同期限 → 延续，不重复建行
    assert.equal(bal.settle(db, 'k2', { op: '新增', quote: '早点休息。', due_text: '今晚十点前', info: {} }, NOW), '延续');
    assert.equal(db.prepare("select count(*) as n from life where id='k2'").get().n, 0);

    // 无显式期限 → 默认 72 小时
    assert.equal(bal.settle(db, 'k3', { op: '新增', quote: '每天喝水', due_text: '每天', info: {} }, NOW), '新增');
    const info3 = JSON.parse(db.prepare("select info from agreement_info where id='k3'").get().info);
    assert.equal(info3.due, NOW + 72 * 3600);
    assert.equal(info3.basis, '默认时限 · 72小时');
    assert.equal(info3.count_from, NOW);
    const life3 = db.prepare("select * from life where id='k3'").get();
    assert.equal(life3.expires, info3.due + 14 * 86400);

    // 修改：旧行置已修订，新行继承 due 并记录 previous
    assert.equal(bal.settle(db, 'k4', {
      op: '修改', quote: '每天喝两杯水', due_text: '',
      target: { id: 'k3', body: life3.body, expires: life3.expires }, info: {},
    }, NOW), '修改');
    assert.equal(db.prepare("select status from life where id='k3'").get().status, '已修订');
    const info4 = JSON.parse(db.prepare("select info from agreement_info where id='k4'").get().info);
    assert.equal(info4.previous, 'k3');
    assert.equal(info4.due, info3.due);

    // 完成与取消
    const life4 = db.prepare("select * from life where id='k4'").get();
    assert.equal(bal.settle(db, 'k4', { op: '完成', evidence: '看到打卡', target: { id: 'k4', body: life4.body, expires: life4.expires }, info: {} }, NOW), '完成');
    assert.equal(db.prepare("select status from life where id='k4'").get().status, '完成');
    assert.equal(JSON.parse(db.prepare("select info from agreement_info where id='k4'").get().info).proof, '对方核实 · 看到打卡');
    assert.equal(bal.settle(db, 'k1', { op: '取消', target: { id: 'k1', body: life1.body, expires: life1.expires }, info: {} }, NOW), '取消');
    assert.equal(db.prepare("select status from life where id='k1'").get().status, '取消');

    // 失约（有证据、无保护窗口）→ 记入 breaches
    db.prepare("INSERT INTO life VALUES('k5','约定','失约测试',?,?,'待定')").run(NOW - 100, NOW + 86400);
    db.prepare("INSERT INTO agreement_info VALUES('k5','{}')").run();
    assert.equal(bal.settle(db, 'k5', { op: '失约', proof: '未完成', target: { id: 'k5', body: '失约测试', expires: NOW + 86400 }, info: {} }, NOW), '失约');
    assert.equal(db.prepare("select status from life where id='k5'").get().status, '失约');
    assert.equal(db.prepare("select evidence from breaches where id='k5'").get().evidence, '未完成');
    // 免罚约定 → 仅供回顾
    db.prepare("INSERT INTO life VALUES('k6','约定','免罚测试',?,?,'待定')").run(NOW - 100, NOW + 86400);
    db.prepare("INSERT INTO agreement_info VALUES('k6',?)").run(JSON.stringify({ no_fault: true }));
    assert.equal(bal.settle(db, 'k6', { op: '失约', proof: '未完成', target: { id: 'k6', body: '免罚测试', expires: NOW + 86400 }, info: {} }, NOW), '仅供回顾，免罚');
    assert.equal(db.prepare("select status from life where id='k6'").get().status, '待定');

    // 核收（证据绑定复核）→ 完成并记兑现回执
    db.prepare("INSERT INTO life VALUES('k7','约定','收下礼物',?,?,'待定')").run(NOW - 1000, NOW + 86400);
    db.prepare("INSERT INTO agreement_info VALUES('k7',?)").run(JSON.stringify({ check: '人工', start: NOW - 500, due: NOW + 3600 }));
    const ref7 = { id: 'k7', body: '收下礼物', expires: NOW + 86400, created: NOW - 1000 };
    assert.equal(bal.settle(db, 'k7', { op: '核收', evidence: '', observed_at: NOW - 100, mode: '亲收', target: ref7, info: {} }, NOW), '');
    assert.equal(bal.settle(db, 'k7', { op: '核收', evidence: '照片', observed_at: NOW - 100, mode: '亲收', target: ref7, info: {} }, NOW), '完成');
    assert.equal(db.prepare("select status from life where id='k7'").get().status, '完成');
    const info7 = JSON.parse(db.prepare("select info from agreement_info where id='k7'").get().info);
    assert.equal(info7.settled, NOW);
    assert.equal(info7.exempt, false);
    assert.equal(info7.proof, '对方核实 · 照片');
    assert.equal(db.prepare("select kind from tide_receipts where fact='k7'").get().kind, '兑现');

    // 已通知
    db.prepare("INSERT INTO life VALUES('k8','约定','到了告诉我',?,?,'待定')").run(NOW - 1000, NOW + 86400);
    db.prepare("INSERT INTO agreement_info VALUES('k8',?)").run(JSON.stringify({ check: '到达通知', due: NOW + 3600 }));
    const ref8 = { id: 'k8', body: '到了告诉我', expires: NOW + 86400, created: NOW - 1000 };
    assert.equal(bal.settle(db, 'k8', { op: '已通知', evidence: '到站', observed_at: NOW - 100, mode: '通知', target: ref8, info: {} }, NOW), '已通知');
    const info8 = JSON.parse(db.prepare("select info from agreement_info where id='k8'").get().info);
    assert.equal(info8.notified, NOW - 100);
    assert.equal(info8.observed, '通知已发送，等待匹配通知前的到达凭据');

    // 期限解析：绝对日期与上午
    assert.equal(bal.settle(db, 'k9', { op: '新增', quote: 'date deadline', due_text: '2026-12-29 18:00', info: {} }, NOW), '新增');
    assert.equal(JSON.parse(db.prepare("select info from agreement_info where id='k9'").get().info).due, Math.floor(Date.UTC(2026, 11, 29, 10, 0, 0) / 1000));
    assert.equal(bal.settle(db, 'k10', { op: '新增', quote: 'morning deadline', due_text: '明天上午九点半', info: {} }, NOW), '新增');
    assert.equal(JSON.parse(db.prepare("select info from agreement_info where id='k10'").get().info).due, Math.floor(Date.UTC(2026, 11, 29, 1, 30, 0) / 1000));
    // 延续（补充说明）
    const life10 = db.prepare("select * from life where id='k10'").get();
    assert.equal(bal.settle(db, 'k10', { op: '延续', quote: '补充说明', info: { plan: 'p1', scope: 's1', goal: 'g1' }, target: { id: 'k10', body: life10.body, expires: life10.expires } }, NOW), '延续');
    const info10 = JSON.parse(db.prepare("select info from agreement_info where id='k10'").get().info);
    assert.equal(info10.update, '补充说明');
    assert.equal(info10.plan, 'p1');
    // 已关联（covered：串门约定已有 joint/local_review）
    db.prepare("INSERT INTO life VALUES('kc0','串门约定','已有内容',?,?,'待定')").run(NOW - 100, NOW + 86400);
    db.prepare("INSERT INTO agreement_info VALUES('kc0',?)").run(JSON.stringify({ joint: 'm1', local_review: 'planX' }));
    assert.equal(bal.settle(db, 'kc1', { op: '新增', quote: '新内容', info: { plan: 'planX', committed: NOW, answer: '已有内容' } }, NOW, '串门约定'), '已关联');
    assert.equal(db.prepare("select count(*) as n from life where id='kc1'").get().n, 0);
  });
});

function makeWorldDb(name) {
  const path = join(TMP, name);
  withDb(path, (db) => db.exec('CREATE TABLE tide_world_history(scope TEXT NOT NULL, id TEXT PRIMARY KEY, stamp REAL NOT NULL, fact TEXT NOT NULL)'));
  return path;
}
function baseRow(extra = {}) {
  return { kind: '其他', amount: 0, qty: 0, item: '', remaining: null, portions: null, tip: 0, start: '', end: '', handled: 0, missed: 0, ...extra };
}
function addTx(db, scope, id, stamp, row) {
  db.prepare('INSERT INTO tide_world_history VALUES(?,?,?,?)').run(scope, id, stamp, JSON.stringify(row));
}

test('balance：回执汇总、压力估算与餐饮摘要', () => {
  const path = makeWorldDb('balance-main.sqlite3');
  const scope = 'b'.repeat(64);
  withDb(path, (db) => {
    addTx(db, scope, 't01', NOW - 7200, baseRow({ kind: '购入', amount: 20, item: '饭团', text: '买了饭团，花了20贝。' }));
    addTx(db, scope, 't02', NOW - 4000, baseRow({ kind: '工资', amount: 10, start: '11:00', end: '12:00', handled: 3, missed: 1, text: '提前走了：在码头打零工（11:00–12:00），处理了 3 件活、没顾上 1 件，拿到 10 贝工钱。' }));
    addTx(db, scope, 't03', NOW - 3000, baseRow({ text: '我提出请阿海吃面（30贝），当时待对方接受。' }));
    addTx(db, scope, 't04', NOW - 2500, baseRow({ text: '我请阿海吃面，对方已接受，花了 30 贝。' }));
    addTx(db, scope, 't05', NOW - 2000, baseRow({ text: '你换上了蓝色外套。' }));
    addTx(db, scope, 't06', NOW - 1800, baseRow({ text: '小雨请我吃面，我已接受。' }));
    addTx(db, scope, 't13', NOW - 700, baseRow({ text: '你开始吃饭。' }));
    addTx(db, scope, 't07', NOW - 1200, baseRow({ text: '低保到账100贝。' }));
    addTx(db, scope, 't08', NOW - 1000, baseRow({ text: '低保到账100贝。' }));
    addTx(db, scope, 't09', NOW - 800, baseRow({ kind: '车费', amount: 8, text: '已付车费8贝。' }));
    addTx(db, scope, 't10', NOW - 600, baseRow({ text: '你开始收拾房间，花了 25 贝。' }));
    addTx(db, scope, 't11', NOW - 500, baseRow({ kind: '工资', amount: 40, start: '08:00', end: '10:00', handled: 4, missed: 0, tip: 5, text: '下班了：在码头打零工（08:00–10:00），处理了 4 件活、没顾上 0 件，拿到 40 贝工钱，另外拿了 5 贝小费。' }));
    addTx(db, scope, 't12', NOW - 300, baseRow({ kind: '购入', amount: 15, item: '饭团', text: '买了饭团，花了15贝。' }));
  });
  const active = [
    { at: NOW + 600 },
    { at: NOW - 100, reviewed: true },
    { at: NOW - 50, reviewed: true, write_attempt: true },
  ];
  const events = [{ src: 'world', kind: 'done', t: NOW - 200, text: '12:00 吃饭结束了' }];
  const policy = { floor: 300, goal: 0, rev: 0 };
  const res = bal.balance(scope, NOW, active, 350, 0, '不饿', events, { policy, path });
  assert.deepEqual(res.dining, {
    body: '不饿',
    meals: [
      { at: NOW - 700, item: '吃饭', kind: '正餐', planned: null, done: NOW - 200, paid: false, guest: false, extras: [] },
      { at: NOW - 1800, item: '吃面', kind: '其他进食', planned: null, done: null, paid: false, guest: true, extras: [] },
    ],
    count: 1,
    pending: [],
    hint: '当前不饿。吃饭已结束约3分钟前。两小时内有2条到达或下工记录，不能据此推断消耗。没有明确饥饿需求。想见面与需要再吃一顿是不同的事，结合胃口、活动和其他打算取舍。亲近、久等或道歉都不等于欠一顿饭。先想对方真正需要什么。还人情也可以花时间陪伴、分担难处、记住对方在意的小事。结合具体相处经历找自己的回应，选择在你。',
    repeat: false,
    uneven: 0,
  });
  assert.deepEqual(res.wage_events, [[NOW - 4000, 10], [NOW - 500, 40]]);
  assert.deepEqual(res.shifts_seen, [2, 1]);
  assert.equal(res.world_hint, `${fmt8(NOW - 300).slice(11, 16)} 已核实购入饭团，支付15贝。购买记录只证明成交，不代表仍持有或已交付`);
  assert.equal(res.world_actions.length, 5);
  assert.deepEqual(res.world_actions[0], { at: NOW - 300, kind: '购入', amount: 15, text: '买了饭团，花了15贝。' });
  assert.deepEqual(res.world_actions.map((a) => a.kind), ['购入', '工资', '车费', '工资', '购入']);
  const ledger = [
    [fmt8(NOW - 7200).slice(0, 16), '买了饭团', -20],
    [fmt8(NOW - 4000).slice(0, 16), '工钱', 10],
    [fmt8(NOW - 2500).slice(0, 16), '请客', -30],
    [fmt8(NOW - 1200).slice(0, 16), '低保（非工资）', 100],
    [fmt8(NOW - 800).slice(0, 16), '交通', -8],
    [fmt8(NOW - 600).slice(0, 16), '你开始收拾房间', -25],
    [fmt8(NOW - 500).slice(0, 16), '工钱', 40],
    [fmt8(NOW - 500).slice(0, 16), '小费', 5],
    [fmt8(NOW - 300).slice(0, 16), '买了饭团', -15],
  ];
  assert.deepEqual(res.ledger, ledger);
  assert.deepEqual(res.social, [
    [fmt8(NOW - 2500), '我请阿海吃面，对方已接受，花了 30 贝。', 30],
    [fmt8(NOW - 1800), '小雨请我吃面，我已接受。', null],
  ]);
  assert.deepEqual(res.hospitality, { 阿海: [1, 0], 小雨: [0, 1] });
  assert.equal(res.tips, 5);
  assert.deepEqual(res.purchases, { 饭团: 2 });
  assert.deepEqual(res.bought_cost, { 饭团: 35 });
  assert.deepEqual(res.worn, ['蓝色外套']);
  assert.equal(res.subsidy, 100);
  assert.equal(res.net, 57);
  assert.equal(res.reward, 1);
  assert.equal(res.pressure, 2);
  assert.equal(res.floor, 300);
  assert.equal(res.runway, 398);
  assert.deepEqual(res.budget, policy);
  assert.equal(res.long_term, 398);
  assert.equal(res.buffer, 98);
  assert.equal(res.free, -48);
  assert.equal(res.shortfall, 0);
  assert.equal(res.cash, 350);
  assert.equal(res.reserve, null);
  assert.equal(res.income, 50);
  assert.equal(res.spent, 98);
  assert.equal(res.count, 5);
  assert.equal(res.steady, 1);
  assert.equal(res.work_minutes, 120);
  assert.equal(res.earnings, 40);
  assert.equal(res.recent_cost, 98);
  assert.equal(res.effort, 294);
  assert.equal(res.financial, true);
  assert.equal(res.body_load, false);
  assert.equal(res.focus, '有压力时，比较拖延与可逆小步骤各自的代价。');
  assert.equal(res.notes[0], '近24小时已结算2班，实收50贝');
  assert.ok(res.notes.includes('有未结成的活，可能涉及技术故障，不据此认定懈怠或追加处罚'));
  assert.ok(res.notes.includes('识别到5笔支出共98贝'));
  assert.ok(res.notes.includes('近3小时合计98贝，考虑跨项目累计成本'));
  assert.ok(res.notes.includes('长期规划398贝＝基础储备300＋近期周转98＋计划预留0。当前参照398贝，余量-48贝，低保未到账不预支。'));
  assert.ok(res.notes.includes('周转压力+1，过储备线仍差48贝周转空间。比较下一天的需求与想做的事，自主选择积累、探索或休息。'));
  assert.ok(res.notes.includes('时间压力+1，半小时内有安排，留意耗时和切换损失'));
  assert.ok(res.notes.includes('有已回顾但未确认结果的安排。遇到类似阻碍，可换方法、改期或放下；不确定是否执行过就先核实'));
  assert.ok(res.notes.includes('按自己近七天有记录的工钱，近三小时支出约合294分钟劳动，不代表现在能挣到'));
  assert.ok(res.notes.includes('有1次按班结算且无漏单，遇到其他限时安排也可比较能否留出连续时间'));
});

test('balance：资金压力分支、目标与典型单笔', () => {
  const emptyPath = makeWorldDb('balance-empty.sqlite3');
  const scope = 'e'.repeat(64);
  const r0 = bal.balance(scope, NOW, [], null, 0, null, [], { path: emptyPath });
  assert.equal(r0.floor, 300);
  assert.equal(r0.buffer, 50);
  assert.equal(r0.long_term, 350);
  assert.equal(r0.runway, 350);
  assert.equal(r0.free, null);
  assert.equal(r0.shortfall, null);
  assert.equal(r0.cash, null);
  assert.equal(r0.reserve, null);
  assert.deepEqual(r0.budget, { floor: 300, goal: 0, rev: 0 });
  assert.equal(r0.pressure, 0);
  assert.equal(r0.reward, 0);
  assert.equal(r0.financial, false);
  assert.equal(r0.focus, '');
  assert.equal(r0.effort, null);
  assert.deepEqual(r0.notes, []);
  assert.deepEqual(r0.dining, { body: '', meals: [], count: 0, pending: [], hint: '', repeat: false, uneven: 0 });
  assert.equal(bal.balance(scope, NOW, []).long_term, 350); // path 为空也可只算默认策略

  const r1 = bal.balance(scope, NOW, [], 280, 50, null, [], { path: emptyPath });
  assert.equal(r1.long_term, 400);
  assert.equal(r1.runway, 400);
  assert.equal(r1.pressure, 2);
  assert.equal(r1.shortfall, 20);
  assert.equal(r1.reserve, 50);
  assert.equal(r1.free, -120);
  assert.ok(r1.notes[0].startsWith('储备压力+2，距个人储备线300贝还差20贝，下一笔支出会扩大缺口。每日低保不算劳动收入。'));
  assert.ok(r1.notes.includes('长期规划400贝＝基础储备300＋近期周转50＋计划预留50。当前参照400贝，余量-120贝，低保未到账不预支。'));

  const r2 = bal.balance(scope, NOW, [], 250, 300, null, [], { path: emptyPath });
  assert.equal(r2.long_term, 650);
  assert.equal(r2.pressure, 4);
  assert.equal(r2.shortfall, 50);
  assert.ok(r2.notes[0].startsWith('储备压力+2，距个人储备线300贝还差50贝'));
  assert.ok(r2.notes.includes('目标资金压力+2，差50贝，比较推迟、换方案或补足的代价'));

  const r3 = bal.balance(scope, NOW, [], 300, 300, null, [], { path: emptyPath });
  assert.equal(r3.pressure, 3);
  assert.equal(r3.shortfall, 0);
  assert.ok(r3.notes.includes('周转压力+2，过储备线仍差350贝周转空间。比较下一天的需求与想做的事，自主选择积累、探索或休息。'));
  assert.ok(r3.notes.includes('余量压力+1，可用余量0贝'));

  // 三笔同价购入：typical=10，buffer=50
  const cashPath = makeWorldDb('balance-cash.sqlite3');
  withDb(cashPath, (db) => {
    addTx(db, scope, 'c1', NOW - 900, baseRow({ kind: '购入', amount: 10, item: '饭团', text: '买了饭团，花了10贝。' }));
    addTx(db, scope, 'c2', NOW - 600, baseRow({ kind: '购入', amount: 10, item: '饭团', text: '买了饭团，花了10贝。' }));
    addTx(db, scope, 'c3', NOW - 300, baseRow({ kind: '购入', amount: 10, item: '饭团', text: '买了饭团，花了10贝。' }));
  });
  const r4 = bal.balance(scope, NOW, [], 315, 310, null, [], { path: cashPath });
  assert.equal(r4.pressure, 4);
  assert.ok(r4.notes.includes('余量压力+1，可用余量5贝，近期单笔参照10贝'));
  assert.ok(r4.notes.includes('累计压力+1，再来一轮同等开销将超过余量'));
  assert.equal(r4.financial, true);

  const r5 = bal.balance(scope, NOW, [], 1000, 0, null, [], { path: cashPath });
  assert.equal(r5.pressure, 0);
  assert.equal(r5.reward, 1);
  assert.equal(r5.financial, false);
  assert.ok(r5.notes.includes('尚有周转余量（+1）'));
  assert.equal(r5.focus, '回想哪些准备起了作用，条件变了也可以换做法。');

  const goal = { floor: 300, goal: 800, rev: 1, until: NOW + 3600 };
  const r6 = bal.balance(scope, NOW, [], 700, 0, null, [], { policy: goal, path: cashPath });
  assert.equal(r6.long_term, 350);
  assert.equal(r6.runway, 800);
  assert.equal(r6.free, -100);
  assert.ok(r6.notes.includes('近期总目标800贝，至北京时间2026-12-28 13:00。与长期规划取高，不额外扣款或计罚。'));
  assert.equal(r6.financial, true);

  const r7 = bal.balance(scope, NOW, [], 320, 0, '平静 · 很饿 · 困', [], { path: emptyPath });
  assert.equal(r7.body_load, true);
  assert.ok(r7.notes.includes('身体压力+2，负担较重，衡量继续活动和恢复的成本'));
  assert.equal(bal.balance(scope, NOW, [], null, 0, '平静 · 有点饿', []).body_load, false);
});

test('balance：餐饮摘要的未确认提议、往来不均与重复进食', () => {
  const path = makeWorldDb('balance-dining.sqlite3');
  const scope = 'f'.repeat(64);
  withDb(path, (db) => {
    addTx(db, scope, 'd1', NOW - 1800, baseRow({ text: '你开始吃饭。' }));
    addTx(db, scope, 'd2', NOW - 1200, baseRow({ text: '小雨请我喝奶茶，我已接受。' }));
    addTx(db, scope, 'd3', NOW - 600, baseRow({ text: '我提出请小美喝奶茶（18贝），当时待对方接受。' }));
    addTx(db, scope, 'd4', NOW - 600, baseRow({ text: '小雨请我喝果汁，我已接受。' }));
    addTx(db, scope, 'd5', NOW - 300, baseRow({ text: '你又开始吃饭，花了 20 贝。' }));
  });
  const events = [{ src: 'world', kind: 'done', t: NOW - 1000, text: '吃饭结束了' }];
  const res = bal.balance(scope, NOW, [], 250, 0, null, events, { path });
  const d = res.dining;
  assert.equal(d.body, '');
  assert.equal(d.count, 2);
  assert.equal(d.repeat, true);
  assert.equal(d.uneven, 1);
  assert.equal(d.pending.length, 1);
  assert.deepEqual(d.pending[0], { item: '小美喝奶茶', cost: 18, at: NOW - 600 });
  assert.equal(d.meals.length, 4);
  assert.equal(d.meals[0].item, '吃饭');
  assert.equal(d.meals[0].paid, true);
  assert.equal(d.meals[0].done, null);
  assert.equal(d.meals[3].item, '吃饭');
  assert.equal(d.meals[3].done, NOW - 1000);
  assert.ok(d.hint.includes('吃饭开始于约5分钟前，结束未确认'));
  assert.ok(d.hint.includes('未确认的提议：小美喝奶茶，可能已失效，不当成已请或欠账，先核对，不重复下单'));
  assert.ok(d.hint.includes('近七天我请小雨0次，对方请我2次。再接受一次就由对方请到3次。自己的费用省下了，对方却要再出钱。想想这样是否过意得去，顾及对方面子也能婉拒或分担'));
  assert.ok(d.hint.includes('亲近、久等或道歉都不等于欠一顿饭。'));
  assert.ok(d.hint.includes('自己离储备线还差50贝'));
  assert.equal(res.pressure, 2);
  assert.ok(res.notes[0].startsWith('储备压力+2，距个人储备线300贝还差50贝'));
  assert.equal(res.financial, true);
});
