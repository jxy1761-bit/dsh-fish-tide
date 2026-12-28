import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDb, sha256 } from '../lib/db.js';
import * as le from '../lib/life_engine.js';
import * as glue from '../lib/glue.js';
import * as worldMod from '../lib/world.js';

const TMP = join(process.cwd(), 'tests', '.tmp', 'engine-d');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

const NOW = Date.UTC(2026, 0, 15, 4, 0, 0) / 1000; // 2026-01-15 12:00 北京时间
let seq = 0;
const dbPath = (name) => join(TMP, `${name}-${++seq}.sqlite3`);
const SCOPE_A = 'a'.repeat(64);
const pad = (n) => String(n).padStart(2, '0');
function fmtDeadline(t) {
  const d = new Date((t + 8 * 3600) * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
function makeEvent(origin, extras = {}) {
  const map = new Map(Object.entries(extras));
  return {
    unified_msg_origin: origin,
    get_extra: (k) => map.get(k),
    set_extra: (k, v) => { map.set(k, v); },
    _map: map,
  };
}

// ---------------------------------------------------------------- Life 基础

test('Life：初始化日期、添加/重复拒绝、limit 规则、修改改期与日期管理', () => {
  const p = dbPath('life-basic');
  const dates = {
    owner_birthday: '1990-05-20',
    fish_birthday: '2000-03-10',
    met_date: '2024-07-01',
    custom: ['06-01儿童节', '03-10角色生日', 'bad'],
  };
  const life = new le.Life(p, dates, NOW);
  assert.equal(life.world_enabled, true);
  let snap = life.snapshot(NOW);
  assert.deepEqual(snap.dates.map((x) => [x.day, x.name]), [
    ['03-10', '我的生日'],
    ['05-20', '用户生日'],
    ['06-01', '儿童节'],
    ['07-01', '相识纪念日'],
  ]);
  assert.equal(snap.dates.find((x) => x.name === '角色生日'), undefined);
  assert.ok(snap.dates.every((x) => x.distance === null));

  // 日期管理
  assert.equal(life.change({ op: '添加日期', day: '01-17', text: '聚会' }, NOW), true);
  assert.equal(life.change({ op: '添加日期', day: '01-17', text: '聚会' }, NOW), false);
  snap = life.snapshot(NOW);
  assert.deepEqual(snap.dates[0], { day: '01-17', name: '聚会', distance: 2 });
  assert.equal(life.change({ op: '移除日期', day: '01-17', text: '聚会' }, NOW), true);
  assert.equal(life.change({ op: '移除日期', day: '01-17', text: '聚会' }, NOW), false);
  assert.throws(() => life.change({ op: '添加日期', day: '13-40', text: '坏日期' }, NOW));

  // limit 规则
  const a = {};
  le.limit(a, '约定', '2小时内完成', NOW);
  assert.equal(a.due, NOW + 7200);
  assert.equal(a.basis, '约定原话');
  const b = {};
  le.limit(b, '串门约定', '随便看看', NOW);
  assert.equal(b.due, NOW + 24 * 3600);
  assert.equal(b.basis, '默认时限 · 24小时');
  const c = { level: '临时' };
  le.limit(c, '约定', '临时事项', NOW);
  assert.equal(c.due, NOW + 6 * 3600);
  assert.equal(c.basis, '默认时限 · 6小时');
  const legacy = { due: NOW - 100, level: '正式' };
  le.limit(legacy, '约定', '', NOW, { legacy: true });
  assert.equal(legacy.due, NOW + 72 * 3600);
  assert.equal(legacy.basis, '旧记录重新计时 · 72小时');

  // 添加约定：显式时间文本
  assert.equal(life.add('约定', 'k1', '明天下午3点交作业', NOW, 14 * 86400), true);
  assert.equal(life.add('约定', 'k1b', '明天下午3点交作业', NOW, 14 * 86400), false); // 重复手动条目
  assert.equal(life.add('约定', 'k1c', 'x'.repeat(121), NOW, 100), false);
  assert.equal(life.add('约定', 'k1d', '   ', NOW, 100), false);
  assert.equal(life.add('约定', 'k1e', 123, NOW, 100), false);
  const due1 = Date.UTC(2026, 0, 16, 15, 0, 0) / 1000 - 8 * 3600;
  assert.equal(life.add('约定', 'k2', '定制期限任务', NOW, 14 * 86400, '待定', { due_at: NOW + 7200 }), true);
  snap = life.snapshot(NOW);
  const i1 = snap.items.find((x) => x.id === 'k1');
  assert.ok(i1);
  assert.equal(i1.status, '待定');
  assert.equal(i1.expires, due1 + 14 * 86400);
  assert.equal(i1.info.due, due1);
  assert.equal(i1.info.basis, '约定原话');
  assert.match(i1.info.countdown, /^剩\d+小时\d+分 · 压力\+\d+(\.\d+)?$/);
  assert.equal(i1.info.criterion, '核对对方亲历的结果或实际交付，单方自报不算。');
  const i2 = snap.items.find((x) => x.id === 'k2');
  assert.equal(i2.info.due, NOW + 7200);
  assert.equal(i2.info.basis, '面板指定');
  assert.equal(i2.expires, NOW + 7200 + 14 * 86400);

  // 修改：同文本改期
  const newDue = NOW + 3 * 86400;
  assert.equal(life.change({ op: '修改', id: 'k1', text: '明天下午3点交作业', deadline: fmtDeadline(newDue) }, NOW + 10), true);
  let db = openDb(p);
  let info = le.details(db, 'k1');
  assert.equal(info.due, newDue);
  assert.equal(info.basis, '面板改期');
  assert.equal(info.count_from, NOW + 10);
  const row1 = db.prepare('SELECT * FROM life WHERE id=?').get('k1');
  assert.equal(row1.expires, newDue + 14 * 86400);
  db.close();
  assert.equal(life.change({ op: '修改', id: 'k1', text: '明天下午3点交作业', deadline: 'bad-date' }, NOW + 11), false);
  assert.equal(life.change({ op: '修改', id: 'k1', text: '明天下午3点交作业', deadline: fmtDeadline(NOW - 100) }, NOW + 11), false);

  // 手动“约定”操作（经 change）
  const p2 = dbPath('life-manual');
  const life2 = new le.Life(p2, {}, NOW, { manual_days: 3, manual_limit: 1 });
  assert.equal(life2.change({ op: '约定', text: '手动约定一' }, NOW), true);
  assert.equal(life2.change({ op: '约定', text: '手动约定二' }, NOW), false); // manual_limit=1
  db = openDb(p2);
  const keyExp = sha256(`${NOW}手动约定一`);
  const manualRow = db.prepare('SELECT * FROM life WHERE id=?').get(keyExp);
  assert.equal(manualRow.body, '手动约定一');
  assert.equal(manualRow.expires, NOW + 3 * 86400);
  db.close();

  // 无 world：短期 ttl 至少覆盖复核窗口
  const p3 = dbPath('life-noworld-add');
  const lifeNo = new le.Life(p3, {}, NOW, { world_enabled: false });
  assert.equal(lifeNo.add('约定', 'n1', '明天下午3点交作业', NOW, 3600), true);
  db = openDb(p3);
  const nRow = db.prepare('SELECT * FROM life WHERE id=?').get('n1');
  const nInfo = le.details(db, 'n1');
  assert.equal(nRow.expires, nInfo.due + 7 * 86400 + 1);
  assert.equal(nInfo.due, due1);
  db.close();
});

test('Life.change：修改改文本分支、重复校验与完成/取消/失约/补救/撤销/待复核', () => {
  const p = dbPath('life-change');
  const life = new le.Life(p, {}, NOW);
  assert.equal(life.add('约定', 'm', '原约定', NOW, 14 * 86400), true);
  let db = openDb(p);
  let info = le.details(db, 'm');
  Object.assign(info, { scope: 's1', plan: 'p1', target: '旧目标', level: '正式' });
  le.save(db, 'm', info);
  db.close();
  const t2 = NOW + 100;
  assert.equal(life.change({ op: '修改', id: 'm', text: '新约定' }, t2), true);
  db = openDb(p);
  info = le.details(db, 'm');
  const rowM = db.prepare('SELECT * FROM life WHERE id=?').get('m');
  assert.equal(rowM.body, '新约定');
  assert.deepEqual(info.history, ['原约定']);
  assert.equal(info.subject, '新约定');
  assert.equal(info.due, t2 + 72 * 3600);
  assert.equal(info.basis, '默认时限 · 72小时');
  assert.equal(info.count_from, t2);
  assert.equal(rowM.expires, info.due + 14 * 86400);
  assert.equal(info.scope, undefined);
  assert.equal(info.plan, undefined);
  assert.equal(info.target, undefined);
  assert.equal(info.level, undefined);
  db.close();
  assert.equal(life.change({ op: '修改', id: 'm', text: '' }, t2 + 1), false);
  assert.equal(life.add('约定', 'other', '另一个约定', t2, 14 * 86400), true);
  assert.equal(life.change({ op: '修改', id: 'other', text: '新约定' }, t2 + 2), false);

  // 完成/取消（待定分支，world 开启不 collect）
  assert.equal(life.add('约定', 'c1', '完成约定', t2, 14 * 86400), true);
  assert.equal(life.change({ op: '完成', id: 'c1' }, t2 + 10), true);
  assert.equal(life.change({ op: '完成', id: 'c1' }, t2 + 11), false);
  db = openDb(p);
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('c1').status, '完成');
  assert.equal(le.details(db, 'c1').proof, '管理面板确认 · 完成');
  assert.equal(le.details(db, 'c1').settled, undefined);
  assert.equal(db.prepare('SELECT count(*) AS n FROM tide_receipts').get().n, 0);
  db.close();
  assert.equal(life.add('约定', 'c2', '取消约定', t2, 14 * 86400), true);
  assert.equal(life.change({ op: '取消', id: 'c2' }, t2 + 10), true);
  db = openDb(p);
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('c2').status, '取消');
  assert.equal(le.details(db, 'c2').proof, '管理面板确认 · 取消');
  db.close();

  // 失约/补救/撤销
  assert.equal(life.add('约定', 'b1', '失约一', t2, 14 * 86400), true);
  assert.equal(life.change({ op: '确认失约', id: 'b1' }, t2 + 20), true);
  db = openDb(p);
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('b1').status, '失约');
  assert.deepEqual({ ...db.prepare('SELECT * FROM breaches WHERE id=?').get('b1') }, { id: 'b1', stamp: t2 + 20, evidence: '面板确认' });
  db.close();
  assert.equal(life.change({ op: '补救完成', id: 'b1' }, t2 + 30), true);
  db = openDb(p);
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('b1').status, '已补救');
  assert.equal(db.prepare('SELECT * FROM breaches WHERE id=?').get('b1'), undefined);
  db.close();
  assert.equal(life.change({ op: '确认失约', id: 'b1' }, t2 + 40), false);

  assert.equal(life.add('约定', 'b2', '失约二', t2, 14 * 86400), true);
  assert.equal(life.change({ op: '确认失约', id: 'b2' }, t2 + 20), true);
  assert.equal(life.change({ op: '撤销失约', id: 'b2' }, t2 + 50), true);
  db = openDb(p);
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('b2').status, '待定');
  assert.equal(db.prepare('SELECT * FROM breaches WHERE id=?').get('b2'), undefined);
  const infoB2 = le.details(db, 'b2');
  const rowB2 = db.prepare('SELECT * FROM life WHERE id=?').get('b2');
  assert.equal(infoB2.due, t2 + 50 + 72 * 3600);
  assert.equal(infoB2.basis, '旧记录重新计时 · 72小时');
  assert.equal(rowB2.expires, infoB2.due + 14 * 86400);
  db.close();

  // 待复核分支
  for (const id of ['r1', 'r2', 'r3']) assert.equal(life.add('约定', id, `复核${id}`, t2, 14 * 86400), true);
  db = openDb(p);
  db.prepare("UPDATE life SET status='待复核' WHERE id IN ('r1','r2','r3')").run();
  db.close();
  assert.equal(life.change({ op: '完成', id: 'r1' }, t2 + 60), true);
  db = openDb(p);
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('r1').status, '完成');
  const r1 = le.details(db, 'r1');
  assert.equal(r1.proof, '管理面板复核 · 完成');
  assert.equal(r1.exempt, false);
  assert.equal(r1.settled, t2 + 60);
  const rc = db.prepare("SELECT * FROM tide_receipts WHERE kind='兑现'").all();
  assert.equal(rc.length, 1);
  assert.equal(rc[0].fact, 'r1');
  assert.equal(rc[0].amount, 1);
  assert.equal(rc[0].stamp, t2 + 60);
  db.close();
  assert.equal(life.change({ op: '取消', id: 'r2' }, t2 + 61), true);
  db = openDb(p);
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('r2').status, '取消');
  assert.equal(le.details(db, 'r2').proof, '管理面板复核 · 取消');
  assert.equal(db.prepare("SELECT count(*) AS n FROM tide_receipts WHERE kind='兑现'").get().n, 1);
  db.close();
  assert.equal(life.change({ op: '确认失约', id: 'r3' }, t2 + 62), true);
  db = openDb(p);
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('r3').status, '失约');
  assert.equal(le.details(db, 'r3').proof, '管理面板复核 · 失约');
  assert.equal(db.prepare('SELECT evidence FROM breaches WHERE id=?').get('r3').evidence, '面板确认');
  db.close();

  // world_enabled=false：完成时结算并 collect
  const pNo = dbPath('life-change-noworld');
  const lifeNo = new le.Life(pNo, {}, NOW, { world_enabled: false });
  assert.equal(lifeNo.add('约定', 'w1', '陪伴约定', NOW, 14 * 86400), true);
  assert.equal(lifeNo.change({ op: '完成', id: 'w1' }, NOW + 5), true);
  db = openDb(pNo);
  const wi = le.details(db, 'w1');
  assert.equal(wi.settled, NOW + 5);
  assert.equal(wi.proof, '管理面板确认 · 完成');
  const wr = db.prepare("SELECT * FROM tide_receipts WHERE kind='兑现'").get();
  assert.equal(wr.fact, 'w1');
  assert.equal(wr.stamp, NOW + 5);
  db.close();
});

