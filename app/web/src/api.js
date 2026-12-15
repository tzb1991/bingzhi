const base = '/api';

async function req(path, { method = 'GET', body, redirectOnAuth = true } = {}) {
  let r;
  try {
    r = await fetch(base + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    // 服务没起来（或中途停了）时浏览器只会抛一句 Failed to fetch，
    // 对用户等于没说。这里换成能照着做的动作。
    throw new Error('连不上服务。双击「冰知」图标即可恢复，数据都在。');
  }
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  // 会话过期或被清掉：整页跳登录，别让每个页面自己处理一遍。
  // 登录接口本身要传 redirectOnAuth:false，否则密码输错会把自己跳走。
  if (r.status === 401 && redirectOnAuth) {
    if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
      window.location.replace('/login');
    }
    throw new Error('需要登录');
  }
  if (!r.ok) {
    const hint = r.status === 502 || r.status === 504 ? '（服务正在重启，稍等一下再试）' : '';
    throw new Error((data?.error || `请求失败（${r.status}）`) + hint);
  }
  return data;
}

const qs = (o) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o || {})) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    p.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  return p.toString();
};

export const api = {
  bootstrap: () => req('/bootstrap'),
  stats: () => req('/stats'),
  tags: () => req('/tags'),
  deleteTag: (body) => req('/tags/delete', { method: 'POST', body }),
  renameTag: (body) => req('/tags/rename', { method: 'POST', body }),

  notes: (params) => req(`/notes?${qs(params)}`),
  note: (id) => req(`/notes/${id}`),
  review: (params) => req(`/review?${qs(params)}`),
  weekly: () => req('/weekly'),
  createNote: (body) => req('/notes', { method: 'POST', body }),
  batchTags: (body) => req('/notes/batch-tags', { method: 'POST', body }),
  updateNote: (id, body) => req(`/notes/${id}`, { method: 'PATCH', body }),
  deleteNote: (id) => req(`/notes/${id}`, { method: 'DELETE' }),
  translate: (id, styles) => req(`/notes/${id}/translate`, { method: 'POST', body: { styles } }),
  linkNote: (from, to) => req(`/notes/${from}/links`, { method: 'POST', body: { to } }),
  unlinkNote: (from, to) => req(`/notes/${from}/links/${to}`, { method: 'DELETE' }),
  uploadImage: (data) => req('/images', { method: 'POST', body: { data } }),

  trash: () => req('/trash'),
  restore: (id) => req(`/trash/${id}/restore`, { method: 'POST' }),
  purge: (id) => req(`/trash/${id}`, { method: 'DELETE' }),

  scanImport: (dir) => req('/import/scan', { method: 'POST', body: { dir } }),
  commitImport: (dir) => req('/import/commit', { method: 'POST', body: { dir } }),
  batches: () => req('/import/batches'),
  rollback: (id) => req(`/import/batches/${id}/rollback`, { method: 'POST' }),

  observers: () => req('/observers'),
  scope: (body) => req('/observe/scope', { method: 'POST', body }),
  activeRuns: () => req('/observe/runs'),

  homeWeek: () => req('/home/week'),

  reports: (params) => req(`/reports?${qs(params)}`),
  report: (id) => req(`/reports/${id}`),
  renameReport: (id, title) => req(`/reports/${id}`, { method: 'PATCH', body: { title } }),
  deleteReport: (id) => req(`/reports/${id}`, { method: 'DELETE' }),
  setVerdict: (id, body) => req(`/reports/${id}/verdict`, { method: 'POST', body }),

  settings: () => req('/settings'),
  saveSettings: (body) => req('/settings', { method: 'PUT', body }),
  testKey: (apiKey) => req('/settings/test', { method: 'POST', body: { apiKey } }),

  login: (password) => req('/login', { method: 'POST', body: { password }, redirectOnAuth: false }),
  logout: () => req('/logout', { method: 'POST' }),
  setPassword: (password) => req('/auth/password', { method: 'POST', body: { password } }),
  clearPassword: () => req('/auth/password', { method: 'DELETE' }),
};

/** 观察器流式生成：EventSource，返回 close() */
export function streamObserver(observerId, { window, tags = [], untagged, incremental }, handlers) {
  const q = qs({ window, tags, untagged: untagged ? '1' : '', incremental: incremental === false ? '0' : '' });
  return openStream(`${base}/observers/${observerId}/run?${q}`, handlers);
}

/** 接上已经在跑的那一次：先收 snapshot（含已写出的正文），再接着收增量 */
export function streamRun(runId, handlers) {
  return openStream(`${base}/observe/runs/${encodeURIComponent(runId)}/stream`, handlers);
}

/**
 * 统一的 SSE 读法。断线只回调 streamError，由调用方决定重连还是收尾；
 * 服务端发完 done/error（或接上时已经是终态）才关闭，避免 EventSource
 * 自动重连把「开始生成」的接口又打一遍。
 */
function openStream(url, handlers) {
  const es = new EventSource(url);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    es.close();
  };
  es.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    handlers[msg.type]?.(msg);
    if (msg.type === 'done' || msg.type === 'error'
      || (msg.type === 'snapshot' && msg.status !== 'running')) close();
  };
  es.onerror = () => {
    if (closed) return;
    close();
    handlers.streamError?.();
  };
  return close;
}
