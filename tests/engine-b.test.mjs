import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import * as dining from '../lib/dining.js';
import * as social from '../lib/social.js';
import * as outlook from '../lib/outlook.js';
import { openDb } from '../lib/db.js';

const DIR = join(process.cwd(), 'tests', '.tmp', 'engine-b');
rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
const dbPath = (name) => join(DIR, name);
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
function freshDb(name) {
  const path = dbPath(name);
  for (const p of [path, path + '-wal', path + '-shm']) rmSync(p, { force: true });
  return { path, db: openDb(path) };
}

// ───────────────────────── dining ─────────────────────────

const T = Date.parse('2026-12-28T12:00:00+08:00') / 1000;
const APPLE_PLANNED = Date.parse('2026-12-28T10:30:00+08:00') / 1000;

/** Python 版 dining.summarize 的全分支样例。 */
function summarizeFixture() {
  const rows = [
    { stamp: T - 4 * 3600, text: '你开始吃苹果，10:30 吃完', kind: '支出' },
    { stamp: T - 3100, text: '你开始吃牛肉饭，花了 18 贝', kind: '支出' },
    { stamp: T - 3000, text: '你开始加吃牛肉饭，接着吃', kind: '支出' },
    { stamp: T - 2900, text: '你开始喝奶茶，花了 12 贝', kind: '支出' },
    { stamp: T - 2500, text: '你开始吃曲奇', kind: '支出' },
    { stamp: T - 2000, text: '小桃请我吃牛肉饭，我已接受。', kind: '支出' },
    { stamp: T - 1800, text: '你开始吃完饭', kind: '支出' },
    { stamp: T - 1700, text: '你开始加班', kind: '支出' },
    { stamp: T - 1600, text: '你开始加入游戏', kind: '支出' },
    { stamp: T - 1500, text: '你开始加糖', kind: '支出' },
    { stamp: T - 7300, text: '到了车站', kind: '到达' },
    { stamp: T - 600, text: '你开始喝果汁', kind: '支出' },
    { stamp: T - 200, text: '工资到账', kind: '工资' },
    { stamp: T - 100, text: '到了公园', kind: '到达' },
    { stamp: T - 10, text: '到了' + '远'.repeat(31), kind: '到达' },
    { stamp: T - 86400, text: '你开始吃面条，花了 5 贝', kind: '支出' },
    { stamp: T + 10, text: '你开始喝可乐', kind: '支出' },
  ];
  const events = [
    { src: 'world', kind: 'done', t: (T - 2500) * 1000, text: '12:34 吃牛肉饭结束了' },
    { src: 'world', kind: 'done', t: (APPLE_PLANNED + 60) * 1000, text: '10:31 吃苹果结束了' },
    { src: 'world', kind: 'done', from: 'x', t: (T - 1000) * 1000, text: '吃牛肉饭结束了' },
    { src: 'local', kind: 'done', t: (T - 1000) * 1000, text: '吃牛肉饭结束了' },
    { src: 'world', kind: 'arrive', t: (T - 1000) * 1000, text: '吃牛肉饭结束了' },
    { src: 'world', kind: 'done', t: String((T - 1000) * 1000), text: '吃牛肉饭结束了' },
    { src: 'world', kind: 'done', t: (T - 90000) * 1000, text: '吃苹果结束了' },
    { src: 'world', kind: 'done', t: (T - 4 * 3600 - 100) * 1000, text: '吃苹果结束了' },
  ];
  const invites = {
    '吃火锅': [[new Date((T - 600) * 1000), 66], [{ timestamp: () => T - 5000 }, 88], [new Date((T - 3700) * 1000), 77]],
    '喝奶茶': [[new Date((T - 100) * 1000), 15], [new Date((T - 50) * 1000), 16]],
  };
  const pairs = { '小桃': [3, 0], '小林': [1, 1], '阿蓝': [0, 3], '小绿': [2, 2], '小橙': [4, 2] };
  return { rows, events, invites, pairs };
}

test('dining 常量与正则语义', () => {
  assert.equal(dining.START.exec('你开始吃牛肉饭，好香')[1], '吃牛肉饭');
  assert.equal(dining.START.exec('你又开始喝奶茶，')[1], '喝奶茶');
  assert.equal(dining.START.exec('你点一笼包子。')[1], '点一笼包子');
  assert.equal(dining.START.exec('你吃饭了')[1], '吃饭了', 'Python re.match 同样会把词尾并入 ITEM');
  assert.equal(dining.START.exec('我开始吃饭，'), null);
  assert.deepEqual(dining.GUEST.exec('小桃请我吃面，我已接受。').slice(1), ['小桃', '吃面']);
  assert.deepEqual(dining.GUEST.exec('鱼-1请我加一份蛋，我已接受。').slice(1), ['鱼-1', '加一份蛋']);
  assert.equal(dining.GUEST.exec('小桃请我吃面'), null);
  assert.equal(dining.END.exec('约 25:00 结束')[1], '25:00', '正则先捕获，再由 <24 过滤');
  assert.equal(dining.END.exec('23:59 喝完')[1], '23:59');
  assert.equal(dining.LIGHT.test('鸡蛋'), true);
  assert.equal(dining.LIGHT.test('酸奶'), true);
  assert.equal(dining.FULL.test('蛋炒饭'), true);
  assert.equal(dining.FULL.test('牛肉面条'), true);
  assert.equal(dining.SATED.test('不饿'), true);
  assert.equal(dining.SATED.test('有点饿'), false);
});

test('dining summarize：分类、加餐、结束回执、提示与账目', () => {
  const { rows, events, invites, pairs } = summarizeFixture();
  const out = dining.summarize(rows, T, '不饿 · 刚吃过', events, invites, pairs, 250);
  assert.equal(out.body, '不饿');
  assert.equal(out.count, 3, '正餐：苹果、牛肉饭、请客牛肉饭');
  assert.equal(out.uneven, 3);
  assert.equal(out.repeat, false, '最后一顿是请客未付款');
  assert.equal(out.meals.length, 6);
  // meals[-16:][::-1]
  assert.deepEqual(out.meals.map((m) => m.item), ['喝果汁', '吃牛肉饭', '吃曲奇', '喝奶茶', '吃牛肉饭', '吃苹果']);
  const juice = out.meals[0];
  assert.deepEqual(juice, {
    at: T - 600, item: '喝果汁', kind: '饮品', planned: null, done: null, paid: false, guest: false, extras: [],
  });
  const guest = out.meals[1];
  assert.equal(guest.guest, true);
  assert.equal(guest.paid, false);
  assert.equal(guest.kind, '正餐');
  assert.equal(guest.done, null, '请客记录在时间窗内但未匹配到结束回执');
  const cookie = out.meals[2];
  assert.equal(cookie.kind, '小食');
  assert.equal(cookie.paid, false);
  const tea = out.meals[3];
  assert.equal(tea.kind, '饮品');
  assert.equal(tea.paid, true);
  const beef = out.meals[4];
  assert.equal(beef.kind, '正餐');
  assert.equal(beef.paid, true);
  assert.deepEqual(beef.extras, ['加吃牛肉饭']);
  assert.equal(beef.done, T - 2500);
  const apple = out.meals[5];
  assert.equal(apple.planned, APPLE_PLANNED);
  assert.equal(apple.done, APPLE_PLANNED + 60);
  assert.equal(apple.kind, '正餐');
  assert.equal(apple.paid, false);
  // pending：仅保留 1 小时内，datetime 与 timestamp() 都转换
  assert.deepEqual(out.pending, [
    { item: '吃火锅', cost: 66, at: T - 600 },
    { item: '喝奶茶', cost: 15, at: T - 100 },
    { item: '喝奶茶', cost: 16, at: T - 50 },
  ]);
  const notes = [
    '当前不饿',
    '吃牛肉饭开始于约33分钟前，结束未确认',
    '两小时内有2条到达或下工记录，不能据此推断消耗',
    '10分钟前开始喝果汁（饮品）',
    '没有明确饥饿需求。想见面与需要再吃一顿是不同的事，结合胃口、活动和其他打算取舍',
    '未确认的提议：喝奶茶、喝奶茶，可能已失效，不当成已请或欠账，先核对，不重复下单',
    '近七天我请小桃3次，对方请我0次。如果这次仍由我请，就是我请4次。照顾对方也包括留足自己的生活费，别把歉意误作还款义务',
    '近七天我请阿蓝0次，对方请我3次。再接受一次就由对方请到4次。自己的费用省下了，对方却要再出钱。想想这样是否过意得去，顾及对方面子也能婉拒或分担',
    '亲近、久等或道歉都不等于欠一顿饭。先想对方真正需要什么。还人情也可以花时间陪伴、分担难处、记住对方在意的小事。结合具体相处经历找自己的回应，选择在你。',
    '自己离储备线还差50贝',
  ];
  assert.equal(out.hint, notes.join('。'));
  // floor 自定义
  const custom = dining.summarize(rows, T, '不饿 · 刚吃过', events, invites, pairs, 250, { floor: 400 });
  assert.ok(custom.hint.endsWith('自己离储备线还差150贝'));
});

