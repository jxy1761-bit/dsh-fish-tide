import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMockCtx, makeSession } from './helpers/mock-ctx.mjs';

const HOME = join(process.cwd(), 'tests', '.tmp', 'tide-home');
process.env.DSH_HOME = HOME;
rmSync(HOME, { recursive: true, force: true });
mkdirSync(HOME, { recursive: true });

const { Tide, moodParams, EFFECTS, clip } = await import('../lib/tide.js');
const { Agreements, parseDeadline, format8 } = await import('../lib/agreements.js');
const { Dates, today8 } = await import('../lib/dates.js');
const { listDays, readDay } = await import('../lib/diary.js');
const judge = await import('../lib/judge.js');
const tidePlugin = await import('../index.js');

const dir = join(HOME, 'unit');
mkdirSync(dir, { recursive: true });
const NOW = Math.floor(Date.UTC(2026, 11, 28, 4, 0, 0) / 1000); // 2026-12-28 12:00 UTC+8

test('心境引擎：作息时段、衰减与互动影响', () => {
  const params = moodParams({ base_joy: 55, base_stress: 15, base_fatigue: 28 }, { bedtime: '23:00', wake: '07:00', chat_minutes: 20 });
  assert.equal(params.bed, 23 * 60);
  assert.equal(params.span, 8 * 60);
  const tide = new Tide(join(dir, 'mood.sqlite3'), params, 'tank', NOW);
  // 正午清醒 1 小时：疲劳 +3，夜间睡眠时段不额外衰减
  const s = tide.state;
  tide.advance(s, NOW + 3600);
  assert.equal(s.drives.fatigue, 31);
  // 深夜 23:30 处于睡眠相位
  const night = Math.floor(Date.UTC(2026, 11, 28, 15, 30, 0) / 1000); // 23:30 UTC+8
  assert.equal(tide.phase(s, night), '睡眠');
  // 睡 8 小时：疲劳按 relief=10 降低；开心向基准回落
  s.drives.fatigue = 50;
  tide.advance(s, night + 8 * 3600);
  assert.ok(s.drives.fatigue < 50);
  // 互动：肯定提升开心、降低压力（在推进后的当前时刻进行）
  const later = s.at + 60;
  tide.advance(s, later);
  s.drives.joy = 50; s.drives.stress = 20;
  tide.interact(later, 'P');
  assert.ok(Math.abs(s.drives.joy - 52) < 1e-3);
  assert.ok(Math.abs(s.drives.stress - 19) < 1e-3);
  // 责备：开心下降压力上升，印记记录
  tide.interact(later + 100, 'R');
  assert.ok(s.drives.stress > 20);
  const view = tide.view(later + 200);
  assert.ok(view.outlook.contacts['用户'].cause.includes('责备'));
  assert.ok(['紧绷', '低落', '有些低落', '愉悦', '轻快', '略有压力', '平稳'].includes(view.outlook.title));
  // 确认失约累计上限 24 点
  tide.adjustBreach(later + 300, 10); tide.adjustBreach(later + 301, 10); tide.adjustBreach(later + 302, 10);
  assert.equal(tide.state.breach_points, 24);
  tide.adjustBreach(later + 303, -10);
  assert.equal(tide.state.breach_points, 14);
  tide.close();
});

