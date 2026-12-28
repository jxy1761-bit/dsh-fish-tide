import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Agreements} from '../lib/agreements.js';
import {fields, needed, observeReceipt, reconcile, roster, verifyBridge} from '../lib/verification.js';
import {openDb} from '../lib/db.js';
import {parseWhen} from '../lib/judge.js';
import {Library,inspectPanel} from '../../dsh-fish-recall/lib/library.js';
import {makeClock} from '../../dsh-fish-recall/lib/ledger.js';
import {apply as tide} from '../index.js';
import {apply as recall} from '../../dsh-fish-recall/index.js';
import {createMockCtx} from '../tests/helpers/mock-ctx.mjs';

function setup(t) {
  const home=mkdtempSync(join(tmpdir(),'fish-proof-'));
  const a=new Agreements(join(home,'tide.sqlite3'));
  t.after(()=>a.close());
  return {home,a,st:{tide:{db:a.db}},now:Date.now()/1000};
}

test('registered native tools expose an object schema to real model providers',async t=>{
  const {home}=setup(t);
  process.env.DSH_HOME=home;
  const m=createMockCtx();
  const binding={enabled:true,owner_session:'demo'};
  t.after(await tide(m.ctx,{binding,tools:{look:true},plan:{enabled:true,folder:'plans'},diary:{enabled:true,folder:'days',write_enabled:true}}));
  t.after(await recall(m.ctx,{binding,tools:{lookup:true,archive:true,notes:true}}));
  for(const [name,key] of Object.entries({fish_recall_search:'query',fish_recall_archive:'memory_ids',fish_recall_note:'memory',fish_tide_look:'what',tide_plan:'action',tide_diary_note:'text'})){
    const p=m.tools.get(name).parameters;
    assert.equal(p.type,'object');
    assert(p.required.includes(key) && p.properties[key]);
  }
});

test('only full rosters establish a baseline, and new identities cannot settle two promises',t=>{
  const {a,st,now}=setup(t);
  const goal={title:'添加好友',verification:'新增好友',deadline:now+500};
  const first=a.add(goal,now), other=a.add(goal,now);
  assert.equal(roster('好友（2/20）：\n· Blue#12 —— 好友'),null);
  assert.equal(roster('好友（2/20）：\n· Blue#12 —— 好友\n· Blue#12 —— 好友'),null);
  assert(needed(st,now));
  reconcile(st,now,'13',roster('好友（1/20）：\n· Blue#12 —— 好友'));
  assert(!needed(st,now+59));
  assert(needed(st,now+61));
  reconcile(st,now+62,'13',['12','13']);
  assert.equal(a.get(first).status,'待定');
  reconcile(st,now+63,'13',['12','13','14']);
  reconcile(st,now+64,'13',['12','13','14']);
  assert.equal(a.get(first).status,'已完成');
  assert.equal(a.get(other).status,'待定');
  a.edit(other,{title:'再加一个好友'},now+65);
  assert.equal(a.get(other).baseline,'');
});

test('bridge tool replies require a matching independent delivery for the same thread',t=>{
  const {home,a,st,now}=setup(t);
  const cfg={binding:{mode:'纯陪伴'},pairing:{enabled:true,receipts:true,peer_node:'two',peer_session:'shared',peer_send_tools:'send',companion_peer_database:'bridge.db'}};
  const input={title:'请转达',verification:'原文转达',target:'看星星'};
  const id=a.add({...input,...fields(input,null,cfg)},now-10);
  assert.throws(()=>fields({...input,title:'请转账'},null,cfg));
  const db=openDb(join(home,'bridge.db'));
  t.after(()=>db.close());
  db.exec("CREATE TABLE messages(id INTEGER,thread_id TEXT,kind TEXT,direction TEXT,status TEXT,text TEXT,created_at REAL)");
  db.prepare("INSERT INTO messages VALUES(8,'shared','chat','out','queued','看星星',?)").run(now-1);
  const exec={callId:'one',name:'send',arguments:{text:input.target}};
  const result={value:{thread_id:'shared',id:8,recipient:'two',status:'delivered'}};
  const check=()=>verifyBridge(st,cfg,home,exec,result,now);
  assert.equal(check(),false);
  db.exec("UPDATE messages SET status='sent'");
  result.value.thread_id='different';
  assert.equal(check(),false);
  result.value.thread_id='shared';
  assert.equal(check(),true);
  assert.equal(a.get(id).status,'已完成');
  a.add({...input,...fields(input,null,cfg)},now-10);
  assert.equal(check(),false);
});

test('a diary receipt only covers the local day of the verified append',t=>{
  const {a,now}=setup(t);
  a.add({title:'写日记',verification:'写日记'},now-5);
  const receipt={kind:'写日记',id:'one',stamp:now,day:'2001-01-01'};
  assert.equal(observeReceipt(a.db,receipt),false);
  receipt.day=new Date((now+28800)*1000).toISOString().slice(0,10);
  assert.equal(observeReceipt(a.db,receipt),true);
});

test('receipt edges bind the current source, expire, and disappear when archived',async t=>{
  const {home,now}=setup(t);
  const path=join(home,'book.sqlite3'),clock=makeClock('Asia/Shanghai');
  const lib=new Library(path,'demo',{memory:{cooldown:0}},clock);
  t.after(()=>lib.stop());
  lib.saveTurn('a',now-600,'今天想买好吃的红豆面包。','明天打算去买果汁。',now-598);
  const r={id:'one',item:'红豆面包',kind:'购入',amount:10,stamp:now-500};
  const result=await lib.search('红豆面包','b',{explicit:true,receipts:[r,r,{...r,id:'wrong',scope:'other'},{...r,id:'future',stamp:now+100}]});
  assert.equal(result.text.split('购入 · 红豆面包').length,2);
  const [row]=inspectPanel(path,'红豆面包',0,clock).rows;
  assert.equal(row.links,1);
  assert.equal(lib.snapshot().evidence.receipts,1);
  assert.equal(inspectPanel(path,'红豆面包',0,clock,now+8*86400).rows[0].links,0);
  assert(lib.archive([row.id],now,0).ok);
  assert.equal(lib.snapshot().evidence.edges,0);
});

test('next week does not resolve to this week',()=>{
  const mon=Date.parse('2025-08-04T08:00:00+08:00')/1000;
  assert.equal(parseWhen('下周三晚上八点',mon),mon+9*86400+43200);
  assert.equal(parseWhen('下周末晚上八点',mon),mon+12*86400+43200);
});
