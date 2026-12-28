/**
 * 潮汐 · 饮食记录整理（由 AstrBot 潮汐 dining.py 忠实移植）。
 * 只读重建个体进食：合并加餐、关联结束回执，区分自用与请客。
 * 时间均为 Unix 秒；钟点按 UTC+8 解释（对应 Python 的 now.tzinfo）。
 * 依赖：budget.BASE（缺省回退 300，与 budget.py 一致）、drive.outlook（缺省使用同构本地实现）。
 */
const ZONE_OFFSET = 8 * 3600;

let budgetMod = null;
let driveMod = null;
try { budgetMod = await import('./budget.js'); } catch { /* budget.js 尚未移植 */ }
try { driveMod = await import('./drive.js'); } catch { /* drive.js 尚未移植 */ }
const FALLBACK_BASE = 300;
const baseFloor = () => (budgetMod && typeof budgetMod.BASE === 'number' ? budgetMod.BASE : FALLBACK_BASE);

/** Python str() 的常用子集（None/True/False）。 */
function pyStr(v) {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  return String(v);
}
/** Python round/format 的半偶舍入，避免 .5 与二进制小数偏差。 */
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
/** Python f"{x:.0f}"。 */
function pyFixed0(x) { return String(pyRound(x, 0)); }
/** Python f"{x:g}"（常用范围）。 */
function pyG(x) {
  if (!Number.isFinite(x)) return String(x);
  if (Number.isInteger(x)) return String(x);
  return String(parseFloat(x.toPrecision(6)));
}
/** Python f"{x:+}"。 */
function pySigned(x) { return (x >= 0 ? '+' : '') + pyG(x); }

function toSeconds(now) { return now instanceof Date ? now.getTime() / 1000 : Number(now); }
function stampOf(d) {
  if (d instanceof Date) return d.getTime() / 1000;
  if (typeof d === 'number') return d;
  if (d && typeof d.timestamp === 'function') return d.timestamp();
  return Number(d);
}
function entriesOf(v) {
  if (v instanceof Map) return [...v.entries()];
  return Object.entries(v || {});
}
function date8(t) { return new Date((t + ZONE_OFFSET) * 1000); }

/** 食物名称片段（对应 dining.py ITEM）。 */
export const ITEM = '[\\p{L}\\p{N}_·]{1,34}';
/** 开始进食语句（对应 dining.py START）。 */
export const START = new RegExp('^你(?:又)?(?:开始)?((?:吃|喝|加|点一)' + ITEM + ')(?:，|。|(?=\\n?$))', 'u');
/** 请客已接受语句（对应 dining.py GUEST）。 */
export const GUEST = new RegExp('^([\\p{L}\\p{N}_-]{1,26})请我((?:吃|喝|加|点一)' + ITEM + ')，我已接受。$', 'u');
/** 结束时刻片段（对应 dining.py END）。 */
export const END = /([0-2]\d:[0-5]\d) (?:结束|吃完|喝完)/;
/** 轻食关键词（对应 dining.py LIGHT）。 */
export const LIGHT = /蛋$|酸奶|甜点|水果|点心|曲奇|蛋糕|零食|饼干|冰淇淋|糖果|冰棍/;
/** 正餐关键词（对应 dining.py FULL）。 */
export const FULL = /饭|面条|碗面|粉|水饺|饺子|套餐|便当|粥|馄饨|盖浇|汉堡|包子/;
/** 已饱/不饿表述（对应 dining.py SATED）。 */
export const SATED = /^(?:没感到饿|不觉得饿|不饿|没有饥饿感|没觉得饿|还不饿|不太饿|没感觉饿|没有感到饿|饱了|很饱|吃饱了|撑了|吃撑了|饱着)$/;

/**
 * 整理近 24 小时进食记录并生成提示（对应 dining.py summarize）。
 * @param {Array<{stamp:number,text:string,kind:string}>} rows 交易/观察行
 * @param {number|Date} now 当前时间（Unix 秒或 Date）
 * @param {string} body 当前身体描述
 * @param {Array<object>} events 世界事件
 * @param {object|Map<string, Array<[any, number]>>} invites 未确认的请客提议
 * @param {object|Map<string, [number, number]>} pairs 近七天请客/被请次数
 * @param {number|null} cash 当前余额
 * @param {{floor?: number|null}} [opts]
 * @returns {{body:string, meals:Array<object>, count:number, pending:Array<object>, hint:string, repeat:boolean, uneven:number}}
 */
