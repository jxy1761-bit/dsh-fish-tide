import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {createMockCtx,makeSession} from '../tests/helpers/mock-ctx.mjs'
import {apply as tide} from '../index.js'
import {apply as recall} from '../../dsh-fish-recall/index.js'
import {World,recordReceipt,parseReceipt} from '../lib/world.js'
import {scopeOf} from '../lib/db.js'
const binding={enabled:true,owner_session:'tank',persona_id:'blue'}
const world={enabled:true,base_url:'https://example.invalid',api_key:'test',state_path:'state',notify_path:'events',wake_output:true,auto_wake:true}
const analysis={enabled:true,provider:'local',model:'fake',recall_enabled:true}
const tools={notes:true,lookup:true,archive:true}
const human=(text,id='u')=>({id,role:'user',source:{kind:'user'},content:[{type:'text',text}]})
const root=mkdtempSync(join(tmpdir(),'fish-review-'))
async function setup(t,a,b){
 process.env.DSH_HOME=mkdtempSync(join(root,'case-'))
 const m=createMockCtx(), session=makeSession('tank',{header:{agentPreset:'blue'}})
 const agent={session}, post=async(path,data)=>(await m.http('POST','/fish-'+path,data)).json
 const get=async path=>(await m.http('GET','/fish-'+path)).json.data
 const tool=async(name,args)=> (await m.callTool('fish_recall_'+name,args,{agent})).value
 const emit=(type,data={})=>m.emit('session/event',session,{type,data,time:Date.now(),seq:1})
 const turn=async(text='天气怎么样',id='u',reply='今天晴天。')=>{
 await emit('turn/start',{turn:1});await emit('user/message',human(text,id));await emit('assistant/message',{message:{role:'assistant',content:reply}});await emit('turn/end',{reason:{kind:'completed'}})
 }
 let count=0
 m.ctx.llm={async *stream(){count++;yield {type:'text-delta',text:JSON.stringify({意图:'普通交谈',把握:'高',操作:'完成',编号:1,依据:'完全不存在的确认原话'})}}}
 if(a)t.after(await tide(m.ctx,{binding:{...binding},...a}))
 if(b)t.after(await recall(m.ctx,{binding:{...binding},...b}))
 return {m,agent,session,post,get,turn,emit,tool,count:()=>count}
}
test('receipt crosses the actual two adapters only for the same chat',async t=>{
 const {get,tool,m}=await setup(t,{binding:{...binding,mode:'外部世界'},world,analysis},{tools,tide:{enabled:true}})
 await get('tide/api/status')
 const s=scopeOf('tank','tank','blue|world')
 recordReceipt(join(process.env.DSH_HOME,'fish-tide','scopes',s,'tide.sqlite3'),s,Date.now()/1000-2,parseReceipt('你买了 2 份面包，花了 12 贝，还剩 224 贝。'))
 assert.equal(m.services.fishTide.receipts(s).length,1)
 assert.deepEqual(m.services.fishTide.receipts(scopeOf('other','other','blue')),[])
 assert.match(await tool('search',{query:'买了几份面包'}),/购入.*面包/)
})
test('settings enable tools without restart',async t=>{
 const {post,m}=await setup(t,{},{})
 await post('tide/api/settings',{tools:{look:true}})
 await post('recall/api/settings',{tools})
 assert.deepEqual(['fish_tide_look','fish_recall_search','fish_recall_note','fish_recall_archive'].filter(n=>!m.tools.has(n)),[])
})
test('disabled Tide lookup cannot still read the journal',async t=>{
 const {post,m,agent}=await setup(t,{tools:{look:true}})
 await post('tide/api/settings',{tools:{look:false}})
 if(m.tools.has('fish_tide_look'))assert.doesNotMatch((await m.callTool('fish_tide_look',{what:'mood'},{agent})).value,/开心/)
})
test('pause stops analysis calls',async t=>{
 const {post,turn,count}=await setup(t,{analysis})
 await post('tide/api/pause',{paused:true});await turn();await wait(100)
 assert.equal(count(),0)
})
test('a model cannot finish a promise on fabricated confirmation',async t=>{
 const {post,get,turn,count}=await setup(t,{analysis})
 await post('tide/api/agreement',{op:'add',title:'挑选相册'})
 await turn();await wait(100); assert.ok(count()>0)
 assert.equal((await get('tide/api/status')).agreements[0].status,'待定')
})
test('old panel and native settings agree on a completed promise',async t=>{
 const {post,get}=await setup(t,{})
 await post('tide/api/manage',{op:'约定',text:'一起挑选相册'})
 const saved=(await get('tide/api/status')).agreements[0]
 assert.equal((await post('tide/api/agreement',{op:'complete',id:saved.id})).status,'ok')
 const item=(await get('tide/api/state')).life.items.find(x=>x.text==='一起挑选相册'||x.body==='一起挑选相册')
 assert.ok(item);assert.match(item.status,/完成/)
})
test('native promise appears on old panel',async t=>{
 const {post,get}=await setup(t,{})
 await post('tide/api/agreement',{op:'add',title:'一起去散步'})
 assert.match(JSON.stringify((await get('tide/api/state')).life.items),/一起去散步/)
})
test('companion mode ignores matching world MCP traffic',async t=>{
 const {m,agent,emit,get}=await setup(t,{})
 await emit('tool/call',{name:'world_now',callId:'42'})
 await emit('tool/result',{message:{toolCallId:'42',content:[{type:'text',text:'完成'}]}})
 const result=await m.emit('tools/pre-execute',{name:'world_say',arguments:{text:'账号密码: example00'},agent},async()=>({kind:'allow'}))
 assert.equal(result.kind,'allow')
 assert.deepEqual((await get('tide/api/state')).tool_results,{})
})
test('stopped world cannot deliver a wake after an awaited read',async t=>{
 const base=mkdtempSync(join(root,'world-'));let sent=0
 const w=new World({scopeDir:base,cfg:world,scope:'local',wake:async()=>{sent++;return true},log(){}})
 await w.start();assert.ok(w.active)
 let resolve;w.composeText=()=>new Promise(r=>{resolve=r})
 const pending=w.schedule(Date.now()/1000,true);w.stop();resolve('test')
 await pending;assert.equal(sent,0)
})
test('disabling embeddings cancels queued uploads',async t=>{
 let sent=0
 t.mock.method(globalThis,'fetch',async()=>{sent++;return Response.json({data:[{embedding:[0,1]}]})})
 const {tool,post}=await setup(t,null,{tools,embedding:{enabled:true,base_url:'https://example.invalid',model:'audit'}})
 assert.match(await tool('note',{memory:'蓝色的自行车停在栈桥边。'}),/手记 #/)
 await post('recall/api/settings',{embedding:{enabled:false}})
 await wait(580);assert.equal(sent,0)
})
test('a search from an earlier turn cannot authorize archival',async t=>{
 const {tool,emit,session,get}=await setup(t,null,{tools})
 await emit('turn/start',{turn:1});await emit('user/message',human('查一下蓝色自行车'))
 await tool('note',{memory:'蓝色的自行车停在栈桥边。'})
 const id=Number(/#(\d+)/.exec(await tool('search',{query:'蓝色自行车 栈桥'}))?.[1]);assert.ok(id)
 await emit('turn/end',{reason:{kind:'completed'}})
 session._messages=[human('请归档另一件事','later')]
 await emit('turn/start',{turn:2});await emit('user/message',session._messages[0])
 await tool('archive',{memory_ids:[id]})
 assert.equal((await get('recall/api/status')).counts.archived,0)
})
test('corrections stop on unbind',async t=>{
 const {m,post,turn}=await setup(t,null,{memory:{save_turns:true},tide:{enabled:true}})
 await turn('相册呢','u1','那本相册是蓝色的。');await post('recall/api/unbind',{})
 assert.equal(m.services.fishRecall.revise(scopeOf('tank','tank','blue'),'later',Date.now()/1000,'那是绿色的',['那本相册是蓝色的','那是绿色的']),false)
})
test('queued analysis does not cross a rebind',async t=>{
 const {m,turn}=await setup(t,{analysis})
 const sent=[];let unlock;const blocked=new Promise(r=>unlock=r)
 m.ctx.llm={async *stream(o){sent.push(o.messages.at(-1).content[0].text);await blocked;yield {type:'text-delta',text:'{}'}}}
 await turn('第一封','m1');await turn('第二封','m2')
 await m.runCommand('tide_bind',{agent:{session:makeSession('next',{header:{agentPreset:'blue'}})}})
 unlock();await wait(200);assert.equal(sent.length,1)
})

test('active turn with an explicit request can archive the records it found',async t=>{
 const {tool,emit,get,session}=await setup(t,null,{tools})
 await emit('turn/start',{turn:1});session._messages=[human('请归档蓝色自行车的手记')];await emit('user/message',session._messages[0])
 await tool('note',{memory:'蓝色的自行车停在栈桥边。'})
 const id=Number(/#(\d+)/.exec(await tool('search',{query:'蓝色自行车 栈桥'}))?.[1]);assert.ok(id)
 assert.match(await tool('archive',{memory_ids:[id]}),/已处理/)
 assert.equal((await get('recall/api/status')).counts.archived,1)
})
test('disabled pairing and missing credentials reject panel reads',async t=>{
 const {m,post}=await setup(t,{})
 const view='/fish-tide/api/bridge/panel?mode=纯陪伴'
 assert.equal((await m.http('GET',view)).status,403)
 await post('tide/api/settings',{pairing:{enabled:true}})
 assert.equal((await m.http('GET',view)).status,403)
})
test('a repeated remote operation only adds one record',async t=>{
 const {m,get}=await setup(t,{pairing:{enabled:true,allow_manage:true,panel_share:true,token:'local'}})
 const ticket=(await m.http('GET','/fish-tide/api/bridge/panel?mode=纯陪伴',undefined,{authorization:'Bearer local'})).json.data.ticket
 const send=()=>m.http('POST','/fish-tide/api/bridge/control',{ticket,mode:'纯陪伴',op:'约定',request_id:'audit-one',text:'挑选一张照片'},{authorization:'Bearer local'})
 assert.equal((await send()).status,200)
 assert.equal((await send()).status,409)
 assert.equal((await get('tide/api/status')).agreements.length,1)
})
test('legacy dashboard has drive labels and event scores after an arrival',async t=>{
 const {m,agent,get}=await setup(t,{schedule:{bedtime:'23:30',wake:'07:30'}})
 await m.preStep({agent,step:1},{kind:'enter',messages:[human('下午好')]})
 const s=await get('tide/api/state')
 assert.equal(s.names.joy,'开心');assert.equal(Object.keys(s.names).length,9)
 assert.equal(typeof s.events[0].before,'number');assert.equal(typeof s.events[0].joy,'number')
 assert.equal(typeof s.schedule,'string')
})
test('breach reversal never deducts more than the points originally charged',async t=>{
 const {post,get}=await setup(t,{})
 let id
 for(let i=1;i<=3;i++){
 id=(await post('tide/api/agreement',{op:'add',title:'约定'+i,kind:'重要'})).data.id
 await post('tide/api/agreement',{op:'breach',id})
 }
 assert.equal((await get('tide/api/status')).snapshot.breach_points,24)
 await post('tide/api/agreement',{op:'revoke',id})
 assert.equal((await get('tide/api/status')).snapshot.breach_points,20)
})
test('diary ignores linked files and refuses to append to them',async()=>{
 const {writeFileSync,linkSync,readFileSync}=await import('node:fs')
 const {listDays,readDay,appendDay}=await import('../lib/diary.js')
 const folder=mkdtempSync(join(root,'diary-')),outside=join(root,'other.md'),day='2026-12-10'
 writeFileSync(outside,'unchanged');linkSync(outside,join(folder,day+'.md'))
 assert.deepEqual((await listDays(folder)).days,[])
 assert.equal((await readDay(folder,day)).ok,false)
 assert.equal((await appendDay(folder,day,'example',Date.now()/1000)).ok,false)
 assert.equal(readFileSync(outside,'utf8'),'unchanged')
})

test('world ledger uses only recent system actions and preserves their time',async t=>{
 const {receiptHistory}=await import('../lib/world.js')
 const dir=mkdtempSync(join(root,'receipts-')),scope='a'.repeat(64)
 const w=new World({scopeDir:dir,cfg:{...world,auto_wake:false},scope,log(){}})
 await w.start();t.after(()=>w.stop())
 const stamp=Date.now()-9000
 const items=[{kind:'done',t:stamp,from:'visitor'},{kind:'say',t:stamp},{kind:'done',t:stamp-90000000},{kind:'done',t:stamp+60000},{kind:'done'},{kind:'done',t:stamp}]
 w.read=async url=>url.endsWith('/events')?{items:items.map((x,i)=>({...x,id:String(i+1),text:'你买了 1 份面包，花了 '+(10+i)+' 贝。'}))}:{time:new Date().toISOString(),money:100,figure:{asleep:false}}
 await w.tick()
 const rows=receiptHistory(join(dir,'tide.sqlite3'),scope,Date.now()/1000)
 assert.deepEqual(rows.map(r=>[r.amount,r.stamp]),[[15,stamp/1000]])
})
test('an unrelated session cannot read status, pause or unbind',async t=>{
 const {m,get}=await setup(t,{},{})
 const agent={session:makeSession('unrelated')}
 for(const name of ['tide','recall_status','tide_unbind','recall_unbind']){
 const r=await m.runCommand(name,{agent,rawInput:name==='tide'?'pause':''})
 assert.equal(r.kind,'error',name)
 }
 assert.equal((await get('tide/api/status')).snapshot.paused,false)
 assert.equal((await get('recall/api/status')).configured,true)
})
test('normal confirmation of a matching agreement remains supported',async t=>{
 const {m,post,get,turn}=await setup(t,{analysis})
 await post('tide/api/agreement',{op:'add',title:'挑选相册'})
 m.ctx.llm={async *stream(){yield {type:'text-delta',text:JSON.stringify({意图:'普通交谈',把握:'高',操作:'完成',编号:1,依据:'挑选相册已经完成'})}}}
 await turn('挑选相册已经完成');await wait(150)
 assert.equal((await get('tide/api/status')).agreements[0].status,'已完成')
})
