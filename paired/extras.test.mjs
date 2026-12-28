import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createMockCtx, makeSession } from '../tests/helpers/mock-ctx.mjs';

const HOME = join(process.cwd(), 'tests', '.tmp', 'extras-home');
process.env.DSH_HOME = HOME;
rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });

const tidePlugin = await import('../index.js');
const recallPlugin = await import('../../dsh-fish-recall/index.js');
const ledger = await import('../../dsh-fish-recall/lib/ledger.js');
const { scopeOf } = await import('../lib/db.js');
const { today8 } = await import('../lib/dates.js');
const { Library } = await import('../../dsh-fish-recall/lib/library.js');

function shanghaiDate(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86400000 + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

test('计划架、写日记工具、原版潮汐面板托管、manage 操作与旧版快照', async () => {
  process.env.DSH_HOME = join(HOME, 'case-a');
  const diaryDir = join(HOME, 'case-a', 'diary');
  mkdirSync(diaryDir, { recursive: true });
  writeFileSync(join(diaryDir, '2026-12-27.md'), '昨天去了海边。', 'utf8');
  const mock = createMockCtx();
  const cfg = {
    binding: { enabled: true, mode: '纯陪伴', owner_session: 'tank4', persona_id: '', display_name: '小鱼缸' },
    analysis: { enabled: false },
    diary: { enabled: true, folder: diaryDir, write_enabled: true },
    calendar: { birthday: '2024-02-29', met: '2025-12-28' },
    plan: { enabled: true, folder: 'plans' },
  };
  await tidePlugin.apply(mock.ctx, cfg);
  const session = makeSession('tank4', { header: { agentPreset: 'blue' } });
  await mock.emit('agent/created', { agent: { session, followup() {} } });
  const human = { id: 'u1', role: 'user', content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } };
  await mock.preStep({ agent: { session }, messages: [human], turn: 1, step: 1, signal: new AbortController().signal }, { kind: 'enter', messages: [human] });

  // 计划工具
  assert.ok(mock.tools.get('tide_plan'));
  assert.ok(mock.tools.get('tide_diary_note'));
  const exec = { agent: { session } };
  const added = await mock.callTool('tide_plan', { action: 'add', goal: '学做番茄炒蛋', purpose: '想自己做晚饭', until: 0 }, exec);
  assert.ok(added.value.includes('已记下：学做番茄炒蛋'));
  const list1 = await mock.callTool('tide_plan', { action: 'list' }, exec);
  assert.ok(list1.value.includes('学做番茄炒蛋'));
  const planId = /计划 ([a-f0-9]+) 已记下/.exec(added.value)?.[1];
  assert.ok(planId);
  // 旧版快照（原版面板的 state）：意图/计划、阶段、心境、纪念日
  let st = await mock.http('GET', '/fish-tide/api/state');
  assert.equal(st.status, 200);
  assert.equal(st.json.status, 'ok');
  assert.equal(st.json.data.mode, '纯陪伴');
  assert.equal(st.json.data.portrait.role, 'blue');
  assert.equal(typeof st.json.data.drives.joy, 'number');
  assert.ok(st.json.data.outlook.contacts['用户']);
  assert.equal(st.json.data.intentions.available, true);
  assert.equal(st.json.data.intentions.plans[0].goal, '学做番茄炒蛋');
  assert.ok(st.json.data.life.dates.some(d => d.day === '12-28' && d.name === '相识纪念日'));

  // 写日记工具：追加并回读核验
  const today = today8(Date.now() / 1000);
  const w = await mock.callTool('tide_diary_note', { text: '今天学会做番茄炒蛋了。' }, exec);
  assert.equal(w.value, '已追加并回读核验 ' + today + '.md。');
  assert.ok(readFileSync(join(diaryDir, today + '.md'), 'utf8').includes('今天学会做番茄炒蛋了。'));
  // /day 读取
  const day = await mock.http('GET', '/fish-tide/api/day?date=' + today);
  assert.equal(day.status, 200);
  assert.equal(day.json.date, today);
  assert.ok(day.json.text.includes('番茄炒蛋'));
  assert.ok(day.json.dates.includes('2026-12-27'));
  // 计划结算
  const settled = await mock.callTool('tide_plan', { action: 'settle', id: planId, state: 'done' }, exec);
  assert.ok(settled.value.includes('已更新'));
  st = await mock.http('GET', '/fish-tide/api/state');
  assert.equal(st.json.data.intentions.plans.length, 0);

  // 原版面板 manage：约定新增 / 修改 / 完成 / 添加日期 / 移除日期 / 预算 / layout
  const add = await mock.http('POST', '/fish-tide/api/manage', { op: '约定', text: '周末一起挑一张照片', deadline: '2099-01-02T18:00' });
  assert.equal(add.json.ok, true, JSON.stringify(add.json));
  let api = (await mock.http('GET', '/fish-tide/api/status')).json.data;
  const agId = api.agreements[0].id;
  assert.equal(api.agreements[0].title, '周末一起挑一张照片');
  assert.equal(api.agreements[0].deadline_text, '2099-01-02 18:00');
  const edit = await mock.http('POST', '/fish-tide/api/manage', { op: '修改', id: agId, text: '周末一起挑两张照片' });
  assert.equal(edit.json.ok, true);
  const done = await mock.http('POST', '/fish-tide/api/manage', { op: '完成', id: agId });
  assert.equal(done.json.ok, true);
  api = (await mock.http('GET', '/fish-tide/api/status')).json.data;
  assert.equal(api.agreements[0].status, '已完成');
  const dadd = await mock.http('POST', '/fish-tide/api/manage', { op: '添加日期', text: '第一次看海', day: '07-01' });
  assert.equal(dadd.json.ok, true);
  st = await mock.http('GET', '/fish-tide/api/state');
  assert.ok(st.json.data.life.dates.some(d => d.day === '07-01' && d.name === '第一次看海'));
  const drm = await mock.http('POST', '/fish-tide/api/manage', { op: '移除日期', text: '第一次看海', day: '07-01' });
  assert.equal(drm.json.ok, true);
  const rejected = await mock.http('POST', '/fish-tide/api/manage', { op: '预算', floor: 500, daily_wage: 40 });
  assert.equal(rejected.json.ok, false);
  const worldCtx = createMockCtx();
  const stop = await tidePlugin.apply(worldCtx.ctx, {
    binding: { enabled: true, owner_session: 'budget', mode: '外部世界' },
    world: { enabled: true, base_url: 'http://127.0.0.1:1', state_path: 'state', notify_path: 'events', api_key: 'local-test' },
  });
  const budget = await worldCtx.http('POST', '/fish-tide/api/manage', { op: '预算', floor: 500, daily_wage: 40 });
  stop(); assert.equal(budget.json.ok, true);
  const layout = await mock.http('POST', '/fish-tide/api/manage', { op: 'layout', pins: ['p1', 'p2'] });
  assert.equal(layout.json.ok, true);
  st = await mock.http('GET', '/fish-tide/api/state');
  assert.deepEqual(st.json.data.bridge.pinned, ['p1', 'p2']);

  // 原版面板静态托管
  const html = await mock.http('GET', '/fish-tide/panel/');
  assert.equal(html.status, 200);
  assert.ok(html.text.includes('dsh-bridge.js'));
  assert.ok(html.text.includes('tide.js'));
  const br = await mock.http('GET', '/fish-tide/panel/dsh-bridge.js');
  assert.equal(br.status, 200);
  assert.ok(br.text.includes("endpoint === 'state'"));
  const js = await mock.http('GET', '/fish-tide/panel/tide.js');
  assert.equal(js.status, 200);
  for (const dom of mock.disposers) { try { dom(); } catch { /* ignore */ } }
});