test('dining summarize：跨日计划、其他进食、饥饿解析与空数据', () => {
  const NOW2 = Date.parse('2026-12-28T23:50:00+08:00') / 1000;
  const rows = [
    { stamp: NOW2 - 1200, text: '你开始吃梨，01:00 结束', kind: '支出' },
    { stamp: NOW2 - 1100, text: '你开始喝牛奶，12:00 结束', kind: '支出' },
    { stamp: NOW2 - 1000, text: '你开始吃坚果', kind: '支出' },
    { stamp: NOW2 - 900, text: '你开始点一笼包子', kind: '支出' },
    { stamp: NOW2 - 800, text: '你开始吃鸡蛋', kind: '支出' },
    { stamp: NOW2 - 600, text: '你又开始喝奶茶，', kind: '支出' },
    { stamp: NOW2 - 500, text: '我开始吃饭，', kind: '支出' },
    { stamp: NOW2 - 400, text: '你开始吃桃子，25:00 结束', kind: '支出' },
  ];
  const out = dining.summarize(rows, NOW2, '', [], {}, {}, null);
  const byItem = Object.fromEntries(out.meals.map((m) => [m.item, m]));
  assert.equal(byItem['吃梨'].planned, Date.parse('2026-12-29T01:00:00+08:00') / 1000, '跨日结束时间');
  assert.equal(byItem['吃梨'].kind, '正餐');
  assert.equal(byItem['喝牛奶'].planned, null, '超过 10800 秒的计划不算');
  assert.equal(byItem['喝牛奶'].kind, '饮品');
  assert.equal(byItem['吃坚果'].kind, '其他进食');
  assert.equal(byItem['吃坚果'].planned, null);
  assert.equal(byItem['点一笼包子'].kind, '正餐');
  assert.equal(byItem['吃鸡蛋'].kind, '小食');
  assert.equal(byItem['喝奶茶'].kind, '饮品');
  assert.equal(byItem['吃桃子'].planned, null, '小时 >=24 不设计划');
  assert.equal(byItem['吃桃子'].kind, '其他进食');
  assert.equal(out.meals.length, 7);
  assert.equal(out.count, 2);
  assert.equal(out.hint, '点一笼包子开始于约15分钟前，结束未确认。6分钟前开始吃桃子（其他进食）');
  // 计划偏差超过 120 秒不认定完成（事件须落在近 24 小时窗口内）
  const planRows = [{ stamp: T - 4 * 3600, text: '你开始吃苹果，10:30 吃完', kind: '支出' }];
  const ev = [{ src: 'world', kind: 'done', t: (APPLE_PLANNED + 121) * 1000, text: '吃苹果结束了' }];
  const late = dining.summarize(planRows, T, '', ev, {}, {}, null);
  assert.equal(late.meals[0].done, null);
  const onTime = dining.summarize(planRows, T, '', [{ src: 'world', kind: 'done', t: (APPLE_PLANNED + 120) * 1000, text: '吃苹果结束了' }], {}, {}, null);
  assert.equal(onTime.meals[0].done, APPLE_PLANNED + 120);

  // 秒级事件时间戳
  const secRows = [{ stamp: T - 800, text: '你开始喝牛奶', kind: '支出' }];
  const secEv = [{ src: 'world', kind: 'done', t: T - 700, text: '喝牛奶结束了' }];
  const sec = dining.summarize(secRows, T, '', secEv, {}, {}, null);
  assert.equal(sec.meals[0].done, T - 700);
  assert.equal(sec.hint, '13分钟前开始喝牛奶（饮品）', '饮品不算正餐，只走最后一条进食提示');

  // 饥饿解析
  const h1 = dining.summarize([], T, '有点饿 · 精神好', [], {}, {}, null);
  assert.equal(h1.body, '有点饿');
  assert.equal(h1.hint, '当前有点饿。以此刻身体需要为准，过去吃过不妨碍正常进食');
  const h2 = dining.summarize([], T, '特别特别饿得厉害，想吃', [], {}, {}, null);
  assert.equal(h2.body, '特别特别饿得厉害');
  const h3 = dining.summarize([], T, '饿死了啊', [], {}, {}, null);
  assert.equal(h3.body, '');
  assert.equal(h3.hint, '');
  const h4 = dining.summarize([], T, '饱了', [], {}, {}, null);
  assert.equal(h4.body, '饱了');
  assert.equal(h4.hint, '当前饱了');
});

test('dining summarize：重复进食、16 条截断与仅 pairs 的公共提示', () => {
  const rows = [
    { stamp: T - 6000, text: '你开始吃米饭，花了 5 贝', kind: '支出' },
    { stamp: T - 3000, text: '你开始吃米饭，花了 6 贝', kind: '支出' },
  ];
  const ev = [{ src: 'world', kind: 'done', t: (T - 3600) * 1000, text: '吃米饭结束了' }];
  const rep = dining.summarize(rows, T, '', ev, {}, {}, null);
  assert.equal(rep.repeat, true);
  assert.equal(rep.count, 2);
  const unpaid = dining.summarize([rows[0], { stamp: T - 3000, text: '你开始吃米饭', kind: '支出' }], T, '', ev, {}, {}, null);
  assert.equal(unpaid.repeat, false, '最后一顿未付款不算重复消费');

  const many = [];
  for (let i = 0; i < 18; i++) many.push({ stamp: T - 100 - i * 10, text: '你开始喝水', kind: '支出' });
  const sliced = dining.summarize(many, T, '', [], {}, {}, null);
  assert.equal(sliced.meals.length, 16);
  assert.equal(sliced.meals[0].at, T - 270, 'meals[-16:][::-1] 丢弃的是最早处理的两条');
  assert.equal(sliced.meals[15].at, T - 120);
  assert.equal(sliced.hint, '4分钟前开始喝水（饮品）');

  const notice = '亲近、久等或道歉都不等于欠一顿饭。先想对方真正需要什么。还人情也可以花时间陪伴、分担难处、记住对方在意的小事。结合具体相处经历找自己的回应，选择在你。';
  const onlyPairs = dining.summarize([], T, '', [], {}, { '甲': [2, 2] }, null);
  assert.equal(onlyPairs.uneven, 0);
  assert.equal(onlyPairs.hint, notice);
});

