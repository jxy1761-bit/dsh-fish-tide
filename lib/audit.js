/**
 * 潮汐 · 本地投递后补审队列（由 AstrBot 潮汐 audit_queue.py 逐条移植）。
 * 恢复流程只能结算约定，不能结算情绪或工具调用；只保留等待决策所需的短时证据。
 * SQLite 表名/列名与 Python 原版一致，时间使用 Unix 秒。
 */
import { openDb, sha256 } from './db.js';
import { settle } from './balance.js';

/** Python json.dumps 兼容序列化（默认分隔符 ', ' / ': '，ensure_ascii=False）。 */
function escapePyString(s, ensureAscii) {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const code = s.charCodeAt(i);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20) out += '\\u' + code.toString(16).padStart(4, '0');
    else if (ensureAscii && code >= 0x7f) out += '\\u' + code.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + '"';
}
function pyJsonDumps(v, ensureAscii = false) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : (Number.isNaN(v) ? 'NaN' : (v > 0 ? 'Infinity' : '-Infinity'));
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string') return escapePyString(v, ensureAscii);
  if (Array.isArray(v)) return '[' + v.map((x) => pyJsonDumps(x, ensureAscii)).join(', ') + ']';
  if (typeof v === 'object') return '{' + Object.keys(v).filter((k) => v[k] !== undefined).map((k) => escapePyString(k, ensureAscii) + ': ' + pyJsonDumps(v[k], ensureAscii)).join(', ') + '}';
  return 'null';
}
/** Python len()：按 Unicode 码点计数。 */
function clen(s) { return [...String(s)].length; }
/** Python str() 对标量的字符串化。 */
function pyStr(v) {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  return String(v);
}

/**
 * 只解析管理员明确指定的 provider（要求具备 text_chat 能力）。
 * 对应 Python: audit_queue.py resolve(context, model)。
 */
export function resolve(context, model) {
  if (!model) return null;
  let provider = null;
  if (context && typeof context.get_provider_by_id === 'function') provider = context.get_provider_by_id(model);
  else if (context && typeof context.getProviderById === 'function') provider = context.getProviderById(model);
  if (!provider) return null;
  return (typeof provider.text_chat === 'function' || typeof provider.textChat === 'function') ? provider : null;
}

/**
 * 创建补审队列表和只覆盖待处理载荷的索引。
 * 对应 Python: audit_queue.py setup(path)。
 */
