/**
 * 测试用最小 DSH 宿主替身：只实现插件用到的那部分 Cordis/DSH API。
 * 不接触真实 DSH 安装目录（测试使用独立 DSH_HOME）。
 */
import { EventEmitter } from 'node:events';

export function createMockCtx() {
  const handlers = new Map();
  const tools = new Map();
  const commands = new Map();
  const routes = [];
  const disposers = [];
  const logs = [];
  const services = {};
  const ctx = {
    logger: { info: (m) => logs.push(['info', String(m)]), warn: (m) => logs.push(['warn', String(m)]), error: (m) => logs.push(['error', String(m)]) },
    on(event, fn) { if (!handlers.has(event)) handlers.set(event, []); handlers.get(event).push(fn); return () => { const a = handlers.get(event); const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }; },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return () => { if (typeof d === 'function') d(); }; },
    inject(deps, cb) { cb(ctx); return () => {}; },
    tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name); }, get(name) { return tools.get(name); }, getAll() { return [...tools.values()]; } },
    commands: { register(def) { commands.set(def.name, def); return () => commands.delete(def.name); } },
    webServer: { register(route) { routes.push(route); return () => { const i = routes.indexOf(route); if (i >= 0) routes.splice(i, 1); }; } },
    provide(name, value) { services[name] = value; },
    get(name) { return services[name] ?? ctx[name]; },
  };
  return {
    ctx, handlers, tools, commands, routes, disposers, logs, services,
    async emit(name, ...args) {
      const list = handlers.get(name) || [];
      let result;
      for (const fn of list) result = await fn(...args);
      return result;
    },
    /** 按 waterfall 语义运行 agent/pre-step 处理器链。 */
    async preStep(payload, baseDecision) {
      const list = handlers.get('agent/pre-step') || [];
      let idx = 0;
      const base = async () => baseDecision;
      const next = async () => {
        if (idx >= list.length) return base();
        const fn = list[idx++];
        return fn(payload, next);
      };
      return next();
    },
    async callTool(name, args, exec = {}) {
      const def = tools.get(name);
      if (!def) throw new Error('no tool ' + name);
      const value = await def.execute(args, exec);
      return { value, content: def.output?.render ? def.output.render(args, value) : value };
    },
    commandsMap: commands,
    async runCommand(name, invocation) {
      const def = commands.get(name);
      if (!def) throw new Error('no command ' + name);
      return def.handler(invocation);
    },
    async http(method, url, body, headers = {}) {
      const pathname = new URL(url, 'http://localhost').pathname;
      const route = routes.filter(r => r.kind === 'exact' ? r.path === pathname : pathname.startsWith(r.path)).sort((a, b) => (b.kind === 'exact') - (a.kind === 'exact') || b.path.length - a.path.length)[0];
      if (!route) return { status: 404, json: null, text: '' };
      const req = new EventEmitter();
      req.method = method; req.url = url; req.headers = headers || {};
      const chunks = [];
      const res = {
        statusCode: 200, headers: {}, headersSent: false, _chunks: [],
        setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
        writeHead(code, h) { this.statusCode = code; if (h) for (const [k, v] of Object.entries(h)) this.setHeader(k, v); this.headersSent = true; },
        end(data) { if (data !== undefined) this._chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data))); this.finished = true; resolveDone(); },
        on() {}, once() {},
      };
      let resolveDone;
      const done = new Promise((r) => { resolveDone = r; });
      const handler = route.handler(req, res);
      setImmediate(() => {
        if (body !== undefined && req.method !== 'GET' && req.method !== 'HEAD') req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
        req.emit('end');
      });
      await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('http timeout')), 3000))]);
      if (handler && typeof handler.then === 'function') await handler;
      const raw = Buffer.concat(res._chunks).toString('utf8');
      let json = null; try { json = raw ? JSON.parse(raw) : null; } catch { /* not json */ }
      return { status: res.statusCode, json, text: raw, headers: res.headers };
    },
  };
}

export function makeSession(id, { header = {}, messages = [], derive } = {}) {
  const session = { id, header, _messages: messages, deriveMessages() { return derive ? derive() : session._messages; } };
  return session;
}
