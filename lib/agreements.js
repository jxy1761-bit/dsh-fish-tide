import {initialize} from './verification.js';
/**
 * 潮汐 · 约定记录（由 AstrBot 潮汐 agreements.py / life.py 的约定生命周期移植的纯陪伴版）。
 * 状态：待定 → 已完成 / 已取消 / 免罚待复核（无证据到期）→ 已归档（截止 7 天后仍缺证据）/ 已失约（确认失约）→ 已补救。
 * 已确认失约按 临时 2、正式 6、重要 10 点计入压力，累计上限 24 点（由 Tide.adjustBreach 执行）。
 */
import { openDb } from './db.js';
import { ZONE_OFFSET } from './tide.js';

export const AGREE_KINDS = ['日常', '习惯', '临时', '正式', '重要'];
export const POINTS = { 日常: 2, 习惯: 2, 临时: 2, 正式: 6, 重要: 10 };

export function format8(t) {
  if (!t) return '';
  const d = new Date((t + ZONE_OFFSET) * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
/** 解析面板/命令里的截止时间（UTC+8）：YYYY-MM-DD HH:MM 或 YYYY-MM-DD。 */
export function parseDeadline(text) {
  const s = String(text || '').trim();
  if (!s) return 0;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(s);
  if (!m) return NaN;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), hh = m[4] === undefined ? 23 : Number(m[4]), mm = m[5] === undefined ? 59 : Number(m[5]);
  const dt = new Date(Date.UTC(y, mo - 1, d, hh, mm));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || hh > 23 || mm > 59) return NaN;
  return dt.getTime() / 1000 - ZONE_OFFSET;
}

const DDL = `
CREATE TABLE IF NOT EXISTS agreements(
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, note TEXT DEFAULT '', kind TEXT NOT NULL,
 deadline REAL DEFAULT 0, created REAL NOT NULL, status TEXT NOT NULL, evidence TEXT DEFAULT '',
 closed REAL DEFAULT 0, points INTEGER DEFAULT 0, review_until REAL DEFAULT 0);
`;

export class Agreements {
  constructor(path,days=14) {
    this.db=openDb(path); this.db.exec(DDL); initialize(this.db); this.retention=days*86400;
    if(!this.db.prepare('PRAGMA table_info(agreements)').all().some(c=>c.name==='manual'))this.db.exec('ALTER TABLE agreements ADD COLUMN manual INTEGER NOT NULL DEFAULT 0');
  }
  close() { try { this.db.close(); } catch { /* ignore */ } }
  get(id) { return this.db.prepare('SELECT * FROM agreements WHERE id=?').get(id); }