export function summarize(rows, now, body, events, invites, pairs, cash, { floor = null } = {}) {
  const cutoff = toSeconds(now);
  const meals = [];
  let recent_activity = 0;
  for (const tx of rows || []) {
    const at = tx.stamp;
    if (!(0 <= cutoff - at && cutoff - at < 86400)) continue;
    const fact = tx.text == null ? '' : String(tx.text);
    if (cutoff - at < 7200 && (tx.kind === '工资' || /^到了.{1,30}(?=\n?$)/.test(fact))) {
      recent_activity += 1;
    }
    const guest = GUEST.exec(fact);
    const start = START.exec(fact);
    if (!guest && !start) continue;
    const item = guest ? guest[2] : start[1];
    if (['吃完', '喝完', '加班', '加入'].some((p) => item.startsWith(p))) continue;
    if (item.startsWith('加') && !/吃|喝|尝|加一/.test(fact)) continue;
    const at_dt = date8(at);
    const end = END.exec(fact);
    let planned = null;
    if (end && Number(end[1].slice(0, 2)) < 24) {
      const hh = Number(end[1].slice(0, 2));
      const mm = Number(end[1].slice(-2));
      const y = at_dt.getUTCFullYear(), mo = at_dt.getUTCMonth(), da = at_dt.getUTCDate();
      let finish = Date.UTC(y, mo, da, hh, mm, 0) / 1000 - ZONE_OFFSET;
      const atTrunc = Date.UTC(y, mo, da, at_dt.getUTCHours(), at_dt.getUTCMinutes(), 0) / 1000 - ZONE_OFFSET;
      if (finish < atTrunc) finish += 86400;
      if (0 <= finish - at && finish - at <= 10800) planned = finish;
    }
    const extra = item.startsWith('加');
    if (extra && fact.includes('接着') && meals.length) {
      const prev = meals[meals.length - 1];
      if (
        fact.includes(prev.item)
        && at - prev.at < 3600
        && (!prev.planned || prev.planned >= at)
      ) {
        prev.extras.push(item);
        prev.planned = planned || prev.planned;
        continue;
      }
    }
    const kind = item.startsWith('喝')
      ? '饮品'
      : extra || LIGHT.test(item)
        ? '小食'
        : FULL.test(item) || (planned && planned - at >= 600)
          ? '正餐'
          : '其他进食';
    meals.push({
      at,
      item,
      kind,
      planned,
      done: null,
      paid: !guest && /花了 *[1-9]\d* *贝/.test(fact),
      guest: Boolean(guest),
      extras: [],
    });
  }
  for (const e of events || []) {
    if (
      !e || e.src !== 'world'
      || e.kind !== 'done'
      || e.from
      || typeof e.t !== 'number'
    ) continue;
    const stamp = e.t > 1e11 ? e.t / 1000 : e.t;
    if (!(0 <= cutoff - stamp && cutoff - stamp < 86400)) continue;
    let label = pyStr(e.text === undefined ? '' : e.text).replace(/^\d\d:\d\d\s+/u, '');
    label = label.split('：')[0].split('，')[0];
    if (label.endsWith('结束了')) label = label.slice(0, -3);
    for (let i = meals.length - 1; i >= 0; i--) {
      const meal = meals[i];
      if (meal.item === label && 0 <= stamp - meal.at && stamp - meal.at < 10800) {
        if (!meal.planned || Math.abs(stamp - meal.planned) <= 120) meal.done = stamp;
        break;
      }
    }
  }
  const main = meals.filter((x) => x.kind === '正餐');
  const last = main.length ? main[main.length - 1] : null;
  let hunger = String(body || '').split(/[ ·，]/)[0];
  if (!SATED.test(hunger) && !/^[\u4e00-\u9fff]{0,7}饿[了得厉害慌]{0,4}$/u.test(hunger)) hunger = '';
  const notes = [];
  if (hunger) notes.push('当前' + hunger);
  let since = 0;
  if (last && cutoff - last.at < 8 * 3600) {
    since = Math.floor((cutoff - (last.done || last.at)) / 60);
    notes.push(
      last.item
      + (last.done ? '已结束约' : '开始于约')
      + since
      + '分钟前'
      + (last.done ? '' : '，结束未确认')
    );
    if (recent_activity) {
      notes.push(`两小时内有${recent_activity}条到达或下工记录，不能据此推断消耗`);
    }
  }
  const lastMeal = meals.length ? meals[meals.length - 1] : null;
  if (lastMeal && lastMeal !== last && cutoff - lastMeal.at < 14400) {
    notes.push(
      String(Math.floor((cutoff - lastMeal.at) / 60))
      + '分钟前开始'
      + lastMeal.item
      + '（'
      + lastMeal.kind
      + '）'
    );
  }
  if (SATED.test(hunger) && last && cutoff - last.at < 8 * 3600 && since < 240) {
    notes.push('没有明确饥饿需求。想见面与需要再吃一顿是不同的事，结合胃口、活动和其他打算取舍');
  } else if (hunger && !SATED.test(hunger)) {
    notes.push('以此刻身体需要为准，过去吃过不妨碍正常进食');
  }
  const pending = [];
  for (const [label, group] of entriesOf(invites)) {
    for (const pair of group || []) {
      const ts = stampOf(pair[0]);
      const n = pair[1];
      if (0 <= cutoff - ts && cutoff - ts < 3600) pending.push({ item: label, cost: n, at: ts });
    }
  }
  if (pending.length) {
    notes.push(
      '未确认的提议：'
      + pending.slice(-2).map((x) => x.item).join('、')
      + '，可能已失效，不当成已请或欠账，先核对，不重复下单'
    );
  }
  const pairEntries = entriesOf(pairs);
  const uneven = [];
  pairEntries.sort((a, b) => (-Math.abs(a[1][0] - a[1][1])) - (-Math.abs(b[1][0] - b[1][1])));
  for (const [person, pair] of pairEntries) {
    const give = pair[0], take = pair[1];
    if (Math.abs(give - take) >= 2) {
      uneven.push(
        `近七天我请${person}${give}次，对方请我${take}次。`
        + (give > take
          ? `如果这次仍由我请，就是我请${give + 1}次。照顾对方也包括留足自己的生活费，别把歉意误作还款义务`
          : `再接受一次就由对方请到${take + 1}次。自己的费用省下了，对方却要再出钱。想想这样是否过意得去，顾及对方面子也能婉拒或分担`)
      );
    }
  }
  if (uneven.length) notes.push(...uneven.slice(0, 2));
  if (uneven.length || pending.length || pairEntries.length) {
    notes.push('亲近、久等或道歉都不等于欠一顿饭。先想对方真正需要什么。还人情也可以花时间陪伴、分担难处、记住对方在意的小事。结合具体相处经历找自己的回应，选择在你。');
  }
  const floorValue = floor === null || floor === undefined ? baseFloor() : floor;
  if (cash !== null && cash !== undefined && cash < floorValue && (uneven.length || pending.length)) {
    notes.push(`自己离储备线还差${floorValue - cash}贝`);
  }
  const second = main.length >= 2 ? main[main.length - 2] : null;
  const repeated = Boolean(
    main.length >= 2
    && second.done
    && 0 <= last.at - second.done && last.at - second.done < 5400
    && last.paid
    && cutoff - last.at < 5400
  );
  return {
    body: hunger,
    meals: meals.slice(-16).reverse(),
    count: main.length,
    pending: pending.slice(-4),
    hint: notes.join('。'),
    repeat: repeated,
    uneven: uneven.length,
  };
}