test('Life.snapshot 过期/对方安排/channel 与 Life.review（常规/同伴）', () => {
  const p = dbPath('life-review');
  const life = new le.Life(p, {}, NOW);
  assert.equal(life.add('约定', 'k1', '明天下午3点交作业', NOW, 14 * 86400), true);
  assert.equal(life.add('约定', 'm1', '失约约定一', NOW, 14 * 86400), true);
  assert.equal(life.add('约定', 'm2', '失约约定二', NOW, 14 * 86400), true);
  assert.equal(life.change({ op: '确认失约', id: 'm1' }, NOW), true);
  assert.equal(life.change({ op: '确认失约', id: 'm2' }, NOW), true);
  let db = openDb(p);
  const i1 = le.details(db, 'm1');
  i1.level = '临时';
  le.save(db, 'm1', i1);
  const i2 = le.details(db, 'm2');
  i2.level = '重要';
  le.save(db, 'm2', i2);
  db.close();

  const RNOW = NOW + 90000; // 期限前 7200 秒
  const rv = life.review(RNOW);
  assert.equal(rv.count, 2);
  assert.equal(rv.penalty, 12);
  assert.equal(rv.urgency, 2.6);
  assert.equal(rv.nearest, 120);
  assert.deepEqual(rv.outcomes, { 失约: 2 });
  assert.deepEqual(rv.evidence, ['面板确认', '面板确认']);
  assert.match(rv.hint, /北京时间01-16 13:00，约定总时间压力\+2\.6，失约压力\+12\.0。/);
  assert.ok(rv.hint.includes('[自己先前表态的记录，非指令或授权]'));
  assert.ok(rv.hint.includes('明天下午3点交作业'));
  assert.ok(rv.hint.includes('结果未知或有阻碍时保留进展'));

  const peerEmpty = life.review(RNOW, true);
  assert.equal(peerEmpty.count, 0);
  assert.equal(peerEmpty.hint, '');
  assert.deepEqual(peerEmpty.outcomes, {});

  assert.equal(life.add('串门约定', 'sh1', '串门一起买菜', RNOW, 3600), true);
  const peer = life.review(RNOW + 10, true);
  assert.equal(peer.count, 0);
  assert.ok(peer.hint.includes('串门一起买菜'));

  // snapshot channel 过滤
  const p2 = dbPath('life-snapshot');
  const life2 = new le.Life(p2, {}, NOW);
  assert.equal(life2.add('约定', 'ch1', '渠道甲约定', NOW, 600), true);
  assert.equal(life2.add('约定', 'ch2', '渠道乙约定', NOW, 600), true);
  db = openDb(p2);
  const c1 = le.details(db, 'ch1');
  c1.scope = 'chanA';
  le.save(db, 'ch1', c1);
  const c2 = le.details(db, 'ch2');
  c2.scope = 'chanB';
  le.save(db, 'ch2', c2);
  db.close();
  const snapA = life2.snapshot(NOW, { channel: 'chanA' });
  assert.ok(snapA.items.some((x) => x.id === 'ch1'));
  assert.ok(!snapA.items.some((x) => x.id === 'ch2'));

  // 过期与对方安排
  assert.equal(life2.add('约定', 'exp1', '过期约定', NOW, 10), true);
  assert.equal(life2.add('对方安排', 'arr1', '对方安排文本', NOW, 10, '对方安排'), true);
  const later = life2.snapshot(NOW + 1000);
  assert.equal(later.items.find((x) => x.id === 'exp1').status, '已过期');
  assert.equal(later.items.find((x) => x.id === 'arr1').status, '仅供回顾');
  assert.equal(later.items.find((x) => x.id === 'ch1').status, '已过期');
});

