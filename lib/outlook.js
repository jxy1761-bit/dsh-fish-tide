/**
 * 潮汐 · 面板与下一次决策的只读投影（由 AstrBot 潮汐 outlook.py 忠实移植）。
 * 依赖：bridge.read/put（bridge.js 存在时优先调用，否则在 tide_bridge 表上做等价读写）、
 * budget.BASE（缺省回退 300，与 budget.py 一致）。
 */
let bridgeMod = null;
let budgetMod = null;
try { bridgeMod = await import('./bridge.js'); } catch { /* bridge.js 尚未移植 */ }
try { budgetMod = await import('./budget.js'); } catch { /* budget.js 尚未移植 */ }
const FALLBACK_BASE = 300;
const baseFloor = () => (budgetMod && typeof budgetMod.BASE === 'number' ? budgetMod.BASE : FALLBACK_BASE);

function bridgeRead(db, k) {
  if (bridgeMod && typeof bridgeMod.read === 'function') return bridgeMod.read(db, k);
  const row = db.prepare('select v from tide_bridge where k=?').get(k);
  return row && row.v !== null && row.v !== undefined ? JSON.parse(row.v) : {};
}
function bridgePut(db, k, v) {
  if (bridgeMod && typeof bridgeMod.put === 'function') return bridgeMod.put(db, k, v);
  db.prepare('insert or replace into tide_bridge values(?,?)').run(k, JSON.stringify(v));
}

/** Python round(x, digits) 的半偶舍入（与 CPython 对浮点的十进制舍入一致）。 */
function pyRound(x, digits = 0) {
  if (!Number.isFinite(x)) return x;
  const ax = Math.abs(x);
  if (ax >= 1e21) return x;
  const text = ax.toFixed(Math.min(100, digits + 25));
  const dot = text.indexOf('.');
  const ip = dot < 0 ? text : text.slice(0, dot);
  const fp = dot < 0 ? '' : text.slice(dot + 1);
  const keep = fp.slice(0, digits);
  const rest = fp.slice(digits);
  let n = BigInt(ip + keep);
  const first = rest.length ? rest[0] : '0';
  const hasTail = /[1-9]/.test(rest.slice(1));
  if (first > '5' || (first === '5' && hasTail)) n += 1n;
  else if (first === '5' && !hasTail && n % 2n === 1n) n += 1n;
  const value = Number(n) / 10 ** digits;
  return x < 0 ? -value : value;
}
function asMap(v) {
  if (v instanceof Map) return v;
  return new Map(Object.entries(v || {}));
}

/**
 * 对比近 30 天已核实的结果，缺失回应绝不解释为损失（对应 outlook.py experience）。
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} now Unix 秒
 * @param {string|number|boolean} peer 非 0 时仅统计串门约定
 * @returns {Record<string, number>} status → count
 */
export function experience(db, now, peer) {
  const rows = db.prepare(
    `SELECT l.status AS status, count(*) AS n FROM life l JOIN agreement_info a ON a.id=l.id
    WHERE l.kind IN ('约定','串门约定') AND (?=0 OR l.kind='串门约定')
    AND (l.status='完成' AND json_extract(a.info,'$.settled') BETWEEN ? AND ?
    OR l.status='失约' AND l.id IN (SELECT id FROM breaches WHERE stamp BETWEEN ? AND ?))
    GROUP BY l.status`,
  ).all(Math.trunc(Number(peer)), now - 30 * 86400, now, now - 30 * 86400, now);
  const out = {};
  for (const r of rows) out[r.status] = r.n;
  return out;
}

/**
 * 区分观察、假设推演与已结算证据的经验（对应 outlook.py describe）。
 * @param {object} v 当前视图
 * @param {object} review 约定复盘
 * @param {{peer?: boolean}} [opts]
 * @returns {{feeling:string, reason:string, forecast:string, lessons:string[], load:number}}
 */
