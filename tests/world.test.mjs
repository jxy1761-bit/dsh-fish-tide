import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createMockCtx, makeSession } from './helpers/mock-ctx.mjs';

const HOME = join(process.cwd(), 'tests', '.tmp', 'world-home');
process.env.DSH_HOME = HOME;
process.env.FISH_WORLD_WATCH_KEY = 'fwr_testkey123';
rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });

const worldMod = await import('../lib/world.js');
const tidePlugin = await import('../index.js');
const { scopeOf } = await import('../lib/db.js');

const NOW = Date.now() / 1000;
function shanghaiTime(offsetMs = 0) {
  const d = new Date(Date.now() + offsetMs + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 19) + '+08:00';
}

test('世界协议：地址校验、提醒去重、回执解析与记账', () => {
  assert.throws(() => worldMod.endpoints({ base_url: 'http://example.com/api', state_path: 'v1/state', notify_path: 'v1/notify' }), /Invalid world service URL/);
  const ok = worldMod.endpoints({ base_url: 'https://world.example.invalid', state_path: 'v1/state', notify_path: 'v1/notify' });
  assert.deepEqual(ok, ['https://world.example.invalid/v1/state', 'https://world.example.invalid/v1/notify']);
  const local = worldMod.endpoints({ base_url: 'http://127.0.0.1:8080', state_path: 'viewer', notify_path: 'inbox' });
  assert.equal(local[0], 'http://127.0.0.1:8080/viewer');
  assert.throws(() => worldMod.endpoints({ base_url: 'https://x.test', state_path: '/state', notify_path: 'notify' }));
  assert.throws(() => worldMod.endpoints({ base_url: 'https://x.test', state_path: 'a', notify_path: 'a' }));

  const first = worldMod.notifications({ items: [{ id: 'a1', kind: 'talk', text: '你好' }, { id: 'a2', kind: 'arrive', text: '到了公园' }] }, []);
  assert.equal(first.items.length, 2);
  const again = worldMod.notifications({ items: [{ id: 'a2', kind: 'arrive', text: '到了公园' }, { id: 'a3', kind: 'done', text: '看完了' }] }, first.keys);
  assert.deepEqual(again.items.map(x => x.id), ['a3']);

  const buy = worldMod.parseReceipt('你买了 2 份面包，花了 12 贝，还剩 224 贝。');
  assert.equal(buy.kind, '购入');
  assert.equal(buy.item, '面包');
  assert.equal(buy.amount, 12);
  assert.equal(buy.remaining, 224);
  const wage = worldMod.parseReceipt('下班了：在街角咖啡打零工（09:00–12:00），处理了 8 件活、没顾上 1 件，拿到 36 贝工钱。');
  assert.equal(wage.kind, '工资');
  assert.equal(wage.amount, 36);
  assert.equal(wage.item, '街角咖啡');
  const fare = worldMod.parseReceipt('已付车费3贝。');
  assert.equal(fare.kind, '车费');

  const p = join(HOME, 'unit', 'w.sqlite3');
  mkdirSync(join(HOME, 'unit'), { recursive: true });
  const sc = 'a'.repeat(64);
  assert.equal(worldMod.recordReceipt(p, sc, NOW, buy), true);
  assert.equal(worldMod.recordReceipt(p, sc, NOW, buy), false, '同一分钟同一回执不重复记账');
  const hist = worldMod.receiptHistory(p, sc, NOW + 10, 7);
  assert.equal(hist.length, 1);
  assert.equal(hist[0].kind, '购入');

  const s = worldMod.project({ time: 't', figure: { asleep: false }, money: 100, where: { text: '公园' }, doing: { name: '看海', with: ['小桃#1'] }, weather: { sky: '多云', temp: 1 }, body: { text: '精神不错' }, outfit: { name: '卫衣' }, guests: [], unread: { talk: 1 } });
  assert.equal(s.where, '公园');
  assert.equal(s.weather, '多云 1°C');
  assert.deepEqual(s.companions, ['小桃#1']);
});