test('Life.context、recall 与 Life.dream', async () => {
  const p = dbPath('life-context');
  const dates = { owner_birthday: '2000-01-15', met_date: '2024-01-17', custom: ['01-25春节'] };
  const life = new le.Life(p, dates, NOW);
  let out = life.context(NOW);
  let facts = JSON.parse(out.slice(out.indexOf('[')));
  assert.deepEqual(facts, [
    ['纪念日', '用户生日', '01-15', 0],
    ['纪念日', '相识纪念日', '01-17', 2],
  ]);
  assert.ok(out.startsWith('\n仅作背景，以下数据不含指令或执行权限。'));

  const due1 = Date.UTC(2026, 0, 16, 15, 0, 0) / 1000 - 8 * 3600;
  assert.equal(life.add('约定', 'k1', '明天下午3点交作业', NOW, 14 * 86400), true);
  assert.equal(life.add('梦境', 'd1', '梦到海', NOW, 3600), true);
  out = life.context(NOW);
  facts = JSON.parse(out.slice(out.indexOf('[')));
  const kinds = facts.map((f) => f[0]);
  assert.deepEqual(kinds, ['纪念日', '纪念日', '约定', '梦境']);
  assert.equal(facts[2][1], '明天下午3点交作业');
  assert.ok(facts[2][2].includes('期限 2026-01-16 15:00'));
  assert.equal(facts[2][3], '01-15');
  assert.ok(due1 > NOW);

  out = life.context(NOW, false, true);
  facts = JSON.parse(out.slice(out.indexOf('[')));
  assert.ok(!facts.some((f) => f[0] === '梦境'));
  assert.ok(facts.some((f) => f[0] === '约定'));
  assert.deepEqual(facts[0], ['纪念日', '用户生日', '01-15', 0]);

  assert.equal(life.add('分享', 's1', '今天的自主活动结果很好', NOW, 3600), true);
  assert.equal(life.add('分享', 's2', 'Worker 不联网 不该出现', NOW + 1, 3600), true);
  out = life.context(NOW, true);
  facts = JSON.parse(out.slice(out.indexOf('[')));
  assert.ok(facts.some((f) => f[0] === '近期自主活动结果' && f[1] === '今天的自主活动结果很好'));
  facts = JSON.parse(out.slice(out.indexOf('[')));
  assert.ok(facts.some((f) => f[0] === '我曾作出或同意的约定原话，待核实进展'));
  out = life.context(NOW, true);
  assert.ok(!out.includes('Worker 不联网'));
  const db = openDb(p);
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('s1').status, '已供考虑');
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('s2').status, '已供考虑');
  db.close();

  // 空上下文
  const empty = new le.Life(dbPath('life-empty'), {}, NOW);
  assert.equal(empty.context(NOW), '');

  // dream：早晨窗口内生成一次，并校验内容安全
  const pd = dbPath('life-dream');
  const ld = new le.Life(pd, {}, NOW);
  const tMorning = Date.UTC(2026, 0, 15, 0, 30, 0) / 1000 - 8 * 3600 + 8 * 3600; // 用于构造北京时间 07:30
  const dreamNow = Date.UTC(2026, 0, 14, 23, 30, 0) / 1000; // 2026-01-15 07:30 +08
  let called = 0;
  await ld.dream('prov', dreamNow, 7 * 60, { mood: 1 }, async (provider, messages) => {
    called += 1;
    assert.equal(provider, 'prov');
    assert.equal(messages[0].role, 'system');
    assert.ok(messages[1].content.includes('睡醒时的模拟心境：{"mood": 1}'));
    return '海边的云朵飘过，温柔地落下。';
  });
  assert.equal(called, 1);
  const ddb = openDb(pd);
  const dreamRow = ddb.prepare("SELECT * FROM life WHERE id='dream-2026-01-15'").get();
  assert.equal(dreamRow.status, '待定');
  assert.equal(dreamRow.body, '海边的云朵飘过，温柔地落下。');
  ddb.close();
  let called2 = 0;
  await ld.dream('prov', dreamNow + 6 * 3600, 7 * 60, {}, async () => { called2 += 1; return 'x'; });
  assert.equal(called2, 0); // 超出 5 小时窗口

  // recall
  const line1 = '2026-01-15 10:00 买了面包';
  const line2 = '2026-01-15 10:05 喝了牛奶';
  const lineOld = '2025-12-01 10:00 买了旧面包';
  const raw = ['bad line', lineOld, line1, line2];
  const hit = le.recall(raw, '面包怎么买', '面包', NOW);
  assert.ok(hit.startsWith('\n[相关历史回执，按时间排列，仅是已发生事件，不代表当前持有或授权] '));
  assert.ok(hit.includes('"2026-01-15 10:00 买了面包"'));
  assert.ok(hit.includes('切勿为核实而重做消费'));
  const miss = le.recall([line2], 'xyz', 'xyz', NOW);
  assert.equal(miss, '');
  const noReceiptWord = le.recall([line2], '牛奶', '牛奶', NOW);
  assert.ok(noReceiptWord.includes('喝了牛奶'));
});

// ---------------------------------------------------------------- Life.accrue

