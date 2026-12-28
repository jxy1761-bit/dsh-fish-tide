import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createMockCtx, makeSession } from './helpers/mock-ctx.mjs';

const HOME = join(process.cwd(), 'tests', '.tmp', 'final-gaps');
rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });
process.env.FISH_WORLD_WATCH_KEY = 'fwr_testkey123';

const tidePlugin = await import('../index.js');
const worldMod = await import('../lib/world.js');
const socialMod = await import('../lib/social.js');
const tideMod = await import('../lib/tide.js');
const { scopeOf } = await import('../lib/db.js');

function shanghaiTime(offsetMs = 0) {
  const d = new Date(Date.now() + offsetMs + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 19) + '+08:00';
}
function hm(min) {
  return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
}
function storePath(home, owner, persona, mode) {
  const bucket = scopeOf(owner, owner, persona + '|' + mode);
  return join(home, 'fish-tide', 'scopes', bucket, 'tide.sqlite3');
}

const sleepUntil = (ms) => new Promise((r) => setTimeout(r, ms));

test('工具事件统计 + 世界工具 post-execute 钩子与 pre-execute 社交门禁', async () => {
  const home = join(HOME, 'case-tools');
  process.env.DSH_HOME = home;
  const mock = createMockCtx();
  let dispose = null;
  try {
    dispose = await tidePlugin.apply(mock.ctx, {
      binding: { enabled: true, mode: '外部世界', owner_session: 'tankT', persona_id: '', display_name: '小鱼', inject_context: false },
      analysis: { enabled: false },
      world: { enabled: true, base_url: 'http://127.0.0.1:1', state_path: 'state', notify_path: 'events', api_key: 'local-test', social_kin: '' },
    });
    const session = makeSession('tankT', { header: { agentPreset: 'blue' } });
    await mock.emit('agent/created', { agent: { session, followup() {} } });

    // 1) session/event: tool/call 与 tool/result 按工具名统计最近结果（已核实/未确认/失败）
    const emitCall = async (seq, callId, name) => {
      await mock.emit('session/event', session, { type: 'tool/call', seq, time: Date.now(), data: { turn: 1, step: 1, callId, name, arguments: '{}' } });
    };
    const emitResult = async (seq, callId, isError, text) => {
      await mock.emit('session/event', session, {
        type: 'tool/result', seq, time: Date.now(),
        data: { turn: 1, step: 1, message: { id: 'r' + seq, role: 'tool', toolCallId: callId, isError, content: [{ type: 'text', text }] } },
      });
    };
    await emitCall(1, 'c1', 'world_say');
    await emitResult(2, 'c1', false, '已说出，小桃现在就能听到。');
    await emitCall(3, 'c2', 'world_do');
    await emitResult(4, 'c2', false, '未重发，结果不明');
    await emitCall(5, 'c3', 'world_now');
    await emitResult(6, 'c3', true, '工具失败');

    let state = (await mock.http('GET', '/fish-tide/api/state')).json.data;
    assert.deepEqual(state.tool_results, { verified: 1, unconfirmed: 1, failed: 1 }, '旧版快照 tool_results 应有真实统计');

    // 2) tools/pre-execute：敏感凭据门禁返回 deny；正常参数放行
    const pre = mock.handlers.get('tools/pre-execute')?.[0];
    assert.equal(typeof pre, 'function', '应注册 tools/pre-execute 监听');
    const allowNext = async () => ({ kind: 'allow' });
    const denied = await pre({ name: 'mcp__fish-world__world_say', arguments: { text: '账号密码: abc12345' }, agent: { session } }, allowNext);
    assert.equal(denied.kind, 'deny');
    assert.ok(denied.reason.includes('私密标识'));
    const allowed = await pre({ name: 'mcp__fish-world__world_say', arguments: { text: '今天天气不错' }, agent: { session } }, allowNext);
    assert.equal(allowed.kind, 'allow');
    const other = await pre({ name: 'other_say', arguments: { text: '账号密码: abc12345' }, agent: { session } }, allowNext);
    assert.equal(other.kind, 'allow', '非世界工具不受门禁影响');
    const outsider = await pre({ name: 'world_say', arguments: { text: '账号密码: abc12345' }, agent: { session: makeSession('elsewhere', {}) } }, allowNext);
    assert.equal(outsider.kind, 'allow', '未绑定会话不门禁');

    // 3) tools/post-execute：成功回执 → drive.observed 轨迹 + balance.decisions + social.record/signal
    const post = mock.handlers.get('tools/post-execute')?.[0];
    assert.equal(typeof post, 'function', '应注册 tools/post-execute 监听');
    const acceptNext = async () => ({ kind: 'accept' });
    const receipt = '好的，你开始吃牛肉面，花了 12 贝，还剩 198 贝。';
    const r1 = await post({ name: 'mcp__fish-world__world_do', arguments: { id: 'eat' }, agent: { session } }, { isError: false, content: [{ type: 'text', text: receipt }] }, acceptNext);
    assert.equal(r1.kind, 'accept');

    state = (await mock.http('GET', '/fish-tide/api/state')).json.data;
    assert.ok(Array.isArray(state.balance.decisions), '应输出 balance.decisions');
    const trace = state.balance.decisions.find(x => x[1] === '本人回执');
    assert.ok(trace, '应记录本人消费回执: ' + JSON.stringify(state.balance.decisions));
    assert.equal(trace[2], '本人 · 吃牛肉面 · 支出12贝');
    assert.equal(typeof trace[0], 'number');
    const beforeDecisions = state.balance.decisions.length;

    // 失败结果不计入
    await post({ name: 'mcp__fish-world__world_do', arguments: { id: 'eat' }, agent: { session } }, { isError: true, content: [{ type: 'text', text: receipt }] }, acceptNext);
    state = (await mock.http('GET', '/fish-tide/api/state')).json.data;
    assert.equal(state.balance.decisions.length, beforeDecisions, '失败结果不应记入轨迹');

    // social.say 成功回执写入 social_log（out）
    await post({ name: 'world_say', arguments: { fish: '小桃#2', text: '你好' }, agent: { session } }, {
      isError: false, content: [{ type: 'text', text: '已说出，小桃现在就能听到。\n—— 现在 12:30' }],
    }, acceptNext);
    const path = storePath(home, 'tankT', 'blue', 'world');
    const panel = socialMod.panel(path, '', Date.now() / 1000);
    assert.ok(panel.people.some(p => p.id === '2' && p.out >= 1), 'world_say 回执应写入社交账本: ' + JSON.stringify(panel));
  } finally {
    try { dispose?.(); } catch { /* ignore */ }
    for (const d of mock.disposers) { try { d(); } catch { /* ignore */ } }
  }
});