/** 可编排的假世界服务：按请求次数/游标返回不同页面。 */
function startScriptedServer(script) {
  let stateCalls = 0;
  const seen = [];
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer fwr_testkey123') { res.statusCode = 401; res.end(JSON.stringify({ error: '[E_AUTH]' })); return; }
    const url = new URL(req.url, 'http://localhost');
    seen.push(url.pathname + (url.search || ''));
    if (url.pathname === '/viewer') {
      const state = script.state(++stateCalls);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ time: shanghaiTime(), fish: '小蓝#1', stage: 'live', presence: 'active', weather: { sky: '多云', temp: 1 }, where: { kind: 'place', text: '海边·北堤' }, doing: {}, figure: { asleep: true }, body: { text: '精神不错' }, outfit: { name: '灰色卫衣' }, money: 236, guests: [], unread: { talk: 0 }, last_call: new Date().toISOString(), ...state }));
      return;
    }
    if (url.pathname === '/inbox') {
      const cursor = url.searchParams.get('cursor') || '';
      const page = script.pages[cursor] || { cursor, items: [] };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(page));
      return;
    }
    if (url.pathname === '/v1/now') {
      res.setHeader('content-type', 'text/plain; charset=utf-8');
      res.end('小蓝#1 正在海边·北堤看海，多云 1°C，钱包 236 贝。');
      return;
    }
    res.statusCode = 404; res.end('{}');
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen })));
}

function worldCfg(port) {
  return { enabled: true, base_url: 'http://127.0.0.1:' + port, state_path: 'viewer', notify_path: 'inbox', now_path: 'v1/now', mcp_server: 'fish-world',
    api_key_env: 'FISH_WORLD_WATCH_KEY', poll_seconds: 60, wake_output: true, auto_wake: true, idle_min: 5, gap_min: 5, day_max: 200 };
}

test('官方唤醒逻辑：提醒即叫、棋局立即叫、空闲取 /v1/now、睡眠/限时活动不打扰', async () => {
  const pages = {
    '': {
      cursor: 'c1', items: [
        { id: 'e1', kind: 'talk', t: Date.now(), time: '12:30', from: '小桃#2', text: '小桃#2在海边·北堤当面对你说了 2 句话' },
        { id: 'e2', kind: 'done', t: Date.now(), time: '12:31', text: '你买了 2 份面包，花了 12 贝，还剩 224 贝。' },
      ],
    },
    c1: { cursor: 'c2', items: [{ id: 'e3', kind: 'board', t: Date.now(), time: '12:33', text: '主人约你下五子棋，轮到你落子' }] },
    c2: { cursor: 'c3', items: [] },
    c3: { cursor: 'c4', items: [] },
    c4: { cursor: 'c5', items: [] },
  };
  const script = {
    pages,
    state(call) {
      // 1: 清醒且刚活动过；2: 同上（board）；3: 空闲很久、手头没做事；4: 空闲但正在做限时的事（until）；5: 睡着了
      if (call === 1 || call === 2) return { figure: { asleep: false }, doing: { name: '看海' }, last_call: new Date().toISOString() };
      if (call === 3 || call === 4) return { figure: { asleep: false }, doing: null, last_call: new Date(Date.now() - 20 * 60e3).toISOString() };
      if (call === 5) return { figure: { asleep: false }, doing: { name: '看电影', until: shanghaiTime(3600e3) }, last_call: new Date(Date.now() - 20 * 60e3).toISOString() };
      return { figure: { asleep: true }, doing: null, last_call: new Date(Date.now() - 20 * 60e3).toISOString() };
    },
  };
  const { server, port } = await startScriptedServer(script);
  try {
    const wakes = [];
    const scopeDir = join(HOME, 'world-unit');
    mkdirSync(scopeDir, { recursive: true });
    const baseCfg = { ...worldCfg(port), gap_min: 0 };
    const world = new worldMod.World({ cfg: baseCfg, scopeDir, scope: 'f'.repeat(64), tide: null, wake: async (text, meta) => { wakes.push({ text, meta }); return true; } });
    await world.start();
    assert.equal(world.active, true);

    // 1) 有提醒：以【鱼的世界】提醒行唤醒
    await world.tick();
    assert.equal(wakes.length, 1);
    assert.ok(wakes[0].text.startsWith('【鱼的世界】'));
    assert.ok(wakes[0].text.includes('小桃#2'));
    assert.ok(wakes[0].text.includes('（原话用 world_now 看）'));
    assert.equal(wakes[0].meta.trigger, '世界事件');

    // 2) 五子棋轮到她：不等 5 分钟间隔，立即唤醒，且记为棋局
    await world.tick();
    assert.equal(wakes.length, 2);
    assert.ok(wakes[1].text.includes('五子棋'));
    assert.equal(wakes[1].meta.trigger, '棋局轮到她');
    assert.ok(world.state.board.includes('五子棋'));

    // 3) 没有提醒但空闲很久：用 /v1/now 的现状一行唤醒
    await world.tick();
    assert.equal(wakes.length, 3);
    assert.ok(wakes[2].text.includes('小蓝#1 正在海边·北堤看海'));
    assert.equal(wakes[2].meta.trigger, '空闲观察');

    // 4) 距离上次唤醒不足 GAP_MIN：不叫（官方：非棋局至少间隔 GAP_MIN）
    world.cfg.gap_min = 5;
    await world.tick();
    assert.equal(wakes.length, 3, '间隔不足不应唤醒');

    // 5) 空闲但正在做限时的事（doing.until）：不叫
    world.cfg.gap_min = 0;
    await world.tick();
    assert.equal(wakes.length, 3, 'doing.until 未结束不应空闲唤醒');

    // 6) 睡眠中：不叫
    await world.tick();
    assert.equal(wakes.length, 3, '睡眠中不应唤醒');
    assert.equal(world.state.count, 3);
    world.stop();
  } finally { server.close(); }
});