test('dining comparison：仅引用有条件的组合价格', () => {
  const text = [
    '· 吃牛肉面 beef-noodle —— 18 贝一份，20 分钟，余 100 贝',
    '· 喝奶茶 milk-tea —— 12 贝，5 分钟',
    '· 加一荷包蛋 egg —— 3 贝',
    '· 看海景 view —— 5 贝',
    '· 吃苹果 apple —— 8 贝',
  ].join('\n');
  const out = dining.comparison({ cash: 100, floor: 300 }, text);
  assert.equal(
    out,
    '例如吃牛肉面，自用一份余82贝，若再请同价一份且对方收下，合计36贝，余64贝，距储备线差236贝。若不点餐余100贝。treat 是自己发起请客，answer 是答复已有邀请，二者不能同时填。口头交流可只填文字，未知不重做。',
  );
  // 无“吃”时取第一个食物（喝/加一），且余额充足不加缺口提示
  const drinkOnly = dining.comparison({ cash: 500, floor: 300 }, '· 喝奶茶 milk-tea —— 12 贝');
  assert.equal(
    drinkOnly,
    '例如喝奶茶，自用一份余488贝，若再请同价一份且对方收下，合计24贝，余476贝。若不点餐余500贝。treat 是自己发起请客，answer 是答复已有邀请，二者不能同时填。口头交流可只填文字，未知不重做。',
  );
  assert.equal(dining.comparison({ cash: null, floor: 300 }, text), '');
  assert.equal(dining.comparison({ cash: 100, floor: 300 }, '· 看海景 view —— 5 贝'), '');
  // 默认 floor = 300
  const def = dining.comparison({ cash: 20 }, '· 吃面包 bread —— 5 贝');
  assert.ok(def.includes('余10贝，距储备线差290贝'));
});

test('dining priority：阈值、drive 推演、欠压分支与班次', () => {
  const baseReview = { urgency: 0, penalty: 0, count: 0, nearest: null };
  assert.equal(dining.priority({ extra: 0, pressure: 0, reward: 0, cash: 500, floor: 300, income: 50 }, { ...baseReview, penalty: 74 }, 0), '');
  // 无累计/即时/其他时，用 -min(3, reward)
  assert.equal(
    dining.priority({ extra: 0, pressure: 0, reward: 5, cash: null, floor: 300, income: 50 }, baseReview, 78),
    '当前压力75/100。先分清最紧的现实问题和眼前想做的事，比较现在行动与推迟的后果，决定权在自己。',
  );
  // 半偶舍入：76.5 -> 76，75.5 -> 76
  const r765 = dining.priority({ extra: 0, pressure: 0, reward: 0, cash: null, floor: 300, income: 50 }, { ...baseReview, penalty: 76.5 }, 0);
  assert.ok(r765.startsWith('当前压力76/100。'));
  const r755 = dining.priority({ extra: 0, pressure: 0, reward: 0, cash: null, floor: 300, income: 50 }, { ...baseReview, penalty: 75.5 }, 0);
  assert.ok(r755.startsWith('当前压力76/100。'));

  // 进度与最近工钱推演
  const prog = dining.priority(
    { extra: 0, pressure: 0, reward: 0, cash: 500, floor: 300, income: 50, progress: { minutes: 20, delta: 3, last: [100, 36, 4] } },
    { ...baseReview, penalty: 79 },
    0,
  );
  assert.ok(prog.includes('当前压力79/100。'));
  assert.ok(prog.includes('近20分钟资金压力变化+3点'));
  assert.ok(prog.includes('最近一笔确认工钱36贝，结算时缓解4点，不能再次领取'));
  const negDelta = dining.priority(
    { extra: 0, pressure: 0, reward: 0, cash: null, floor: 300, income: 50, progress: { minutes: 15, delta: -2.5, last: null } },
    { ...baseReview, penalty: 79 },
    0,
  );
  assert.ok(negDelta.includes('近15分钟资金压力变化-2.5点'));
  const over = dining.priority({ extra: 0, pressure: 0, reward: 0, cash: null, floor: 300, income: 50 }, { ...baseReview, penalty: 10 }, 99);
  assert.ok(over.startsWith('当前压力100/100。'));
  assert.ok(over.includes('总负担未截断约109，超出量表9'));

  // 累计压力且余额低于储备：无班次
  const vAcc = { extra: 12, pressure: 0, reward: 0, cash: 250, floor: 300, income: 30 };
  const noShift = dining.priority(vAcc, { ...baseReview, penalty: 70 }, 0);
  assert.ok(noShift.includes('资金累计或余压12，现缺50贝。先保身体需要，再比较能缩小缺口的可行一步。额外开销会延后恢复，感情不靠付款证明'));
  assert.ok(noShift.includes('没核实到合适机会就不假定有空位，可考虑别的办法或保留稍后再看的条件'));
  assert.ok(!noShift.includes('现场还剩'));
  // 有班次
  const withShift = dining.priority(vAcc, { ...baseReview, penalty: 70 }, 0, [1, 120, 40, 3]);
  assert.ok(withShift.includes('现场还剩3个空位，等下去可能错过。若投入120分钟、按基础工钱结算，余290贝，储备缺口变为10贝，奖扣、到账与滚动工资另核'));
  assert.ok(withShift.includes('若身体和时间允许，优先考虑能实际缓解负担的一步。现场上工入口是 world_do(id="work")。如果决定现在做，先提交一次并看回执，再说进度。world_say 只说话不会开工。若另有更重要的事，可继续原安排，不必承诺或解释'));
  assert.ok(withShift.includes('近24小时已确认工资离50还差20贝'));
  assert.ok(withShift.includes('和别人商量与自己的进度可分别考虑。若已有可做的选择，区分先落实还是等答复；没有受理回执，进度仍是打算。'));
  assert.ok(!withShift.includes('这里暂未核实机会'));
  // 在班
  const working = dining.priority({ ...vAcc, working: true }, { ...baseReview, penalty: 70 }, 0, [1, 120, 40, 3]);
  assert.ok(working.includes('在班或回执待核实，不重复申请'));
  assert.ok(!working.includes('这里暂未核实机会'));
  assert.ok(!working.includes('和别人商量'));
  const fault = dining.priority({ ...vAcc, work_fault: true }, { ...baseReview, penalty: 70 }, 0);
  assert.ok(fault.includes('在班或回执待核实，不重复申请'));
  // 分数充足但无资金问题时仍提示 other，且收入足够时不提示缺口
  const otherOnly = dining.priority(
    { extra: 0, pressure: 0, reward: 0, cash: 500, floor: 300, income: 50 },
    { ...baseReview, urgency: 5, penalty: 70, nearest: 45 },
    0,
  );
  assert.ok(otherOnly.includes('最近的约定还余45分钟，给必要准备和路程留出时间'));
  assert.ok(otherOnly.includes('留意承诺的实际进度和能否补救，不把新提议当成已经兑现'));
  // other < accrued 时不提示 nearest，且累计分数用 g 格式
  const heavy = dining.priority(
    { extra: 70, pressure: 0, reward: 0, cash: 500, floor: 300, income: 60 },
    { ...baseReview, urgency: 0, penalty: 5, nearest: 45 },
    0,
  );
  assert.ok(!heavy.includes('最近的约定还余45分钟'));
  assert.ok(heavy.includes('留意承诺的实际进度和能否补救'));
  const fractional = dining.priority(
    { extra: 2.5, pressure: 0, reward: 0, cash: 250, floor: 300, income: 60 },
    { ...baseReview, penalty: 75 },
    0,
  );
  assert.ok(fractional.includes('资金累计或余压2.5，现缺50贝'));
  assert.ok(!fractional.includes('近24小时已确认工资'));
});