/**
 * 只引用有条件的组合价格，提议绝不算已付款（对应 dining.py comparison）。
 * @param {{cash: number|null, floor?: number}} view
 * @param {string} text 世界/菜单文本
 * @returns {string}
 */
export function comparison(view, text) {
  const PRICES = new RegExp(
    '^· ([\\u4e00-\\u9fff]{1,15}) ([a-z0-9_-]+) —— (\\d{1,7}) 贝'
    + '(一[件把辆份张本杯碗个盒只支双条块瓶袋套顶枚束根颗台串包])?(?:，(\\d{1,4}) 分钟)?(?=，|（|$)',
    'gm',
  );
  const raw = text == null ? '' : String(text);
  const foods = [];
  for (const m of raw.matchAll(PRICES)) {
    if (/^(?:吃|喝|加一)/.test(m[1])) foods.push([m[1], parseInt(m[3], 10)]);
  }
  if (!foods.length || view.cash === null || view.cash === undefined) return '';
  const chosen = foods.find((f) => f[0].startsWith('吃')) || foods[0];
  const label = chosen[0];
  const price = chosen[1];
  const cash = view.cash;
  const floor = view.floor === undefined || view.floor === null ? baseFloor() : view.floor;
  const left = cash - 2 * price;
  return (
    `例如${label}，自用一份余${cash - price}贝，若再请同价一份且对方收下，合计${price * 2}贝，余${left}贝`
    + (left < floor ? `，距储备线差${floor - left}贝` : '')
    + `。若不点餐余${cash}贝。treat 是自己发起请客，answer 是答复已有邀请，二者不能同时填。口头交流可只填文字，未知不重做。`
  );
}

