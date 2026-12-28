/**
 * 潮汐 · 纪念日/重要日期（移植自 AstrBot 潮汐 shared_days.py 的日期管理，纯陪伴版）。
 */
import { openDb } from './db.js';
import { ZONE_OFFSET } from './tide.js';

const DDL = `
CREATE TABLE IF NOT EXISTS dates(
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, date TEXT NOT NULL, yearly INTEGER DEFAULT 0, note TEXT DEFAULT '', created REAL NOT NULL);
`;

export function parseDate8(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}
export function today8(now) { const d = new Date((now + ZONE_OFFSET) * 1000); return d.toISOString().slice(0, 10); }
function dayNumber(iso) { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; }
/** 下一次发生日期与天数；yearly 的 2 月 29 日按 3 月 1 日处理（次年）。 */
export function nextOccurrence(iso, yearly, todayIso) {
  if (!yearly) { const delta = dayNumber(iso) - dayNumber(todayIso); return { next: iso, days: delta }; }
  const [ty] = todayIso.split('-').map(Number);
  const [, mo, d] = iso.split('-').map(Number);
  for (let y = ty; y <= ty + 8; y++) {
    const dt = new Date(Date.UTC(y, mo - 1, d));
    const y2 = dt.getUTCFullYear(), m2 = dt.getUTCMonth() + 1, d2 = dt.getUTCDate();
    const cand = `${String(y2).padStart(4, '0')}-${String(m2).padStart(2, '0')}-${String(d2).padStart(2, '0')}`;
    const delta = dayNumber(cand) - dayNumber(todayIso);
    if (delta >= 0) return { next: cand, days: delta };
  }
  return { next: iso, days: 0 };
}

export class Dates {
  constructor(path) { this.db = openDb(path); this.db.exec(DDL); }
  close() { try { this.db.close(); } catch { /* ignore */ } }
  add(title, date, yearly, note, now) {
    const t = String(title || '').trim().slice(0, 80);
    const d = parseDate8(date);
    if (!t) throw new Error('日期标题不能为空');
    if (!d) throw new Error('日期格式应为 YYYY-MM-DD');
    const r = this.db.prepare('INSERT INTO dates(title,date,yearly,note,created) VALUES(?,?,?,?,?)').run(t, d, yearly ? 1 : 0, String(note || '').slice(0, 200), now);
    return Number(r.lastInsertRowid);
  }
  remove(id) { return this.db.prepare('DELETE FROM dates WHERE id=?').run(id).changes > 0; }
  list(now) {
    const today = today8(now);
    return this.db.prepare('SELECT * FROM dates ORDER BY id DESC').all().map(row => {
      const occ = nextOccurrence(row.date, row.yearly, today);
      return { ...row, next: occ.next, days: occ.days, passed: !row.yearly && occ.days < 0 };
    }).sort((a, b) => a.days - b.days);
  }
  upcoming(now, within = 14) {
    return this.list(now).filter(x => x.days >= 0 && x.days <= within);
  }
}
export { dayNumber };
