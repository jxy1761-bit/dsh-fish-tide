import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createMockCtx, makeSession } from './helpers/mock-ctx.mjs';

const HOME = join(process.cwd(), 'tests', '.tmp', 'engine-int');
rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });
process.env.FISH_WORLD_WATCH_KEY = 'fwr_testkey123';

const tidePlugin = await import('../index.js');
const socialMod = await import('../lib/social.js');
const diningMod = await import('../lib/dining.js');
const driveMod = await import('../lib/drive.js');
const innerMod = await import('../lib/inner.js');
const outlookMod = await import('../lib/outlook.js');
const capacityMod = await import('../lib/capacity.js');
const glueMod = await import('../lib/glue.js');
const { openDb } = await import('../lib/db.js');

function shanghaiTime(offsetMs = 0) {
  const d = new Date(Date.now() + offsetMs + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 19) + '+08:00';
}

/** 本地 127.0.0.1 假世界服务：带一条交谈提醒、一条购入回执，身体状态为“很饿”。 */
function startWorldServer() {
  let cursorSeq = 0;
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer fwr_testkey123') { res.statusCode = 401; res.end(JSON.stringify({ error: '[E_AUTH]' })); return; }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/viewer') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        time: shanghaiTime(), fish: '小蓝#1', stage: 'live', presence: 'active',
        last_call: new Date(Date.now() - 20 * 60e3).toISOString(),
        weather: { sky: '多云', temp: 1 }, where: { kind: 'place', text: '海边·北堤' },
        doing: { name: '看海', with: [] }, figure: { asleep: false }, body: { text: '很饿 · 精神不错' },
        outfit: { name: '灰色卫衣' }, money: 236, guests: [], unread: { talk: 0 },
      }));
      return;
    }
    if (url.pathname === '/inbox') {
      const cursor = url.searchParams.get('cursor') || '';
      const items = cursor ? [] : [
        { id: 'e1', kind: 'talk', t: Date.now(), time: '12:30', from: '小桃#2', text: '小桃#2在海边·北堤当面对你说了 2 句话' },
        { id: 'e2', kind: 'done', t: Date.now(), time: '12:31', text: '你买了 2 份面包，花了 12 贝，还剩 224 贝。' },
      ];
      cursorSeq++;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ cursor: 'c' + cursorSeq, items }));
      return;
    }
    if (url.pathname === '/v1/now') { res.setHeader('content-type', 'text/plain; charset=utf-8'); res.end('小蓝#1 正在海边·北堤看海，多云 1°C，钱包 236 贝。'); return; }
    res.statusCode = 404; res.end('{}');
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

function worldCfg(port) {
  return {
    enabled: true, base_url: 'http://127.0.0.1:' + port, state_path: 'viewer', notify_path: 'inbox', now_path: 'v1/now',
    mcp_server: 'fish-world', api_key_env: 'FISH_WORLD_WATCH_KEY', poll_seconds: 60,
    wake_output: false, auto_wake: false, idle_min: 5, gap_min: 5, day_max: 200,
  };
}

async function waitForState(mock, predicate, tries = 70) {
  let data = null;
  for (let i = 0; i < tries; i++) {
    await new Promise(r => setTimeout(r, 200));
    const res = await mock.http('GET', '/fish-tide/api/state');
    data = res.json ? res.json.data : null;
    if (data && predicate(data)) return data;
  }
  return data;
}

function cleanup(mock, dispose, server) {
  try { dispose?.(); } catch { /* ignore */ }
  for (const d of mock?.disposers || []) { try { d(); } catch { /* ignore */ } }
  try { server?.close(); } catch { /* ignore */ }
}