test('外部世界集成：观测、提醒、回执、唤醒与潮笺回执服务', async () => {
  process.env.DSH_HOME = join(HOME, 'case-world');
  let cursorSeq = 0;
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer fwr_testkey123') { res.statusCode = 401; res.end('{}'); return; }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/viewer') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ time: shanghaiTime(), fish: '小蓝#1', stage: 'live', presence: 'active', last_call: new Date(Date.now() - 3600 * 1000).toISOString(), weather: { sky: '多云', temp: 1 }, where: { kind: 'place', text: '海边·北堤' }, doing: { name: '看海', with: [] }, figure: { asleep: false }, body: { text: '精神不错' }, outfit: { name: '灰色卫衣' }, money: 236, guests: [], unread: { talk: 0 } }));
      return;
    }
    if (url.pathname === '/inbox') {
      res.setHeader('content-type', 'application/json');
      const cursor = url.searchParams.get('cursor') || '';
      const items = cursor ? [] : [
        { id: 'e1', kind: 'talk', t: Date.now(), time: '12:30', from: '小桃#2', text: '小桃#2在海边·北堤当面对你说了 2 句话' },
        { id: 'e2', kind: 'done', t: Date.now(), time: '12:31', text: '你买了 2 份面包，花了 12 贝，还剩 224 贝。' },
      ];
      cursorSeq++;
      res.end(JSON.stringify({ cursor: 'c' + cursorSeq, items }));
      return;
    }
    if (url.pathname === '/v1/now') { res.setHeader('content-type', 'text/plain'); res.end('小蓝#1 正在海边·北堤看海'); return; }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const mock = createMockCtx();
  const followups = [];
  const agent = { session: makeSession('tank', { header: { agentPreset: 'blue' }, requestHeader: () => ({ config: { provider: 'fake', model: 'f' } }) }), followup(msg) { followups.push(msg); } };
  const cfg = {
    binding: { enabled: true, mode: '外部世界', owner_session: 'tank', persona_id: '', display_name: '小鱼', inject_context: true },
    analysis: { enabled: false, recall_enabled: true },
    tools: { look: true },
    world: worldCfg(port),
  };
  try {
    await tidePlugin.apply(mock.ctx, cfg);
    await mock.emit('agent/created', { agent });
    let st = null;
    for (let i = 0; i < 45; i++) {
      await new Promise(r => setTimeout(r, 200));
      st = (await mock.http('GET', '/fish-tide/api/status')).json.data;
      if (st.world && st.world.where && followups.length >= 1) break;
    }
    assert.equal(st.mode, '外部世界');
    assert.equal(st.configured, true);
    assert.equal(st.state, 'ready');
    assert.equal(st.world_enabled, true);
    assert.ok(st.world, '应包含世界面板数据');
    assert.equal(st.world.where, '海边·北堤');
    assert.equal(st.world.cash, 236);
    assert.equal(st.world.wake_authorized, true);
    assert.ok(st.world.events.some(e => e.text.includes('面包')), '应记录购入事件');

    // 唤醒：agent.followup 收到一条 fish-tide:wake 消息（官方格式【鱼的世界】）
    assert.ok(followups.length >= 1, '应触发世界唤醒');
    assert.equal(followups[0].source.kind, 'fish-tide:wake');
    assert.ok(followups[0].content[0].text.startsWith('【鱼的世界】'));
    assert.ok(followups[0].content[0].text.includes('world_now'));
    assert.ok(followups[0].content[0].text.includes('面包'), '唤醒文本应带提醒摘要');

    // 回执：潮笺服务只能读到本对话、已验证的回执
    const scope = scopeOf('tank', 'tank', 'blue|world');
    const receipts = mock.services.fishTide.receipts(scope, 7);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].kind, '购入');
    assert.equal(receipts[0].item, '面包');
    assert.deepEqual(mock.services.fishTide.receipts('b'.repeat(64), 7), [], '其它作用域读不到');

    // 世界控制：暂停 / 恢复 / 刷新
    const pause = await mock.http('POST', '/fish-tide/api/manage', { op: '世界暂停' });
    assert.equal(pause.json.ok, true);
    const st2 = (await mock.http('GET', '/fish-tide/api/status')).json.data;
    assert.equal(st2.world.paused, true);
    const resume = await mock.http('POST', '/fish-tide/api/manage', { op: '世界恢复' });
    assert.equal(resume.json.ok, true);
    const refresh = await mock.http('POST', '/fish-tide/api/manage', { op: '世界刷新' });
    assert.equal(refresh.json.ok, true);
    const look = await mock.callTool('fish_tide_look', { what: 'world' }, { agent: { session: agent.session } });
    assert.ok(look.value.includes('海边·北堤'));

    // 上下文注入包含世界现状
    const human = { id: 'u9', role: 'user', content: [{ type: 'text', text: '你在哪呀' }], source: { kind: 'user' } };
    const decision = await mock.preStep({ agent: { session: agent.session }, messages: [human], turn: 9, step: 1, signal: new AbortController().signal }, { kind: 'enter', messages: [human] });
    const note = decision.messages[1].content[0].text;
    assert.ok(note.includes('[当前环境，仅供参考]'));
    assert.ok(note.includes('[外部世界]'));
    assert.ok(note.includes('海边·北堤'));

    // 外部世界必填项缺失：模式不启动并给出原因
    const saved = await mock.http('POST', '/fish-tide/api/settings', { world: { enabled: false } });
    assert.equal(saved.json.data.state, 'inactive');
    assert.ok(saved.json.data.message.includes('外部世界'));

    for (const d of mock.disposers) { try { d(); } catch { /* ignore */ } }
  } finally { server.close(); }
});