test('约定生命周期：到期免罚复核、确认失约、补救与撤销', () => {
  const path = join(dir, 'agree.sqlite3');
  const params = moodParams({}, {});
  const tide = new Tide(path, params, 'tank', NOW);
  const ag = new Agreements(path);
  assert.ok(Number.isNaN(parseDeadline('2026-13-40')));
  const dl = parseDeadline('2026-12-28 18:00');
  assert.equal(format8(dl), '2026-12-28 18:00');
  const id1 = ag.add({ title: '周末一起挑一张照片', deadline: dl, kind: '正式' }, NOW);
  const id2 = ag.add({ title: '早点睡', deadline: 0, kind: '习惯' }, NOW);
  assert.equal(ag.list(NOW).length, 2);
  // 到期无证据 → 免罚待复核（不扣压力）
  let changed = ag.sweep(dl + 60);
  assert.equal(changed.length, 1);
  assert.equal(ag.get(id1).status, '免罚待复核');
  assert.equal(ag.get(id1).points, 0);
  // 确认失约：正式 6 点
  const before = tide.state.drives.stress;
  const r = ag.confirmBreach(id1, tide, dl + 120);
  assert.equal(r.ok, true);
  assert.equal(r.points, 6);
  assert.ok(tide.state.drives.stress > before);
  assert.equal(ag.get(id1).status, '已失约');
  // 补救：扣回压力，状态已补救
  assert.equal(ag.remedy(id1, tide, dl + 200), true);
  assert.equal(ag.get(id1).status, '已补救');
  assert.equal(tide.state.breach_points, 0);
  // 第二条约定的归档：到期后 7 天仍无证据 → 免罚归档
  const id3 = ag.add({ title: '临时帮忙', deadline: dl, kind: '临时' }, NOW);
  ag.sweep(dl + 10);
  assert.equal(ag.get(id3).status, '免罚待复核');
  ag.sweep(dl + 8 * 86400);
  assert.equal(ag.get(id3).status, '已归档');
  // 完成与取消
  assert.equal(ag.complete(id2, NOW + 50), true);
  assert.equal(ag.get(id2).status, '已完成');
  const id4 = ag.add({ title: '改天去书店', deadline: 0, kind: '日常' }, NOW);
  assert.equal(ag.edit(id4, { title: '改天去海边书店', kind: '临时' }, NOW), true);
  assert.equal(ag.cancel(id4, NOW + 60), true);
  assert.equal(ag.get(id4).status, '已取消');
  ag.close(); tide.close();
});

test('纪念日：年度重复与一次性日期', () => {
  const path = join(dir, 'dates.sqlite3');
  const d = new Dates(path);
  const today = today8(NOW);
  assert.equal(today, '2026-12-28');
  const id = d.add('相识纪念日', '2025-12-28', true, '', NOW);
  const list = d.list(NOW);
  assert.equal(list[0].days, 0, '年度日期今天发生');
  assert.equal(list[0].next, '2026-12-28');
  assert.throws(() => d.add('错误日期', '2026-02-30', false, '', NOW));
  d.remove(id);
  assert.equal(d.list(NOW).length, 0);
  d.close();
});

test('日记只读：只认 YYYY-MM-DD.md 普通文件', async () => {
  const folder = join(dir, 'diary');
  mkdirSync(join(folder, 'sub'), { recursive: true });
  writeFileSync(join(folder, '2026-12-27.md'), '\ufeff今天去了海边。', 'utf8');
  writeFileSync(join(folder, '2026-02-30.md'), 'invalid', 'utf8');
  writeFileSync(join(folder, 'notes.md'), 'not a diary', 'utf8');
  writeFileSync(join(folder, 'sub', '2026-12-26.md'), 'nested', 'utf8');
  const listing = await listDays(folder);
  assert.deepEqual(listing.days.map(x => x.date), ['2026-12-27']);
  const r = await readDay(folder, '2026-12-27');
  assert.equal(r.ok, true);
  assert.equal(r.text, '今天去了海边。');
  const bad = await readDay(folder, '2026-12-26');
  assert.equal(bad.ok, false);
  const invalid = await readDay(folder, '2026-02-30');
  assert.equal(invalid.ok, false);
});

test('分析结果解析与期限解析', () => {
  const ok = judge.parseResult('```json\n' + JSON.stringify({ 评价依据: '本人明确赞赏', 意图: '肯定', 把握: '高', 操作: '新增', 编号: 0, 约定: '周末陪你挑照片', 约定性质: '正式', 期限原话: '这周末之前', 依据: '你周末能陪我挑照片吗' }) + '\n```');
  assert.equal(ok.code, 'P');
  assert.equal(ok.confident, true);
  assert.equal(ok.op, '新增');
  assert.equal(ok.agreement, '周末陪你挑照片');
  assert.equal(ok.kind, '正式');
  const low = judge.parseResult(JSON.stringify({ 评价依据: '其他', 意图: '责备我', 把握: '低', 操作: '新增', 编号: 0, 约定: '不该登记', 约定性质: '日常', 依据: '' }));
  assert.equal(low.code, 'U');
  assert.equal(low.op, '无');
  assert.equal(judge.parseResult('不是 JSON'), null);
  assert.equal(judge.parseResult(JSON.stringify({ 意图: '不存在的分类', 把握: '高' })), null);
  const due = judge.parseWhen('明天晚上八点前', NOW);
  assert.equal(format8(due), '2026-12-29 20:00');
  assert.equal(judge.parseWhen('以后再说', NOW), 0);
});