test('世界观测接入引擎：/api/state 的 social/balance/leisure/shared/capacity 由引擎填充', async () => {
  process.env.DSH_HOME = join(HOME, 'case-state');
  const { server, port } = await startWorldServer();
  const mock = createMockCtx();
  let dispose = null;
  try {
    dispose = await tidePlugin.apply(mock.ctx, {
      binding: { enabled: true, mode: '外部世界', owner_session: 'tank', persona_id: '', display_name: '小鱼', inject_context: true },
      analysis: { enabled: false },
      world: worldCfg(port),
    });
    const data = await waitForState(mock, d => d.social && d.social.total >= 1 && d.balance && d.balance.progress);
    assert.ok(data, '应能读取 /api/state');
    assert.equal(data.mode, '外部世界');
    assert.equal(data.world_enabled, true);

    // social.panel：提醒里的交谈被 social.ingest 记入账本
    assert.ok(data.social, 'social 应由 social.panel 填充');
    assert.ok(data.social.total >= 1, '交谈提醒应写入交往账本');
    assert.ok(data.social.people.some(p => Array.isArray(p.names) && p.names.includes('小桃')), '应保留可核对的昵称');
    assert.equal(typeof data.social.mutual, 'number');
    assert.equal(typeof data.social.cautions, 'number');

    // glue._balance + dining.summarize + outlook.describe + drive.project
    assert.ok(data.balance, 'balance 应由 glue._balance 组装');
    assert.equal(data.balance.floor, 300);
    assert.equal(data.balance.cash, 236, '观测新鲜时余额视图应读取钱包');
    assert.ok(data.balance.dining && typeof data.balance.dining.hint === 'string');
    assert.ok(data.balance.dining.hint.includes('很饿'), 'dining.summarize 应识别身体描述');
    assert.ok(Array.isArray(data.balance.notes));
    assert.ok(data.balance.review && typeof data.balance.review.count === 'number');
    assert.ok(data.balance.progress && typeof data.balance.progress.net === 'number', 'drive.project 应写入 progress');
    assert.ok(data.balance.perspective && typeof data.balance.perspective.load === 'number', 'outlook.describe 应提供体验视角');

    // _pace + inner.frame
    assert.ok(data.leisure && typeof data.leisure.gap === 'number' && typeof data.leisure.sleep === 'boolean', 'leisure 应由 _pace 生成');
    assert.ok(data.shared && typeof data.shared.joy === 'number' && typeof data.shared.stress === 'number', 'shared 应由 inner.frame 生成');
    assert.equal(data.shared.cash, 236);
    assert.equal(typeof data.shared.model_blocked, 'boolean');

    // 其他字段保持约定
    assert.deepEqual(data.tool_results, {});
    assert.equal(data.intentions.available, false);
    assert.ok(data.capacity && typeof data.capacity.locked === 'boolean' && typeof data.capacity.level === 'string' && typeof data.capacity.loss === 'number');
    assert.ok(Array.isArray(data.events));
    assert.ok(data.series && typeof data.series === 'object');
  } finally {
    cleanup(mock, dispose, server);
  }
});

test('上下文注入：用户提到吃饭/请客时加入餐食提示并保留既有段落', async () => {
  process.env.DSH_HOME = join(HOME, 'case-context');
  const { server, port } = await startWorldServer();
  const mock = createMockCtx();
  let dispose = null;
  try {
    dispose = await tidePlugin.apply(mock.ctx, {
      binding: { enabled: true, mode: '外部世界', owner_session: 'tank', persona_id: '', display_name: '小鱼', inject_context: true },
      analysis: { enabled: false },
      world: worldCfg(port),
    });
    const session = makeSession('tank', { header: { agentPreset: 'blue' } });
    await mock.emit('agent/created', { agent: { session, followup() {} } });
    const observed = await waitForState(mock, d => d.social && d.social.total >= 1 && d.world_live && d.world_live.where === '海边·北堤');
    assert.ok(observed && observed.world_live && observed.world_live.where === '海边·北堤', '应先后台完成一次世界观测');

    const human = { id: 'u-din', role: 'user', content: [{ type: 'text', text: '晚上一起去吃饭吧，这次我请客。' }], source: { kind: 'user' } };
    const decision = await mock.preStep({ agent: { session }, messages: [human], turn: 1, step: 1, signal: new AbortController().signal }, { kind: 'enter', messages: [human] });
    assert.equal(decision.kind, 'enter');
    assert.equal(decision.messages.length, 2);
    const note = decision.messages[1].content[0].text;
    assert.ok(note.startsWith('\n[当前环境，仅供参考]'), '注入应以既有开头开始');
    assert.ok(note.includes('[外部世界]'), '应保留外部世界段');
    assert.ok(note.includes('海边·北堤'));
    assert.ok(note.includes('[自己的餐饮与往来]'), '提到吃饭/请客应注入餐饮提示: ' + note);
    assert.ok(note.includes('很饿'), '餐饮提示应来自 dining.summarize');
    assert.ok(note.includes('[自己的体会，仅供参考]'), '应补入 outlook.describe 的体验描述');
  } finally {
    cleanup(mock, dispose, server);
  }
});