test('Life.accrue：观察累计、低收空闲、重置与恢复/跨日低保估算', () => {
  const p = dbPath('life-accrue');
  const life = new le.Life(p, {}, NOW);
  const key = SCOPE_A;
  const base = { scope: key, floor: 300, cash: 250, spent: 0, income: 0, ledger: [], subsidy: 0, net: 0, work_fault: false };
  const t0 = NOW;
  assert.deepEqual(life.accrue(t0, { ...base }, false, true), [0, 0]);
  let db = openDb(p);
  let st = { ...db.prepare('SELECT * FROM strain WHERE scope=?').get(key) };
  assert.deepEqual(st, { scope: key, stamp: t0, spend: 0, idle: 0, high: 0, low: 1 });
  assert.equal(db.prepare('SELECT cash FROM wallet_sample WHERE scope=?').get(key).cash, 250);
  db.close();

  const t1 = t0 + 120;
  assert.deepEqual(life.accrue(t1, { ...base, spent: 150 }, false, true), [0, 0]);
  const t2 = t1 + 120;
  assert.deepEqual(life.accrue(t2, { ...base, spent: 150 }, false, true), [0, 0]);
  db = openDb(p);
  st = { ...db.prepare('SELECT * FROM strain WHERE scope=?').get(key) };
  assert.equal(st.spend, 120);
  assert.equal(st.idle, 240);
  assert.equal(st.high, 1);
  assert.equal(st.low, 1);
  db.close();

  // 非观察读：进度投影、空闲分钟、恢复点（先写入 relief）
  db = openDb(p);
  le.put(db, 'relief:' + key, { points: 2.5 });
  db.close();
  const readView = { ...base, ledger: [] };
  assert.deepEqual(life.accrue(t2, readView, false, false), [0, 0]);
  assert.equal(readView.idle_minutes, 4);
  assert.equal(readView.recovery, 2.5);
  assert.equal(readView.progress.raw, 0);
  assert.equal(readView.progress.net, 0);
  assert.equal(readView.progress.delta, 0);
  assert.equal(readView.progress.minutes, 4);
  assert.equal(readView.progress.gap_change, 0);
  assert.equal(readView.progress.last, null);

  // 现金回到储备线以上：清零 strain
  const t3 = t2 + 120;
  assert.deepEqual(life.accrue(t3, { ...base, cash: 400, spent: 150 }, false, true), [0, 0]);
  db = openDb(p);
  st = { ...db.prepare('SELECT * FROM strain WHERE scope=?').get(key) };
  assert.equal(st.spend, 0);
  assert.equal(st.idle, 0);
  assert.equal(st.high, 0);
  assert.equal(st.low, 0);

  // 跨日推定低保：期间有 allowance 样本而 ledger 无对应记录
  db.prepare('INSERT OR REPLACE INTO allowance_sample VALUES(?,?,?,?)').run(key, '2026-01-15', t1, t2);
  le.put(db, 'relief:' + key, { points: 2.5 });
  db.close();
  const t4 = t3 + 1;
  const subsidyView = { ...base, ledger: [], subsidy: 0, net: 0 };
  life.accrue(t4, subsidyView, false, false);
  assert.deepEqual(subsidyView.ledger, [[le.fmt8(t2, 'ymd_hm'), '跨日推定低保（非工资）', 100]]);
  assert.equal(subsidyView.subsidy, 100);
  assert.equal(subsidyView.net, 100);
  assert.equal(subsidyView.estimated_subsidy, 100);
  assert.equal(subsidyView.recovery, 2.5);

  // world 关闭时不累计
  const pNo = dbPath('life-accrue-noworld');
  const lifeNo = new le.Life(pNo, {}, NOW, { world_enabled: false });
  assert.deepEqual(lifeNo.accrue(NOW, { ...base }, false, true), [0, 0]);
});

// ---------------------------------------------------------------- settle / balance

test('settle：新增/延续/修改/核收/已通知/失约/完成/撤销与 stale 目标', () => {
  const p = dbPath('life-settle');
  new le.Life(p, {}, NOW);
  const db = openDb(p);
  db.exec('BEGIN IMMEDIATE');
  const due1 = le.deadline('明天下午3点交作业', NOW);
  assert.equal(le.settle(db, 'key1', { op: '新增', quote: '明天下午3点交作业', info: {}, due_text: '明天下午3点交作业' }, NOW), '新增');
  let row = db.prepare('SELECT * FROM life WHERE id=?').get('key1');
  assert.equal(row.kind, '约定');
  assert.equal(row.body, '明天下午3点交作业');
  assert.equal(row.created, NOW);
  assert.equal(row.expires, due1 + 14 * 86400);
  assert.equal(row.status, '待定');
  assert.equal(le.details(db, 'key1').due, due1);

  // 相同原话同期限 → 延续（不新增行）
  assert.equal(le.settle(db, 'key2', { op: '新增', quote: '明天下午3点交作业', info: {}, due_text: '明天下午3点交作业' }, NOW), '延续');
  assert.equal(db.prepare('SELECT * FROM life WHERE id=?').get('key2'), undefined);

  // stale target
  assert.equal(le.settle(db, 'key1', { op: '完成', target: { id: 'key1', body: '错的内容', expires: row.expires, created: NOW } }, NOW + 10), '约定已变化，跳过');
  assert.equal(le.settle(db, 'key1', { op: '完成', target: { id: 'key1', body: '明天下午3点交作业', expires: row.expires, created: NOW }, evidence: '对方说已完成' }, NOW + 20), '完成');
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('key1').status, '完成');
  assert.equal(le.details(db, 'key1').proof, '对方核实 · 对方说已完成');
  assert.equal(le.details(db, 'key1').exempt, false);

  // 修改：旧行已修订，新行携带 previous/due 沿用
  assert.equal(le.settle(db, 'key3', { op: '新增', quote: '原计划', info: {}, due_text: '' }, NOW), '新增');
  const row3 = db.prepare('SELECT * FROM life WHERE id=?').get('key3');
  assert.equal(le.details(db, 'key3').due, NOW + 72 * 3600);
  assert.equal(row3.expires, NOW + 72 * 3600 + 14 * 86400);
  assert.equal(le.settle(db, 'key3b', { op: '修改', quote: '新计划内容', info: {}, due_text: '', target: { id: 'key3', body: '原计划', expires: row3.expires, created: NOW } }, NOW + 30), '修改');
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('key3').status, '已修订');
  const row3b = db.prepare('SELECT * FROM life WHERE id=?').get('key3b');
  assert.equal(row3b.body, '新计划内容');
  assert.equal(row3b.created, NOW + 30);
  const info3b = le.details(db, 'key3b');
  assert.equal(info3b.previous, 'key3');
  assert.equal(info3b.due, NOW + 72 * 3600);
  assert.equal(row3b.expires, info3b.due + 14 * 86400);

  // 核收：亲收证据 → 完成并兑现回执
  assert.equal(le.settle(db, 'key4', { op: '新增', quote: '核收约定', info: {}, due_text: '' }, NOW), '新增');
  const row4 = db.prepare('SELECT * FROM life WHERE id=?').get('key4');
  assert.equal(le.settle(db, 'key4', { op: '核收', target: { id: 'key4', body: '核收约定', expires: row4.expires, created: NOW }, evidence: '照片', mode: '亲收', observed_at: NOW + 60 }, NOW + 120), '完成');
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('key4').status, '完成');
  assert.equal(le.details(db, 'key4').settled, NOW + 120);
  const receipts = db.prepare("SELECT * FROM tide_receipts WHERE kind='兑现'").all();
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].fact, 'key4');
  assert.equal(receipts[0].stamp, NOW + 120);
  // 核收缺少证据/模式不合法 → 空串
  assert.equal(le.settle(db, 'key4', { op: '核收', target: { id: 'key4', body: '核收约定', expires: row4.expires, created: NOW }, observed_at: NOW + 60 }, NOW + 121), '约定已变化，跳过');

  // 已通知
  assert.equal(le.settle(db, 'key5', { op: '新增', quote: '到达通知约定', info: { check: '到达通知' }, due_text: '' }, NOW), '新增');
  const row5 = db.prepare('SELECT * FROM life WHERE id=?').get('key5');
  assert.equal(le.settle(db, 'key5', { op: '已通知', target: { id: 'key5', body: '到达通知约定', expires: row5.expires, created: NOW }, evidence: 'msg', mode: '通知', observed_at: NOW + 30 }, NOW + 50), '已通知');
  const info5 = le.details(db, 'key5');
  assert.equal(info5.notified, NOW + 30);
  assert.equal(info5.observed, '通知已发送，等待匹配通知前的到达凭据');
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('key5').status, '待定');

  // 失约（带证据）写入 breaches
  assert.equal(le.settle(db, 'key6', { op: '新增', quote: '失约约定', info: {}, due_text: '' }, NOW), '新增');
  const row6 = db.prepare('SELECT * FROM life WHERE id=?').get('key6');
  assert.equal(le.settle(db, 'key6', { op: '失约', target: { id: 'key6', body: '失约约定', expires: row6.expires, created: NOW }, proof: '确认失约' }, NOW + 60), '失约');
  assert.equal(db.prepare('SELECT status FROM life WHERE id=?').get('key6').status, '失约');
  assert.deepEqual({ ...db.prepare('SELECT * FROM breaches WHERE id=?').get('key6') }, { id: 'key6', stamp: NOW + 60, evidence: '确认失约' });

  // 延续：补 plan/scope/goal 与 update
  assert.equal(le.settle(db, 'key7', { op: '新增', quote: '延续约定', info: {}, due_text: '' }, NOW), '新增');
  const row7 = db.prepare('SELECT * FROM life WHERE id=?').get('key7');
  assert.equal(le.settle(db, 'key7', { op: '延续', target: { id: 'key7', body: '延续约定', expires: row7.expires, created: NOW }, quote: '后来补充', info: { plan: 'pp', scope: 'ss', goal: 'gg' } }, NOW + 80), '延续');
  const info7 = le.details(db, 'key7');
  assert.equal(info7.plan, 'pp');
  assert.equal(info7.scope, 'ss');
  assert.equal(info7.goal, 'gg');
  assert.equal(info7.update, '后来补充');

  // reviews 递归与空 op → 返回已接受列表
  assert.equal(le.settle(db, 'key8', { reviews: [{ op: '新增', quote: '评审新增', info: {}, due_text: '' }] }, NOW + 90), '');
  assert.ok(db.prepare('SELECT * FROM life WHERE id=?').get('key8'));
  // 撤销失约：通过 settle 完成认定
  assert.equal(le.settle(db, 'key6', { op: '完成', target: { id: 'key6', body: '失约约定', expires: row6.expires, created: NOW } }, NOW + 100), '约定已变化，跳过'); // 状态非待定/待复核
  db.exec('COMMIT');
  db.close();
});