function decodeMaybe(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : v; }

test('DSH 宿主集成：到达、上下文注入、送达后分析、约定、命令与面板 API', async () => {
  const mock = createMockCtx();
  // 模拟 DSH LLM 服务
  mock.ctx.llm = {
    async *stream({ messages }) {
      const sys = messages[0].content[0].text;
      assert.ok(sys.includes('交流事件分类器'));
      yield { type: 'text-delta', index: 0, text: JSON.stringify({ 评价依据: '本人明确赞赏', 意图: '肯定', 把握: '高', 操作: '新增', 编号: 0, 约定: '周末陪你挑照片', 约定性质: '正式', 期限原话: '这周六晚上八点前', 依据: '周末你能陪我挑一张照片吗' }) };
      yield { type: 'finish', kind: 'stop' };
    },
  };
  const cfg = {
    binding: { enabled: true, owner_session: 'tank', persona_id: '', display_name: '蓝色小鱼', inject_context: true },
    analysis: { enabled: true, provider: 'fake', model: 'fake-model', analysis_timeout: 10 },
    schedule: { bedtime: '23:00', wake: '07:00', chat_minutes: 20 },
    tools: { look: true },
    diary: { enabled: true, folder: join(dir, 'diary') },
    calendar: { birthday: '2024-02-29', met: '2025-12-28' },
  };
  await tidePlugin.apply(mock.ctx, cfg);
  assert.ok(mock.tools.get('fish_tide_look'));
  assert.ok(mock.commandsMap.get('tide'));
  assert.ok(mock.commandsMap.get('tide_bind'));

  const session = makeSession('tank', { header: { agentPreset: 'blue' }, requestHeader: () => ({ config: { provider: 'fake', model: 'fake-model' } }) });
  const human = { id: 'u1', role: 'user', content: [{ type: 'text', text: '周末你能陪我挑一张照片吗？' }], source: { kind: 'user' } };

  // pre-step：记录到达并附加 [当前环境] 上下文
  const decision = await mock.preStep({ agent: { session }, messages: [human], turn: 1, step: 1, signal: new AbortController().signal }, { kind: 'enter', messages: [human] });
  assert.equal(decision.kind, 'enter');
  assert.equal(decision.messages.length, 2);
  const note = decision.messages[1].content[0].text;
  assert.ok(note.includes('[当前环境，仅供参考]'));
  assert.ok(note.includes('清醒') || note.includes('睡眠中'));
  assert.ok(note.includes('[管理员登记的日期]') || note.includes('[临近的纪念日]'), '应提示临近日期: ' + note);
  assert.equal(decision.messages[1].source.form, 'snapshot');

  // 完成一轮：分析器登记约定并提升开心
  const before = (await mock.http('GET', '/fish-tide/api/status')).json.data.snapshot.drives.joy;
  await mock.emit('session/event', session, { type: 'turn/start', seq: 1, time: Date.now(), data: { turn: 1 } });
  await mock.emit('session/event', session, { type: 'user/message', seq: 2, time: Date.now(), data: human });
  await mock.emit('session/event', session, { type: 'assistant/message', seq: 3, time: Date.now(), data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '好呀，这周六晚上八点前我陪你挑一张。' }] }, stream: [] } });
  await mock.emit('session/event', session, { type: 'turn/end', seq: 4, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } });
  await new Promise(r => setTimeout(r, 150));

  const st = (await mock.http('GET', '/fish-tide/api/status')).json.data;
  assert.equal(st.configured, true);
  assert.equal(st.agreements.length, 1, '分析应登记一条约定');
  assert.equal(st.agreements[0].title, '周末陪你挑照片');
  assert.equal(st.agreements[0].kind, '正式');
  assert.ok(st.agreements[0].deadline > 0, '应解析出截止时间');
  assert.ok(st.snapshot.drives.joy > before, '肯定应提升开心');

  // 未绑定会话不注入
  const other = makeSession('elsewhere', {});
  const d2 = await mock.preStep({ agent: { session: other }, messages: [human], turn: 1, step: 1, signal: new AbortController().signal }, { kind: 'enter', messages: [human] });
  assert.equal(d2.messages.length, 1);

  // 模型工具只读
  const exec = { agent: { session } };
  const look = await mock.callTool('fish_tide_look', { what: 'agreements' }, exec);
  assert.ok(look.value.includes('周末陪你挑照片'));
  const mood = await mock.callTool('fish_tide_look', { what: 'mood' }, exec);
  assert.ok(mood.value.includes('开心'));
  const diary = await mock.callTool('fish_tide_look', { what: 'diary', date: '2026-12-27' }, exec);
  assert.ok(diary.value.includes('海边'));
  const denied = await mock.callTool('fish_tide_look', { what: 'mood' }, { agent: { session: other } });
  assert.ok(denied.value.includes('不是潮汐绑定'));

  // 命令：状态、暂停/恢复
  const cmd = await mock.runCommand('tide', { agent: { session }, rawInput: '' });
  assert.ok(cmd.text.includes('潮汐 · 蓝色小鱼'));
  const p = await mock.runCommand('tide', { agent: { session }, rawInput: ' pause ' });
  assert.ok(p.text.includes('已暂停'));
  let st2 = (await mock.http('GET', '/fish-tide/api/status')).json.data;
  assert.equal(st2.snapshot.paused, true);
  await mock.runCommand('tide', { agent: { session }, rawInput: 'resume' });
  st2 = (await mock.http('GET', '/fish-tide/api/status')).json.data;
  assert.equal(st2.snapshot.paused, false);

  // 面板 API：设置校验、约定操作、日期、日记
  const bad = await mock.http('POST', '/fish-tide/api/settings', { schedule: { bedtime: '25:99' } });
  assert.equal(bad.status, 400);
  const badCal = await mock.http('POST', '/fish-tide/api/settings', { calendar: { birthday: '2026-02-30' } });
  assert.equal(badCal.status, 400);
  const good = await mock.http('POST', '/fish-tide/api/settings', { display_name: '新名字', analysis: { enabled: false } });
  assert.equal(good.status, 200);
  assert.equal(good.json.data.display_name, '新名字');
  assert.equal(good.json.data.analysis.enabled, false);

  const add = await mock.http('POST', '/fish-tide/api/agreement', { op: 'add', title: '一起去吃面', kind: '临时', deadline: '2026-12-31 12:00' });
  assert.equal(add.status, 200, JSON.stringify(add.json));
  const newId = add.json.data.id;
  const breach = await mock.http('POST', '/fish-tide/api/agreement', { op: 'breach', id: newId });
  assert.equal(breach.status, 200);
  assert.equal(breach.json.data.agreements.find(a => a.id === newId).status, '已失约');
  const remedy = await mock.http('POST', '/fish-tide/api/agreement', { op: 'remedy', id: newId });
  assert.equal(remedy.status, 200);
  assert.equal(remedy.json.data.agreements.find(a => a.id === newId).status, '已补救');
  const addBad = await mock.http('POST', '/fish-tide/api/agreement', { op: 'add', title: '过期时间', deadline: '2020-01-01' });
  assert.equal(addBad.status, 400);

  const dadd = await mock.http('POST', '/fish-tide/api/date', { op: 'add', title: '第一次看海', date: '2025-07-01', yearly: false });
  assert.equal(dadd.status, 200);
  const dId = dadd.json.data.id;
  const drm = await mock.http('POST', '/fish-tide/api/date', { op: 'remove', id: dId });
  assert.equal(drm.status, 200);
  const diaryRes = await mock.http('GET', '/fish-tide/api/diary?date=2026-12-27');
  assert.equal(diaryRes.status, 200);
  assert.ok(diaryRes.json.data.text.includes('海边'));

  // 重绑：/tide_bind 把新会话设为绑定对象
  const bound = await mock.runCommand('tide_bind', { agent: { session: other }, rawInput: ' 新鱼缸 ' });
  assert.equal(bound.kind, 'success');
  const st3 = (await mock.http('GET', '/fish-tide/api/status')).json.data;
  assert.equal(st3.owner_session, 'elsewhere');
  assert.equal(st3.display_name, '新鱼缸');

  for (const d of mock.disposers) { try { d(); } catch { /* ignore */ } }
});
