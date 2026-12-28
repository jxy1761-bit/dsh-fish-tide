// DSH bridge shim for the original AstrBot tide panel.
// Provides window.AstrBotPluginView and maps state/day/paired/together/manage onto /fish-tide/api.
(function () {
  const API = '/fish-tide/api';
  async function request(method, path, params, body) {
    const url = new URL(API + path, window.location.origin);
    if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const init = { method, headers: { 'content-type': 'application/json' }, cache: 'no-store' };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await fetch(url.toString(), init);
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { throw new Error('后端返回的不是 JSON'); }
    if (!res.ok) throw new Error((data && (data.error || data.message)) || ('请求失败 ' + res.status));
    return data;
  }
  window.AstrBotPluginView = {
    ready: async () => {},
    onContext: () => {},
    apiGet: async (endpoint, params = {}) => {
      if (endpoint === 'state') return request('GET', '/state');
      if (endpoint === 'day') return request('GET', '/day', { date: params.date || '' });
      if (endpoint === 'paired') return request('GET', '/paired', { diary: params.diary || '', date: params.date || '' });
      if (endpoint === 'together') return request('GET', '/together', { view: params.view || 'together', day: params.day || '', offset: params.offset || '0', refresh: params.refresh || '' });
      throw new Error('未知接口：' + endpoint);
    },
    apiPost: async (endpoint, body = {}) => {
      if (endpoint === 'manage') return request('POST', '/manage', null, body);
      throw new Error('未知接口：' + endpoint);
    },
  };
})();
