// 设置 → 潮汐：DSH 版的潮汐面板（纯陪伴）。无需构建，格式与官方客户端插件一致。
// API: /fish-tide/api/*（宿主半部通过 ctx.webServer 注册）
window.__ModuleLoader__.load({
  id: 'dsh-fish-tide',
  factory(require) {
    const React = require('react')
    const { useEffect, useState, useCallback } = React
    const h = React.createElement
    const API = '/fish-tide/api'
    const ASSET = '/fish-tide/assets'

    const C = {
      text: 'var(--dsw-alias-label-primary, CanvasText)',
      sub: 'var(--dsw-alias-label-secondary, #b8b8c4)',
      faint: 'var(--dsw-alias-label-secondary, #82828c)',
      border: 'color-mix(in srgb, currentColor 16%, transparent)',
      bg: 'var(--dsw-alias-bg-base, Canvas)',
      input: 'var(--dsw-alias-settings-card-fill, Canvas)',
      accent: '#6aa9ff',
      accent2: '#8f7bff',
      danger: 'var(--dsw-alias-state-error-primary, #ff6b6b)',
      ok: 'var(--dsw-alias-state-success-primary, #59d18b)',
      warn: 'var(--dsw-alias-state-warn-label,#af6500)',
    }
    const S = {
      page: { maxWidth: '880px', color: C.text, paddingBottom: '24px' },
      hero: { display: 'flex', gap: '16px', alignItems: 'center', padding: '16px', borderRadius: '16px', marginBottom: '14px',
        background: 'linear-gradient(135deg, rgba(106,169,255,.18), rgba(89,140,255,.08) 50%, rgba(143,123,255,.10))', border: '1px solid ' + C.border },
      fishImg: { width: '92px', height: '92px', borderRadius: '20px', objectFit: 'cover', flex: '0 0 auto', boxShadow: '0 8px 22px rgba(0,0,0,.28)' },
      title: { fontSize: '16px', fontWeight: 700, margin: 0 },
      subtitle: { fontSize: '12px', color: C.sub, lineHeight: 1.7, margin: '4px 0 0' },
      chip: (kind) => ({ display: 'inline-block', marginLeft: '8px', padding: '2px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: 700,
        background: kind === 'ok' ? 'rgba(89,209,139,.16)' : kind === 'warn' ? 'rgba(242,180,92,.16)' : 'rgba(141,141,156,.16)',
        color: kind === 'ok' ? C.ok : kind === 'warn' ? C.warn : C.faint }),
      card: { border: '1px solid ' + C.border, borderRadius: '14px', padding: '14px', background: C.bg, marginBottom: '12px' },
      cardTitle: { fontSize: '13px', fontWeight: 700, marginBottom: '4px' },
      hint: { fontSize: '12px', color: C.faint, lineHeight: 1.7, marginBottom: '10px' },
      row: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' },
      barRow: { display: 'grid', gridTemplateColumns: '56px 1fr 44px', gap: '8px', alignItems: 'center', marginBottom: '5px', fontSize: '11.5px' },
      barTrack: { height: '7px', borderRadius: '999px', background: 'rgba(141,141,156,.18)', overflow: 'hidden' },
      barFill: (v, c) => ({ width: Math.max(0, Math.min(100, v)) + '%', height: '100%', borderRadius: '999px', background: c || C.accent }),
      label: { fontSize: '12px', color: C.sub, display: 'block', marginBottom: '4px' },
      input: { width: '100%', boxSizing: 'border-box', background: C.input, color: C.text, border: '1px solid ' + C.border, borderRadius: '8px', padding: '7px 9px', fontSize: '12px' },
      select: { background: C.input, color: C.text, border: '1px solid ' + C.border, borderRadius: '8px', padding: '7px 9px', fontSize: '12px' },
      btn: { border: '1px solid ' + C.border, background: 'transparent', color: C.text, borderRadius: '8px', padding: '6px 11px', fontSize: '12px', cursor: 'pointer' },
      primary: { border: '1px solid ' + C.accent, background: C.accent, color: '#08111f', borderRadius: '8px', padding: '7px 14px', fontSize: '12px', cursor: 'pointer', fontWeight: 700 },
      mini: { border: '1px solid ' + C.border, background: 'transparent', color: C.sub, borderRadius: '7px', padding: '3px 8px', fontSize: '11px', cursor: 'pointer' },
      dangerBtn: { border: '1px solid rgba(255,107,107,.45)', background: 'rgba(255,107,107,.08)', color: C.danger, borderRadius: '7px', padding: '3px 8px', fontSize: '11px', cursor: 'pointer' },
      toggle: (on) => ({ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', borderRadius: '10px', border: '1px solid ' + (on ? 'rgba(106,169,255,.55)' : C.border),
        background: on ? 'rgba(106,169,255,.10)' : 'transparent', color: C.text, fontSize: '12px', cursor: 'pointer', textAlign: 'left', flex: '1 1 200px' }),
      dot: (on) => ({ width: '8px', height: '8px', marginTop: '4px', borderRadius: '50%', background: on ? C.ok : C.faint, flex: '0 0 auto' }),
      badge: (tone) => ({ display: 'inline-block', padding: '1px 7px', borderRadius: '999px', fontSize: '10.5px', whiteSpace: 'nowrap',
        background: tone === 'pending' ? 'rgba(106,169,255,.16)' : tone === 'review' ? 'rgba(242,180,92,.16)' : tone === 'broken' ? 'rgba(255,107,107,.16)' : tone === 'done' ? 'rgba(89,209,139,.16)' : 'rgba(141,141,156,.16)',
        color: tone === 'pending' ? C.accent : tone === 'review' ? C.warn : tone === 'broken' ? C.danger : tone === 'done' ? C.ok : C.faint }),
      item: { display: 'flex', gap: '10px', alignItems: 'flex-start', justifyContent: 'space-between', padding: '9px 0', borderBottom: '1px solid ' + C.border },
      note: { fontSize: '12px', color: C.ok, minHeight: '18px', lineHeight: 1.6 },
      error: { fontSize: '12px', color: C.danger, minHeight: '18px', lineHeight: 1.6 },
      diaryBody: { marginTop: '8px', padding: '10px 12px', borderRadius: '10px', background: C.input, border: '1px solid ' + C.border, fontSize: '12px', lineHeight: 1.8, whiteSpace: 'pre-wrap', maxHeight: '260px', overflow: 'auto' },
    }
    const DRIVES = [['joy', '开心', '#6fd6a0'], ['stress', '压力', '#ff8a7a'], ['fatigue', '疲劳', '#b39bff'], ['social', '社交', '#6aa9ff'], ['attachment', '依恋', '#7fb2ff'], ['curiosity', '好奇', '#f2c45c'], ['reflection', '反思', '#9aa7ff'], ['duty', '责任', '#7fd3d0'], ['intimacy', '亲近', '#ff9fbf']]
    const KINDS = ['日常', '习惯', '临时', '正式', '重要']
    const STATUS_TONE = { 待定: 'pending', 免罚待复核: 'review', 已失约: 'broken', 已完成: 'done', 已补救: 'done', 已取消: 'muted', 已归档: 'muted' }

    async function api(path, options = {}) {
      const init = { method: options.method || 'GET', headers: { 'content-type': 'application/json' }, cache: 'no-store' }
      if (options.body !== undefined) init.body = JSON.stringify(options.body)
      const response = await fetch(API + path, init)
      const raw = await response.text().catch(() => '')
      let data = null
      try { data = raw ? JSON.parse(raw) : null } catch { throw new Error('后端返回的不是 JSON') }
      if (!response.ok || !data || data.status !== 'ok') throw new Error(data && data.error ? data.error : '请求失败 ' + response.status)
      return data.data
    }
    function Toggle(props) {
      return h('button', { type: 'button', style: S.toggle(props.on), disabled: props.disabled, onClick: props.onClick },
        h('span', { style: S.dot(props.on) }),
        h('span', null, props.label, props.hint ? h('div', { style: { fontSize: '10.5px', color: C.faint, marginTop: '2px' } }, props.hint) : null))
    }
    function Field(props) {
      return h('label', { style: { flex: props.flex || '1 1 170px', minWidth: 0 } },
        h('span', { style: S.label }, props.label),
        h('input', { style: S.input, type: props.type || 'text', value: props.value, placeholder: props.placeholder,
          onChange: (e) => props.onChange(props.type === 'number' ? Number(e.target.value) : e.target.value) }))
    }

    function Config({data,form,setForm,busy}) {
      const mode=form.binding?.mode??data.mode
      const groups=data.settings.filter(g=>mode==='外部世界'||g.id!=='world')
      return h('div',null,groups.map(({id,title,description,entries})=>{
        const visible=entries.filter(e=>mode==='外部世界'||!(e.key.startsWith('world_')||['budget_tool_enabled','peer_database','peer_report_tool'].includes(e.key)))
        return h('details',{key:id,'data-group':id,open:id==='binding'?true:undefined,style:S.card},
          h('summary',{style:{cursor:'pointer',fontWeight:600,fontSize:14}},title,
            h('span',{style:{...S.chip(false),float:'right'}},form[id]?'待保存':visible.length+' 项')),
          h('p',{style:{...S.hint,color:C.sub,marginTop:10}},description),
          h('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,205px),1fr))',gap:12}},
            visible.map(({key,label,type,range,value,configured})=>{
              const path=id+'.'+key
              const edit=v=>setForm(old=>{
                const next={...old,[id]:{...old[id],[key]:v}}
                if(v===undefined)delete next[id][key]
                if(!Object.keys(next[id]).length)delete next[id]
                return next
              })
              const dirty=Object.hasOwn(form[id]||{},key)
              const current=dirty?form[id][key]:(type==='list'?value.join(', '):value??'')
              const common={'data-key':path,'aria-label':label,disabled:busy,id:path}
              if(type==='boolean') return h('div',{key,style:{...S.row,justifyContent:'space-between',padding:'6px 0',fontSize:13}},
                h('label',{htmlFor:path},['diary','plan'].includes(id)&&!key.startsWith('world_')?'纯陪伴 · '+label:label),
                h('button',{...common,type:'button',role:'switch','aria-checked':current,style:{...S.btn,padding:3,width:38,borderRadius:15,background:current?'#346de1':'#848b99'},onClick:()=>edit(!current)},
                h('span',{style:{display:'block',width:16,height:16,borderRadius:'50%',background:'#fff',marginLeft:current?14:0}})))
              const props={...common,style:S.input,value:current,onChange:e=>edit(type==='secret'&&!e.target.value?undefined:e.target.value)}
              return h('div',{key,style:{minWidth:0}},
                h('label',{style:S.label,htmlFor:path},['diary','plan'].includes(id)&&!key.startsWith('world_')?'纯陪伴 · '+label:label,range?' · '+range[0]+'–'+range[1]:null),
                type==='mode'?h('select',props,['纯陪伴','外部世界'].map(x=>h('option',{value:x,key:x},x))):
                h('input',{...props,type:type==='secret'?'password':['date','time','number','url'].includes(type)?type:'text',
                  autoComplete:type==='secret'?'new-password':'off',min:range?.[0],max:range?.[1],step:range?.[2]||1,
                  placeholder:type==='secret'?(dirty?'保存后清除':configured?'已设置，留空保留':'可留空，优先使用环境变量'):''}),
                type==='secret'&&configured?h('button',{style:{...S.btn,marginTop:4},type:'button',disabled:busy,onClick:()=>edit(dirty?undefined:'')},dirty?'撤销修改':'清除此密钥'):null)
            })))
      }))
    }


    function Page() {
      const [data, setData] = useState(null)
      const [form, setForm] = useState(null)
      const [note, setNote] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [ag, setAg] = useState({ title: '', kind: '日常', deadline: '', note: '' })
      const [dt, setDt] = useState({ title: '', date: '', yearly: false, note: '' })
      const [diary, setDiary] = useState(null)
      const [original, setOriginal] = useState(false)

      const adopt = useCallback(d=>{setData(d); setForm({}); setDiary(null);setAg({title:'',kind:'日常',deadline:'',note:''});setDt({title:'',date:'',yearly:false,note:''})}, [])
      const load = useCallback(async () => {
        try { const d = await api('/status'); adopt(d); setError('') } catch (e) { setError(e.message) }
      }, [adopt])
      useEffect(() => { load() }, [load])
      useEffect(() => { if (!note) return undefined; const t = setTimeout(() => setNote(''), 3500); return () => clearTimeout(t) }, [note])
      const save = async () => {
        setBusy(true); setError(''); setNote('')
        try {
          const patch=structuredClone(form)
          for (const group of data.settings) for (const entry of group.entries) {
            const changes=patch[group.id], k=entry.key
            if(!changes||!Object.hasOwn(changes,k)) continue
            if(entry.type==='number'){
              if(changes[k]==='')throw Error('请填写'+entry.label)
              changes[k]=Number(changes[k])
            }
            if(entry.type==='list')changes[k]=changes[k].split(/[,，\n]/).map(x=>x.trim()).filter(Boolean)
          }
          const d=await api('/settings',{method:'POST',body:patch})
          adopt(d);setNote(d.message||'已保存并生效。')
        } catch(e){setError(e.message)} finally{setBusy(false)}
      }
      const unbind = async () => {
        setBusy(true); setError(''); setNote('')
        try { const d = await api('/unbind', { method: 'POST', body: {} }); adopt(d); setNote('已解除绑定，手账保留在本机。') }
        catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      const act = async (path, body, okText) => {
        setBusy(true); setError(''); setNote('')
        try { const d = await api(path, { method: 'POST', body }); setData(d); if (okText) setNote(okText); return true }
        catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      const addAgreement = async () => {
        if (!ag.title.trim()) { setError('请填写约定内容。'); return }
        if(!await act('/agreement', {...ag,op:ag.id?'edit':'add'},ag.id?'约定已修改。':'已记下约定。'))return
        setAg({ title: '', kind: '日常', deadline: '', note: '' })
      }
      const addDate = async () => {
        if (!dt.title.trim() || !dt.date) { setError('请填写日期标题和 YYYY-MM-DD。'); return }
        if(!await act('/date', { op: 'add', title: dt.title, date: dt.date, yearly: dt.yearly, note: dt.note }, '已添加日期。'))return
        setDt({ title: '', date: '', yearly: false, note: '' })
      }
      const openDiary = async (date) => {
        setError('')
        try { const r = await api('/diary?date=' + encodeURIComponent(date)); setDiary(r) } catch (e) { setError(e.message) }
      }

      if (!data || !form) {
        return h('div', { style: S.page },
          h('div', { style: S.hero },
            h('div', { 'aria-hidden':true, style:{...S.fishImg,backgroundImage:'url('+ASSET+'/daily.webp)',backgroundSize:'300% 200%',backgroundPosition:'50% 100%',backgroundRepeat:'no-repeat'} }),
            h('div', null, h('div', { style: S.title }, '潮汐 · Fish Tide'),
              h('p', { style: S.subtitle }, error ? '加载失败：' + error : '正在读取本地手账…'))),
          h('button', { type: 'button', style: S.btn, onClick: () => { setError(''); load() } }, '重试'))
      }

      const on = Boolean(data.configured && data.state==='ready')
      const v = data.snapshot
      const ags = data.agreements || []
      const dts = data.dates || []
      const days = data.diaryDays || []

      return h('div', { style: S.page },
        h('div', { style: S.hero },
          h('div', { 'aria-hidden':true, style:{...S.fishImg,backgroundImage:'url('+ASSET+'/daily.webp)',backgroundSize:'300% 200%',backgroundPosition:'50% 100%',backgroundRepeat:'no-repeat'} }),
          h('div', { style: { minWidth: 0 } },
            h('div', { style: S.title }, '潮汐 · Fish Tide',
              h('span', { style: S.chip(on ? (v && v.paused ? 'warn' : 'ok') : 'muted') }, on ? (data.display_name || '已绑定') + (v && v.paused ? ' · 已暂停' : v ? ' · ' + v.phase : '') : data.configured?'待配置':'未启用')),
            h('p', { style: S.subtitle }, (data.mode || '纯陪伴') + (data.mode === '外部世界' ? (data.world_enabled ? ' · 已启用外部世界接口' : ' · 请检查接口配置') : ' · 不接入游戏') + (data.outreach?.contact ? ' · 已开启主动联系' : ' · 未开启主动联系')))),

        h('div', { style: { ...S.row, marginBottom: '12px' } },
          h('button', { type: 'button', style: S.btn, onClick: () => setOriginal(!original) }, original ? '收起原版面板' : '打开原版面板（AstrBot 版式）')),
        original ? h('div', { style: { ...S.card, padding: '0', overflow: 'hidden' } },
          h('iframe', { src: '/fish-tide/panel/', title: '潮汐原版面板', style: { width: '100%', height: '1700px', border: '0', display: 'block', background: '#0f1420' } })) : null,

        data.message?h('div',{role:'alert',style:{...S.card,color:C.warn}},data.message):null,
        h(Config,{data,form,setForm,busy})
        , data.world_enabled && data.world ? h('div',{style:S.card},
          h('div',{style:S.cardTitle},'世界观测'),
          h('p',{style:{...S.hint,color:C.sub}},data.world.error || [data.world.where,data.world.doing,data.world.paused?'已暂停唤醒':'可观测'].filter(Boolean).join(' · ')),
          data.world.roster?h('pre',{style:S.diaryBody},data.world.roster):null,
          h('div',{style:S.row},['世界刷新',data.world.paused?'世界恢复':'世界暂停',...(data.world.wake_authorized&&!data.world.paused?['世界唤醒']:[])].map(op=>
            h('button',{key:op,type:'button',disabled:busy||Boolean(Object.keys(form).length),style:S.btn,onClick:()=>act('/world',{op},'已处理'+op+'请求。')},op)))):null
        , on && v ? h('div', { style: S.card },
          h('div', { style: S.cardTitle }, '此刻的蓝色小鱼'),
          h('div', { style: { fontSize: '12px', color: C.sub, marginBottom: '10px', lineHeight: 1.7 } },
            (v.outlook.title || '') + (v.outlook.detail ? '，' + v.outlook.detail : '') + '；' + (v.body && v.body.feel ? v.body.feel : '')
            + (v.schedule ? ' · 作息 ' + v.schedule.bedtime + '–' + v.schedule.wake + '（UTC+8）' : ' · 未设固定作息')
            + (v.snapshot_breach ? '' : '') + ' · 已计失约压力 ' + (v.breach_points || 0) + '/24'),
          h('div', null, DRIVES.map(([k, label, color]) => h('div', { key: k, style: S.barRow },
            h('span', { style: { color: C.sub } }, label),
            h('div', { style: S.barTrack }, h('div', { style: S.barFill(v.drives[k], color) })),
            h('strong', { style: { textAlign: 'right' } }, String(v.drives[k]))))),
          h('div', { style: { fontSize: '12px', color: C.sub, marginTop: '8px' } },
            '面对当前对象时：' + (v.outlook.contacts && v.outlook.contacts['用户'] ? v.outlook.contacts['用户'].tone : '互动压力较低'),
            v.outlook.contacts && v.outlook.contacts['用户'] && v.outlook.contacts['用户'].cause ? ' · 上一段互动：' + v.outlook.contacts['用户'].cause : ''),
          v.paused ? h('div', { style: { ...S.hint, marginTop: '6px', marginBottom: 0, color: C.warn } }, '自动分析已暂停（/tide resume 恢复）。') : null) : null

        , on ? h('div', { style: S.card },
          h('div', { style: S.cardTitle }, '约定记录'),
          h('div', { style: S.hint }, '登记未来可判定的交付；到期无证据进入「免罚待复核」，不扣压力；确认失约才按 临时 2 / 正式 6 / 重要 10 点计入压力（上限 24）。'),
          ags.length ? ags.map(row => h('div', { key: row.id, style: S.item },
            h('div', { style: { minWidth: 0, flex: '1 1 auto' } },
              h('div', { style: { fontSize: '12.5px', fontWeight: 600 } }, '#' + row.id + ' ' + row.title + ' ', h('span', { style: S.badge(STATUS_TONE[row.status] || 'muted') }, row.status)),
              h('div', { style: { fontSize: '11px', color: C.faint, marginTop: '3px' } }, row.kind + ' · ' + row.deadline_text + (row.overdue ? ' · 已过期' : '') + (row.points ? ' · 压力点 ' + row.points : '') + (row.note ? ' · ' + row.note : '')+(row.verification?' · 核验 '+row.verification:'')+(row.evidence?' · '+row.evidence:''))),
            h('div', { style: { ...S.row, flex: '0 1 auto' } },
              ['待定','免罚待复核'].includes(row.status)?h('button',{type:'button',style:S.mini,disabled:busy,onClick:()=>setAg({id:row.id,title:row.title,verification:row.verification||'人工',target:row.target||'',note:row.note||'',kind:row.kind,deadline:row.deadline?row.deadline_text.replace(' ','T'):''})},'修改'):null,
              ['待定', '免罚待复核'].includes(row.status) ? h('button', { type: 'button', style: S.mini, disabled: busy, onClick: () => act('/agreement', { op: 'complete', id: row.id }, '已标记完成。') }, '完成') : null,
              ['待定', '免罚待复核'].includes(row.status) ? h('button', { type: 'button', style: S.mini, disabled: busy, onClick: () => act('/agreement', { op: 'cancel', id: row.id }, '已取消。') }, '取消') : null,
              ['待定', '免罚待复核'].includes(row.status) ? h('button', { type: 'button', style: S.dangerBtn, disabled: busy, onClick: () => act('/agreement', { op: 'breach', id: row.id }, '已确认失约并计入压力。') }, '确认失约') : null,
              row.status === '已失约' ? h('button', { type: 'button', style: S.mini, disabled: busy, onClick: () => act('/agreement', { op: 'remedy', id: row.id }, '已补救，压力已扣回。') }, '补救完成') : null,
              row.status === '已失约' ? h('button', { type: 'button', style: S.mini, disabled: busy, onClick: () => act('/agreement', { op: 'revoke', id: row.id }, '已撤销失约。') }, '撤销失约') : null))) : h('div', { style: S.hint }, '还没有约定。'),
          h('div', { style: { ...S.row, marginTop: '10px' } },
            h(Field, { flex: '2 1 220px', label: ag.id?'修改约定 #'+ag.id:'新的约定', value: ag.title, placeholder: '例如 周末一起挑一张照片', onChange: (x) => setAg({ ...ag, title: x }) }),
            h('label', { style: { flex: '0 1 96px' } }, h('span', { style: S.label }, '性质'),
              h('select', { style: { ...S.select, width: '100%' }, value: ag.kind, onChange: (e) => setAg({ ...ag, kind: e.target.value }) }, KINDS.map(k => h('option', { key: k, value: k }, k)))),
            h('label',{style:{flex:'1 1 130px'}},h('span',{style:S.label},'核验方式'),
              h('select',{style:S.select,value:ag.verification||'人工',onChange:e=>setAg({...ag,verification:e.target.value,target:''})},
                ['人工','写日记','原文转达','协商反馈',...(data.world_enabled?['新增好友','结识新友','拓展社交','持续交往','双向交谈','现场回报','到达报信']:[])].map(x=>h('option',{key:x,value:x},x)))),
            ['原文转达','协商反馈','现场回报','到达报信'].includes(ag.verification)?h(Field,{label:'核验原文（完整匹配）',value:ag.target||'',onChange:x=>setAg({...ag,target:x})}):null,
            h(Field, { flex: '1 1 180px', label: '截止（UTC+8，可留空）', type: 'datetime-local', value: ag.deadline, onChange: (x) => setAg({ ...ag, deadline: x }) }),
            h('button', { type: 'button', style: S.primary, disabled: busy, onClick: addAgreement }, ag.id?'保存修改':'记下约定'), ag.id?h('button',{type:'button',style:S.btn,onClick:()=>setAg({title:'',kind:'日常',deadline:'',note:''})},'放弃修改'):null)) : null

        , on ? h('div', { style: S.card },
          h('div', { style: S.cardTitle }, '纪念日与重要日期'),
          h('div', { style: S.hint }, '年度日期每年重复，一次性日期只发生一次；临近 14 天的日期会出现在聊天上下文里。'),
          dts.length ? dts.map(row => h('div', { key: row.id, style: S.item },
            h('div', null,
              h('div', { style: { fontSize: '12.5px', fontWeight: 600 } }, row.title),
              h('div', { style: { fontSize: '11px', color: C.faint, marginTop: '3px' } }, row.date + (row.yearly ? ' · 每年' : ' · 一次性') + ' · ' + (row.passed ? '已过' : row.days === 0 ? '就是今天' : row.next + '（' + row.days + ' 天后）') + (row.note ? ' · ' + row.note : ''))),
            h('button', { type: 'button', style: S.mini, disabled: busy, onClick: () => act('/date', { op: 'remove', id: row.id }, '已移除日期。') }, '移除'))) : h('div', { style: S.hint }, '还没有登记日期。'),
          h('div', { style: { ...S.row, marginTop: '10px' } },
            h(Field, { flex: '2 1 200px', label: '日期标题', value: dt.title, placeholder: '例如 相识纪念日', onChange: (x) => setDt({ ...dt, title: x }) }),
            h(Field, { flex: '1 1 150px', label: '日期 YYYY-MM-DD', value: dt.date, placeholder: '2025-05-20', onChange: (x) => setDt({ ...dt, date: x }) }),
            h(Toggle, { on: dt.yearly, label: '每年重复', onClick: () => setDt({ ...dt, yearly: !dt.yearly }) }),
            h('button', { type: 'button', style: S.primary, disabled: busy, onClick: addDate }, '添加日期'))) : null

        , on ? h('div', { style: S.card },
          h('div', { style: S.cardTitle }, '潮间日记（只读）'),
          h('div', { style: S.hint }, data.diary.enabled ? '只读取目录这一层的 YYYY-MM-DD.md 普通文件（UTF-8，≤1 MiB）；追加权限需单独授权。' : '日记阅读未开启。在上方「日记」中开启并填写目录（绝对路径，或相对 DSH 主目录）。'),
          data.diary.enabled ? (data.diaryError ? h('div', { style: { ...S.hint, color: C.warn } }, data.diaryError)
            : days.length ? h('div', { style: S.row }, days.slice(0, 24).map(x => h('button', { key: x.date, type: 'button', style: S.mini, onClick: () => openDiary(x.date) }, x.date)))
              : h('div', { style: S.hint }, '目录里还没有符合格式的日记。')) : null,
          diary ? h('div', { style: S.diaryBody }, diary.ok ? diary.text.slice(0, 4000) : diary.error) : null) : null

        , h('div', { style: {...S.row,position:'sticky',bottom:0,background:C.bg,padding:12,borderRadius:12,zIndex:3,border:'1px solid '+C.border} },
          h('button', { type: 'button', style: S.primary, disabled: busy, onClick: save }, busy ? '保存中…' : '保存并生效'),
          h('button', { type: 'button', style: S.btn, disabled: busy, onClick: ()=>{if(!Object.keys(form).length||window.confirm('将丢弃还未保存的设置。继续刷新？'))load()} }, '刷新'),
          on ? h('button', { type: 'button', style: S.btn, disabled: busy, onClick: () => act('/pause', { paused: !(v && v.paused) }, v && v.paused ? '已恢复自动分析。' : '已暂停自动分析。') }, v && v.paused ? '恢复分析' : '暂停分析') : null,
          data.configured ? h('button', { type: 'button', style: S.btn, disabled: busy, onClick: unbind }, '解除绑定') : null,
          h('span',{role:'status',style:error?S.error:{...S.note,color:C.sub}},error || (Object.keys(form).length?'有未保存的修改':note))))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'dsh-fish-tide', order: 71, label: () => '潮汐',
        }, Page))
      },
    }
  },
})