test('只读社区 /tide_read：目录与首帖、白名单与记录', async () => {
  process.env.DSH_HOME = join(HOME, 'case-b');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/threads') { res.end(JSON.stringify([{ id: 't1', title: '潮汐帖子', summary: '一个摘要' }])); return; }
    if (url.pathname === '/threads/t1') { res.end(JSON.stringify({ posts: ['一楼：你好', '二楼：海风真大'] })); return; }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const mock = createMockCtx();
    const cfg = {
      binding: { enabled: true, mode: '纯陪伴', owner_session: 'tank6', persona_id: '' },
      community: { enabled: true, base_url: 'http://127.0.0.1:' + server.address().port, api_key_env: '', boards: ['海岸'] },
    };
    await tidePlugin.apply(mock.ctx, cfg);
    const s = makeSession('tank6', { header: {} });
    const human = { id: 'u1', role: 'user', content: [{ type: 'text', text: '看看社区' }], source: { kind: 'user' } };
    await mock.preStep({ agent: { session: s }, messages: [human], turn: 1, step: 1, signal: new AbortController().signal }, { kind: 'enter', messages: [human] });
    const r1 = await mock.runCommand('tide_read', { agent: { session: s }, rawInput: '海岸' });
    assert.equal(r1.kind, 'success');
    assert.ok(r1.text.includes('1. 潮汐帖子 一个摘要'));
    const r2 = await mock.runCommand('tide_read', { agent: { session: s }, rawInput: '海岸 1' });
    assert.ok(r2.text.includes('一楼：你好'));
    const r3 = await mock.runCommand('tide_read', { agent: { session: s }, rawInput: '不在白名单' });
    assert.equal(r3.kind, 'error');
    const st = (await mock.http('GET', '/fish-tide/api/state')).json.data;
    assert.equal(st.visits.length, 2);
    assert.equal(st.visits[0].bar, '海岸');
    for (const dom of mock.disposers) { try { dom(); } catch { /* ignore */ } }
  } finally { server.close(); }
});