// ───────────────────────── social ─────────────────────────

test('social identify：仅接受无歧义 token', () => {
  assert.equal(social.identify('小桃#123'), '123');
  assert.equal(social.identify('  小桃#123  '), '123');
  assert.equal(social.identify('#123'), '123');
  assert.equal(social.identify('鱼-1#22'), '22');
  assert.equal(social.identify('带·括号（x）#1'), '1');
  assert.equal(social.identify('小桃#0'), '');
  assert.equal(social.identify('小桃#1234567890123'), '');
  assert.equal(social.identify('a#123x'), '');
  assert.equal(social.identify('随机 文字#9 后'), '');
  assert.equal(social.identify(null), '');
  assert.equal(social.identify(''), '');
});

test('social ensure/mark/ingest/signal：建表、去重、时间窗与清理', () => {
  const { db } = freshDb('social-ingest.sqlite3');
  const now = 1790000000;
  social.ingest(db, [], now);
  assert.ok(db.prepare("select 1 from sqlite_master where type='table' and name='social_log'").get());
  assert.ok(db.prepare("select 1 from sqlite_master where type='index' and name='social_recent'").get());

  const items = [
    { kind: 'message', t: String((now - 100) * 1000), from: '甲#1' },
    { kind: 'talk', t: (now - 50) * 1000, from: '乙#2' },
    { kind: 'note', t: String((now - 40) * 1000), from: '丙#3' },
    { kind: 'doorbell', t: String((now - 30) * 1000), from: '丁#4' },
    { kind: 'friend_request', t: String((now - 20) * 1000), from: '戊#5' },
    { kind: 'done', t: String((now - 10) * 1000), from: '己#6' },
    { kind: 'message', t: 123, from: 'x#7' },
    { kind: 'message', t: String((now - 86401) * 1000), from: 'old#8' },
    { kind: 'message', t: String((now + 3) * 1000), from: 'future#9' },
    { kind: 'message', t: String((now - 10) * 1000), from: 'bad token' },
    'not a dict',
    null,
  ];
  social.ingest(db, items, now);
  const rows = db.prepare('SELECT uid,at,fish,nick,kind FROM social_log ORDER BY at DESC').all();
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((r) => [r.fish, r.nick, r.kind]), [
    ['5', '戊', 'friend_request'],
    ['4', '丁', 'doorbell'],
    ['3', '丙', 'in'],
    ['2', '乙', 'in'],
    ['1', '甲', 'in'],
  ]);
  const first = rows.find((r) => r.fish === '1');
  assert.equal(first.at, now - 100);
  assert.equal(first.uid, sha(`in:1:${Math.trunc((now - 100) * 1000)}`));
  assert.equal(rows.find((r) => r.fish === '2').at, now - 50);

  // 重复摄取不新增，且空 items 不触发清理
  social.ingest(db, [items[0]], now);
  assert.equal(db.prepare('SELECT count(*) AS n FROM social_log').get().n, 5);
  social.mark(db, now - 181 * 86400, '旧#99', 'in');
  social.ingest(db, [], now);
  assert.equal(db.prepare("SELECT count(*) AS n FROM social_log WHERE fish='99'").get().n, 1, '空 items 不清理');
  social.ingest(db, [{ kind: 'message', t: String((now - 1) * 1000), from: '新#7' }], now);
  assert.equal(db.prepare("SELECT count(*) AS n FROM social_log WHERE fish='99'").get().n, 0, '非空 items 清理 180 天前');
  assert.equal(db.prepare("SELECT count(*) AS n FROM social_log WHERE fish='7'").get().n, 1);

  // mark 忽略无效 token
  social.mark(db, now, '无效', 'in');
  social.mark(db, now + 1, '小桃#0', 'in');
  assert.equal(db.prepare('SELECT count(*) AS n FROM social_log').get().n, 6);
  db.close();

  // signal：新建文件并原子写入
  const p2 = dbPath('social-signal.sqlite3');
  for (const p of [p2, p2 + '-wal', p2 + '-shm']) rmSync(p, { force: true });
  const stamp = 1700000000.123;
  social.signal(p2, '小桃#7', 'out', stamp);
  social.signal(p2, '无效', 'out', stamp);
  social.signal(p2, '小桃#7', 'hold', stamp + 5);
  const db2 = openDb(p2);
  const srows = db2.prepare('SELECT uid,at,fish,nick,kind FROM social_log ORDER BY at').all();
  assert.equal(srows.length, 2);
  assert.equal(srows[0].uid, sha(`out:7:${Math.trunc(stamp * 1000)}`));
  assert.deepEqual([srows[0].at, srows[0].fish, srows[0].nick, srows[0].kind], [stamp, '7', '小桃', 'out']);
  assert.equal(srows[1].kind, 'hold');
  db2.close();
});

test('social history：配对、跨日、名字上限、level 与缺表', () => {
  const { path, db } = freshDb('social-history.sqlite3');
  assert.equal(social.history(db, 1000).size, 0, '无表返回空 Map');
  social.ensure(db);
  const MID = 19670 * 86400 - 28800; // UTC+8 午夜
  const T = MID + 300;
  // 对象 10：两日、两组配对
  social.mark(db, T - 100, '小桃#10', 'out');
  social.mark(db, T - 200, '小桃#10', 'in');
  social.mark(db, T - 300, '小桃#10', 'out');
  social.mark(db, T - 400, '小桃#10', 'in');
  // 对象 20：单次收到
  social.mark(db, T - 50, '小林#20', 'in');
  // 对象 40：同日一组配对
  social.mark(db, T - 55, '一号#40', 'out');
  social.mark(db, T - 52, '一号#40', 'in');
  // 对象 30：hold/doorbell/多昵称/多次收
  social.mark(db, T - 500, '#30', 'hold');
  social.mark(db, T - 600, '同名#30', 'doorbell');
  social.mark(db, T - 650, 'A#30', 'in');
  social.mark(db, T - 700, 'B#30', 'in');
  social.mark(db, T - 710, 'C#30', 'in');
  social.mark(db, T - 720, 'D#30', 'in');
  social.mark(db, T - 730, 'A#30', 'in');

  const rows = social.history(db, T);
  assert.deepEqual([...rows.keys()], ['20', '40', '10', '30']);
  const r10 = rows.get('10');
  assert.deepEqual(r10, {
    id: '10', names: ['小桃'], last: T - 100, days: 2, out: 2, incoming: 2, pairs: 2,
    hold: 0, bell: 0, first: T - 400, oldest_pair: T - 400, latest_pair: T - 200, level: '多日互聊',
  });
  const r20 = rows.get('20');
  assert.deepEqual(r20, {
    id: '20', names: ['小林'], last: T - 50, days: 0, out: 0, incoming: 1, pairs: 0,
    hold: 0, bell: 0, first: T - 50, oldest_pair: 0, latest_pair: 0, level: '尚无双向记录',
  });
  const r40 = rows.get('40');
  assert.equal(r40.pairs, 1);
  assert.equal(r40.days, 1);
  assert.equal(r40.level, '有过来回');
  assert.equal(r40.first, T - 55);
  assert.equal(r40.oldest_pair, T - 55);
  assert.equal(r40.latest_pair, T - 55, '单组配对时 latest_pair 取配对事件自身时间');
  const r30 = rows.get('30');
  assert.deepEqual(r30.names, ['同名', 'A', 'B']);
  assert.equal(r30.hold, T - 500);
  assert.equal(r30.bell, T - 600);
  assert.equal(r30.incoming, 5);
  assert.equal(r30.out, 0);
  assert.equal(r30.pairs, 0);
  assert.equal(r30.first, T - 730);
  assert.equal(r30.level, '尚无双向记录');
  assert.ok(!('_wait' in r30));

  // since 截断（BETWEEN 含端点）
  const recent = social.history(db, T, T - 350);
  assert.deepEqual([...recent.keys()], ['20', '40', '10']);
  const g10 = recent.get('10');
  assert.equal(g10.pairs, 1);
  assert.equal(g10.incoming, 1);
  assert.equal(g10.out, 2);
  assert.equal(g10.first, T - 300);
  assert.equal(g10.level, '有过来回');
  db.close();
  void path;
});