export function setup(path) {
  const db = openDb(path);
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS tide_inbox(
          k TEXT PRIMARY KEY, source TEXT, stamp REAL, due REAL, tries INTEGER,
          status TEXT, payload TEXT, issue TEXT, result TEXT, provider TEXT)`);
    db.exec("CREATE INDEX IF NOT EXISTS tide_retry ON tide_inbox(due) WHERE payload<>''");
  } finally { db.close(); }
}

/**
 * 复用投递日志的源作用域键（sha256(source|mid)）。
 * 对应 Python: audit_queue.py ident(source, mid)。
 */
export function ident(source, mid) {
  return sha256(source + '|' + pyStr(mid));
}

/**
 * 投递后、入内存队列前落盘；仅记录来自用户/串门的短载荷且要求到达日志存在且结果日志不存在。
 * 对应 Python: audit_queue.py put(path, job)。
 * job 为 9 元组：[source, mid, text, reply, history, at, channel, ids, delivered]。
 */
export function put(path, job) {
  const [source, mid, text, reply, history, at, channel, ids, delivered] = job;
  const key = ident(source, mid);
  if ((source !== '用户' && source !== '串门') || Math.max(clen(text), clen(reply)) > 4000) return true;
  const payload = pyJsonDumps([source, pyStr(mid), text, reply, history, at, channel, [...ids], delivered], false);
  const db = openDb(path);
  try {
    const changes = db.prepare(`INSERT OR IGNORE INTO tide_inbox
           SELECT ?,?,?,?,0,'排队',?,'','','' WHERE EXISTS(SELECT 1 FROM journal WHERE k=?)
           AND NOT EXISTS(SELECT 1 FROM journal WHERE k=?)`)
      .run(key, source, delivered, delivered + 90, payload, key + 'arrival', key + 'result').changes;
    return changes === 1;
  } finally { db.close(); }
}

/**
 * 租出一条到期的补审任务；中断的评估会再次变为可领取，超窗/达上限则转人工核对。
 * 对应 Python: audit_queue.py take(path, now)。
 */
export function take(path, now) {
  const db = openDb(path);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM tide_inbox WHERE stamp<?').run(now - 7 * 86400);
      if (db.prepare("SELECT 1 AS x FROM sqlite_master WHERE name='tide_sights'").get()) {
        db.prepare('DELETE FROM tide_sights WHERE at<?').run(now - 86400);
      }
      db.prepare("UPDATE tide_inbox SET payload='',status='待人工核对',issue='超出补审窗口，免罚' WHERE payload<>'' AND stamp<?").run(now - 86400);
      const row = db.prepare("SELECT k,payload FROM tide_inbox WHERE payload<>'' AND due<=? ORDER BY due LIMIT 1").get(now);
      if (!row) { db.exec('COMMIT'); return null; }
      const k = row.k;
      const done = db.prepare("SELECT entry FROM journal WHERE k=? AND EXISTS (select 1 from tide_inbox where k=? and status='排队')").get(k + 'result', k);
      if (done) {
        let entry = null;
        try { entry = JSON.parse(done.entry); } catch { entry = null; }
        if (entry && entry.status === '已判断') {
          db.prepare("UPDATE tide_inbox SET payload='',status='已判断' WHERE k=?").run(k);
          db.exec('COMMIT');
          return null;
        }
      }
      const triesRow = db.prepare('SELECT tries FROM tide_inbox WHERE k=?').get(k);
      if (triesRow.tries >= 4) {
        db.prepare("UPDATE tide_inbox SET payload='',status='待人工核对',issue='补审已达上限，免罚' WHERE k=?").run(k);
        db.exec('COMMIT');
        return null;
      }
      db.prepare('UPDATE tide_inbox SET due=?, tries=tries+1 WHERE k=?').run(now + 180, k);
      db.exec('COMMIT');
      return JSON.parse(row.payload);
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
  } finally { db.close(); }
}

/**
 * 结束或延后一条投递任务；恢复模式只回填仍可安全应用的证据（调用 life.settle）。
 * 对应 Python: audit_queue.py finish(path, key, result, change, provider, recovery, now)。
 */
export function finish(path, key, result, change, provider, recovery, now) {
  change = change || {};
  const db = openDb(path);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const item = db.prepare("SELECT tries,source,stamp FROM tide_inbox WHERE k=? AND payload<>''").get(key);
      if (!item) { db.exec('COMMIT'); return null; }
      const n = item.tries, source = item.source, stamp = item.stamp;
      let status = result[1];
      let issue = status === '已判断' ? '' : status;
      let memo = '';
      if (change.ambiguous && !recovery) issue = '责任与登记结果不一致';
      if (result[0] === null || result[0] === undefined || (!recovery && (result[0] === 'U' || change.ambiguous))) {
        if (n < 4 && now - stamp < 86400) {
          const delay = [60, 240, 900, 3600][n];
          db.prepare("UPDATE tide_inbox SET status='等候补审',issue=?,provider=?,due=? WHERE k=?")
            .run(issue ?? null, provider ?? null, now + delay, key);
          db.exec('COMMIT');
          return null;
        }
        status = '待人工核对';
      } else if (recovery) {
        status = '已补审';
        const info = change.info || {};
        if (['失约', '修改', '取消'].includes(change.op) || result[0] === 'U') {
          status = '待人工核对';
          issue = '延迟结果不改旧约或追罚';
        } else if (db.prepare('SELECT 1 AS x FROM life WHERE id=?').get(key)) {
          memo = '已存在';
        } else if (change.op === '新增' && db.prepare("SELECT 1 AS x FROM life WHERE kind=? AND created>? AND created<=? AND status IS NOT NULL")
          .get(source === '用户' ? '约定' : '串门约定', stamp, now)) {
          status = '待人工核对';
          issue = '已有后续安排，避免旧约覆盖或重建';
        } else {
          if (Object.keys(info).length) {
            info.recovered = true;
            info.level = '临时';
            info.no_fault = true;
          }
          memo = settle(db, key, change, now, source === '用户' ? '约定' : '串门约定');
        }
      } else {
        const receipt = db.prepare('SELECT entry FROM journal WHERE k=?').get(key + 'result');
        if (receipt) {
          try { memo = JSON.parse(receipt.entry).promise ?? ''; } catch { memo = ''; }
        }
      }
      const finalIssue = issue ?? '';
      db.prepare(`UPDATE tide_inbox SET status=?,issue=CASE WHEN ?='' THEN issue ELSE ? END,
          payload='',result=?,provider=? WHERE k=?`)
        .run(status ?? null, finalIssue, finalIssue, memo ?? null, provider ?? null, key);
      db.exec('COMMIT');
      return null;
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
  } finally { db.close(); }
}

/**
 * 只返回计数、标签与时间；绝不暴露待处理文本或模型键。
 * 对应 Python: audit_queue.py panel(path)。
 */
export function panel(path) {
  const now = Date.now() / 1000;
  const db = openDb(path);
  let rows, legacy;
  try {
    rows = db.prepare(`SELECT source,stamp,tries,status,issue,result,provider,due
                        FROM tide_inbox WHERE stamp>=? ORDER BY stamp DESC`)
      .all(now - 86400)
      .map((r) => ({ source: r.source, stamp: r.stamp, tries: r.tries, status: r.status, issue: r.issue, result: r.result, provider: r.provider, due: r.due }));
    legacy = db.prepare(`SELECT json_extract(entry,'$.source') source,json_extract(entry,'$.t') stamp,
                        json_extract(entry,'$.status') issue,'历史未判定' status
                        FROM journal WHERE json_extract(entry,'$.t')>=?
                        AND json_extract(entry,'$.kind')='result' AND json_extract(entry,'$.label')='未判定'
                        AND NOT EXISTS (SELECT 1 FROM tide_inbox WHERE tide_inbox.k=substr(journal.k,1,64))
                        ORDER BY id DESC LIMIT 100`)
      .all(now - 86400)
      .map((r) => ({ source: r.source, stamp: r.stamp, issue: r.issue, status: r.status }));
  } finally { db.close(); }
  const waiting = rows.filter((r) => r.status === '排队' || r.status === '等候补审').length;
  const fixed = rows.filter((r) => r.status === '已补审').length;
  const openCount = rows.filter((r) => r.status === '待人工核对').length;
  const recent = [...rows, ...legacy].filter((r) => r.status !== '已判断' || r.result).slice(0, 12);
  const providerRow = rows.find((r) => r.provider);
  return {
    total: rows.length,
    waiting,
    fixed,
    review: openCount,
    legacy: legacy.length,
    provider: providerRow ? providerRow.provider : '',
    recent,
  };
}
