const base = '/api';

async function req(path, { method = 'GET', body } = {}) {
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

  notes: (params) => req(`/notes?${qs(params)}`),
  note: (id) => req(`/notes/${id}`),
  review: (params) => req(`/review?${qs(params)}`),
  weekly: () => req('/weekly'),
  saveObservationNote: (id) => req(`/observations/${id}/note`, { method: 'POST' }),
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

  diagnosisLatest: () => req('/diagnosis/latest'),
  diagnosisHistory: (limit = 10) => req(`/diagnosis/history?limit=${limit}`),

  homeWeek: () => req('/home/week'),
  adoptObservation: (id) => req(`/observations/${id}/adopt`, { method: 'POST' }),
  rejectObservation: (id, note) => req(`/observations/${id}/reject`, { method: 'POST', body: { note } }),

  hypotheses: () => req('/hypotheses'),
  recheckHypothesis: (id, body) => req(`/hypotheses/${id}/recheck`, { method: 'POST', body }),
  archiveHypothesis: (id) => req(`/hypotheses/${id}/archive`, { method: 'POST' }),

  reports: (params) => req(`/reports?${qs(params)}`),
  report: (id) => req(`/reports/${id}`),
  renameReport: (id, title) => req(`/reports/${id}`, { method: 'PATCH', body: { title } }),
  deleteReport: (id) => req(`/reports/${id}`, { method: 'DELETE' }),
  quality: () => req('/quality'),

  settings: () => req('/settings'),
  saveSettings: (body) => req('/settings', { method: 'PUT', body }),
  testKey: (apiKey) => req('/settings/test', { method: 'POST', body: { apiKey } }),
};

/** 综合诊断：EventSource，返回 close() */
export function streamDiagnosis({ window, tags = [], untagged }, handlers) {
  const q = qs({ window, tags, untagged: untagged ? '1' : '' });
  const es = new EventSource(`${base}/diagnosis/run?${q}`);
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