test('social proof/classify：双向证据门槛与排除名单', () => {
  const { path, db } = freshDb('social-proof.sqlite3');
  social.ensure(db);
  const MID = 19670 * 86400 - 28800;
  const T = MID + 300;
  const start = T - 10000;
  social.mark(db, T - 100, '小桃#10', 'out');
  social.mark(db, T - 200, '小桃#10', 'in');
  social.mark(db, T - 300, '小桃#10', 'out');
  social.mark(db, T - 400, '小桃#10', 'in');
  social.mark(db, T - 50, '小林#20', 'in');
  social.mark(db, T - 55, '一号#40', 'out');
  social.mark(db, T - 52, '一号#40', 'in');

  assert.equal(social.proof(db, { check: '双向交谈' }, start, T, [], []), '双向交谈 #40、#10 · 已核对双向收发');
  assert.equal(social.proof(db, { check: '持续交往' }, start, T, [], []), '持续交往 #10 · 已核对双向收发');
  assert.equal(social.proof(db, { check: '结识新友' }, start, T, [], []), '结识新友 #10 · 已核对双向收发');
  assert.equal(social.proof(db, { check: '结识新友', baseline: [10] }, start, T, [], []), '');
  assert.equal(social.proof(db, { check: '结识新友' }, start, T, ['10'], []), '');
  assert.equal(social.proof(db, { check: '结识新友', baseline: ['10'] }, start, T, [], []), '');
  assert.equal(social.proof(db, { check: '拓展社交' }, start, T, [], []), '拓展社交 #40、#10 · 已核对双向收发');
  assert.equal(social.proof(db, { check: '拓展社交', exclude: [40] }, start, T, [], []), '');
  assert.equal(social.proof(db, { check: '双向交谈', exclude: ['40'] }, start, T, [], []), '双向交谈 #10 · 已核对双向收发');
  assert.equal(social.proof(db, { check: '双向交谈' }, start, T, [], ['40']), '双向交谈 #10 · 已核对双向收发');
  assert.equal(social.proof(db, { check: '双向交谈' }, T - 50, T, [], []), '', '窗口内只剩单边记录');
  db.close();

  assert.equal(social.classify('双向交谈', '随便'), '双向交谈');
  assert.equal(social.classify('新增好友', '我们加个好友吧'), '新增好友');
  assert.equal(social.classify('新增好友', '好友名单更新'), '新增好友');
  assert.equal(social.classify('新增好友', '能加你为友吗'), '新增好友');
  assert.equal(social.classify('新增好友', '想认识新朋友'), '结识新友');
  assert.equal(social.classify('新增好友', '交个朋友'), '结识新友');
  assert.equal(social.classify('新增好友', '一起玩吧'), '人工');
  assert.equal(social.classify('其他项', '随便'), '其他项');
  void path;
});

