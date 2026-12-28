/** Independent receipts scoped to one Tide store. No private message bodies in the proof log. */
import { realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { openDb, sha256 } from './db.js';
import * as social from './social.js';

export const checks = ['人工','写日记','原文转达','协商反馈','新增好友','结识新友','拓展社交','持续交往','双向交谈','现场回报','到达报信'];
const delivery = new Set(['原文转达','协商反馈','现场回报','到达报信']);
const unsafe = /转账|付款|汇款|支付|借款|代买|付钱|密码|验证码|买完|买齐|顺便买|接人|令牌|凭据|私钥/;
export function initialize(db) {
  const keys = new Set(db.prepare('PRAGMA table_info(agreements)').all().map(r=>r.name));
  for (const name of ['verification','target','baseline','recipient']) if (!keys.has(name)) db.exec("ALTER TABLE agreements ADD COLUMN "+name+" TEXT NOT NULL DEFAULT ''");
  if (!keys.has('verify_from')) db.exec('ALTER TABLE agreements ADD COLUMN verify_from REAL NOT NULL DEFAULT 0');
  db.exec('CREATE TABLE IF NOT EXISTS tide_proofs(token TEXT PRIMARY KEY, aid INTEGER UNIQUE, stamp REAL, kind TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS tide_bridge(k TEXT PRIMARY KEY,v TEXT)');
}

export function fields(input, existing, cfg) {
  const verification = input.verification ?? existing?.verification ?? '';
  const target = String(input.target ?? existing?.target ?? '').trim();
  if (!verification || verification === '人工') return {verification:'',target:'',recipient:''};
  if (!checks.includes(verification) || (checks.indexOf(verification)>=4 && cfg.binding.mode!=='外部世界')) throw Error('核验方式不适用于当前模式。');
  if (!delivery.has(verification)) return {verification,target:'',recipient:''};
  if (social.PRIVATE.test(target) || unsafe.test([input.title??input.text??existing?.title,input.note??existing?.note,target].join(' '))) throw Error('敏感或涉及财物的约定仅支持人工复核。');
  if (target.length<3 || target.length>200) throw Error('请填写需要核验的完整原文（3–200 字）。');
  const p=cfg.pairing;
  if (!p.enabled || !p.peer_node || !(cfg.binding.mode==='外部世界'?p.world_receipts:p.receipts)) throw Error('请先配置对端并授权本模式的送达核验。');
  return {verification,target,recipient:p.peer_node};
}

function claim(db, row, id, stamp, basis) {
  if (stamp < Math.max(row.created,row.verify_from) || (row.deadline && stamp > row.deadline)) return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    const fresh=db.prepare("UPDATE agreements SET status='已完成',evidence=?,closed=?,review_until=0 WHERE id=? AND status IN ('待定','免罚待复核') AND verify_from=? AND verification=?").run(basis,stamp,row.id,row.verify_from,row.verification);
    if (!fresh.changes || !db.prepare('INSERT OR IGNORE INTO tide_proofs VALUES(?,?,?,?)').run(sha256(id),row.id,stamp,row.verification).changes) {
      db.exec('ROLLBACK'); return false;
    }
    db.exec('COMMIT'); return true;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function observeReceipt(db, {kind,stamp,id,text,recipient,day}) {
  if (!id || !Number.isFinite(stamp) || !checks.includes(kind)) return false;
  const rows=db.prepare("SELECT * FROM agreements WHERE verification=? AND status IN ('待定','免罚待复核') ORDER BY created,id").all(kind);
  for (const row of rows) {
    if (kind==='写日记') {
      if (!day || new Date((stamp+28800)*1000).toISOString().slice(0,10)!==day) continue;
      if (claim(db,row,'diary:'+day,stamp,'已追加并回读 '+day+' 日记')) return true;
    } else if (delivery.has(kind) && recipient && row.recipient===recipient && row.target===text && !unsafe.test(row.title+row.target)) {
      if (claim(db,row,'peer:'+recipient+':'+id,stamp,kind+' · 已核对独立送达凭据')) return true;
    }
  }
  return false;
}

/** A compatible bridge must confirm the exact outgoing call in its own database. */
export function verifyBridge(st,cfg,home,exec,result,at) {
  const p=cfg.pairing, world=cfg.binding.mode==='外部世界';
  if (!p.enabled || !(world?p.world_receipts:p.receipts) || !p.peer_session || !p.peer_node || !exec?.callId || !result || result.isError) return false;
  const incoming=exec.arguments;
  const reported=world && p.peer_report_tool && exec.name===p.peer_report_tool;
  if (!reported && !String(p.peer_send_tools||'').split(/[,，]/).map(s=>s.trim()).includes(exec.name)) return false;
  const path=world?p.peer_database:p.companion_peer_database;
  if (!path || isAbsolute(path) || /[:\x00]/.test(path) || !/\.(db|sqlite3?)$/i.test(path)) return false;
  const base=realpathSync(home);
  const file=realpathSync(resolve(base,path)),rel=relative(base,file);
  if (rel.startsWith('..') || isAbsolute(rel)) return false;
  const confirmation=result.value?.structuredContent??result.value;
  if (!confirmation || typeof confirmation!=='object' || confirmation.thread_id!==p.peer_session || confirmation.recipient!==p.peer_node || !['delivered','received','received_final'].includes(confirmation.status)) return false;
  if (!['number','string'].includes(typeof confirmation.id) || !confirmation.id || typeof incoming?.text!=='string') return false;
  const db=openDb(file,{readonly:true});
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=150');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='messages' AND type='table'").get()) return false;
    const rows=db.prepare("SELECT id,created_at FROM messages WHERE id=? AND thread_id=? AND kind='chat' AND direction='out' AND status IN ('sent','delivered') AND text=? AND created_at BETWEEN ? AND ? LIMIT 2").all(confirmation.id,p.peer_session,incoming.text,at-900,at);
    if(rows.length!==1) return false;
    const kind=confirmation.kind || '原文转达';
    if (!(reported?['现场回报','到达报信']:['原文转达','协商反馈']).includes(kind)) return false;
    if (reported && (!st.observedAt || at-st.observedAt>120 || !st.lastBody?.where || !incoming.text.includes(st.lastBody.where))) return false;
    if (kind==='协商反馈' && !db.prepare("SELECT 1 FROM messages WHERE id=? AND thread_id=? AND direction='in' AND kind='chat' AND status IN ('received','received_final') AND created_at BETWEEN ? AND ? AND text=?").get(confirmation.reply_id??null,p.peer_session,at-900,rows[0].created_at,incoming.text)) return false;
    return observeReceipt(st.tide.db,{kind,stamp:rows[0].created_at,id:String(rows[0].id),text:incoming.text,recipient:p.peer_node});
  } finally { db.close(); }
}

export function roster(text) {
  const [title,...lines]=String(text||'').split(/\r?\n/);
  const m=/^好友（(\d{1,3})\/(\d+)）：$/.exec(title.trim());
  if (!m || +m[1]>+m[2] || /截断|省略|未完整/.test(title)) return null;
  const ids=lines.slice(0,+m[1]).map(line=>/^· [^#\n]{1,36}#(\d{1,12}) —— .+$/.exec(line)?.[1]);
  if (ids.includes(undefined) || new Set(ids).size!==+m[1] || /^· .+#\d+ —— /.test(lines[+m[1]]||'')) return null;
  return ids;
}

function goals(db,t) {
  return db.prepare("SELECT * FROM agreements WHERE status='待定' AND verification IN ('新增好友','结识新友','拓展社交','持续交往','双向交谈') AND (deadline=0 OR deadline>=?) ORDER BY created,id").all(t);
}
export function needed(st,t) {
  if (st.rosterBusy || t-(st.lastAttempt||0)<60) return false;
  const last=JSON.parse(st.tide.db.prepare("SELECT v FROM tide_bridge WHERE k='friends'").get()?.v||'{}').at||0;
  return goals(st.tide.db,t).some(x=>x.verification==='新增好友' && (!x.baseline || t-last>=(x.deadline && x.deadline-t<900 ? 60 : 900)));
}
export function reconcile(st, t, kin, ids=null) {
  const db=st.tide.db;
  for (const row of goals(db,t)) {
    const start=Math.max(row.created,row.verify_from);
    if (start>t) continue;
    if (row.verification==='新增好友') {
      if (!ids) continue;
      if (!row.baseline) {db.prepare('UPDATE agreements SET baseline=? WHERE id=?').run(JSON.stringify(ids),row.id); continue;}
      const excluded=new Set([...JSON.parse(row.baseline),String(kin)]);
      for (const id of ids) if (!excluded.has(id) && claim(db,row,'friend:'+id,t,'好友名单新增 #'+id)) break;
    } else {
      const prior=db.prepare("SELECT DISTINCT fish FROM social_log WHERE at<? AND kind IN ('in','out')").all(start).map(r=>r.fish);
      const proof=social.proof(db,{check:row.verification},start,t,prior,[String(kin)]);
      if (proof) {
        const fish=proof.match(/#(\d+)/)?.[1];
        const mark=db.prepare("SELECT max(at) AS at FROM social_log WHERE fish=? AND at BETWEEN ? AND ?").get(fish,start,t);
        if (mark?.at) claim(db,row,'social:'+fish+':'+mark.at,t,proof);
      }
    }
  }
  if (ids) {
    st.roster='好友 '+ids.length+' 位';
    db.prepare("INSERT OR REPLACE INTO tide_bridge VALUES('friends',?)").run(JSON.stringify({at:t,ids}));
  }
}