test('主动联系：到点用 agent.followup 唤醒角色开口，并受间隔/上限约束', async () => {
  process.env.DSH_HOME = join(HOME, 'case-outreach');
  const mock = createMockCtx();
  const followups = [];
  const agent = { session: makeSession('tank2', { header: { agentPreset: 'blue' } }), followup(msg) { followups.push(msg); } };
  const cfg = {
    binding: { enabled: true, mode: '纯陪伴', owner_session: 'tank2', persona_id: '', display_name: '小鱼' },
    analysis: { enabled: false },
    outreach: { contact: true, contact_model:'test',contact_provider:'test', contact_start: '00:00', contact_end: '23:59', contact_gap: 60, contact_limit: 2, contact_poll: 60 },
  };
  await tidePlugin.apply(mock.ctx, cfg);
  mock.ctx.llm={async *stream(){yield {type:'text-delta',text:'{"contact":true}'}}};
  await mock.emit('agent/created', { agent });
  await mock.http('GET', '/fish-tide/api/status')
  const path=(await import('node:fs')).readdirSync(process.env.DSH_HOME,{recursive:true}).find(x=>x.endsWith('tide.sqlite3'))
  const db = new (await import('node:sqlite')).DatabaseSync(join(process.env.DSH_HOME,path))
  const snapshot=JSON.parse(db.prepare('SELECT value FROM snapshot WHERE id=1').get().value)
  snapshot.last=Date.now()/1000-7200
  db.prepare('UPDATE snapshot SET value=? WHERE id=1').run(JSON.stringify(snapshot))
  db.close()
  await mock.http('POST','/fish-tide/api/settings',{outreach:{contact_gap:60}})
  for (let i = 0; i < 40 && followups.length < 1; i++) await new Promise(r => setTimeout(r, 200));
  assert.equal(followups.length, 1, '应触发一次主动联系');
  assert.equal(followups[0].source.kind, 'fish-tide:outreach');
  assert.ok(followups[0].content[0].text.includes('主动'));
  const st = (await mock.http('GET', '/fish-tide/api/status')).json.data;
  assert.equal(st.outreach.contact, true);
  await new Promise(r => setTimeout(r, 800));
  assert.equal(followups.length, 1);
  for (const d of mock.disposers) { try { d(); } catch { /* ignore */ } }
});