test('social panel/level/cue：面板统计、安全暂缓提示与上下文召回', () => {
  const p = dbPath('social-panel.sqlite3');
  for (const f of [p, p + '-wal', p + '-shm']) rmSync(f, { force: true });
  const now = Math.floor(Date.now() / 1000);
  social.signal(p, '小桃#10', 'out', now - 2000);
  social.signal(p, '小桃#10', 'in', now - 1900);
  social.signal(p, '小桃#10', 'hold', now - 100);
  social.signal(p, '小林#20', 'in', now - 1500);
  const pan = social.panel(p, '10', now);
  assert.equal(pan.total, 2);
  assert.equal(pan.mutual, 1);
  assert.equal(pan.cautions, 1);
  assert.equal(pan.people.length, 2);
  assert.equal(pan.people[0].id, '10');
  assert.equal(pan.people[0].kin, true);
  assert.equal(pan.people[1].id, '20');
  assert.equal(pan.people[1].kin, false);
  const pEmpty = dbPath('social-panel-empty.sqlite3');
  for (const f of [pEmpty, pEmpty + '-wal', pEmpty + '-shm']) rmSync(f, { force: true });
  assert.deepEqual(social.panel(pEmpty, '10', now), { people: [], total: 0, mutual: 0, cautions: 0 });
  // 超过 24 人截断
  const pMany = dbPath('social-panel-many.sqlite3');
  for (const f of [pMany, pMany + '-wal', pMany + '-shm']) rmSync(f, { force: true });
  for (let i = 1; i <= 26; i++) social.signal(pMany, `人${i}#${i}`, 'in', now - i * 10);
  const panMany = social.panel(pMany, '', now);
  assert.equal(panMany.total, 26);
  assert.equal(panMany.people.length, 24);
  assert.equal(panMany.people[0].id, '1');
  assert.equal(panMany.people[23].id, '24');

  assert.equal(social.level(null, true), '已核对同伴编号');
  assert.equal(social.level(null), '未见可靠的交往记录');
  const lr = { level: '有过来回', days: 1, pairs: 1, hold: 0 };
  assert.equal(social.level(lr), '有过来回，1天，约1组双向收发');
  assert.equal(social.level({ ...lr, hold: Date.now() / 1000 - 10 }), '有过来回，1天，约1组双向收发，近期有过安全暂缓，原因待核');
  assert.equal(social.level({ ...lr, hold: Date.now() / 1000 - 90000 }), '有过来回，1天，约1组双向收发');

  // cue：无触发词不打开库
  assert.equal(social.cue(dbPath('social-cue-none.sqlite3'), '10', '普通的一天', now), '');

  const pCue = dbPath('social-cue.sqlite3');
  for (const f of [pCue, pCue + '-wal', pCue + '-shm']) rmSync(f, { force: true });
  social.signal(pCue, '小桃#10', 'in', now - 2000);
  social.signal(pCue, '小桃#10', 'out', now - 1900);
  social.signal(pCue, '小桃#10', 'hold', now - 100);
  social.signal(pCue, '阿蓝#20', 'in', now - 1000);
  const c1 = social.cue(pCue, '10', '你好 #10，最近怎样', now);
  assert.equal(c1, '【交往依据】#10 已核对同伴编号。' + social.BASE);
  const c2 = social.cue(pCue, '10', '看看 #20', now);
  assert.equal(c2, '【交往依据】#20 尚无双向记录，0天，约0组双向收发。' + social.BASE);
  const c3 = social.cue(pCue, '10', '门口有门铃 #10', now);
  assert.equal(
    c3,
    '【交往依据】#10 已核对同伴编号。近七天有1位对象涉及暂缓。之前没有执行，不能据此断定有人行骗。。' + social.NOTICE,
  );
  const c4 = social.cue(pCue, '10', '好友申请 #10', now);
  assert.ok(c4.includes('可以继续了解对方，无须为了期限加好友。'));
  assert.ok(c4.endsWith('。' + social.BASE));
  // 去重与最多 4 个展示、6 个检查
  const c5 = social.cue(pCue, '10', '#1 #1 #2 #3 #4 #5 #6 #7', now);
  assert.ok(c5.includes('#1 未见可靠的交往记录'));
  assert.ok(!c5.includes('#5 '));
  assert.equal((c5.match(/#1 /g) || []).length, 1);
  // days > 1 提示：用跨日历史
  const pDays = dbPath('social-cue-days.sqlite3');
  for (const f of [pDays, pDays + '-wal', pDays + '-shm']) rmSync(f, { force: true });
  const MID = 19670 * 86400 - 28800;
  const TD = MID + 300;
  social.signal(pDays, '小桃#77', 'out', TD - 100);
  social.signal(pDays, '小桃#77', 'in', TD - 200);
  social.signal(pDays, '小桃#77', 'out', TD - 300);
  social.signal(pDays, '小桃#77', 'in', TD - 400);
  const c6 = social.cue(pDays, '', '重逢 #77', TD);
  assert.equal(
    c6,
    '【交往依据】#77 多日互聊，2天，约2组双向收发。多次相处可以参考过去来往，次数不等于可靠。。' + social.BASE,
  );
});

test('social guard/guard_turn：私密信息与凭据保护', () => {
  const params = [dbPath('unused.sqlite3'), '10', {}, {}, 'wxid:alice123', 1000];
  const g = (op, args) => social.guard(params[0], params[1], op, args, params[3], params[4], params[5]);
  const RISK = '有私密标识或凭据风险，未向游戏发送。';
  assert.equal(g('say', { text: '/persistent/a' }), RISK);
  assert.equal(g('say', { text: 'C:\\Users\\x' }), RISK);
  assert.equal(g('say', { text: 'https://x.test/a?token=abc' }), RISK);
  assert.equal(g('say', { text: '验证码：123456' }), RISK);
  assert.equal(g('say', { text: 'api key: abc' }), RISK);
  assert.equal(g('say', { text: '手机 13812345678' }), RISK);
  assert.equal(g('say', { text: '192.168.1.1:8080' }), RISK);
  assert.equal(g('say', { text: 'a'.repeat(36) }), RISK);
  assert.equal(g('say', { text: '你好呀' }), '');
  assert.equal(g('say', { text: '你好 alice123' }), RISK, '包含拥有者账号');
  assert.equal(g('say', { text: '你好' }), '');
  assert.equal(g('feed', { request_id: 'x'.repeat(40), fish: 'token=abc', with: '/persistent/', text: '你好' }), '', '排除 request_id/fish/with');
  assert.equal(g('say', { text: '/persistent/x' }), RISK);
  assert.equal(social.guard(params[0], params[1], 'move', { text: '/persistent/a' }, {}, params[4], 1000), '', '非 say/feed/update 不扫描');
  assert.equal(social.guard(params[0], params[1], 'say', { text: 'b' }, {}, 'a:b', 1000), '', '账号太短不比较');
  assert.equal(g('update', { request_id: '1', outfit: 'wear-a1+acc-b2' }), '');
  assert.equal(g('update', { request_id: '1', outfit: 'wear-' + 'a'.repeat(40) }), RISK);
  assert.equal(g('update', { text: 'https://x.test/?key=abc' }), RISK);
  // prefix 切片
  const RISKY_ARGS = { text: '/persistent/x' };
  assert.equal(social.guard_turn('p', '10', {}, 'world_say', RISKY_ARGS, 'wxid:alice123', 1, 'world_'), RISK);
  assert.equal(social.guard_turn('p', '10', {}, 'mcp_say', RISKY_ARGS, 'wxid:alice123', 1, 'world_'), '');
  assert.equal(social.guard_turn('p', '10', {}, 'world_say', RISKY_ARGS, 'wxid:alice123', 1, ''), '');
  assert.equal(social.guard_turn('p', '10', {}, 'world_now', RISKY_ARGS, 'wxid:alice123', 1, 'world_'), '');
});

test('social record：回执提取、cue 注入与 _decision_view 拼接', () => {
  // 错误或缺少 isError 时不处理
  assert.equal(social.record(dbPath('unused-rec.sqlite3'), '10', {}, 'world_say', { fish: '小桃#10' }, { isError: true, content: [{ type: 'text', text: '已说出，小桃现在就能听到。\n—— 现在 12:34' }] }, 'world_'), undefined);
  assert.equal(social.record(dbPath('unused-rec.sqlite3'), '10', {}, 'world_say', { fish: '小桃#10' }, { content: [{ type: 'text', text: '已说出，小桃现在就能听到。\n—— 现在 12:34' }] }, 'world_'), undefined);

  const p = dbPath('social-record.sqlite3');
  for (const f of [p, p + '-wal', p + '-shm']) rmSync(f, { force: true });
  const baseNow = Math.floor(Date.now() / 1000);
  social.signal(p, '小桃#10', 'in', baseNow - 200);
  social.signal(p, '小桃#10', 'out', baseNow - 100);
  const okResult = { isError: false, content: [{ type: 'text', text: '已说出，小桃现在就能听到。\n—— 现在 12:34' }] };
  const before = Date.now() / 1000;
  social.record(p, '99', {}, 'world_say', { fish: '小桃#10' }, okResult, 'world_');
  const after = Date.now() / 1000;
  let db = openDb(p);
  let outs = db.prepare("SELECT uid,at,fish,nick,kind FROM social_log WHERE kind='out' ORDER BY at").all();
  assert.equal(outs.length, 2);
  const lastOut = outs[outs.length - 1];
  assert.equal(lastOut.fish, '10');
  assert.equal(lastOut.nick, '小桃');
  assert.ok(lastOut.at >= before && lastOut.at <= after);
  assert.equal(lastOut.uid, sha(`out:10:${Math.trunc(lastOut.at * 1000)}`));
  const countOut = () => db.prepare("SELECT count(*) AS n FROM social_log WHERE kind='out'").get().n;
  // 不满足条件的情形
  social.record(p, '10', {}, 'world_say', { fish: '小紫#10' }, okResult, 'world_');
  social.record(p, '10', {}, 'world_say', { fish: '小桃#10', with: '某人' }, okResult, 'world_');
  social.record(p, '10', {}, 'world_say', { fish: '小桃#10' }, { isError: false, content: [{ type: 'text', text: '已说出，小桃现在就能听到。' }] }, 'world_');
  social.record(p, '10', {}, 'world_say', { fish: '无效' }, okResult, 'world_');
  assert.equal(countOut(), 2);
  // 无昵称目标也接受
  social.record(p, '10', {}, 'world_say', { fish: '#10' }, okResult, 'world_');
  assert.equal(countOut(), 3);
  db.close();

  // world_now：cue 注入 _decision_view
  const ev = {};
  social.record(p, '99', ev, 'world_now', {}, { isError: false, content: [{ type: 'text', text: '现场 #10 有人' }, { type: 'image', text: 'x' }] }, 'world_');
  const note = '【交往依据】#10 有过来回，1天，约1组双向收发。' + social.BASE;
  assert.ok(ev._extra._decision_view[0] >= before);
  assert.equal(ev._extra._decision_view[1], '\n' + note);
  // 120 秒内旧内容保留，旧提示被截断
  ev._extra._decision_view = [Date.now() / 1000, '既有内容']; 
  social.record(p, '99', ev, 'world_now', {}, { isError: false, content: [{ type: 'text', text: '再看 #10' }] }, 'world_');
  assert.equal(ev._extra._decision_view[1], '既有内容\n' + note);
  social.record(p, '99', ev, 'world_profile', {}, { isError: false, content: [{ type: 'text', text: '再看 #10' }] }, 'world_');
  assert.equal(ev._extra._decision_view[1], '既有内容\n' + note);
  // 超过 120 秒的旧视图丢弃
  ev._extra._decision_view = [Date.now() / 1000 - 200, '过期内容']; 
  social.record(p, '99', ev, 'world_friends', {}, { isError: false, content: [{ type: 'text', text: '名单 #10' }] }, 'world_');
  assert.equal(ev._extra._decision_view[1], '\n' + note);
  // 支持 get_extra/set_extra 方法的事件
  const store = {};
  const evObj = {
    get_extra: (k) => store[k],
    set_extra: (k, v) => { store[k] = v; },
  };
  social.record(p, '99', evObj, 'world_history', {}, { isError: false, content: [{ type: 'text', text: '记录 #10' }] }, 'world_');
  assert.equal(store._decision_view[1], '\n' + note);
  // say 不注入 cue；其他名字不注入
  const evSay = {};
  social.record(p, '99', evSay, 'world_say', { fish: '小桃#10' }, okResult, 'world_');
  assert.equal(evSay._extra, undefined);
  const evOther = {};
  social.record(p, '99', evOther, 'world_do', {}, { isError: false, content: [{ type: 'text', text: '现场 #10' }] }, 'world_');
  assert.equal(evOther._extra, undefined);
});

// ───────────────────────── outlook ─────────────────────────

const NOW2 = 2000000000;
function baseView(over = {}) {
  return {
    cash: 500, floor: 300, free: 100, spent: 0, earnings: 0, work_minutes: 0, income: 0,
    extra: 0, pressure: 0, shortfall: 0, recovery: false, body_load: false, reward: false,
    shifts_seen: [0, 0], purchases: {}, bought_cost: {}, ...over,
  };
}
function baseReview(over = {}) {
  return { penalty: 0, urgency: 0, count: 0, nearest: null, outcomes: {}, ...over };
}

test('outlook experience：近 30 天已核实完成与失约统计', () => {
  const { db } = freshDb('outlook-experience.sqlite3');
  db.exec(`
    CREATE TABLE life(id TEXT PRIMARY KEY, kind TEXT, status TEXT, body TEXT);
    CREATE TABLE agreement_info(id TEXT PRIMARY KEY, info TEXT);
    CREATE TABLE breaches(id TEXT, stamp REAL);
  `);
  const insLife = db.prepare('INSERT INTO life VALUES(?,?,?,?)');
  const insInfo = db.prepare('INSERT INTO agreement_info VALUES(?,?)');
  const insBreach = db.prepare('INSERT INTO breaches VALUES(?,?)');
  insLife.run('a1', '约定', '完成', ''); insInfo.run('a1', JSON.stringify({ settled: NOW2 - 100 }));
  insLife.run('a2', '串门约定', '完成', ''); insInfo.run('a2', JSON.stringify({ settled: NOW2 - 100 }));
  insLife.run('a3', '约定', '完成', ''); insInfo.run('a3', JSON.stringify({ settled: NOW2 - 30 * 86400 - 1 }));
  insLife.run('a4', '约定', '失约', ''); insInfo.run('a4', '{}'); insBreach.run('a4', NOW2 - 50);
  insLife.run('a5', '串门约定', '失约', ''); insInfo.run('a5', '{}'); insBreach.run('a5', NOW2 - 50);
  insLife.run('a6', '约定', '失约', ''); insInfo.run('a6', '{}'); insBreach.run('a6', NOW2 - 30 * 86400 - 5);
  insLife.run('a7', '日常', '完成', ''); insInfo.run('a7', JSON.stringify({ settled: NOW2 - 100 }));
  insLife.run('a8', '约定', '待定', ''); insInfo.run('a8', '{}');
  insLife.run('a9', '串门约定', '完成', ''); insInfo.run('a9', JSON.stringify({ settled: NOW2 + 10 }));
  insLife.run('a10', '约定', '完成', ''); insInfo.run('a10', JSON.stringify({}));
  assert.deepEqual(outlook.experience(db, NOW2, 0), { '完成': 2, '失约': 2 });
  assert.deepEqual(outlook.experience(db, NOW2, '1'), { '完成': 1, '失约': 1 });
  assert.deepEqual(outlook.experience(db, NOW2, 0), { '完成': 2, '失约': 2 });
  db.close();
});

test('outlook describe：风险、推演、经验与心境分支', () => {
  // 平静
  let d = outlook.describe(baseView(), baseReview());
  assert.deepEqual(d, { feeling: '眼下还有余地', reason: '', forecast: '', lessons: [], load: 0 });
  // cash 为 null
  d = outlook.describe(baseView({ cash: null }), baseReview());
  assert.equal(d.feeling, '');
  assert.equal(d.reason, '');
  // 低于基本储备 + 缺口持续
  d = outlook.describe(baseView({ cash: 250, shortfall: 50, extra: 5, pressure: 0 }), baseReview());
  assert.deepEqual(d.lessons, []);
  assert.equal(d.reason, '距基本储备还差50贝，临时有需要时可调动的钱少；缺口持续了一段时间');
  assert.equal(d.feeling, '略有牵挂');
  assert.equal(d.load, 5);
  // 规划为负 + 支出推演（有余）+ 收入经验 + 恢复提示
  d = outlook.describe(
    baseView({
      cash: 400, floor: 300, free: -120, spent: 50, earnings: 30, work_minutes: 90, income: 60, recovery: true,
    }),
    baseReview(),
  );
  assert.equal(d.reason, '基本储备已够，距离当前规划还差120贝；储备刚恢复，过去的紧张正逐渐缓解');
  assert.equal(d.forecast, '现有400贝。假设未来24小时重复已见的50贝支出且没有收入，会剩350贝。若另有100贝低保到账，会剩450贝。仅推演，未记账。');
  assert.deepEqual(d.lessons, [
    '按自己近7天结算的90分钟、30贝工钱，补齐规划差额约合360分钟劳动，机会与报酬可能不同',
    '过去24小时自己的劳动已经带来60贝，比同期已知支出多10贝，低保另算',
  ]);
  assert.equal(d.feeling, '眼下还有余地', 'free < 0 时不覆盖心境');
  assert.equal(d.load, 0);
  d = outlook.describe(baseView({ cash: 400, floor: 300, free: 0, recovery: true }), baseReview());
  assert.equal(d.feeling, '之前的紧张在松动，手头渐渐有了余地');
  // 支出推演（不足 / 仍有缺口）
  d = outlook.describe(baseView({ cash: 310, floor: 300, free: 0, spent: 400 }), baseReview());
  assert.equal(d.forecast, '现有310贝。假设未来24小时重复已见的400贝支出且没有收入，还缺90贝才能支付。若另有100贝低保到账，会剩10贝。仅推演，未记账。');
  d = outlook.describe(baseView({ cash: 310, floor: 300, free: 0, spent: 500 }), baseReview());
  assert.equal(d.forecast, '现有310贝。假设未来24小时重复已见的500贝支出且没有收入，还缺190贝才能支付。若另有100贝低保到账，仍差90贝。仅推演，未记账。');
  // 收入小于支出 + peer 抑制劳动经验
  d = outlook.describe(baseView({ cash: 500, income: 40, spent: 70 }), baseReview());
  assert.ok(d.lessons.includes('过去24小时自己的劳动已经带来40贝，与已知支出还差30贝，低保另算'));
  d = outlook.describe(baseView({ cash: 500, income: 40, spent: 70 }), baseReview(), { peer: true });
  assert.ok(!d.lessons.some((x) => x.includes('自己的劳动')));
  // 身体、失约项与最近期限
  d = outlook.describe(
    baseView({ cash: 500, body_load: true, recovery: true }),
    baseReview({ count: 2, nearest: 60, outcomes: { '完成': 2 } }),
  );
  assert.equal(d.reason, '储备刚恢复，过去的紧张正逐渐缓解；身体不舒服，体力也有成本；有2项失约尚未补救，心情缓过来后现实影响仍在；最近期限只剩60分钟，路程和等待会挤占余量');
  assert.equal(d.forecast, ' 若再等30分钟，最近期限还剩30分钟，尚未扣除执行所需时间。');
  assert.ok(d.lessons.includes('近30天有2项靠实际结果兑现，曾经有办法把计划变成结果'));
  assert.notEqual(d.feeling, '之前的紧张在松动，手头渐渐有了余地', '有未补救失约时不覆盖心境');
  d = outlook.describe(baseView(), baseReview({ nearest: 20 }));
  assert.equal(d.forecast, ' 若再等30分钟，最近期限将到达或已超过，尚未扣除执行所需时间。');
  assert.ok(d.reason.includes('最近期限只剩20分钟'));
  d = outlook.describe(baseView(), baseReview({ nearest: 181 }));
  assert.equal(d.forecast, '');
  assert.equal(d.reason, '');
  // 班次经验
  d = outlook.describe(baseView({ shifts_seen: [3, 1] }), baseReview());
  assert.ok(d.lessons.includes('近7天3班有1班漏单，并行安排可能分散精力，过去的原因未必适用于这次'));
  d = outlook.describe(baseView({ shifts_seen: [2, 0] }), baseReview());
  assert.ok(d.lessons.includes('近7天2班有0班漏单，这些班次都处理完了，过去留出的时间可作参照'));
  d = outlook.describe(baseView({ shifts_seen: [1, 1] }), baseReview());
  assert.equal(d.lessons.length, 0);
  // 同名多次购入（阈值 floor/20，最多 3 条），支持 Map
  d = outlook.describe(
    baseView({
      floor: 300,
      purchases: new Map([['面包', 3], ['牛奶', 2], ['饼干', 1], ['咖啡', 2], ['水果', 2], ['糖果', 2]]),
      bought_cost: new Map([['面包', 30], ['牛奶', 14], ['饼干', 20], ['咖啡', 15], ['水果', 20], ['糖果', 16]]),
    }),
    baseReview(),
  );
  assert.ok(d.lessons.includes('近7天同名购入多次（面包×3笔合计30贝、咖啡×2笔合计15贝、水果×2笔合计20贝），消耗或送出也可能合理，添置耐用品时现有库存比购买印象更可靠'));
  // 失约 >=2 置顶
  d = outlook.describe(baseView({ reward: true }), baseReview({ outcomes: { '完成': 1, '失约': 2 } }));
  assert.deepEqual(d.lessons, [
    '近30天仍有2项失约，重新估计所需时间比照搬上次的预期更可靠',
    '近30天有1项靠实际结果兑现，曾经有办法把计划变成结果',
  ]);
  // 无风险无压力且有回报覆盖心境（cash 为空也可）
  d = outlook.describe(baseView({ cash: null, reward: true }), baseReview());
  assert.equal(d.feeling, '努力已有回报，心里多了些底气');
  // 心境阈值
  const feel = (penalty) => outlook.describe(baseView(), baseReview({ penalty })).feeling;
  assert.equal(feel(60), '余地很少，几件事可能相互挤压');
  assert.equal(feel(59), '负担持续占着心思，拖延的代价明显');
  assert.equal(feel(35), '负担持续占着心思，拖延的代价明显');
  assert.equal(feel(34), '有些不踏实，选择的余地在变小');
  assert.equal(feel(20), '有些不踏实，选择的余地在变小');
  assert.equal(feel(19), '有所挂念，仍有调整空间');
  assert.equal(feel(8), '有所挂念，仍有调整空间');
  assert.equal(feel(7), '略有牵挂');
  assert.equal(feel(0.5), '略有牵挂');
  // pressure 组成与 load 半偶舍入
  d = outlook.describe(baseView({ extra: 1, pressure: 3 }), baseReview({ penalty: 2, urgency: 3 }));
  assert.equal(d.load, 15);
  assert.equal(outlook.describe(baseView(), baseReview({ penalty: 20.25 })).load, 20.2);
  assert.equal(outlook.describe(baseView(), baseReview({ penalty: 20.75 })).load, 20.8);
});

test('outlook recovery：恢复期余压累积、衰减与写入', () => {
  const { db } = freshDb('outlook-recovery.sqlite3');
  db.exec('CREATE TABLE IF NOT EXISTS tide_bridge(k TEXT PRIMARY KEY, v TEXT)');
  const read = (k) => {
    const row = db.prepare('select v from tide_bridge where k=?').get(k);
    return row ? JSON.parse(row.v) : null;
  };
  // 无变化不写
  outlook.recovery(db, 'k1', 10000, 9900, 0, 0, 300);
  assert.equal(read('relief:k1'), null);
  // spend/idle 累积：floor(3600/3600)*2 + floor(7200/3600)*3 = 8 -> min(12, 4) = 4
  outlook.recovery(db, 'k2', 10000, 9900, 3600, 7200, 300);
  assert.deepEqual(read('relief:k2'), { points: 4 });
  // 衰减：4 - 200/1200
  outlook.recovery(db, 'k2', 10200, 10000, 0, 0, 300);
  const afterDecay = 4 - 200 / 1200;
  assert.ok(Math.abs(read('relief:k2').points - afterDecay) < 1e-12);
  // 间隔超过 240 秒不衰减也不变
  outlook.recovery(db, 'k2', 10300, 10000, 0, 0, 300);
  assert.ok(Math.abs(read('relief:k2').points - afterDecay) < 1e-12);
  // 低于 floor 时不累积
  outlook.recovery(db, 'k2', 10400, 10400, 99999, 99999, 299);
  assert.ok(Math.abs(read('relief:k2').points - afterDecay) < 1e-12);
  // 间隔为 0 不衰减
  outlook.recovery(db, 'k2', 10500, 10500, 0, 0, 300);
  assert.ok(Math.abs(read('relief:k2').points - afterDecay) < 1e-12);

  // net 模式：2.5 -> 12 封顶 -> 不再增长；即使随后 spend 达标也取 max
  outlook.recovery(db, 'k3', 10000, 9900, 0, 0, 300, { net: 5 });
  assert.deepEqual(read('relief:k3'), { points: 2.5 });
  outlook.recovery(db, 'k3', 10100, 10000, 0, 0, 300, { net: 30 });
  assert.deepEqual(read('relief:k3'), { points: 12 });
  outlook.recovery(db, 'k3', 10200, 10100, 0, 0, 300, { net: 1 });
  assert.deepEqual(read('relief:k3'), { points: 12 });
  // net 为 0 时进入衰减分支
  outlook.recovery(db, 'k3', 10300, 10200, 0, 0, 300, { net: 0 });
  assert.deepEqual(read('relief:k3'), { points: 12 - 100 / 1200 });
  // 自定义 floor
  outlook.recovery(db, 'k4', 10000, 9900, 7200, 7200, 350, { floor: 400 });
  assert.equal(read('relief:k4'), null);
  outlook.recovery(db, 'k4', 10000, 9900, 7200, 7200, 350, { floor: 200 });
  assert.deepEqual(read('relief:k4'), { points: 5 }, 'floor(7200/3600)*2+floor(7200/3600)*3=10 -> 5');
  // 已有记录但无 points 字段：按 0 处理，不变则不写
  db.prepare('insert or replace into tide_bridge values(?,?)').run('relief:k5', JSON.stringify({ other: 1 }));
  outlook.recovery(db, 'k5', 10000, 9900, 0, 0, 299);
  assert.deepEqual(read('relief:k5'), { other: 1 });
  db.close();
});