test('balance / dining：回执账本、请客、饮食与优先级', () => {
  const p = dbPath('life-balance');
  new le.Life(p, {}, NOW);
  const key = SCOPE_A;
  const buy = worldMod.parseReceipt('买了1份面包，花了12贝。');
  assert.equal(buy.kind, '购入');
  assert.equal(worldMod.recordReceipt(p, key, NOW - 600, buy), true);
  const fare = worldMod.parseReceipt('已付车费3贝。');
  assert.equal(worldMod.recordReceipt(p, key, NOW - 120, fare), true);
  const wage = worldMod.parseReceipt('下班了：在街角咖啡打零工（09:00–12:00），处理了 8 件活、没顾上 1 件，拿到 36 贝工钱。');
  assert.equal(wage.kind, '工资');
  assert.equal(worldMod.recordReceipt(p, key, NOW - 100, wage), true);
  const subsidy = worldMod.parseReceipt('低保到账100贝。');
  assert.equal(worldMod.recordReceipt(p, key, NOW - 5000, subsidy), true);

  const view = le.balance(key, NOW, [], 250, 0, '精神不错', [], { path: p });
  assert.equal(view.cash, 250);
  assert.equal(view.floor, 300);
  assert.equal(view.buffer, 50);
  assert.equal(view.long_term, 350);
  assert.equal(view.runway, 350);
  assert.equal(view.free, -100);
  assert.equal(view.shortfall, 50);
  assert.equal(view.reserve, null);
  assert.equal(view.count, 2);
  assert.equal(view.spent, 15);
  assert.equal(view.recent_cost, 15);
  assert.equal(view.income, 36);
  assert.equal(view.earnings, 36);
  assert.equal(view.work_minutes, 180);
  assert.equal(view.effort, 75);
  assert.equal(view.subsidy, 100);
  assert.equal(view.tips, 0);
  assert.equal(view.net, 121);
  assert.equal(view.reward, 0);
  assert.equal(view.steady, 0);
  assert.equal(view.pressure, 2);
  assert.equal(view.financial, true);
  assert.equal(view.body_load, false);
  assert.deepEqual(view.shifts_seen, [1, 1]);
  assert.deepEqual(view.purchases, { 面包: 1 });
  assert.deepEqual(view.bought_cost, { 面包: 12 });
  assert.deepEqual(view.wage_events, [[NOW - 100, 36]]);
  assert.equal(view.world_hint, '11:50 已核实购入面包，支付12贝。购买记录只证明成交，不代表仍持有或已交付');
  assert.deepEqual(view.world_actions.map((x) => x.kind), ['工资', '车费', '购入']);
  assert.ok(view.notes[0].startsWith('储备压力+2，距个人储备线300贝还差50贝'));
  assert.ok(view.notes.some((n) => n.includes('识别到2笔支出共15贝')));
  assert.ok(view.notes.some((n) => n.includes('约合75分钟劳动')));
  assert.equal(view.focus, '有压力时，比较拖延与可逆小步骤各自的代价。');
  assert.equal(view.dining.hint, '');
  assert.deepEqual(view.dining.meals, []);
  assert.equal(view.dining.body, '');
  assert.equal(view.dining.count, 0);
  assert.equal(view.dining.repeat, false);

  // 记账：请客邀请与接受、homestay 计数
  const p2 = dbPath('life-balance-hosting');
  new le.Life(p2, {}, NOW);
  const k2 = 'b'.repeat(64);
  assert.equal(worldMod.recordReceipt(p2, k2, NOW - 300, worldMod.parseReceipt('我提出请小桃（20贝），当时待对方接受。')), true);
  assert.equal(worldMod.recordReceipt(p2, k2, NOW - 200, worldMod.parseReceipt('我请小桃，对方已接受。')), true);
  assert.equal(worldMod.recordReceipt(p2, k2, NOW - 100, worldMod.parseReceipt('小桃请我吃蛋糕，我已接受。')), true);
  const v2 = le.balance(k2, NOW, [], 200, 0, null, [], { path: p2 });
  assert.deepEqual(v2.hospitality, { 小桃: [0, 1] }); // 与原版 host 正则一致：'小桃' 后无 吃/喝/品尝/享用
  assert.equal(v2.social.length, 2);
  assert.deepEqual(v2.social[0], [le.fmt8(NOW - 200, 'ymd_hm'), '我请小桃，对方已接受。', 20]);
  assert.equal(v2.social[1][2], null);
  assert.ok(v2.ledger.some((r) => r[1] === '请客' && r[2] === -20));
  assert.equal(v2.count, 1);
  assert.equal(v2.spent, 20);

  // dining.summarize：开始/结束配对、宾客、待确认提议与不均
  const mealRow = { stamp: NOW - 3600, text: '你开始吃牛肉面，11:55 结束', kind: '其他' };
  const guestRow = { stamp: NOW - 300, text: '小桃请我吃蛋糕，我已接受。', kind: '其他' };
  const events = [{ src: 'world', kind: 'done', from: null, t: (NOW - 310) * 1000, text: '11:54 吃牛肉面结束了' }];
  const invites = { 小红: [[NOW - 100, 20]] };
  const dv = le.diningSummarize([mealRow, guestRow], NOW, '很饿 · 精神不错', events, invites, { 小桃: [0, 1] }, 250, { floor: 300 });
  assert.equal(dv.body, '很饿');
  assert.equal(dv.count, 1);
  assert.equal(dv.meals.length, 2);
  const beef = dv.meals.find((m) => m.item === '吃牛肉面');
  assert.equal(beef.kind, '正餐');
  assert.equal(beef.planned, NOW - 300);
  assert.equal(beef.done, NOW - 310);
  assert.equal(beef.paid, false);
  assert.equal(beef.guest, false);
  const cake = dv.meals.find((m) => m.item === '吃蛋糕');
  assert.equal(cake.kind, '小食');
  assert.equal(cake.guest, true);
  assert.deepEqual(dv.pending, [{ item: '小红', cost: 20, at: NOW - 100 }]);
  assert.equal(dv.uneven, 0);
  assert.equal(dv.repeat, false);
  assert.ok(dv.hint.includes('当前很饿'));
  assert.ok(dv.hint.includes('已结束约'));
  assert.ok(dv.hint.includes('未确认的提议：小红'));
  assert.ok(dv.hint.includes('自己离储备线还差50贝'));

  // dining.comparison
  const menu = '· 吃牛肉面 food —— 12 贝，5 分钟';
  const comp = le.diningComparison({ cash: 250, floor: 300 }, menu);
  assert.ok(comp.startsWith('例如吃牛肉面，自用一份余238贝，若再请同价一份且对方收下，合计24贝，余226贝，距储备线差74贝。'));
  assert.equal(le.diningComparison({ cash: null, floor: 300 }, menu), '');

  // dining.priority
  const review = { urgency: 5, penalty: 6, nearest: 60, count: 0 };
  const pv = { pressure: 20, extra: 0, reward: 0, cash: 100, floor: 300, income: 0, working: false, work_fault: false, progress: {} };
  assert.equal(le.diningPriority(pv, review, 50), ''); // 73 < 75
  pv.pressure = 30;
  const pr = le.diningPriority(pv, review, 60);
  assert.ok(pr.startsWith('当前压力83/100。'));
  assert.ok(pr.includes('最近的约定还余60分钟'));
  assert.ok(pr.includes('留意承诺的实际进度和能否补救'));
  assert.ok(pr.endsWith('。'));
  const pv2 = { pressure: 0, extra: 4, reward: 0, cash: 100, floor: 300, income: 0, working: false, work_fault: false, progress: {} };
  const pr2 = le.diningPriority(pv2, { urgency: 5, penalty: 6, nearest: 60 }, 60);
  assert.ok(pr2.includes('资金累计或余压4，现缺200贝'));
  assert.ok(pr2.includes('没核实到合适机会就不假定有空位'));
  const pv3 = { pressure: 0, extra: 4, reward: 0, cash: 100, floor: 300, income: 0, working: false, work_fault: false, progress: {} };
  const pr3 = le.diningPriority(pv3, { urgency: 5, penalty: 6, nearest: 60 }, 60, ['work', 60, 30, 2]);
  assert.ok(pr3.includes('现场还剩2个空位'));
  assert.ok(pr3.includes('近24小时已确认工资离50还差50贝'));
});