test('跨实例配对桥：面板/日记/共同留言/远程修改（令牌与模式校验）', async () => {
  process.env.DSH_HOME = join(HOME, 'case-c');
  const diaryDir = join(HOME, 'case-c', 'diary');
  mkdirSync(diaryDir, { recursive: true });
  writeFileSync(join(diaryDir, '2026-12-27.md'), '配对端可读的日记。', 'utf8');
  const mock = createMockCtx();
  const cfg = {
    binding: { enabled: true, mode: '纯陪伴', owner_session: 'tank7', persona_id: '', display_name: '配对端' },
    diary: { enabled: true, folder: diaryDir },
    pairing: { enabled: true, node_id: 'node-b', peer_node: 'node-a', peer_url: '', token: 'tok-secret', token_env: '', panel_share:true, allow_manage: true, shared_notes: true, peer_diary: true, timeout: 1 },
  };
  await tidePlugin.apply(mock.ctx, cfg);
  const auth = { authorization: 'Bearer tok-secret' };
  const s = makeSession('tank7', { header: {} });
  const human = { id: 'u1', role: 'user', content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } };
  await mock.preStep({ agent: { session: s }, messages: [human], turn: 1, step: 1, signal: new AbortController().signal }, { kind: 'enter', messages: [human] });

  // 无令牌 / 模式不一致
  const noAuth = await mock.http('GET', '/fish-tide/api/bridge/panel?mode=纯陪伴');
  assert.equal(noAuth.status, 403);
  const wrongMode = await mock.http('GET', '/fish-tide/api/bridge/panel?mode=外部世界', undefined, auth);
  assert.equal(wrongMode.status, 409);

  // 面板快照
  const panel = await mock.http('GET', '/fish-tide/api/bridge/panel?mode=纯陪伴', undefined, auth);
  assert.equal(panel.status, 200);
  assert.equal(panel.json.status, 'ok');
  assert.equal(panel.json.data.mode, '纯陪伴');
  assert.equal(panel.json.data.node_id, 'node-b');
  assert.equal(panel.json.data.view.display_name, '配对端');
  assert.equal(panel.json.data.view.world_enabled, false);
  assert.ok(panel.json.data.ticket);

  // 互访日记
  const diary = await mock.http('GET', '/fish-tide/api/bridge/diary?mode=纯陪伴&day=2026-12-27', undefined, auth);
  assert.equal(diary.status, 200);
  assert.ok(diary.json.data.text.includes('配对端可读的日记'));
  assert.equal(diary.json.data.name, '配对端');

  // 共同留言
  const note = await mock.http('POST', '/fish-tide/api/bridge/notes', { mode: '纯陪伴', from: 'node-a', text: '今天的海很好看' }, auth);
  assert.equal(note.status, 200);
  assert.equal(note.json.data.notes.at(-1).text, '今天的海很好看');
  const notes = await mock.http('GET', '/fish-tide/api/bridge/notes?mode=纯陪伴', undefined, auth);
  assert.equal(notes.json.data.notes.length, 1);
  const together = await mock.http('GET', '/fish-tide/api/together');
  assert.equal(together.status, 200, JSON.stringify(together.json));
  assert.ok(together.json.notes.some(n => n.text === '今天的海很好看'));
  assert.equal(together.json.mode, '纯陪伴');

  // 远程修改：经由桥写入本端约定
  const ctl = await mock.http('POST', '/fish-tide/api/bridge/control', { mode: '纯陪伴', op: '约定', text: '远端帮忙记的约定', deadline: '2099-01-03 09:00', ticket:panel.json.data.ticket,request_id: 'r1' }, auth);
  assert.equal(ctl.status, 200);
  assert.equal(ctl.json.ok, true, JSON.stringify(ctl.json));
  const api = (await mock.http('GET', '/fish-tide/api/status')).json.data;
  assert.ok(api.agreements.some(a => a.title === '远端帮忙记的约定'));

  // 配对端离线：/paired 返回 online:false
  const paired = await mock.http('GET', '/fish-tide/api/paired');
  assert.equal(paired.status, 200);
  assert.equal(paired.json.online, false);
  for (const dom of mock.disposers) { try { dom(); } catch { /* ignore */ } }
});