test('送达后分析：关心亲近提升开心，并写入私人体会（reflect）', async () => {
  process.env.DSH_HOME = join(HOME, 'case-reflect');
  const mock = createMockCtx();
  let call = 0;
  mock.ctx.llm = {
    async *stream() {
      call++;
      if (call === 1) yield { type: 'text-delta', text: JSON.stringify({ 评价依据: '本人明确赞赏', 意图: '关心亲近', 把握: '高', 操作: '无', 编号: 0, 约定: '', 约定性质: '日常', 依据: '' }) };
      else yield { type: 'text-delta', text: '被人惦记着，心里暖暖的。' };
      yield { type: 'finish', kind: 'stop' };
    },
  };
  const cfg = {
    binding: { enabled: true, mode: '纯陪伴', owner_session: 'tank3', persona_id: '', display_name: '小鱼', inject_context: true },
    analysis: { enabled: true, provider: 'fake', model: 'fake', reflect_enabled: true },
  };
  await tidePlugin.apply(mock.ctx, cfg);
  const session = makeSession('tank3', { header: { agentPreset: 'blue' }, requestHeader: () => ({ config: { provider: 'fake', model: 'fake' } }) });
  const before = (await mock.http('GET', '/fish-tide/api/status')).json.data.snapshot.drives.joy;
  await mock.emit('session/event', session, { type: 'turn/start', seq: 1, time: Date.now(), data: { turn: 1 } });
  await mock.emit('session/event', session, { type: 'user/message', seq: 2, time: Date.now(), data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '今天多喝热水，别太累了。' }], source: { kind: 'user' } } });
  await mock.emit('session/event', session, { type: 'assistant/message', seq: 3, time: Date.now(), data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '好，我会照顾好自己的。' }] }, stream: [] } });
  await mock.emit('session/event', session, { type: 'turn/end', seq: 4, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } });
  await new Promise(r => setTimeout(r, 250));
  const after = (await mock.http('GET', '/fish-tide/api/status')).json.data.snapshot.drives.joy;
  assert.ok(after > before, '关心亲近应提升开心');
  const human = { id: 'u2', role: 'user', content: [{ type: 'text', text: '你在干嘛' }], source: { kind: 'user' } };
  const decision = await mock.preStep({ agent: { session }, messages: [human], turn: 2, step: 1, signal: new AbortController().signal }, { kind: 'enter', messages: [human] });
  assert.ok(decision.messages[1].content[0].text.includes('[近来的体会] 被人惦记着，心里暖暖的。'));
  for (const d of mock.disposers) { try { d(); } catch { /* ignore */ } }
});
