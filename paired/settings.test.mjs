import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {createMockCtx,makeSession} from '../tests/helpers/mock-ctx.mjs'
import {apply as tide} from '../index.js'
import {apply as recall} from '../../dsh-fish-recall/index.js'
import {Agreements} from '../lib/agreements.js'
import {createEmbedder} from '../../dsh-fish-recall/lib/embedding.js'
import {Library} from '../../dsh-fish-recall/lib/library.js'
import {makeClock} from '../../dsh-fish-recall/lib/ledger.js'

function fresh(){
  process.env.DSH_HOME=mkdtempSync(join(tmpdir(),'fish-settings-'))
  return process.env.DSH_HOME
}
const binding={enabled:true,owner_session:'a',persona_id:'blue'}
for(const [slug,apply] of [['tide',tide],['recall',recall]]){
  test(slug+' has a typed native control for every installation default',async t=>{
    fresh()
    const host=createMockCtx()
    t.after(await apply(host.ctx,{}))
    assert.equal(host.tools.size,0)
    const url='/fish-'+slug+'/api/'
    const groups=(await host.http('GET',url+'status')).json.data.settings
    const patch=readFileSync('../dsh-fish-'+slug+'/cordis.patch.yml','utf8')
    const expected=[]
    let group
    for(const line of patch.split(/\r?\n/)){
      if(/^ {8}\w+:$/.test(line)) group=line.trim().slice(0,-1)
      if(/^ {10}\w+: /.test(line)) expected.push(group+'.'+line.trim().split(':')[0])
    }
    const values={}
    const actual=[]
    for(const g of groups){
      values[g.id]={}
      for(const f of g.entries){
        actual.push(g.id+'.'+f.key)
        if(f.type==='secret'){
          assert(!Object.hasOwn(f,'value'))
          values[g.id][f.key]='test-never-echo'
        }else values[g.id][f.key]=f.value
      }
    }
    assert.deepEqual(actual.sort(),expected.sort())
    const response=await host.http('POST',url+'settings',values)
    assert.equal(response.status,200,response.json.error)
    assert(!response.text.includes('test-never-echo'))
    assert.equal((await host.http('POST',url+'settings',{binding:{display_name:'蓝鱼'}})).status,200)
    const saved=readFileSync(join(process.env.DSH_HOME,'fish-'+slug,'settings.json'),'utf8')
    assert(saved.includes('test-never-echo'))
    for(const bad of [{binding:{enabled:'true'}},{binding:{enabled:true},calendar:{birthday:'2025-02-29'}},{binding:{unknown:true}},slug==='tide'?{world:{base_url:'http://example.invalid'}}:{embedding:{threshold:1.1}}]){
      assert.equal((await host.http('POST',url+'settings',bad)).status,400)
      assert.equal(readFileSync(join(process.env.DSH_HOME,'fish-'+slug,'settings.json'),'utf8'),saved)
    }
    const clear={}
    for(const g of groups)for(const f of g.entries)if(f.type==='secret')(clear[g.id]??={})[f.key]=''
    await host.http('POST',url+'settings',clear)
    assert(!readFileSync(join(process.env.DSH_HOME,'fish-'+slug,'settings.json'),'utf8').includes('test-never-echo'))
  })
}
test('world cannot inherit the companion diary or plan tools',async t=>{
  fresh()
  const h=createMockCtx()
  t.after(await tide(h.ctx,{binding,diary:{enabled:true,folder:'a',write_enabled:true},plan:{enabled:true}}))
  assert(h.tools.has('tide_diary_note')&&h.tools.has('tide_plan'))
  const set=patch=>h.http('POST','/fish-tide/api/settings',patch)
  const switched=await set({binding:{mode:'外部世界'},tools:{budget_tool_enabled:true},world:{enabled:true,base_url:'https://example.invalid',state_path:'s',notify_path:'n',api_key:'lab'}})
  assert.equal(switched.json.data.diary.enabled,false)
  assert(!h.tools.has('tide_diary_note')&&!h.tools.has('tide_plan')&&h.tools.has('tide_budget'))
  await set({binding:{mode:'纯陪伴'}})
  assert(!h.tools.has('tide_budget')&&h.tools.has('tide_plan')&&h.tools.has('tide_diary_note'))
})
test('only undated manual agreements expire on the manual retention clock',()=>{
  const book=new Agreements(join(fresh(),'agreements.db'),2)
  try{
    book.add({title:'无日期',manual:true},10)
    book.add({title:'以后',manual:true,deadline:500000},10)
    book.add({title:'自动'},10)
    book.sweep(180000)
    assert.equal(book.get(1).status,'已归档')
    assert.equal(book.get(2).status,'待定')
    assert.equal(book.get(3).status,'待定')
  }finally{book.close()}
})
test('an incorrect settings file cannot silently activate YAML defaults',async()=>{
  fresh()
  const {mkdirSync}=await import('node:fs')
  const dir=join(process.env.DSH_HOME,'fish-recall')
  mkdirSync(dir)
  writeFileSync(join(dir,'settings.json'),'{')
  await assert.rejects(recall(createMockCtx().ctx,{binding}),/settings.json/)
})
test('a decimal vector threshold is preserved and excludes weak matches', async()=>{
  const lib=new Library(join(fresh(),'test.db'),'scope',{embedding:{threshold:0.85}},makeClock('UTC'),Date.now()/1000,{identity:'test',encode:async()=>[new Float32Array([1,0])]})
  try {
    lib.saveNote('今天在蓝色的海湾看到了两只海鸥。',Date.now()/1000)
    const batch=lib.pendingBatch()
    assert.equal(batch.length,1)
    lib.saveVectors(batch,[new Float32Array([0.8,0.6])])
    assert.equal((await lib.search('琥珀灯塔','low',{explicit:true})).ids.length,0)
    lib.embedding.threshold=0.75
    assert.equal((await lib.search('琥珀灯塔','high',{explicit:true})).ids.length,1)
  }finally{lib.stop()}
})
test('embedding batches honor indices and reject wrong dimensions',async t=>{
  const encoder=createEmbedder({enabled:true,model:'lab',base_url:'http://127.0.0.1',dimensions:2})
  const rows=[{index:1,embedding:[0,1]},{index:0,embedding:[1,0]}]
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({data:rows})}))
  const result=await encoder.encode(['a','b'])
  assert.deepEqual([...result[0]],[1,0])
  rows[1].embedding.push(1)
  await assert.rejects(encoder.encode(['a','b']),/dimension/)
})
test('model silence vetoes outreach and rest assessment runs independently',async t=>{
  fresh()
  const h=createMockCtx(), calls=[]
  let sent=0
  h.ctx.llm={async *stream(r){
    calls.push(r.model)
    yield {type:'text-delta',text:r.model==='contact'?'{"contact":false}':'{"sleep":true,"minutes":20}'}
  }}
  const cfg={binding,schedule:{rest_enabled:true,rest_provider:'a',rest_model:'rest'},outreach:{contact:true,contact_provider:'a',contact_model:'contact',contact_start:'00:00',contact_end:'23:59',contact_gap:1}}
  const session=makeSession('a',{header:{agentPreset:'blue'}})
  t.after(await tide(h.ctx,cfg))
  await h.emit('agent/created',{agent:{session,followup(){sent++}}})
  await h.http('GET','/fish-tide/api/status')
  const path=(await import('node:fs')).globSync('**/tide.sqlite3',{cwd:process.env.DSH_HOME})[0]
  const db=new (await import('node:sqlite')).DatabaseSync(join(process.env.DSH_HOME,path))
  const item=JSON.parse(db.prepare('SELECT value FROM snapshot WHERE id=1').get().value)
  item.last=Date.now()/1000-240
  db.prepare('UPDATE snapshot SET value=? WHERE id=1').run(JSON.stringify(item))
  db.close()
  await h.http('POST','/fish-tide/api/settings',{schedule:{rest_interval:10}})
  await wait(3350)
  assert(calls.includes('contact')&&calls.includes('rest'))
  assert.equal(sent,0)
  assert.equal((await h.http('GET','/fish-tide/api/status')).json.data.snapshot.rest_plan.sleep,true)
})