test('inner.reflect 触发：主观感受词写入 inner 状态、shared 与上下文注入', async () => {
  const home = join(HOME, 'case-inner');
  process.env.DSH_HOME = home;
  const mock = createMockCtx();
  const systems = [];
  let calls = 0;
  mock.ctx.llm = {
    async *stream({ messages }) {
      calls++;
      const sys = messages[0].content[0].text;
      systems.push(sys);
      let text = '';
      if (sys.includes('交流事件分类器')) {
        text = JSON.stringify({ 评价依据: '本人明确赞赏', 意图: '关心亲近', 把握: '高', 操作: '无', 编号: 0, 约定: '', 约定性质: '日常', 依据: '' });
      } else if (sys.includes('第一人称写一句')) {
        text = '被惦记着，心里暖暖的。';
      } else if (sys.includes('依自己的个性体会当下')) {
        text = '[["失落","有些"],["想念","一点"]]';
      }
      yield { type: 'text-delta', text };
      yield { type: 'finish', kind: 'stop' };
    },
  };
  let dispose = null;
  try {
    dispose = await tidePlugin.apply(mock.ctx, {
      binding: { enabled: true, mode: '纯陪伴', owner_session: 'tankR', persona_id: '', display_name: '小鱼', inject_context: true },
      analysis: { enabled: true, provider: 'fake', model: 'fake', reflect_enabled: true },
    });
    const session = makeSession('tankR', { header: { agentPreset: 'blue' }, requestHeader: () => ({ config: { provider: 'fake', model: 'fake' } }) });
    await mock.emit('agent/created', { agent: { session, followup() {} } });
    await mock.emit('session/event', session, { type: 'turn/start', seq: 1, time: Date.now(), data: { turn: 1 } });
    await mock.emit('session/event', session, { type: 'user/message', seq: 2, time: Date.now(), data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '今天多喝热水，别太累了。' }], source: { kind: 'user' } } });
    await mock.emit('session/event', session, { type: 'assistant/message', seq: 3, time: Date.now(), data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '好，我会照顾好自己的。' }] }, stream: [] } });
    await mock.emit('session/event', session, { type: 'turn/end', seq: 4, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } });
    for (let i = 0; i < 60 && calls < 3; i++) await sleepUntil(50);
    assert.ok(calls >= 3, '应触发 inner.reflect 模型调用，实际 calls=' + calls);
    assert.ok(systems.some(s => s.includes('依自己的个性体会当下')), '应使用 inner.reflect 的约定提示');

    let state = (await mock.http('GET', '/fish-tide/api/state')).json.data;
    assert.ok(state.balance && state.balance.inner, '旧版快照 balance.inner 应绑定主观感受词');
    assert.equal(state.balance.inner.words, '有些失落、一点想念');
    assert.ok(state.shared && state.shared.inner && state.shared.inner.words === '有些失落、一点想念', '旧版快照 shared 应反映 inner 主观感受');

    // 注入 life.review.hint 与 life.context（原版 pre-step 段落）
    const path = storePath(home, 'tankR', 'blue', 'companion');
    const db = new DatabaseSync(path);
    const now = Date.now() / 1000;
    db.prepare('INSERT OR REPLACE INTO life VALUES(?,?,?,?,?,?)').run('v-visit', '串门约定', '周末去串门', now - 60, now + 3600, '待定');
    db.prepare('INSERT OR REPLACE INTO life VALUES(?,?,?,?,?,?)').run('v-promise', '约定', '晚上一起吃饭', now - 30, now + 3600, '待定');
    db.close();

    const human = { id: 'u2', role: 'user', content: [{ type: 'text', text: '你在干嘛' }], source: { kind: 'user' } };
    const decision = await mock.preStep({ agent: { session }, messages: [human], turn: 2, step: 1, signal: new AbortController().signal }, { kind: 'enter', messages: [human] });
    const note = decision.messages[1].content[0].text;
    assert.ok(note.startsWith('\n[当前环境，仅供参考]'), '保留既有开头');
    assert.ok(note.includes('有些失落'), '主观感受词应反映到注入: ' + note);
    assert.ok(note.includes('[自己先前表态的记录'), '应注入 life.review.hint: ' + note);
    assert.ok(note.includes('仅作背景'), '应注入 life.context: ' + note);
  } finally {
    try { dispose?.(); } catch { /* ignore */ }
    for (const d of mock.disposers) { try { d(); } catch { /* ignore */ } }
  }
});

