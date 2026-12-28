/**
 * 潮汐 · 潮间日记（移植自 AstrBot 潮汐 companion_diary / reader.py）。
 * 只读展示已有文件：每天一份 UTF-8 Markdown，文件名为 YYYY-MM-DD.md，每篇最多 1 MiB。
 * 读取不扫描子目录，追加权限单独授权。
 */
import { readdir, readFile, lstat as stat } from 'node:fs/promises';
import { resolve, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';

const NAME = /^(\d{4})-(\d{2})-(\d{2})\.md$/;
const MAX_BYTES = 1024 * 1024;

function validDate(name) {
  const m = NAME.exec(name);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}
export function resolveDiaryFolder(folder) {
  const f = String(folder || '').trim();
  if (!f) return null;
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  return isAbsolute(f) ? resolve(f) : resolve(home, f);
}

export async function listDays(folder) {
  const root = resolveDiaryFolder(folder);
  if (!root) return { folder: '', days: [], error: '' };
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); }
  catch { return { folder: root, days: [], error: '日记目录不可读或不存在' }; }
  const days = [];
  for (const e of entries) {
    if (!e.isFile()) continue;
    const date = validDate(e.name);
    if (!date) continue;
    try { const st = await stat(join(root, e.name)); if (!st.isFile() || st.nlink !== 1 || st.size > MAX_BYTES) continue; } catch { continue; }
    days.push({ date, name: e.name });
  }
  days.sort((a, b) => (a.date < b.date ? 1 : -1));
  return { folder: root, days, error: '' };
}

export async function readDay(folder, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return { ok: false, error: '日期格式应为 YYYY-MM-DD' };
  const root = resolveDiaryFolder(folder);
  if (!root) return { ok: false, error: '尚未设置日记目录' };
  const name = date + '.md';
  if (!validDate(name)) return { ok: false, error: '日期无效' };
  const file = join(root, name);
  try {
    const st = await stat(file);
    if (!st.isFile() || st.nlink !== 1) return { ok: false, error: '不是普通文件' };
    if (st.size > MAX_BYTES) return { ok: false, error: '日记超过 1 MiB，未读取' };
    let text = await readFile(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return { ok: true, date, text };
  } catch { return { ok: false, error: '这一天还没有日记或无法读取' }; }
}

/** 写日记工具：向当天文件追加一行并回读核验（成功返回固定凭据文案）。 */
export async function appendDay(folder, date, text, now) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : null;
  if (!day || !validDate(day + '.md')) return { ok: false, error: '日期格式应为 YYYY-MM-DD' };
  const line = String(text || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 1000);
  if (line.length < 1) return { ok: false, error: '日记内容不能为空' };
  const root = resolveDiaryFolder(folder);
  if (!root) return { ok: false, error: '尚未设置日记目录' };
  const file = join(root, day + '.md');
  const add = '- ' + new Date((now+28800)*1000).toISOString().slice(11,16) + ' ' + line + '\n';
  try {
    const { appendFile,mkdir } = await import('node:fs/promises');
    await mkdir(root,{recursive:true});
    let exists = true;
    try {
      const st = await stat(file);
      if (!st.isFile() || st.nlink !== 1) return { ok: false, error: '只支持独立普通文件' };
      if (st.size + Buffer.byteLength(add) > MAX_BYTES) return { ok: false, error: '日记超过 1 MiB，未写入' };
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      exists = false;
    }
    await appendFile(file, add, { encoding: 'utf8', flag: exists ? 'a' : 'ax' });
    const back = await readFile(file, 'utf8');
    if (!back.includes(add)) return { ok: false, error: '回读核验失败' };
    return { ok: true, message: `已追加并回读核验 ${day}.md。` };
  } catch (e) { return { ok: false, error: '写入失败，请检查日记目录与权限' }; }
}
