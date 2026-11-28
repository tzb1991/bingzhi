const base = '/api';

async function req(path, { method = 'GET', body } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!r.ok) throw new Error(data?.error || `请求失败（${r.status}）`);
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

  notes: (params) => req(`/notes?${qs(params)}`),
  note: (id) => req(`/notes/${id}`),
  createNote: (body) => req('/notes', { method: 'POST', body }),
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
  estimate: (id, body) => req(`/observers/${id}/estimate`, { method: 'POST', body }),

  reports: (params) => req(`/reports?${qs(params)}`),
  report: (id) => req(`/reports/${id}`),
  renameReport: (id, title) => req(`/reports/${id}`, { method: 'PATCH', body: { title } }),
  deleteReport: (id) => req(`/reports/${id}`, { method: 'DELETE' }),
  verdict: (id, verdict, note) => req(`/observations/${id}/verdict`, { method: 'POST', body: { verdict, note } }),
  quality: () => req('/quality'),

  settings: () => req('/settings'),
  saveSettings: (body) => req('/settings', { method: 'PUT', body }),
  testKey: (apiKey) => req('/settings/test', { method: 'POST', body: { apiKey } }),
};

/** 观察器流式生成：EventSource，返回 close() */
export function streamObserver(observerId, { window, tags = [], untagged, incremental }, handlers) {
  const q = qs({ window, tags, untagged: untagged ? '1' : '', incremental: incremental === false ? '0' : '' });
  const es = new EventSource(`${base}/observers/${observerId}/run?${q}`);
  es.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    handlers[msg.type]?.(msg);
    if (msg.type === 'done' || msg.type === 'error') es.close();
  };
  es.onerror = () => {
    handlers.error?.({ message: '连接中断（服务是否还在运行？）' });
    es.close();
  };
  return () => es.close();
}
