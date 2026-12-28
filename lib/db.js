/** 潮汐 · 本地 SQLite 连接与作用域工具（自包含，不依赖潮笺插件目录）。 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';

export function sha256(value) { return createHash('sha256').update(String(value), 'utf8').digest('hex'); }
export function openDb(path, { readonly = false } = {}) {
  if (readonly) return new DatabaseSync(path, { readOnly: true });
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2000;');
  return db;
}
export function scopeOf(ownerSession, conversationId, personaId) {
  if (!ownerSession || !conversationId || !personaId) return null;
  return sha256(JSON.stringify([ownerSession, conversationId, personaId]));
}