export function describe(v, review, { peer = false } = {}) {
  const cash = v.cash;
  const pressure = v.extra + review.penalty + review.urgency + Math.min(12, 3 * v.pressure);
  const risks = [];
  const lessons = [];
  let forecast = '';
  if (cash !== null && cash !== undefined) {
    if (cash < v.floor) {
      risks.push(`距基本储备还差${v.shortfall}贝，临时有需要时可调动的钱少`);
    } else if (v.free < 0) {
      risks.push(`基本储备已够，距离当前规划还差${-v.free}贝`);
    }
    if (v.spent) {
      const net = cash - v.spent;
      forecast = (
        `现有${cash}贝。假设未来24小时重复已见的${v.spent}贝支出且没有收入，`
        + (net >= 0 ? `会剩${net}贝` : `还缺${-net}贝才能支付`)
        + '。若另有100贝低保到账，'
        + (net >= -100 ? `会剩${net + 100}贝` : `仍差${-net - 100}贝`)
        + '。仅推演，未记账。'
      );
    }
    if (v.earnings && v.free < 0) {
      const minutes = Math.floor((-v.free * v.work_minutes + v.earnings - 1) / v.earnings);
      lessons.push(
        `按自己近7天结算的${v.work_minutes}分钟、${v.earnings}贝工钱，补齐规划差额约合${minutes}分钟劳动，机会与报酬可能不同`
      );
    }
  }
  if (cash !== null && cash !== undefined && v.recovery && cash >= v.floor) {
    risks.push('储备刚恢复，过去的紧张正逐渐缓解');
  }
  if (v.body_load) risks.push('身体不舒服，体力也有成本');
  if (review.count) risks.push(`有${review.count}项失约尚未补救，心情缓过来后现实影响仍在`);
  if (review.nearest !== null && review.nearest !== undefined && review.nearest <= 180) {
    risks.push(`最近期限只剩${review.nearest}分钟，路程和等待会挤占余量`);
  }
  if (v.extra && cash !== null && cash !== undefined && cash < v.floor) {
    risks.push('缺口持续了一段时间');
  }
  if (review.nearest !== null && review.nearest !== undefined && review.nearest <= 180) {
    const room = review.nearest - 30;
    forecast += (
      ' 若再等30分钟，最近期限'
      + (room > 0 ? `还剩${room}分钟` : '将到达或已超过')
      + '，尚未扣除执行所需时间。'
    );
  }
  if (v.income > 0 && !peer) {
    lessons.push(
      `过去24小时自己的劳动已经带来${v.income}贝，`
      + (v.income >= v.spent
        ? `比同期已知支出多${v.income - v.spent}贝`
        : `与已知支出还差${v.spent - v.income}贝`)
      + '，低保另算'
    );
  }
  const shifts = v.shifts_seen === undefined || v.shifts_seen === null ? [0, 0] : v.shifts_seen;
  const total = shifts[0], missed = shifts[1];
  if (total >= 2) {
    lessons.push(
      `近7天${total}班有${missed}班漏单，`
      + (missed
        ? '并行安排可能分散精力，过去的原因未必适用于这次'
        : '这些班次都处理完了，过去留出的时间可作参照')
    );
  }
  const purchases = asMap(v.purchases);
  const bought = asMap(v.bought_cost);
  const repetitions = [];
  for (const [name, n] of purchases) {
    if (n > 1 && bought.get(name) >= v.floor / 20) {
      repetitions.push(`${name}×${n}笔合计${bought.get(name)}贝`);
    }
  }
  if (repetitions.length) {
    lessons.push(
      '近7天同名购入多次（'
      + repetitions.slice(0, 3).join('、')
      + '），消耗或送出也可能合理，添置耐用品时现有库存比购买印象更可靠'
    );
  }
  const closed = asMap(review.outcomes);
  if (closed.get('完成')) {
    lessons.push(`近30天有${closed.get('完成')}项靠实际结果兑现，曾经有办法把计划变成结果`);
  }
  const missedClosed = closed.get('失约') === undefined ? 0 : closed.get('失约');
  if (missedClosed >= 2) {
    lessons.unshift(`近30天仍有${missedClosed}项失约，重新估计所需时间比照搬上次的预期更可靠`);
  }
  let feeling = pressure >= 60
    ? '余地很少，几件事可能相互挤压'
    : pressure >= 35
      ? '负担持续占着心思，拖延的代价明显'
      : pressure >= 20
        ? '有些不踏实，选择的余地在变小'
        : pressure >= 8
          ? '有所挂念，仍有调整空间'
          : pressure
            ? '略有牵挂'
            : cash !== null && cash !== undefined
              ? '眼下还有余地'
              : '';
  if (
    cash !== null && cash !== undefined
    && v.recovery
    && cash >= v.floor
    && v.free >= 0
    && !review.count
  ) {
    feeling = '之前的紧张在松动，手头渐渐有了余地';
  }
  if (!risks.length && !pressure && v.reward) {
    feeling = '努力已有回报，心里多了些底气';
  }
  return {
    feeling,
    reason: risks.slice(0, 5).join('；'),
    forecast,
    lessons,
    load: pyRound(pressure, 1),
  };
}

/**
 * 只在稳定、可观察的财务恢复期内保留有界余压（对应 outlook.py recovery）。
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} key 绑定键
 * @param {number} now Unix 秒
 * @param {number} last 上次检查秒
 * @param {number} spend 最近支出窗口秒数
 * @param {number} idle 最近空闲窗口秒数
 * @param {number} cash 当前余额
 * @param {{net?: number|null, floor?: number|null}} [opts]
 */
export function recovery(db, key, now, last, spend, idle, cash, { net = null, floor = null } = {}) {
  const tag = 'relief:' + key;
  const previous = bridgeRead(db, tag) || {};
  let remaining = previous.points === undefined || previous.points === null ? 0 : previous.points;
  const floorValue = floor === null || floor === undefined ? baseFloor() : floor;
  if (cash >= floorValue) {
    const hasNet = net !== null && net !== undefined;
    const active = hasNet ? net > 0 : (spend >= 3600 || idle >= 3600);
    if (active) {
      const points = hasNet ? net : Math.floor(spend / 3600) * 2 + Math.floor(idle / 3600) * 3;
      remaining = Math.max(remaining, Math.min(12, points / 2));
    } else if (0 < now - last && now - last <= 240) {
      remaining = Math.max(0, remaining - (now - last) / 1200);
    }
  }
  const oldPoints = previous.points === undefined ? 0 : previous.points;
  if (remaining !== oldPoints) {
    bridgePut(db, tag, { points: remaining });
  }
}