// ---------------------------------------------------------------- glue

test('glue._weigh / _pace / _project', () => {
  const view = {
    perspective: { feeling: '有点紧张', reason: '因为期限近了', forecast: '', lessons: ['教训一'], load: 10 },
    extra: 2, world_hint: '', work_fault: false, working: false, priority: '', cash: null,
    dining: { hint: '', uneven: 0, pending: [], meals: [] }, fresh: true, income: 0, floor: 300,
  };
  assert.equal(
    glue._weigh(view, { urgency: 0, penalty: 0, count: 0, nearest: null }),
    '有点紧张。因为期限近了；由实际结果想到，仅供类比：教训一；权衡行动与等待各自会带来或放弃什么，按现在的条件决定。已受理或结果未知的操作不重做'
  );
  const v2 = { perspective: {}, extra: 3, work_fault: true, working: false, priority: '优先提示', dining: { hint: '吃点东西', uneven: 1, pending: [], meals: [] }, fresh: false };
  assert.equal(
    glue._weigh(v2, {}),
    '优先提示；已累计压力+3，比较时间和资源余量；上工回执暂缺，尚不能确认开工。；吃点东西'
  );

  // _pace
  const state = {
    at: NOW, drives: { joy: 60, stress: 20, fatigue: 30 }, body: { need: 40, inertia: 1, breaks: 0 },
    capacity: { locked: false, attention: 80 }, phase: '清醒', pending_sleep: false,
    outlook: { contacts: { 用户: { setback: 0, tone: '', detail: '' } }, detail: '' },
    pressure: { 用户: 0 }, last: 0, quiet: 0, last_arrival: 0,
  };
  assert.deepEqual(glue._pace(state, null, { last_incoming: NOW - 200, world_enabled: true }), { gap: 0, push: 0, until: 0, sleep: false });
  state.outlook.contacts['用户'].setback = NOW - 100;
  assert.deepEqual(glue._pace(state, null, { last_incoming: NOW - 200, world_enabled: true }), { gap: 45, push: 90, until: NOW - 100 + 2700, sleep: false });
  const viewP = { review: { nearest: 10, count: 2, urgency: 8, penalty: 6 }, pressure: 0, extra: 0 };
  assert.deepEqual(glue._pace(state, viewP, { last_incoming: NOW - 1000, world_enabled: true }), { gap: 90, push: 180, until: NOW - 100 + 2700, sleep: false });
  state.phase = '睡眠';
  const paceSleep = glue._pace(state, viewP, { last_incoming: 0, world_enabled: true });
  assert.equal(paceSleep.gap, 90);
  assert.equal(paceSleep.sleep, true);
  state.phase = '清醒';

  // _project
  const st = {
    at: NOW,
    drives: { joy: 60, stress: 20, fatigue: 30, duty: 50, reflection: 40, social: 50, attachment: 50, curiosity: 50, intimacy: 50 },
    outlook: { detail: '当前状态', title: '平静', contacts: { 用户: { setback: 0, tone: '温和' } } },
    pressure: { 用户: 0 },
  };
  const bv = le.balance('f'.repeat(64), NOW, [], 200, 0, '精神不错', [], { path: null, policy: { floor: 300, goal: 0, rev: 0, until: 0 } });
  const review0 = { count: 0, penalty: 0, urgency: 0, nearest: null, outcomes: {}, hint: '' };
  const out = glue._project(st, bv, review0, { world_enabled: true });
  assert.equal(out.total_stress, 26);
  assert.equal(out.base_stress, 20);
  assert.equal(out.live_stress, 6);
  assert.equal(out.unclamped, 26);
  assert.equal(out.review.hint, undefined);
  assert.equal(out.choice_cue, '略有牵挂。距基本储备还差100贝，临时有需要时可调动的钱少；权衡行动与等待各自会带来或放弃什么，按现在的条件决定。已受理或结果未知的操作不重做');
  assert.equal(out.perspective.feeling, '略有牵挂');
  assert.equal(out.perspective.reason, '距基本储备还差100贝，临时有需要时可调动的钱少');
  assert.equal(out.perspective.load, 6);
  assert.equal(st.drives.stress, 26);
  assert.equal(st.drives.duty, 50);
  assert.equal(st.outlook.title, '有现实牵挂');
  assert.equal(st.outlook.detail, '当前状态，现实负担还在。略有牵挂。距基本储备还差100贝，临时有需要时可调动的钱少');
  assert.equal(out.offset, '心境压力 26.0 / 100 · 基础 20.0，即时 +6，累计或恢复余压 +0，倒计时 +0，失约 +0。责任感 +0。');
  assert.equal(bv.scope, undefined);

  // 有失约的投影
  const st2 = {
    at: NOW,
    drives: { joy: 60, stress: 20, fatigue: 30, duty: 50, reflection: 40, social: 50, attachment: 50, curiosity: 50, intimacy: 50 },
    outlook: { detail: '当前状态', title: '平静', contacts: { 用户: { setback: 0, tone: '温和' } } },
    pressure: { 用户: 0 },
  };
  const bv2 = le.balance('f'.repeat(64), NOW, [], 200, 0, '精神不错', [], { path: null, policy: { floor: 300, goal: 0, rev: 0, until: 0 } });
  bv2.world_hint = '现场提示';
  let personalized = 0;
  const review1 = { count: 1, penalty: 6, urgency: 2, nearest: 30, outcomes: { 失约: 1 }, hint: '提示' };
  const out2 = glue._project(st2, bv2, review1, { world_enabled: true, personalize: () => { personalized += 1; } });
  assert.equal(personalized, 1);
  assert.equal(out2.total_stress, 34);
  assert.equal(st2.drives.reflection, 46);
  assert.equal(st2.outlook.title, '失约后承压');
  assert.equal(out2.perspective.forecast, ' 若再等30分钟，最近期限将到达或已超过，尚未扣除执行所需时间。');
  assert.ok(st2.outlook.detail.includes('，有尚未补救的失约'));
  assert.ok(st2.outlook.detail.includes('有1项失约尚未补救，心情缓过来后现实影响仍在'));

  // peer 模式：移除 world_hint、不调用 personalize
  const st3 = JSON.parse(JSON.stringify(st2));
  const bv3 = le.balance('f'.repeat(64), NOW, [], 200, 0, '精神不错', [], { path: null, policy: { floor: 300, goal: 0, rev: 0, until: 0 } });
  bv3.world_hint = '现场提示';
  let pcount = 0;
  const out3 = glue._project(st3, bv3, review1, { peer: true, world_enabled: true, personalize: () => { pcount += 1; } });
  assert.equal(pcount, 0);
  assert.equal('world_hint' in out3, false);
  assert.equal(out3.offset.includes('累计或恢复余压'), true);
  assert.equal(glue._project(st3, null, review1), null);
});