/** drive.outlook 的本地同构回退（drive.js 存在时优先调用它）。 */
function driveOutlookFallback(view, score, shift) {
  const p = view.progress || {};
  const msgs = [];
  if (score > 100) {
    msgs.push(`总负担未截断约${pyFixed0(score)}，超出量表${pyFixed0(score - 100)}`);
  }
  if ((p.minutes || 0) >= 15 && p.delta !== null && p.delta !== undefined) {
    msgs.push(`近${p.minutes}分钟资金压力变化${pySigned(p.delta)}点`);
  }
  if (p.last) {
    const [, wage, saved] = p.last;
    msgs.push(`最近一笔确认工钱${wage}贝，结算时缓解${saved}点，不能再次领取`);
  }
  const cash = view.cash;
  const floor = view.floor === undefined || view.floor === null ? baseFloor() : view.floor;
  if (
    cash !== null && cash !== undefined
    && cash < floor
    && view.extra
    && !shift
    && !view.working
    && !view.work_fault
  ) {
    msgs.push('这里暂未核实机会。若愿意改善，可查附近地点、利用已有资源或重新安排开销；比较路程、净收益和时间。若暂缓，什么变化值得重看？');
  }
  if (
    cash !== null && cash !== undefined
    && cash < floor
    && view.extra
    && !view.working
    && !view.work_fault
  ) {
    msgs.push('和别人商量与自己的进度可分别考虑。若已有可做的选择，区分先落实还是等答复；没有受理回执，进度仍是打算。');
  }
  return msgs.join('。');
}

function driveOutlook(view, score, shift) {
  if (driveMod && typeof driveMod.outlook === 'function') return driveMod.outlook(view, score, shift);
  return driveOutlookFallback(view, score, shift);
}

/**
 * 比较可行的缓解与等待，本身不授予行动权限（对应 dining.py priority）。
 * @param {object} view 当前视图
 * @param {object} review 约定复盘
 * @param {number} base 基础分
 * @param {Array|null} [shift] 现场班次 [id, duration, wage, seats]
 * @returns {string}
 */
export function priority(view, review, base, shift = null) {
  const accrued = view.extra === undefined ? 0 : view.extra;
  let immediate = Math.min(12, 3 * (view.pressure === undefined ? 0 : view.pressure));
  const other = (review.urgency === undefined ? 0 : review.urgency) + (review.penalty === undefined ? 0 : review.penalty);
  if (!(accrued || immediate || other)) {
    immediate = -Math.min(3, view.reward === undefined ? 0 : view.reward);
  }
  const score = Math.min(100, base + accrued + immediate + other);
  if (score < 75) return '';
  const lines = [
    `当前压力${pyFixed0(score)}/100。先分清最紧的现实问题和眼前想做的事，比较现在行动与推迟的后果，决定权在自己`,
  ];
  const cash = view.cash;
  const note = driveOutlook(view, base + accrued + immediate + other, shift);
  if (note) lines.push(note);
  if (review.nearest !== null && review.nearest !== undefined && other >= accrued) {
    lines.push(`最近的约定还余${review.nearest}分钟，给必要准备和路程留出时间`);
  }
  if (accrued && cash !== null && cash !== undefined && cash < view.floor) {
    const gap = view.floor - cash;
    const short = Math.max(0, 50 - view.income);
    lines.push(
      `资金累计或余压${pyG(accrued)}，现缺${gap}贝。先保身体需要，再比较能缩小缺口的可行一步。额外开销会延后恢复，感情不靠付款证明`
    );
    if (view.work_fault || view.working) {
      lines.push('在班或回执待核实，不重复申请');
    } else if (shift) {
      const [, duration, wage, seats] = shift;
      lines.push(
        `现场还剩${seats}个空位，等下去可能错过。若投入${duration}分钟、按基础工钱结算，余${cash + wage}贝，储备缺口变为${Math.max(0, gap - wage)}贝，奖扣、到账与滚动工资另核`
      );
      lines.push('若身体和时间允许，优先考虑能实际缓解负担的一步。现场上工入口是 world_do(id="work")。如果决定现在做，先提交一次并看回执，再说进度。world_say 只说话不会开工。若另有更重要的事，可继续原安排，不必承诺或解释');
      if (short) lines.push(`近24小时已确认工资离50还差${short}贝`);
    } else {
      lines.push('没核实到合适机会就不假定有空位，可考虑别的办法或保留稍后再看的条件');
    }
  } else if (other) {
    lines.push('留意承诺的实际进度和能否补救，不把新提议当成已经兑现');
  }
  return lines.join('。') + '。';
}
