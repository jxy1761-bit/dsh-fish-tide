const fields = [
  ["binding", "会话与权限", "在目标会话发送 /tide_bind。纯陪伴和外部世界使用独立手账。更换模式不会清除宿主内已有的聊天历史。", [
    ["enabled","启用绑定","boolean"],
    ["owner_session","会话 ID","string"],
    ["persona_id","人格预设 ID","string"],
    ["display_name","面板显示名","string"],
    ["mode","运行模式","mode"],
    ["inject_context","将心境、作息与约定提供给模型","boolean"]
  ]],
  ["world", "外部世界", "先配置只读观测接口，再决定是否允许唤醒或同步作息。作息同步可能触发游戏动作。观看密钥与 MCP 操作密钥分开管理。", [
    ["enabled","启用外部世界接口","boolean"],
    ["base_url","服务地址","url"],
    ["api_key_env","观看密钥环境变量名","string"],
    ["api_key","观看密钥","secret"],
    ["state_path","状态路径","string"],
    ["notify_path","通知路径","string"],
    ["now_path","现状路径","string"],
    ["mcp_server","MCP 服务名","string"],
    ["roster","有新增好友约定时只读核验好友名单","boolean"],
    ["rest_sync","同步作息（需允许唤醒）","boolean"],
    ["social_kin","亲友标识","string"],
    ["poll_seconds","观测间隔（秒）","number",[10,3600]],
    ["wake_output","允许唤醒消息进入会话","boolean"],
    ["auto_wake","允许自动唤醒","boolean"],
    ["idle_min","空闲时长（分钟）","number",[1,1440]],
    ["gap_min","唤醒间隔（分钟）","number",[0,1440]],
    ["day_max","每日唤醒上限","number",[1,1000]]
  ]],
  ["analysis", "送达后分析", "启用后会把已完成的对话和相关约定交给分析模型。分析提供商与模型留空时沿用当前会话。", [
    ["enabled","开启送达后分析","boolean"],
    ["provider","分析提供商 ID","string"],
    ["model","分析模型 ID","string"],
    ["analysis_timeout","请求超时（秒）","number",[5,120]],
    ["context_minutes","近文有效期（分钟）","number",[1,120]],
    ["manual_limit","手动约定上限（0 不限）","number",[0,100]],
    ["manual_days","无截止日手动约定保留天数","number",[1,365]],
    ["reflect_enabled","生成私人体会","boolean"],
    ["dream_enabled","生成醒后梦境","boolean"],
    ["recall_enabled","允许潮笺联动与异议更正","boolean"]
  ]],
  ["mood", "心境参数", "九项基准值的范围为 0 至 100。调整基准会影响以后的回落和新档案，保留当前状态。", [
    ["base_joy","开心","number",[0,100]],
    ["base_stress","压力","number",[0,100]],
    ["base_fatigue","疲劳","number",[0,100]],
    ["base_social","社交","number",[0,100]],
    ["base_attachment","依恋","number",[0,100]],
    ["base_curiosity","好奇","number",[0,100]],
    ["base_reflection","反思","number",[0,100]],
    ["base_duty","责任","number",[0,100]],
    ["base_intimacy","亲近","number",[0,100]],
    ["mood_scale","情绪变化幅度（%）","number",[0,200]],
    ["stress_half","压力半衰期（小时）","number",[1,168]],
    ["joy_half","开心半衰期（小时）","number",[1,168]],
    ["fatigue_gain","每小时疲劳增加","number",[0,20]],
    ["fatigue_relief","每小时疲劳恢复","number",[1,30]],
    ["peer_effect","配对正向反馈（%）","number",[0,100]],
    ["peer_after_setback","受挫后反馈（%）","number",[0,100]],
    ["peer_setback_minutes","受挫影响时长（分钟）","number",[0,1440]],
    ["peer_hour_limit","配对每小时累计上限（%）","number",[0,500]]
  ]],
  ["schedule", "作息与自主休息", "使用北京时间，可跨午夜。固定作息留空即关闭。指定提供商和模型启用定时评估，留空使用就寝前疲劳规则。", [
    ["bedtime","就寝时间","time"],
    ["wake","起床时间","time"],
    ["chat_minutes","聊天后保持清醒（分钟）","number",[1,120]],
    ["rest_enabled","允许自主评估休息","boolean"],
    ["rest_interval","评估间隔（分钟）","number",[10,180]],
    ["rest_provider","作息与感受提供商 ID","string"],
    ["rest_model","作息与感受模型 ID","string"]
  ]],
  ["outreach", "主动联系", "仅在允许时段内评估。评估模型可决定保持沉默，实际回复由绑定会话生成。时段使用北京时间。", [
    ["contact","允许主动联系","boolean"],
    ["contact_provider","联系评估提供商 ID","string"],
    ["contact_model","联系评估模型 ID","string"],
    ["contact_start","允许开始时间","time"],
    ["contact_end","允许结束时间","time"],
    ["contact_gap","最小静默间隔（分钟）","number",[1,10080]],
    ["contact_limit","每日次数上限","number",[1,100]],
    ["contact_poll","检查间隔（分钟）","number",[1,1440]],
    ["max_idle_hours","来信有效期（小时）","number",[1,168]]
  ]],
  ["diary", "日记", "可选。仅访问指定目录这一层的 YYYY-MM-DD.md，单篇最多 1 MiB。两种模式的目录与权限分开设置。仅供管理员阅读时，关闭手账工具和追加权限。", [
    ["enabled","允许读取日记","boolean"],
    ["folder","日记目录","string"],
    ["write_enabled","允许模型追加日记","boolean"],
    ["world_folder","外部世界专用日记目录","string"],
    ["world_enabled","外部世界允许读取日记","boolean"],
    ["world_write","外部世界允许模型追加日记","boolean"]
  ]],
  ["plan", "计划架", "目录可用绝对路径或相对 DSH_HOME 的路径。留空使用 fish-plans。计划按模式和会话分开存放。", [
    ["enabled","启用计划工具","boolean"],
    ["folder","计划目录","string"],
    ["world_enabled","外部世界启用计划工具","boolean"],
    ["world_folder","外部世界计划目录","string"]
  ]],
  ["tools", "模型工具", "在绑定会话中授权。预算工具只调整游戏内计划，不执行交易。", [
    ["look","允许模型查看手账","boolean"],
    ["budget_tool_enabled","允许调整模拟预算","boolean"]
  ]],
  ["calendar", "纪念日", "完整日期按年提醒，可留空。", [
    ["birthday","角色生日","date"],
    ["met","相识日期","date"]
  ]],
  ["pairing", "跨实例配对", "两端使用相同模式和配对令牌，分别填写节点 ID。日记、面板、共同留言和管理权限独立授权。直连限双方共享的随机令牌（至少 32 位），只连接可信实例。", [
    ["enabled","启用配对","boolean"],
    ["node_id","本机节点 ID","string"],
    ["peer_node","对端节点 ID","string"],
    ["peer_url","对端地址","url"],
    ["token_env","令牌环境变量名","string"],
    ["token","配对令牌","secret"],
    ["panel_share","向对端分享本机面板","boolean"],
    ["allow_manage","允许对端管理","boolean"],
    ["shared_notes","开启共同留言","boolean"],
    ["peer_diary","允许对端读取日记","boolean"],
    ["timeout","请求超时（秒）","number",[1,30]],
    ["direct","允许使用配对令牌直连","boolean"],
    ["send_notes","允许模型向对端留言","boolean"],
    ["receipts","留存共同留言的送达凭据","boolean"],
    ["companion_peer_database","纯陪伴桥接库（相对 DSH_HOME，可留空）","string"],
    ["peer_database","外部世界桥接库（相对 DSH_HOME，可留空）","string"],
    ["peer_session","桥接对话标识","string"],
    ["peer_send_tools","可信转达工具全名（逗号分隔）","string"],
    ["peer_report_tool","可信现场回报工具全名","string"],
    ["world_receipts","外部世界留存共同留言的送达凭据","boolean"]
  ]],
  ["community", "只读社区", "仅通过 /tide_read 读取允许的版面，不自动发帖。版面名使用逗号分隔或每行一个。", [
    ["enabled","启用只读浏览","boolean"],
    ["base_url","社区适配器地址","url"],
    ["api_key_env","密钥环境变量名","string"],
    ["boards","允许的版面","list"]
  ]]
];
import {mkdir,rename,rm,writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';

export function viewSettings(cfg) {
  return fields.map(([id,title,description,entries]) => ({
    id,title,description,entries:entries.map(([key,label,type,range]) => {
      const value=cfg[id][key];
      return {key,label,type,range,...(type==='secret'?{configured:Boolean(value)}:{value})};
    })
  }));
}

export function validateEndpoint(value) {
  const url = new URL(value);
  const loopback = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || /[\s\\]/.test(value)) throw new Error('地址须使用 HTTPS，本机可用 HTTP，不含凭据、参数或片段。');
}