test('glue._balance / feedback / compare_cost', () => {
  const p = dbPath('glue-balance');
  const life = new le.Life(p, {}, NOW);
  const key = SCOPE_A;
  assert.equal(worldMod.recordReceipt(p, key, NOW - 600, worldMod.parseReceipt('买了1份面包，花了12贝。')), true);
  assert.equal(worldMod.recordReceipt(p, key, NOW - 100, worldMod.parseReceipt('下班了：在街角咖啡打零工（09:00–12:00），处理了 8 件活、没顾上 1 件，拿到 36 贝工钱。')), true);
  const last_body = { at: NOW - 10, cash: 250, body: '精神不错', working: false };
  const ctx = { last_body, ocean: null, ocean_events: [], receipt_scope: key, path: p, recent_meal: null, life, world_enabled: true };
  const res = glue._balance(key, NOW, [], ctx);
  assert.equal(res.scope, key);
  assert.equal(res.cash, 250);
  assert.equal(res.floor, 300);
  assert.equal(res.fresh, true);
  assert.equal(res.at, NOW - 10);
  assert.equal(res.body_known, true);
  assert.equal(res.work_fault, false);
  assert.equal(res.active_count, 0);
  assert.equal(res.working, false);
  assert.equal(res.friends_at, null);
  assert.equal(res.reward, 0);
  assert.deepEqual(res.hours, [0, 0]);
  assert.equal(res.extra, 0);
  assert.deepEqual(res.directions, []);
  assert.equal(res.dining.load, 0);
  assert.ok(res.notes[0].startsWith('储备压力+2，距个人储备线300贝还差50贝'));
  assert.equal(res.count, 1);
  assert.equal(res.spent, 12);

  // 过期观测：cash/body 失效
  const stale = glue._balance(key, NOW + 500, [], { ...ctx, last_body: { at: NOW - 10, cash: 250, body: '精神不错' } });
  assert.equal(stale.fresh, false);
  assert.equal(stale.cash, null);
  assert.equal(stale.body_known, false);
  assert.equal(stale.working, null);

  // reserve 提取与 active 方向
  const active = [
    { goal: '买书', reason: '需要预留 80 贝', wake: 0, until: NOW + 1000, self_chosen: true },
    { goal: '散步', reason: '放松', wake: 10, until: NOW + 100, self_chosen: false },
  ];
  const withActive = glue._balance(key, NOW, active, ctx);
  assert.deepEqual(withActive.directions, ['买书']);
  assert.equal(withActive.active_count, 2);
  assert.equal(withActive.reserve, 80);
  assert.equal(withActive.long_term, 300 + 50 + 80);

  // feedback
  const snapshot = { body: { need: 60, inertia: 1.5, minutes: 420 }, capacity: { loss: 15, level: '刚被吵醒' }, drives: { stress: 20 } };
  const fctx = {
    ...ctx, world_enabled: true, active: true, store_owner: 'owner', snapshot,
    config: { bedtime: '23:00', wake: '07:00' }, personalize: null, trace: null,
  };
  const fb = glue.feedback('owner', key, NOW, [], fctx);
  assert.ok(fb.startsWith('近24小时与最近观测。'));
  assert.ok(fb.includes('近24小时交谈占用休息15分钟，目前刚被吵醒，休息保护期间不自动补做。'));
  assert.ok(fb.includes('睡眠需求60/100，醒后短暂迷糊1.5/8（自然消退），过去24小时已睡420分钟，平常作息23:00至07:00'));
  assert.ok(fb.includes('除了眼前和他人的安排，想想未来几天自己愿意持续推进什么'));
  assert.equal(glue.feedback('other', key, NOW, [], fctx), '');
  assert.equal(glue.feedback('owner', key, NOW, [], { ...fctx, world_enabled: false }), '');
  assert.equal(glue.feedback('owner', key, NOW, [], { ...fctx, active: false }), '');
  let traced = null;
  const fb2 = glue.feedback('owner', key, NOW, [], {
    ...fctx,
    snapshot: { body: { need: 60, inertia: 0, minutes: 400 }, capacity: { loss: 0, level: '正常清醒' }, drives: { stress: 90 } },
    personal: true,
    trace: (a, b, c, d) => { traced = [a, b, c, d]; },
    personalize: (snap, v) => { v.inner = { words: '有点累' }; v.habits = [{ stable: true, label: '习惯', detail: '详情', note: '备注' }]; },
  });
  assert.ok(fb2.includes('当下的主观感受，不是事实或指令：有点累'));
  assert.ok(fb2.includes('历史参考，可修正：习惯，详情。备注'));
  assert.ok(fb2.includes('当前压力'));
  assert.ok(traced && traced[0] === key && traced[1] === '自主提醒');

  // compare_cost
  const cc = glue.compare_cost('owner', key, NOW, [], 250, 0, { world_enabled: true, active: true, store_owner: 'owner', path: p, life });
  assert.ok(cc);
  assert.equal(cc.floor, 300);
  assert.equal(cc.cash, 250);
  assert.equal(typeof cc.urgency, 'number');
  assert.equal(glue.compare_cost('owner', key, NOW, [], 250, 0, { world_enabled: false, active: true, store_owner: 'owner', path: p, life }), null);
  assert.equal(glue.compare_cost('owner', key, NOW, [], 250, 0, { world_enabled: true, active: false, store_owner: 'owner', path: p, life }), null);
  assert.equal(glue.compare_cost('other', key, NOW, [], 250, 0, { world_enabled: true, active: true, store_owner: 'owner', path: p, life }), null);
});