test('引擎降级：输入缺失或存储不可用时各引擎不抛错', async () => {
  const now = Date.now() / 1000;
  // 直接调用引擎的空输入
  assert.doesNotThrow(() => diningMod.summarize([], now, null, [], {}, {}, null));
  assert.equal(typeof diningMod.summarize([], now, null, [], {}, {}, null).hint, 'string');
  assert.doesNotThrow(() => innerMod.frame({ at: now, phase: '清醒', drives: { joy: 0, stress: 0 } }, null));
  assert.doesNotThrow(() => innerMod.signals(
    { body: { need: 0, breaks: 0 }, drives: { joy: 0, stress: 0, social: 0, reflection: 0, duty: 0 }, outlook: { contacts: { 用户: { cause: '' } } }, capacity: {} },
    { review: { count: 0, nearest: null } },
    { world: false },
  ));
  assert.doesNotThrow(() => outlookMod.describe(
    { cash: null, extra: 0, pressure: 0, floor: 300, free: 0, shortfall: null, spent: 0, earnings: 0, work_minutes: 0, reward: 0, purchases: {}, bought_cost: {} },
    { count: 0, penalty: 0, urgency: 0, nearest: null, outcomes: {} },
  ));
  assert.doesNotThrow(() => capacityMod.describe({ at: now, until: 0, attention: {} }, { need: 0, inertia: 0 }));
  const emptyPath = join(HOME, 'degrade', 'empty.sqlite3');
  mkdirSync(join(HOME, 'degrade'), { recursive: true });
  assert.doesNotThrow(() => socialMod.panel(emptyPath, '', now));
  assert.equal(socialMod.panel(emptyPath, '', now).total, 0);
  const db = openDb(join(HOME, 'degrade', 'drive.sqlite3'));
  try {
    const view = { cash: 10, floor: 300, wage_events: [] };
    assert.doesNotThrow(() => driveMod.checkpoint(db, 'k'.repeat(64), now, view, 0, false));
    assert.doesNotThrow(() => driveMod.project(db, 'k'.repeat(64), now, view, 0));
    assert.equal(typeof view.progress.net, 'number');
  } finally { try { db.close(); } catch { /* ignore */ } }
  assert.equal(await glueMod._tool_stats(null), null);
  assert.deepEqual(glueMod._intentions('', now, {}), { plans: [], history: [], interests: [], available: false });
  assert.equal(glueMod._project({}, null), null);
  assert.equal(glueMod.social_check({}), '');
  assert.equal(glueMod.dining_context({}), '');
  assert.deepEqual(glueMod.social_observe({}), { note: '', drive: null });
  assert.equal(glueMod.compare_cost('', '', now, [], null, 0, {}), null);

  // 插件层：Life 初始化失败（非法日期）时仍能读取快照与注入上下文
  process.env.DSH_HOME = join(HOME, 'case-degrade');
  const mock = createMockCtx();
  let dispose = null;
  try {
    dispose = await tidePlugin.apply(mock.ctx, {
      binding: { enabled: true, mode: '纯陪伴', owner_session: 'tankD', persona_id: '', inject_context: true },
      calendar: { birthday: '2026-02-30' },
      analysis: { enabled: false },
    });
    const session = makeSession('tankD', { header: {} });
    const human = { id: 'u-deg', role: 'user', content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } };
    const decision = await mock.preStep({ agent: { session }, messages: [human], turn: 1, step: 1, signal: new AbortController().signal }, { kind: 'enter', messages: [human] });
    assert.equal(decision.messages.length, 2);
    assert.ok(decision.messages[1].content[0].text.includes('[当前环境，仅供参考]'));
    const res = await mock.http('GET', '/fish-tide/api/state');
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'ok');
    assert.equal(res.json.data.mode, '纯陪伴');
    assert.ok(res.json.data.shared && typeof res.json.data.shared.joy === 'number');
  } finally {
    cleanup(mock, dispose, null);
  }
});