export function readSettings(cfg, patch) {
  const next = structuredClone(cfg);
  patch = {...patch};
  for (const key of Object.keys(cfg.binding)) if (Object.hasOwn(patch,key)) {
    if (patch.binding!==undefined && (!patch.binding||typeof patch.binding!=='object'||Array.isArray(patch.binding))) throw new Error('会话配置格式有误。');
    patch.binding = {...patch.binding,[key]:patch[key]};
    delete patch[key];
  }
  for (const [group,changes] of Object.entries(patch)) {
    const schema = fields.find(row=>row[0]===group);
    if (!schema || !changes || typeof changes!=='object' || Array.isArray(changes)) throw new Error('无效的配置分组。');
    for (const [key,raw] of Object.entries(changes)) {
      const field=schema[3].find(row=>row[0]===key);
      if (!field) throw new Error('当前版本不支持此配置项。');
      const [,label,type,range]=field;
      const invalid=()=>{throw new Error(label+' 格式有误。')};
      let value=raw;
      if (type==='boolean') {
        if(typeof value!=='boolean')invalid();
      } else if (type==='number') {
        const [min,max,step=1]=range;
        if(!Number.isFinite(value)||value<min||value>max||(step===1&&!Number.isInteger(value)))throw new Error(label+' 应在 '+min+' 至 '+max+' 之间。');
      } else if(type==='list'){
        if(!Array.isArray(value)||value.length>128||value.some(x=>typeof x!=='string'||!/^[\u4e00-\u9fffA-Za-z0-9_]{1,18}$/.test(x)))invalid();
        value=[...new Set(value)];
      }else{
        if(typeof value!=='string'||value.length>2048||/[\x00-\x1f]/.test(value))invalid();
        value=value.trim();
        if (type==='mode'&&!['纯陪伴','外部世界'].includes(value))invalid();
        if (value && type==='time') {
          if(!/^([01]?\d|2[0-3]):[0-5]\d$/.test(value))invalid();
          value=value.padStart(5,'0');
        }
        if (value && type==='url') {
          try {validateEndpoint(value)} catch {throw new Error(label+' 请使用 HTTPS 或本机 HTTP 地址，不要在地址内放入凭据和参数。')}
          value=value.replace(/\/+$/,'');
        }
        if(value && key.endsWith('_env')&&!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value))invalid();
        if(value && key.endsWith('_path') && value.split('/').some(p=>!/^[-\w.~]+$/.test(p)||p==='..'||p==='.'))invalid();
        if(value && type==='date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value))invalid();
        if(['node_id','peer_node'].includes(key)&&value.length>64)invalid();
        if(value && ['peer_database','companion_peer_database'].includes(key) && (!/\.(db|sqlite3?)$/i.test(value) || /[:\\]/.test(value) || value.split('/').some(x=>!x || x==='.' || x==='..')))invalid();
        if(value && ['peer_send_tools','peer_report_tool'].includes(key) && value.split(/[,，]/).some(s=>!/^[-.\w]{1,128}$/.test(s.trim())))invalid();
        if(value && key==='mcp_server' && !/^[-a-zA-Z0-9_]{1,64}$/.test(value))invalid();
        if(key==='display_name')value=value.slice(0,64);
        if(key==='timezone' && value){try{new Intl.DateTimeFormat('zh-CN',{timeZone:value})}catch{invalid()}}
      }
      next[group][key]=value;
    }
  }
  if(next.pairing?.send_notes&&next.pairing.enabled&&(!next.pairing.node_id||!next.pairing.peer_node||!next.pairing.shared_notes))throw Error('发送共同留言需要填写节点 ID，并开启共同留言。');
  if(next.world?.state_path && next.world.state_path===next.world.notify_path) throw new Error('状态与通知路径必须不同。');
  if(next.schedule?.bedtime && next.schedule.bedtime===next.schedule.wake) throw new Error('起床与就寝时间不能相同。');
  if(next.outreach?.contact && (!next.outreach.contact_start||!next.outreach.contact_end||next.outreach.contact_start===next.outreach.contact_end))throw new Error('请设置有效的主动联系起止时间。');
  if(next.diary?.world_write && (!next.diary.world_enabled || !next.diary.world_folder))throw new Error('外部世界写入需要单独授权阅读并填写目录。');
  if(next.diary?.write_enabled&&(!next.diary.enabled||!next.diary.folder)) throw new Error('写入前须授权阅读并指定日记目录。');
  if(next.tools.archive && !next.tools.lookup) throw new Error('开启归档需要同时允许主动查找。');
  if(next.embedding?.enabled && (!next.embedding.model||!next.embedding.base_url))throw new Error('请填写嵌入模型和服务地址。');
  const p=next.peer||next.pairing;
  if(p.direct && p.enabled && !/^[!-~]{32,256}$/.test(process.env[p.token_env]||p.token||''))throw new Error('直连需要 32 至 256 位随机令牌。');
  if(next.pairing?.direct&&p.enabled && (!p.node_id || !p.peer_node || p.peer_node===p.node_id))throw new Error('请填写两个不同的节点 ID。');
  if(next.schedule && Boolean(next.schedule.rest_provider)!==Boolean(next.schedule.rest_model)) throw new Error('请同时选择作息提供商和模型。');
  if(next.outreach && Boolean(next.outreach.contact_provider)!==Boolean(next.outreach.contact_model)) throw new Error('请同时选择联系提供商和模型。');
  return next;
}

export async function saveSettings(path,data) {
  const tmp=path+'.'+randomUUID()+'.tmp';
  await mkdir(dirname(path),{recursive:true});
  try {
    await writeFile(tmp,JSON.stringify(data,null,2)+'\n',{encoding:'utf8',mode:0o600,flag:'wx'});
    await rename(tmp,path);
  } finally {await rm(tmp,{force:true})}
}