  add({ title, verification='', target='', recipient='', manual=false, deadline = 0, kind = '日常', note = '' }, now) {
    const t = String(title || '').trim().slice(0, 200);
    if (!t) throw new Error('约定内容不能为空');
    if (!AGREE_KINDS.includes(kind)) kind = '日常';
    if (Number.isNaN(Number(deadline))) throw new Error('截止时间格式无效');
    const r = this.db.prepare('INSERT INTO agreements(title,note,kind,deadline,created,status,manual,verification,target,recipient,verify_from) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(t, String(note || '').slice(0, 400), kind, Number(deadline) || 0, now, '待定',manual?1:0,verification,target,recipient,now);
    return Number(r.lastInsertRowid);
  }
  edit(id, patch = {}, now = Date.now() / 1000) {
    const row = this.get(id);
    if (!row || ['已完成', '已取消', '已归档'].includes(row.status)) return false;
    const title = patch.title !== undefined ? String(patch.title).trim().slice(0, 200) : row.title;
    if (!title) return false;
    const kind = patch.kind !== undefined && AGREE_KINDS.includes(patch.kind) ? patch.kind : row.kind;
    const note = patch.note !== undefined ? String(patch.note).slice(0, 400) : row.note;
    let deadline = row.deadline;
    if (patch.deadline !== undefined) { const d = parseDeadline(patch.deadline); if (Number.isNaN(d)) return false; deadline = d; }
    const status = patch.deadline !== undefined && row.status === '免罚待复核' ? '待定' : row.status;
    const verification=patch.verification??row.verification, target=patch.target??row.target, recipient=patch.recipient??row.recipient;
    const reset=title!==row.title || verification!==row.verification || target!==row.target || recipient!==row.recipient;
    this.db.prepare('UPDATE agreements SET title=?,kind=?,note=?,deadline=?,status=?,review_until=?,verification=?,target=?,recipient=?,verify_from=?,baseline=? WHERE id=?').run(title, kind, note, deadline, status, status === '免罚待复核' ? row.review_until : 0, verification,target,recipient,reset?now:row.verify_from,reset?'':row.baseline,id);
    return true;
  }
  complete(id, now, evidence = '管理员确认完成') {
    const row = this.get(id);
    if (!row || !['待定', '免罚待复核'].includes(row.status)) return false;
    this.db.prepare("UPDATE agreements SET status='已完成', evidence=?, closed=?, review_until=0 WHERE id=?").run(evidence, now, id);
    return true;
  }
  cancel(id, now) {
    const row = this.get(id);
    if (!row || !['待定', '免罚待复核'].includes(row.status)) return false;
    this.db.prepare("UPDATE agreements SET status='已取消', closed=?, review_until=0 WHERE id=?").run(now, id);
    return true;
  }
  confirmBreach(id, tide, now) {
    const row = this.get(id);
    if (!row || !['待定', '免罚待复核'].includes(row.status)) return { ok: false };
    const points = POINTS[row.kind] || 2;
    const used = tide.adjustBreach(now, points);
    this.db.prepare("UPDATE agreements SET status='已失约', points=?, closed=?, evidence=? WHERE id=?").run(used, now, `确认失约，计入压力 ${used} 点`, id);
    return { ok: true, points, used };
  }
  remedy(id, tide, now) {
    const row = this.get(id);
    if (!row || row.status !== '已失约') return false;
    tide.adjustBreach(now, -(row.points || 0));
    this.db.prepare("UPDATE agreements SET status='已补救', points=0, evidence=evidence || '；已补救' WHERE id=?").run(id);
    return true;
  }
  revokeBreach(id, tide, now) {
    const row = this.get(id);
    if (!row || row.status !== '已失约') return false;
    tide.adjustBreach(now, -(row.points || 0));
    this.db.prepare("UPDATE agreements SET status='待定', points=0, evidence=evidence || '；已撤销失约' WHERE id=?").run(id);
    return true;
  }
  /** 到期检查：无证据到期进入“免罚待复核”，截止 7 天后仍缺证据则“免罚归档”。 */
  sweep(now) {
    this.db.prepare("UPDATE agreements SET status='已归档',closed=? WHERE manual=1 AND deadline=0 AND status='待定' AND created<=?").run(now,now-this.retention);
    const changed = [];
    const due = this.db.prepare("SELECT * FROM agreements WHERE status='待定' AND deadline>0 AND deadline<?").all(now);
    for (const row of due) {
      this.db.prepare("UPDATE agreements SET status='免罚待复核', review_until=? WHERE id=?").run(row.deadline + 7 * 86400, row.id);
      changed.push({ id: row.id, title: row.title, status: '免罚待复核' });
    }
    const gone = this.db.prepare("SELECT * FROM agreements WHERE status='免罚待复核' AND review_until>0 AND review_until<?").all(now);
    for (const row of gone) {
      this.db.prepare("UPDATE agreements SET status='已归档' WHERE id=?").run(row.id);
      changed.push({ id: row.id, title: row.title, status: '已归档' });
    }
    return changed;
  }
  list(now) {
    return this.db.prepare("SELECT * FROM agreements WHERE status!='已归档' ORDER BY CASE status WHEN '待定' THEN 0 WHEN '免罚待复核' THEN 1 WHEN '已失约' THEN 2 ELSE 3 END, deadline=0, deadline, id DESC").all().map(row => ({
      ...Object.fromEntries(Object.entries(row).filter(([k])=>!['recipient','baseline','verify_from'].includes(k))),
      deadline_text: row.deadline ? format8(row.deadline) : '未设截止',
      overdue: row.deadline > 0 && now > row.deadline && ['待定', '免罚待复核', '已失约'].includes(row.status),
    }));
  }
  brief(now, limit = 6) {
    const rows = this.db.prepare("SELECT * FROM agreements WHERE status IN ('待定','免罚待复核','已失约') ORDER BY deadline=0, deadline, id LIMIT ?").all(limit);
    return rows.map(row => {
      const due = row.deadline ? (now > row.deadline ? '已过期' : '截止 ' + format8(row.deadline)) : '未设截止';
      return `#${row.id} ${row.title}（${row.kind}，${due}，${row.status}）`;
    });
  }
}