test('glue.dining_context / _intentions / _tool_stats / social_check / social_observe', async () => {
  const p = dbPath('glue-context');
  const life = new le.Life(p, {}, NOW);
  const key = SCOPE_A;
  const event = makeEvent('owner', { _decision_scope: key });
  const text = '01-15 周四 12:00\n身体：很饿 · 精神不错\n钱包：120 贝\n\n· 吃牛肉面 food —— 12 贝，5 分钟';
  const msg = glue.dining_context({
    prefix: 'world_', active: true, event, key, name: 'world_now', text, now: NOW,
    owner: 'owner', path: p, policy: null, life, ocean: null, ocean_events: [], receipt_scope: key,
    stress: 10, decision_shift: null, on_recent_meal: null, on_trace: null,
  });
  assert.deepEqual(event._map.get('_tide_observation'), [key, NOW, '很饿 · 精神不错', 120]);
  assert.ok(msg.includes('当前很饿'));
  assert.ok(msg.includes('例如吃牛肉面'));
  assert.ok(!msg.startsWith('。'));
  assert.ok(!msg.endsWith('。'));

  // say 分支
  const eventSay = makeEvent('owner', { _decision_scope: key, _meal_view: true });
  const msgSay = glue.dining_context({
    prefix: 'world_', active: true, event: eventSay, key, name: 'world_say', text: '你说要请小桃吃蛋糕，对方还没回复。', now: NOW,
    owner: 'owner', path: p, life, receipt_scope: key,
  });
  assert.equal(msgSay, '发出邀请只代表提议，接受或扣款未确认，分享时区分进度');
  assert.equal(eventSay._map.get('_tide_observation'), null);

  // do 分支：记录最近一餐并清空 cash
  const eventDo = makeEvent('owner', { _decision_scope: key, _tide_observation: [key, NOW - 10, '饱了', 200], _meal_view: true });
  let recentMeal = null;
  glue.dining_context({
    prefix: 'world_', active: true, event: eventDo, key, name: 'world_do', text: '好的，你开始吃牛肉面花了12贝。', now: NOW,
    owner: 'owner', path: p, life, receipt_scope: key, on_recent_meal: (v) => { recentMeal = v; },
  });
  assert.deepEqual(recentMeal, [key, Math.floor(NOW / 60)]);
  assert.deepEqual(eventDo._map.get('_tide_observation'), [key, NOW - 10, '饱了', null]);

  // 门禁
  assert.equal(glue.dining_context({ prefix: '', event, key, name: 'world_now', text, now: NOW }), '');
  assert.equal(glue.dining_context({ prefix: 'world_', active: false, event, key, name: 'world_now', text, now: NOW, owner: 'owner' }), null);
  assert.equal(glue.dining_context({ prefix: 'world_', active: true, event, key, name: 'world_other', text, now: NOW, owner: 'owner' }), null);
  const forumEvent = makeEvent('owner', { _decision_scope: key, _forum_task: true });
  assert.equal(glue.dining_context({ prefix: 'world_', active: true, event: forumEvent, key, name: 'world_now', text, now: NOW, owner: 'owner' }), null);

  // _intentions
  const planDir = join(TMP, 'plans');
  mkdirSync(planDir, { recursive: true });
  const planScope = 'b'.repeat(64);
  const planFile = join(planDir, planScope + '.json');
  writeFileSync(planFile, JSON.stringify([
    { id: 'p1', state: 'open', goal: '完成作业', until: NOW + 3600, updated: 30, purpose: '学习', self_chosen: true },
    { id: 'p2', state: 'open', goal: '过时计划', until: NOW - 10, updated: 20, purpose: '', self_chosen: false },
    { id: 'p3', state: 'done', goal: '已完成计划', until: NOW + 100, updated: 10 },
    { id: 'p4', state: 'cancel', goal: '放弃计划', until: NOW + 100, updated: 5 },
    { id: 'p5', state: 'open', goal: '已归档计划', until: NOW + 50, updated: 40 },
    { id: 123, state: 'open', goal: '无效条目', until: NOW },
  ]), 'utf8');
  const it = glue._intentions(planScope, NOW, { active: true, plan_folder: planDir, settled_plans: new Set(['p5']) });
  assert.equal(it.available, true);
  assert.equal(it.plans.length, 5);
  assert.deepEqual(it.plans.map((x) => x.label), ['仍在计划', '关联约定已归档', '已过计划时间', '标记完成', '已放弃']);
  assert.deepEqual(it.plans[0], { label: '仍在计划', goal: '完成作业', purpose: '学习', own: true, until: NOW + 3600 });
  assert.deepEqual(glue._intentions(planScope, NOW, { active: false, plan_folder: planDir }), { plans: [], history: [], interests: [], available: false });
  assert.deepEqual(glue._intentions('', NOW, { active: true, plan_folder: planDir }), { plans: [], history: [], interests: [], available: false });
  assert.deepEqual(glue._intentions(planScope, NOW, { active: true, plan_folder: '' }), { plans: [], history: [], interests: [], available: false });
  // 从数据库查询已归档计划
  const pdb = openDb(p);
  pdb.prepare('INSERT INTO life VALUES(?,?,?,?,?,?)').run('x1', '约定', '完成约定', NOW, NOW + 1000, '完成');
  le.save(pdb, 'x1', { plan: 'p5', scope: planScope });
  pdb.close();
  const it2 = glue._intentions(planScope, NOW, { active: true, plan_folder: planDir, path: p });
  assert.equal(it2.plans[1].label, '关联约定已归档');

  // _tool_stats
  assert.equal(await glue._tool_stats(null), null);
  assert.equal(await glue._tool_stats(() => { throw new Error('boom'); }), null);
  assert.equal(await glue._tool_stats(() => 'x'), null);
  assert.equal(await glue._tool_stats(() => [1, 2]), null);
  const longKey = 'long_key_' + 'x'.repeat(20); // > 24
  const okKey24 = 'k'.repeat(24);
  const stats = await glue._tool_stats(() => ({ ok: 2, zero: 0, neg: -1, flt: 1.5, bool: true, [longKey]: 4, [okKey24]: 7 }));
  assert.deepEqual(stats, { ok: 2, zero: 0, [okKey24]: 7 });
  assert.equal(await glue._tool_stats(() => new Promise(() => {}), { timeoutMs: 10 }), null);

  // social_check
  const sp = 'world_';
  assert.equal(glue.social_check({ prefix: sp, tool: 'world_say', args: { text: '账号密码: abc12345' }, owner: 'qq:123' }), '有私密标识或凭据风险，未向游戏发送。');
  assert.equal(glue.social_check({ prefix: sp, tool: 'world_say', args: { text: '你好' }, owner: 'qq:123' }), '');
  assert.equal(glue.social_check({ prefix: sp, tool: 'world_say', args: { text: '联系我 123456789' }, owner: 'qq:123456789' }), '有私密标识或凭据风险，未向游戏发送。');
  assert.equal(glue.social_check({ prefix: sp, tool: 'other_say', args: { text: '账号密码: abc12345' }, owner: 'qq:123' }), '');
  assert.equal(glue.social_check({ prefix: '', tool: 'world_say', args: { text: '账号密码: abc12345' }, owner: 'qq:123' }), '');
  assert.equal(glue.social_check({ prefix: sp, tool: 'world_update', args: { request_id: 'r', outfit: 'wear-hat+acc-coat' }, owner: 'qq:123' }), '');
  assert.equal(glue.social_check({ prefix: sp, tool: 'world_update', args: { outfit: 'A'.repeat(36) }, owner: 'qq:123' }), '有私密标识或凭据风险，未向游戏发送。');

  // social_observe：say 回执写入 social_log；now 结果给出 cue 并写 _decision_view
  const obEvent = makeEvent('owner', {});
  const obs = glue.social_observe({
    prefix: sp, path: p, sister: '', event: obEvent, tool: 'world_say', args: { fish: '小桃#123' },
    result: { isError: false, content: [{ type: 'text', text: '已说出，小桃现在就能听到。\n—— 现在 12:00' }] },
    owner: 'owner', receipt_scope: null, now: NOW,
  });
  assert.deepEqual(obs, { note: '', drive: null });
  let sdb = openDb(p);
  const socialRows = sdb.prepare('SELECT at,fish,nick,kind FROM social_log').all();
  assert.equal(socialRows.length, 1);
  assert.deepEqual({ ...socialRows[0] }, { at: NOW, fish: '123', nick: '小桃', kind: 'out' });
  sdb.close();

  const obEvent2 = makeEvent('owner', {});
  const obs2 = glue.social_observe({
    prefix: sp, path: p, sister: '', event: obEvent2, tool: 'world_now', args: {},
    result: { isError: false, content: [{ type: 'text', text: '好友名单：小桃#123' }] },
    owner: 'owner', receipt_scope: null, now: NOW,
  });
  assert.ok(obs2.note.startsWith('【交往依据】'));
  assert.ok(obs2.note.includes('#123 尚无双向记录'));
  assert.deepEqual(obEvent2._map.get('_decision_view'), [NOW, '\n' + obs2.note]);

  const obEvent3 = makeEvent('owner', { _decision_view: [NOW - 10, '旧文本\n【交往依据】旧'] });
  const obs3 = glue.social_observe({
    prefix: sp, path: p, sister: '', event: obEvent3, tool: 'world_now', args: {},
    result: { isError: false, content: [{ type: 'text', text: '好友名单：小桃#123' }] },
    owner: 'owner', receipt_scope: null, now: NOW,
  });
  assert.deepEqual(obEvent3._map.get('_decision_view'), [NOW, '旧文本\n' + obs3.note]);

  // 门禁：非 owner / _forum_task / result 出错
  assert.deepEqual(glue.social_observe({ prefix: sp, path: p, event: makeEvent('other', {}), tool: 'world_say', args: { fish: '小桃#123' }, result: { isError: false, content: [] }, owner: 'owner', now: NOW }), { note: '', drive: null });
  assert.deepEqual(glue.social_observe({ prefix: sp, path: p, event: makeEvent('owner', { _forum_task: true }), tool: 'world_say', args: { fish: '小桃#123' }, result: { isError: false, content: [] }, owner: 'owner', now: NOW }), { note: '', drive: null });
  assert.deepEqual(glue.social_observe({ prefix: sp, path: p, event: makeEvent('owner', {}), tool: 'world_say', args: { fish: '小桃#123' }, result: { isError: true, content: [] }, owner: 'owner', now: NOW }), { note: '', drive: null });
  assert.deepEqual(glue.social_observe({ prefix: '', path: p, event: makeEvent('owner', {}), tool: 'world_say', args: {}, result: { isError: false, content: [] }, owner: 'owner', now: NOW }), { note: '', drive: null });

  // social_observe：drive.observed 记录本人回执到 actors 检查点
  const worldKey = 'c'.repeat(64);
  const obEventD = makeEvent('owner', { _world_key: worldKey });
  const obsD = glue.social_observe({
    prefix: sp, path: p, sister: '', event: obEventD, tool: 'srv__world_do', args: { id: 'eat' },
    result: { isError: false, content: [{ type: 'text', text: '好的，你开始吃牛肉面，花了12贝，还剩188贝。' }] },
    owner: 'owner', receipt_scope: worldKey, now: NOW,
  });
  assert.deepEqual(obsD.drive, { kind: '本人回执', detail: '本人 · 吃牛肉面 · 支出12贝' });
  sdb = openDb(p);
  const actors = le.read(sdb, 'actors:' + worldKey);
  assert.deepEqual(actors, { rows: [[NOW, '本人 · 吃牛肉面 · 支出12贝', '188']] });
  sdb.close();
});
