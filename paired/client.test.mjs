import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** 在无浏览器环境里冒烟验证客户端面板模块：能被 __ModuleLoader__ 接收、注册设置分区并渲染加载态。 */
function makeReactStub() {
  return {
    createElement(type, props, ...children) { return { type, props: props || {}, children }; },
    useState(init) { return [typeof init === 'function' ? init() : init, () => {}]; },
    useEffect() {},
    useCallback(fn) { return fn; },
    useMemo(fn) { return fn(); },
    useRef(v) { return { current: v }; },
  };
}
async function loadClient(file, expectedLabel, expectedApi) {
  let mod = null;
  globalThis.window = { __ModuleLoader__: { load(m) { mod = m; } } };
  await import(file + '?t=' + Date.now());
  assert.ok(mod, '应调用 __ModuleLoader__.load');
  const react = makeReactStub();
  const plugin = mod.factory((name) => { if (name === 'react') return react; throw new Error('unexpected require ' + name); });
  assert.deepEqual(plugin.inject, ['slots']);
  let registered = null;
  const ctx = { slots: { inject(name, cb) { assert.equal(name, 'settings.section'); return cb(); }, register(def, comp) { registered = { def, comp }; return () => {}; } } };
  plugin.apply(ctx);
  assert.ok(registered, '应注册 settings.section');
  assert.equal(registered.def.name, 'settings.section');
  assert.equal(registered.def.label(), expectedLabel);
  // 渲染加载态（useState 初始为 null）：不应抛错
  const tree = registered.comp({});
  assert.ok(tree && tree.type === 'div');
  const src = await readFile(new URL(file, import.meta.url), 'utf8');
  assert.ok(src.includes(expectedApi), '面板应调用 ' + expectedApi);
  return { id: mod.id, tree };
}

test('客户端面板：潮笺（fish-recall）模块可加载并注册设置分区', async () => {
  const r = await loadClient('../../dsh-fish-recall/client.js', '潮笺', '/fish-recall/api');
  assert.equal(r.id, 'dsh-fish-recall');
  assert.ok(JSON.stringify(r.tree).includes('潮笺 · Fish Recall'), '应显示标题');
});

test('客户端面板：潮汐（fish-tide）模块可加载并注册设置分区', async () => {
  const r = await loadClient('../client.js', '潮汐', '/fish-tide/api');
  assert.equal(r.id, 'dsh-fish-tide');
  assert.ok(JSON.stringify(r.tree).includes('潮汐 · Fish Tide'), '应显示标题');
});

test('清单核对：package.json 的 dsh.bundle/client 字段与 patch 文件', async () => {
  for (const [dir, id, label] of [['dsh-fish-recall', 'fish-recall', '潮笺'], ['dsh-fish-tide', 'fish-tide', '潮汐']]) {
    const pkg = JSON.parse(await readFile(join(process.cwd(), '..', dir, 'package.json'), 'utf8'));
    assert.equal(pkg.type, 'module');
    assert.equal(pkg.main, 'index.js');
    assert.equal(pkg.exports['.'], './index.js');
    assert.equal(pkg.exports['./client'], './client.js');
    assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
    assert.equal(pkg.dsh.client.platform, 'web');
    assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-slots'));
    const patch = await readFile(join(process.cwd(), '..', dir, 'cordis.patch.yml'), 'utf8');
    assert.ok(patch.includes('- insert:'));
    assert.ok(patch.includes('id: ' + id));
    assert.ok(patch.includes('name: ' + pkg.name));
    const index = await import('../../' + dir + '/index.js');
    assert.ok(index.name === id || index.name === dir, 'index name 导出存在');
    assert.ok(Array.isArray(index.inject) && index.inject.includes('tools'));
  }
});