test('潮汐分析把“被纠正原话/更正依据”写入潮笺更正表', async () => {
  process.env.DSH_HOME = join(HOME, 'case-d');
  const mock = createMockCtx();
  mock.ctx.llm = {
    async *stream() {
      yield { type: 'text-delta', text: JSON.stringify({ 评价依据: '其他', 意图: '维护澄清', 把握: '高', 操作: '无', 编号: 0, 约定: '', 约定性质: '日常', 依据: '', 被纠正原话: '那本相册是蓝色的', 更正依据: '不对，那本相册不是蓝色的，是绿色的' }) };
      yield { type: 'finish', kind: 'stop' };
    },
  };
  const owner = 'tank8';
  await recallPlugin.apply(mock.ctx, { binding: { enabled: true, owner_session: owner, persona_id: '' }, memory: { save_turns: false, inject: false, details: false } });
  assert.ok(mock.services.fishRecall, '应提供 fishRecall 服务');
  // 预置潮笺库：一条包含助手原话的记录
  const bucket = scopeOf(owner, owner, 'blue');
  const bookPath = join(process.env.DSH_HOME, 'fish-recall', 'scopes', bucket, 'book.sqlite3');
  const lib = new Library(bookPath, bucket, { memory: { metrics_days: 30 } }, ledger.makeClock('Asia/Shanghai'));
  const now = Date.now() / 1000;
  lib.saveTurn('m0', now - 600, '你送我的相册是蓝色的吗？', '对，那本相册是蓝色的。');
  lib.stop();

  await tidePlugin.apply(mock.ctx, {
    binding: { enabled: true, mode: '纯陪伴', owner_session: owner, persona_id: '', display_name: '小鱼', inject_context: false },
    analysis: { enabled: true, provider: 'fake', model: 'fake', recall_enabled: true },
  });
  const session = makeSession(owner, { header: { agentPreset: 'blue' }, requestHeader: () => ({ config: { provider: 'fake', model: 'fake' } }) });
  await mock.emit('session/event', session, { type: 'turn/start', seq: 1, time: Date.now(), data: { turn: 1 } });
  await mock.emit('session/event', session, { type: 'user/message', seq: 2, time: Date.now(), data: { id: 'u9', role: 'user', content: [{ type: 'text', text: '不对，那本相册不是蓝色的，是绿色的' }], source: { kind: 'user' } } });
  await mock.emit('session/event', session, { type: 'turn/end', seq: 3, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } });
  // assistant 回复用于触发分析
  const session2 = session;
  await mock.emit('session/event', session, { type: 'turn/start', seq: 4, time: Date.now(), data: { turn: 2 } });
  await mock.emit('session/event', session2, { type: 'user/message', seq: 5, time: Date.now(), data: { id: 'u10', role: 'user', content: [{ type: 'text', text: '不对，那本相册不是蓝色的，是绿色的' }], source: { kind: 'user' } } });
  await mock.emit('session/event', session2, { type: 'assistant/message', seq: 6, time: Date.now(), data: { turn: 2, step: 1, message: { id: 'a10', role: 'assistant', content: [{ type: 'text', text: '嗯，是绿色的，我记错了。' }] }, stream: [] } });
  await mock.emit('session/event', session2, { type: 'turn/end', seq: 7, time: Date.now(), data: { turn: 2, reason: { kind: 'completed' } } });
  await new Promise(r => setTimeout(r, 300));
  const db = new DatabaseSync(bookPath);
  const rev = db.prepare('SELECT * FROM revisions').all();
  db.close();
  assert.equal(rev.length, 1, '应写入一条更正记录');
  assert.equal(rev[0].disputed, '那本相册是蓝色的');
  assert.equal(rev[0].challenge, '不对，那本相册不是蓝色的，是绿色的');
  for (const dom of mock.disposers) { try { dom(); } catch { /* ignore */ } }
});