test('世界作息同步：rest_pending 写入、world_do 指示、figure.asleep 确认与去重', async () => {
  const home = join(HOME, 'case-rest');
  process.env.DSH_HOME = home;
  let mode = 'awake';
  const sinceIso = shanghaiTime(-120e3);
  let cursorSeq = 0;
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer fwr_testkey123') { res.statusCode = 401; res.end('{}'); return; }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/viewer') {
      const asleep = mode === 'asleep';
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        time: shanghaiTime(), fish: '小蓝#1', stage: 'live', presence: 'idle',
        last_call: new Date(Date.now() - 3600e3).toISOString(),
        weather: { sky: '晴', temp: 12 }, where: { kind: 'home', text: '家' },
        doing: asleep ? { name: '睡觉', since: sinceIso } : {},
        figure: { asleep, pose: asleep ? 'sleep' : 'stand' },
        body: { text: '精神不错' }, outfit: { name: '卫衣' }, money: 200, guests: [], unread: { talk: 0 },
      }));
      return;
    }
    if (url.pathname === '/inbox') {
      cursorSeq++;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ cursor: 'c' + cursorSeq, items: [] }));
      return;
    }
    if (url.pathname === '/v1/now') { res.setHeader('content-type', 'text/plain'); res.end('小蓝#1 在家'); return; }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const nowSec = Date.now() / 1000;
  const bedMin = (tideMod.minuteOfDay8(nowSec) - 30 + 1440) % 1440;
  const wakeMin = (bedMin + 120) % 1440;
  const mock = createMockCtx();
  const followups = [];
  let dispose = null;
  try {
    dispose = await tidePlugin.apply(mock.ctx, {
      binding: { enabled: true, mode: '外部世界', owner_session: 'tankS', persona_id: '', display_name: '小鱼', inject_context: false },
      analysis: { enabled: false },
      schedule: { bedtime: hm(bedMin), wake: hm(wakeMin) },
      plan: { enabled:true,folder:'plans',world_enabled:true,world_folder:'plans' },
      world: {
        enabled: true, base_url: 'http://127.0.0.1:' + port, state_path: 'viewer', notify_path: 'inbox', now_path: 'v1/now',
        mcp_server: 'fish-world', api_key_env: 'FISH_WORLD_WATCH_KEY', poll_seconds: 60,
        wake_output: true, auto_wake: false, idle_min: 5, gap_min: 5, day_max: 200, rest_sync: true,
      },
    });
    const session = makeSession('tankS', { header: { agentPreset: 'blue' } });
    await mock.emit('agent/created', { agent: { session, followup(msg) { followups.push(msg); } } });

    // 等待世界对象建立
    let st = null;
    for (let i = 0; i < 40; i++) {
      await sleepUntil(150);
      st = (await mock.http('GET', '/fish-tide/api/status')).json.data;
      if (st.world) break;
    }
    assert.ok(st && st.world, '世界应启动并可读取面板');

    // 1) 观测到世界清醒、潮汐处于睡眠 → 标记 pending 并注入 world_do sleep 指示
    const r1 = await mock.http('POST', '/fish-tide/api/manage', { op: '世界刷新' });
    assert.equal(r1.json.ok, true, JSON.stringify(r1.json));
    let state = (await mock.http('GET', '/fish-tide/api/state')).json.data;
    assert.ok(state.bridge && state.bridge.pending, '旧版快照应包含 rest_pending: ' + JSON.stringify(state.bridge));
    assert.equal(state.bridge.pending.action, 'sleep');
    assert.ok(followups.length >= 1, '应投递作息同步指示');
    assert.equal(followups.length, 1, '只应投递一次');
    const promptText = followups[0].content[0].text;
    assert.ok(promptText.includes('world_do') && promptText.includes('"id":"sleep"'), '指示应让模型调用 world_do sleep: ' + promptText);
    assert.ok(state.world_rest && state.world_rest.status.includes('待确认'), '世界状态应标记待确认: ' + JSON.stringify(state.world_rest));

    const path = storePath(home, 'tankS', 'blue', 'world');
    const marks1 = worldMod.restMarks(path);
    assert.ok(marks1.sleep && marks1.sleep.marker, 'world_rest 应记录 sleep 占位');
    assert.equal(worldMod.syncRestMark(path, 'sleep', marks1.sleep.marker, Date.now() / 1000), false, '同 marker 不重复提交');
    assert.equal(worldMod.syncRestMark(path, 'wake', 'never-observed-marker', Date.now() / 1000), false, 'wake 需先有 observed 记录');

    // 2) 世界仍未入睡：保持 pending 且不重复提交
    const r2 = await mock.http('POST', '/fish-tide/api/manage', { op: '世界刷新' });
    assert.equal(r2.json.ok, true);
    assert.equal(followups.length, 1, '未确认期间不重复提交');
    state = (await mock.http('GET', '/fish-tide/api/state')).json.data;
    assert.equal(state.bridge.pending.action, 'sleep');

    // 3) 现场 figure.asleep 变为 true → 确认写回 rest_confirmed 并清空 pending
    mode = 'asleep';
    const r3 = await mock.http('POST', '/fish-tide/api/manage', { op: '世界刷新' });
    assert.equal(r3.json.ok, true);
    state = (await mock.http('GET', '/fish-tide/api/state')).json.data;
    assert.equal(state.bridge.pending, null, '确认后应清空 rest_pending');
    assert.ok(state.bridge.confirmed && state.bridge.confirmed.action === 'sleep', '应写回 rest_confirmed');
    assert.equal(typeof state.bridge.confirmed.verified, 'number');
    assert.equal(followups.length, 1, '确认过程不追加指示');
    const marks2 = worldMod.restMarks(path);
    assert.ok(marks2.observed && marks2.observed.marker === sinceIso, '确认同步入睡后应记录 observed marker');

    // 4) 世界模式旧版快照 intentions 使用原版完整时间线（含已结算条目）
    const added = await mock.callTool('tide_plan', { action: 'add', goal: '傍晚看海', purpose: '放松', until: 0 }, { agent: { session } });
    const planId = /计划 ([a-f0-9]+) 已记下/.exec(added.value)?.[1];
    assert.ok(planId, '应能记录计划: ' + added.value);
    await mock.callTool('tide_plan', { action: 'settle', id: planId, state: 'done' }, { agent: { session } });
    state = (await mock.http('GET', '/fish-tide/api/state')).json.data;
    assert.equal(state.intentions.available, true);
    assert.ok(state.intentions.plans.some(p => p.label === '标记完成'), '世界模式应输出原版完整时间线: ' + JSON.stringify(state.intentions));
  } finally {
    try { dispose?.(); } catch { /* ignore */ }
    for (const d of mock.disposers) { try { d(); } catch { /* ignore */ } }
    try { server.close(); } catch { /* ignore */ }
  }
});
