/**
 * 编辑快照：改已有笔记时，在本机留最近 20 版，供「历史」回看与回退。
 *
 * 和草稿（./drafts.js，localStorage）分工不同：
 * - 草稿只留最新一份，解决「没保存就崩了」；
 * - 快照每停 2 秒存一版，解决「改坏了想退回上一版」，体积大，放 IndexedDB。
 *
 * 只有浏览器本地，不进 SQLite 也不跟着备份走；单篇最多 20 版，超过 7 天清理。
 * IndexedDB 不可用（隐私模式等）时所有接口静默降级，不影响写字。
 */

const DB_NAME = 'bingzhi-drafts';
const STORE = 'snapshots';
const LIMIT = 20;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

let dbPromise;
const openDb = () => {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let req;
    try { req = globalThis.indexedDB?.open(DB_NAME, 1); } catch { resolve(null); return; }
    if (!req) { resolve(null); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (db.objectStoreNames.contains(STORE)) return;
      const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      store.createIndex('noteId', 'noteId');
      store.createIndex('at', 'at');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
};

const done = (req) => new Promise((resolve) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => resolve(null);
});

/** 一个事务里只做一件事：IndexedDB 的事务跨 await 会自动提交，不能攒着做 */
const withStore = async (mode, run) => {
  const db = await openDb();
  if (!db) return null;
  try { return await run(db.transaction(STORE, mode).objectStore(STORE)); } catch { return null; }
};

/** 某篇全部快照主键，新的在前（一次游标走完，中间不 await） */
const noteKeys = (noteId) => withStore('readonly', (store) => new Promise((resolve) => {
  const out = [];
  const req = store.index('noteId').openKeyCursor(IDBKeyRange.only(noteId), 'prev');
  req.onsuccess = () => {
    const cursor = req.result;
    if (!cursor) return resolve(out);
    out.push(cursor.primaryKey);
    cursor.continue();
  };
  req.onerror = () => resolve(out);
}));

/** 单篇只留最近 LIMIT 版 */
const pruneNote = async (noteId) => {
  const keys = await noteKeys(noteId);
  if (!Array.isArray(keys) || keys.length <= LIMIT) return;
  await withStore('readwrite', (store) => {
    for (const key of keys.slice(LIMIT)) store.delete(key);
  });
};

let prunedThisSession = false;
/** 全局清一次 7 天前的快照：被删掉的笔记不会有人再来清 */
const pruneExpiredOnce = async () => {
  if (prunedThisSession) return;
  prunedThisSession = true;
  const stale = await withStore('readonly', (store) => new Promise((resolve) => {
    const out = [];
    const req = store.index('at').openKeyCursor(IDBKeyRange.upperBound(Date.now() - TTL_MS));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve(out);
      out.push(cursor.primaryKey);
      cursor.continue();
    };
    req.onerror = () => resolve(out);
  }));
  if (!Array.isArray(stale) || !stale.length) return;
  await withStore('readwrite', (store) => {
    for (const key of stale) store.delete(key);
  });
};

/** 存一版；和上一版完全一样就跳过。返回是否真的写入 */
export async function appendSnapshot(noteId, text, fontSize = 'md') {
  if (noteId == null) return false;
  const body = String(text || '');
  if (!body.trim()) return false;

  await pruneExpiredOnce();

  const last = await withStore('readonly', (store) => new Promise((resolve) => {
    const req = store.index('noteId').openCursor(IDBKeyRange.only(noteId), 'prev');
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => resolve(null);
  }));
  if (last && last.text === body && last.fontSize === fontSize) return false;

  const added = await withStore('readwrite', (store) => done(store.add({ noteId, text: body, fontSize, at: Date.now() })));
  if (added == null) return false;
  await pruneNote(noteId);
  return true;
}

/** 某篇的快照，新的在前 */
export async function listSnapshots(noteId, limit = LIMIT) {
  if (noteId == null) return [];
  const rows = await withStore('readonly', (store) => new Promise((resolve) => {
    const out = [];
    const req = store.index('noteId').openCursor(IDBKeyRange.only(noteId), 'prev');
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor || out.length >= limit) return resolve(out);
      out.push(cursor.value);
      cursor.continue();
    };
    req.onerror = () => resolve(out);
  }));
  return Array.isArray(rows) ? rows : [];
}
