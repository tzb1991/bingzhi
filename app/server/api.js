/** HTTP API 路由（零框架，纯 node:http 分发） */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import db, {
  uid, now, ymd, counts, tagTree, tagStats, apiKey, modelName, getSetting, setSetting,
  allSettings, hardDeleteNote, purgeOldTrash,
} from './db.js';
import { IMAGE_DIR, PRODUCT_NAME, TRASH_DAYS, APP_ROOT, PORT } from './config.js';
import { normalizeUserBody } from './text.js';
import { parsePackage, importPackage, rollbackBatch } from './flomo.js';
import { listObservers, translateNote, scopeOf, fetchNotes, resolveWindow } from './observers.js';
import { startObserverRun, streamRun, listRuns, getRun } from './runs.js';
import { indexNote, summarize } from './signals.js';
import { testConnection } from './deepseek.js';
import {
  hasPassword, issueSession, clearSession, verifyPassword,
  setPassword, clearPassword, loginBlocked, noteLoginFailure, noteLoginSuccess,
} from './auth.js';

/* ---------- 小工具 ---------- */

export class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw); } catch { throw new HttpError(400, '请求体不是合法 JSON'); }
}

const json = (res, data, status = 200) => {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
};

const excerptOf = (body, n = 40) => String(body || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** 标签输入归一化：去掉开头的 #、按 / 分成最多 3 层；非法字符直接判空，由调用方报错 */
const cleanTagPath = (raw) => {
  const s = String(raw || '').trim().replace(/^#+/, '');
  const segs = s.split('/').map((x) => x.trim()).filter(Boolean).slice(0, 3);
  if (!segs.length) return '';
  if (segs.some((x) => /[\s#<>]/.test(x))) return '';
  return segs.join('/');
};

/** 出链 / 入链。被删（软删）的笔记不出现，恢复后自动回来 */
function linkLists(noteId) {
  const pick = (r) => ({ id: r.id, createdAt: r.created_at, excerpt: excerptOf(r.body_text) });
  const links = db.prepare(`SELECT n.id, n.created_at, n.body_text FROM note_links l
    JOIN notes n ON n.id = l.to_id
    WHERE l.from_id=? AND n.deleted_at IS NULL
    ORDER BY n.created_at DESC`).all(noteId).map(pick);
  const backlinks = db.prepare(`SELECT n.id, n.created_at, n.body_text FROM note_links l
    JOIN notes n ON n.id = l.from_id
    WHERE l.to_id=? AND n.deleted_at IS NULL
    ORDER BY n.created_at DESC`).all(noteId).map(pick);
  return { links, backlinks };
}

function noteOut(row, extra = {}) {
  const tags = db.prepare('SELECT tag_path FROM note_tags WHERE note_id=? ORDER BY tag_path').all(row.id).map((t) => t.tag_path);
  const images = db.prepare('SELECT stored, missing FROM note_images WHERE note_id=?').all(row.id)
    .map((i) => ({ url: i.stored ? `/api/media/${i.stored}` : null, missing: !!i.missing }));
  const tr = db.prepare('SELECT style,body,source_hash FROM note_translations WHERE note_id=?').all(row.id);
  const translations = {};
  for (const t of tr) translations[t.style] = t.body;
  return {
    id: row.id,
    createdAt: row.created_at,
    day: row.day,
    bodyText: row.body_text,
    bodyHtml: row.body_html,
    charCount: row.char_count,
    fontSize: row.font_size || 'md',
    tags,
    images,
    deletedAt: row.deleted_at,
    link: row.link_json ? JSON.parse(row.link_json) : null,
    translations,
    ...linkLists(row.id),
    ...extra,
  };
}

/* ---------- 笔记 ---------- */

function listNotes(q) {
  const where = ['n.deleted_at IS NULL'];
  const args = [];
  const limit = Math.min(Math.max(Number(q.limit || 30), 1), 100);
  const asDay = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : null);

  const from = asDay(q.from);
  const to = asDay(q.to);
  if (from) { where.push('n.day >= ?'); args.push(from); }
  if (to) { where.push('n.day <= ?'); args.push(to); }

  if (q.q) {
    const term = String(q.q).trim().slice(0, 80);
    if (term) {
      // 正文和标签都要搜：标签存在 note_tags 里，body_text 里没有 #标签，
      // 只搜正文会漏掉「按标签找笔记」这类最常见的用法。
      where.push(`(instr(lower(n.body_text), lower(?)) > 0
        OR EXISTS (SELECT 1 FROM note_tags tq WHERE tq.note_id=n.id AND instr(lower(tq.tag_path), lower(?)) > 0))`);
      args.push(term, term);
    }
  }
  // 前端流页传的是单数 tag，观察台传的是复数 tags，两边都接
  const tags = String(q.tags || q.tag || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (q.untagged === '1') {
    where.push('NOT EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id=n.id)');
  } else if (tags.length) {
    const ors = tags.map(() => '(t.tag_path = ? OR t.tag_path LIKE ?)');
    const targs = tags.flatMap((t) => [t, `${t}/%`]);
    if (q.mode === 'and') {
      for (const t of tags) {
        where.push('EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id=n.id AND (t.tag_path = ? OR t.tag_path LIKE ?))');
        args.push(t, `${t}/%`);
      }
    } else {
      where.push(`EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id=n.id AND (${ors.join(' OR ')}))`);
      args.push(...targs);
    }
  }

  // 按天计数要在分页之前算（不带游标），否则跨页的那一天会少算
  const filterSql = where.join(' AND ');
  const filterArgs = [...args];
  const total = db.prepare(`SELECT COUNT(*) c FROM notes n WHERE ${filterSql}`).get(...filterArgs).c;
  const dayCounts = {};
  for (const r of db.prepare(`SELECT substr(n.created_at,1,10) AS d, count(*) AS c
    FROM notes n WHERE ${filterSql} GROUP BY d`).all(...filterArgs)) {
    dayCounts[r.d] = r.c;
  }

  if (q.cursor) {
    where.push('(n.created_at < ? OR (n.created_at = ? AND n.id < ?))');
    const [cAt, cId] = String(q.cursor).split('|');
    args.push(cAt, cAt, cId);
  }

  const rows = db.prepare(`SELECT n.* FROM notes n WHERE ${where.join(' AND ')}
    ORDER BY n.created_at DESC, n.id DESC LIMIT ?`).all(...args, limit + 1);

  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit).map((r) => noteOut(r));
  const last = items[items.length - 1];
  return {
    items,
    total,
    nextCursor: hasMore && last ? `${last.createdAt}|${last.id}` : null,
    dayCounts,
  };
}

const FONT_KEYS = ['sm', 'md', 'lg'];
const fontOf = (v) => (FONT_KEYS.includes(v) ? v : 'md');

function createNote(payload) {
  const raw = String(payload.body || '');
  const images = Array.isArray(payload.images) ? payload.images.filter(Boolean) : [];
  const { tags, bodyText, bodyHtml } = normalizeUserBody(raw);
  if (!bodyText && !images.length) throw new HttpError(400, '笔记是空的');

  const id = uid();
  const ts = now();
  const created = payload.createdAt || ts;
  const day = created.slice(0, 10);
  const externalId = crypto.createHash('sha1').update(`local|${created}|${bodyText}|${id}`).digest('hex');

  db.prepare(`INSERT INTO notes(id,external_id,created_at,day,body_text,body_html,char_count,has_image,font_size,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(id, externalId, created, day, bodyText, bodyHtml, [...bodyText].length, images.length ? 1 : 0, fontOf(payload.fontSize), ts);
  for (const t of tags) db.prepare('INSERT OR IGNORE INTO note_tags(note_id,tag_path) VALUES(?,?)').run(id, t);

  // 写作时顺手挂上的关联（前端传的是已有笔记的 id）
  for (const to of (Array.isArray(payload.links) ? payload.links : []).filter(Boolean).slice(0, 30)) {
    if (to === id) continue;
    if (!db.prepare('SELECT 1 FROM notes WHERE id=? AND deleted_at IS NULL').get(to)) continue;
    db.prepare('INSERT OR IGNORE INTO note_links(from_id,to_id,created_at) VALUES(?,?,?)').run(id, to, ts);
  }

  if (images.length) {
    const dir = path.join(IMAGE_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    for (const token of images) {
      const src = path.join(IMAGE_DIR, '_uploads', path.basename(token));
      if (!fs.existsSync(src)) continue;
      const base = path.basename(token);
      fs.copyFileSync(src, path.join(dir, base));
      db.prepare('INSERT OR REPLACE INTO note_images(note_id,src,stored,missing) VALUES(?,?,?,0)')
        .run(id, `upload/${base}`, `${id}/${base}`);
      fs.rmSync(src, { force: true });
    }
  }

  indexNote(id, bodyText);

  // 正文里有链接时，后台抓一次标题，不阻塞提交
  const url = bodyText.match(/https?:\/\/[^\s<>"）)]+/);
  if (url) void fetchLinkMeta(id, url[0]);

  return noteOut(db.prepare('SELECT * FROM notes WHERE id=?').get(id));
}

async function fetchLinkMeta(noteId, url) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 bingzhi-link-preview' } });
    clearTimeout(timer);
    if (!r.ok) return;
    const html = (await r.text()).slice(0, 200000);
    const pick = (re) => (html.match(re) || [])[1] || '';
    const title = pick(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)
      || pick(/<title[^>]*>([^<]+)<\/title>/i);
    const desc = pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)/i)
      || pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i);
    const site = pick(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i);
    if (!title && !desc) return;
    const meta = { url, title: title.trim().slice(0, 120), desc: desc.trim().slice(0, 200), site: site.trim().slice(0, 40) };
    db.prepare('UPDATE notes SET link_json=?, updated_at=? WHERE id=?').run(JSON.stringify(meta), now(), noteId);
  } catch { /* 抓不到就保持纯文本，不算失败 */ }
}

function updateNote(id, payload) {
  const row = db.prepare('SELECT * FROM notes WHERE id=?').get(id);
  if (!row) throw new HttpError(404, '笔记不存在');

  if (payload.body !== undefined) {
    const { tags, bodyText, bodyHtml } = normalizeUserBody(payload.body);
    db.prepare('UPDATE notes SET body_text=?, body_html=?, char_count=?, updated_at=? WHERE id=?')
      .run(bodyText, bodyHtml, [...bodyText].length, now(), id);
    db.prepare('DELETE FROM note_tags WHERE note_id=?').run(id);
    for (const t of tags) db.prepare('INSERT OR IGNORE INTO note_tags(note_id,tag_path) VALUES(?,?)').run(id, t);
    indexNote(id, bodyText);
  }
  if (Array.isArray(payload.tags)) {
    db.prepare('DELETE FROM note_tags WHERE note_id=?').run(id);
    for (const t of payload.tags.map((s) => String(s).trim()).filter(Boolean)) {
      db.prepare('INSERT OR IGNORE INTO note_tags(note_id,tag_path) VALUES(?,?)').run(id, t);
    }
  }
  if (payload.fontSize !== undefined) {
    db.prepare('UPDATE notes SET font_size=?, updated_at=? WHERE id=?').run(fontOf(payload.fontSize), now(), id);
  }
  // 关联整体替换：编辑器里加/删的关联跟着「保存」一起落盘，取消则一起回滚
  if (Array.isArray(payload.links)) {
    const want = [...new Set(payload.links.map((s) => String(s)))].filter((t) => t && t !== id);
    const cur = db.prepare('SELECT to_id FROM note_links WHERE from_id=?').all(id).map((r) => r.to_id);
    for (const t of cur) {
      if (!want.includes(t)) db.prepare('DELETE FROM note_links WHERE from_id=? AND to_id=?').run(id, t);
    }
    for (const t of want) {
      if (cur.includes(t)) continue;
      const dst = db.prepare('SELECT id FROM notes WHERE id=? AND deleted_at IS NULL').get(t);
      if (dst) db.prepare('INSERT OR IGNORE INTO note_links(from_id,to_id,created_at) VALUES(?,?,?)').run(id, t, now());
    }
  }
  return noteOut(db.prepare('SELECT * FROM notes WHERE id=?').get(id));
}

/* ---------- 批量加标签 / 删除标签 ---------- */

function batchTagNotes(payload) {
  const ids = [...new Set((Array.isArray(payload.ids) ? payload.ids : []).map(String))].slice(0, 500);
  const tags = [...new Set((Array.isArray(payload.add) ? payload.add : [])
    .map(cleanTagPath)
    .filter(Boolean))].slice(0, 10);
  if (!ids.length) throw new HttpError(400, '没有选中笔记');
  if (!tags.length) throw new HttpError(400, '请先选一个标签');

  const valid = [];
  for (const id of ids) {
    if (db.prepare('SELECT 1 FROM notes WHERE id=? AND deleted_at IS NULL').get(id)) valid.push(id);
  }
  if (!valid.length) throw new HttpError(404, '选中的笔记都不在了');

  const ins = db.prepare('INSERT OR IGNORE INTO note_tags(note_id,tag_path) VALUES(?,?)');
  db.exec('BEGIN');
  try {
    for (const id of valid) {
      for (const t of tags) ins.run(id, t);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { notes: valid.length, tags, counts: counts() };
}

/** 删除一个标签（含子标签）：先把笔记移到目标标签，再从这批笔记上摘掉整个分支。
 *  mode = move（移到已有标签）/ new（新建标签）/ remove（只去掉标签，笔记可能变成未分类） */
function deleteTag(payload) {
  const tag = cleanTagPath(payload.tag);
  if (!tag) throw new HttpError(400, '标签名不合法');
  const mode = ['move', 'new', 'remove'].includes(payload.mode) ? payload.mode : 'remove';
  let target = null;
  if (mode !== 'remove') {
    target = cleanTagPath(payload.target);
    if (!target) throw new HttpError(400, '请填写目标标签');
    if (target === tag || target.startsWith(`${tag}/`)) {
      throw new HttpError(400, '不能移到自己或自己的子标签');
    }
  }

  // 包含软删的笔记：标签删掉后，从回收站恢复也不该再回来
  const affected = db.prepare(`SELECT DISTINCT note_id FROM note_tags
    WHERE tag_path=? OR tag_path LIKE ?`).all(tag, `${tag}/%`).map((r) => r.note_id);
  if (!affected.length) throw new HttpError(404, '这个标签下没有笔记');

  if (mode === 'move') {
    const exists = db.prepare('SELECT 1 FROM note_tags WHERE tag_path=? LIMIT 1').get(target);
    if (!exists) throw new HttpError(400, '目标标签不存在，换一个或选「新建」');
  }

  const add = db.prepare('INSERT OR IGNORE INTO note_tags(note_id,tag_path) VALUES(?,?)');
  const del = db.prepare(`DELETE FROM note_tags WHERE note_id=?
    AND (tag_path=? OR tag_path LIKE ?)`);
  db.exec('BEGIN');
  try {
    for (const noteId of affected) {
      if (target) add.run(noteId, target);
      del.run(noteId, tag, `${tag}/%`);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { removed: tag, mode, target, notes: affected.length, counts: counts() };
}

/** 改标签名：只换最后一段，子标签跟着换前缀。
 *  标签只存在 note_tags 里（正文的 #标签 在写入时就摘掉了），所以不用动笔记正文。 */
function renameTag(payload) {
  const from = cleanTagPath(payload.tag);
  if (!from) throw new HttpError(400, '标签名不合法');
  const seg = String(payload.name || '').trim();
  if (!seg) throw new HttpError(400, '新名字不能为空');
  if (/[\s#<>/]/.test(seg)) throw new HttpError(400, '新名字里不能有空格、# 或 /');
  if (seg.length > 24) throw new HttpError(400, '新名字最多 24 个字');

  const parent = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
  const to = parent + seg;
  if (to === from) return { tag: to, notes: 0, counts: counts() };

  const taken = db.prepare('SELECT 1 FROM note_tags WHERE tag_path=? OR tag_path LIKE ? LIMIT 1').get(to, `${to}/%`);
  if (taken) throw new HttpError(400, `已经有 #${to} 了，换个名字`);

  const rows = db.prepare('SELECT note_id, tag_path FROM note_tags WHERE tag_path=? OR tag_path LIKE ?')
    .all(from, `${from}/%`);
  if (!rows.length) throw new HttpError(404, '这个标签下没有笔记');

  // 同一条笔记可能已经带着改后的名字（INSERT OR IGNORE 会吃掉冲突），先删旧再落新
  const del = db.prepare('DELETE FROM note_tags WHERE note_id=? AND tag_path=?');
  const add = db.prepare('INSERT OR IGNORE INTO note_tags(note_id,tag_path) VALUES(?,?)');
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      del.run(r.note_id, r.tag_path);
      add.run(r.note_id, to + r.tag_path.slice(from.length));
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { tag: to, notes: new Set(rows.map((r) => r.note_id)).size, counts: counts() };
}

/* ---------- 报告 ---------- */

/** 旧报告是「观察 N / 角度 / 结论 / 证据」的结构化输出。
 *  现在统一按自然语言展示：只留每组的结论句和最后那个提问，不再带引用原文。 */
function legacyProse(row) {
  const raw = String(row.raw_output || '');
  if (!/^##\s*观察/m.test(raw)) return raw;

  const parts = db.prepare('SELECT conclusion FROM observations WHERE report_id=? ORDER BY seq')
    .all(row.id)
    .map((o) => String(o.conclusion || '').trim())
    .filter(Boolean);
  const qm = raw.match(/^##\s*一个提问\s*([\s\S]*)$/m);
  if (qm && qm[1].trim()) parts.push(qm[1].trim());
  if (parts.length) return parts.join('\n\n');

  // 连结论都没解析出来的旧报告：至少把标题、字段名和编号去掉
  return raw
    .replace(/^##\s*(观察\s*\d+\s*[·・.]?\s*)?/gm, '')
    .replace(/^##\s*一个提问\s*/gm, '')
    .replace(/^\*\*(角度|结论|证据|反例|自检)\*\*\s*[:：]?\s*/gm, '')
    .replace(/\[(\d{1,3})\]/g, '')
    .replace(/\*\*/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 一份洞察报告：正文就是模型写的那段自然语言，不再拆成条目 */
function reportOut(row) {
  const raw = legacyProse(row);
  return {
    id: row.id,
    observerId: row.observer_id,
    title: row.title,
    windowLabel: row.window_label,
    windowSpec: row.window_spec,
    focusTags: (row.focus_tags || '').split(',').filter(Boolean),
    actualStart: row.actual_start,
    actualEnd: row.actual_end,
    noteCount: row.note_count,
    charCount: row.char_count,
    model: row.model,
    status: row.status,
    error: row.error,
    issues: JSON.parse(row.issues || '[]'),
    warnings: JSON.parse(row.warnings || '[]'),
    round: row.round,
    meta: JSON.parse(row.meta || '{}'),
    verdict: row.verdict || '',
    verdictNote: row.verdict_note || '',
    verdictAt: row.verdict_at || '',
    createdAt: row.created_at,
    excerpt: excerptOf(raw, 150),
    text: raw,
    markdown: row.markdown || '',
  };
}

/* ---------- 回顾 / 统计 ---------- */

/** 稳定的一天一批：同一天、同一个标签，进来看到的始终是同一组；
 *  点「换一批」时前端传一个随机 seed，才会换。 */
const hashSeed = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const rngOf = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

function reviewPayload(q) {
  const count = Math.min(Math.max(Number(q.count || 5), 1), 20);
  const tag = String(q.tag || '').trim();
  const today = ymd();
  const seed = String(q.seed || today).slice(0, 40);
  const where = ['deleted_at IS NULL', 'day <= ?'];
  const args = [today];
  if (tag) {
    where.push('id IN (SELECT note_id FROM note_tags WHERE tag_path = ? OR tag_path LIKE ?)');
    args.push(tag, `${tag}/%`);
  }

  const rows = db.prepare(`SELECT id FROM notes WHERE ${where.join(' AND ')} ORDER BY created_at`).all(...args);
  const rand = rngOf(hashSeed(`${seed}|${tag}|${count}`));
  const ids = rows.map((r) => r.id);
  for (let i = ids.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  const daily = ids.slice(0, Math.min(count, ids.length))
    .map((id) => noteOut(db.prepare('SELECT * FROM notes WHERE id=?').get(id)));

  // 「往年今日」：同月同日、但不是今年。和每日回顾重复的就不再出现
  const seen = new Set(daily.map((n) => n.id));
  const onThisDay = db.prepare(`SELECT * FROM notes WHERE deleted_at IS NULL
      AND substr(day,6,5)=? AND substr(day,1,4) < ? ORDER BY created_at DESC LIMIT 12`)
    .all(today.slice(5), today.slice(0, 4))
    .filter((r) => !seen.has(r.id))
    .map((r) => noteOut(r));

  return { date: today, tag, seed, candidateCount: ids.length, daily, onThisDay };
}

function statsPayload() {
  const c = counts();
  const dayRows = db.prepare(`SELECT day d, COUNT(*) c FROM notes
    WHERE deleted_at IS NULL GROUP BY day ORDER BY day`).all();
  const days = dayRows.map((r) => r.d);
  const daySet = new Set(days);
  const firstDay = days[0] || null;
  const lastDay = days[days.length - 1] || null;
  const totalDays = firstDay && lastDay
    ? Math.round((Date.parse(`${lastDay}T00:00:00`) - Date.parse(`${firstDay}T00:00:00`)) / 864e5) + 1
    : 0;

  let longestStreak = 0;
  let run = 0;
  let prev = null;
  for (const d of days) {
    const t = Date.parse(`${d}T00:00:00`);
    run = prev != null && t - prev === 864e5 ? run + 1 : 1;
    if (run > longestStreak) longestStreak = run;
    prev = t;
  }

  // 今天还没写不算断：从昨天继续往前数，今天写了就从今天数
  let currentStreak = 0;
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  if (!daySet.has(ymd(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (daySet.has(ymd(cursor))) {
    currentStreak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 364);
  const heatStart = ymd(start);
  const byDay = dayRows.filter((r) => r.d >= heatStart).map((r) => ({ d: r.d, c: r.c }));

  const monthRows = db.prepare(`SELECT substr(created_at,1,7) m, COUNT(*) c,
      COALESCE(SUM(char_count),0) chars FROM notes
      WHERE deleted_at IS NULL GROUP BY m`).all();
  const monthMap = new Map(monthRows.map((r) => [r.m, r]));
  const byMonth = [];
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    const m = ymd(d).slice(0, 7);
    const row = monthMap.get(m);
    byMonth.push({ m, c: row?.c || 0, chars: row?.chars || 0 });
  }

  const byTag = db.prepare(`SELECT t.tag_path p, COUNT(*) c FROM note_tags t
      JOIN notes n ON n.id=t.note_id WHERE n.deleted_at IS NULL
      GROUP BY p ORDER BY c DESC, p ASC LIMIT 12`).all();

  return {
    counts: c,
    firstDay,
    lastDay,
    activeDays: days.length,
    totalDays,
    currentStreak,
    longestStreak,
    byDay,
    byMonth,
    byTag,
    today: ymd(),
  };
}

/** 首页「本周」卡：记录数、没写的领域、最近一份洞察 */
function homeWeek() {
  const win = resolveWindow('week');
  const notes = fetchNotes({ start: win.start, end: win.end });
  const sig = summarize(notes);
  const latest = db.prepare(`SELECT id, title, raw_output, created_at FROM reports
    WHERE status LIKE 'done%' ORDER BY created_at DESC LIMIT 1`).get();
  return {
    weekStart: win.start,
    weekEnd: win.end,
    notes: notes.length,
    missingDomains: sig.missingDomains,
    domains: sig.domains,
    latest: latest ? {
      id: latest.id,
      title: latest.title,
      createdAt: latest.created_at,
      excerpt: excerptOf(legacyProse(latest), 120),
    } : null,
  };
}

function weeklyPayload() {
  const today = ymd();
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const offset = (d.getDay() + 6) % 7; // 周一 = 0
  const startDate = new Date(d);
  startDate.setDate(startDate.getDate() - offset);
  const weekStart = ymd(startDate);

  const stats = db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(char_count),0) chars,
      COUNT(DISTINCT day) days FROM notes
      WHERE deleted_at IS NULL AND day >= ? AND day <= ?`).get(weekStart, today);

  const topTags = db.prepare(`SELECT t.tag_path p, COUNT(*) c FROM note_tags t
      JOIN notes n ON n.id=t.note_id
      WHERE n.deleted_at IS NULL AND n.day >= ? AND n.day <= ?
      GROUP BY p ORDER BY c DESC, p ASC LIMIT 6`).all(weekStart, today);

  const row = db.prepare(`SELECT * FROM reports WHERE status LIKE 'done%'
      ORDER BY created_at DESC LIMIT 1`).get();
  let latestReport = null;
  if (row) {
    latestReport = {
      id: row.id,
      title: row.title,
      observerId: row.observer_id,
      windowLabel: row.window_label,
      actualStart: row.actual_start,
      actualEnd: row.actual_end,
      createdAt: row.created_at,
      isThisWeek: row.created_at.slice(0, 10) >= weekStart,
      excerpt: excerptOf(legacyProse(row), 320),
    };
  }

  return { weekStart, weekEnd: today, stats, topTags, latestReport };
}

/* ---------- 路由 ---------- */

export async function handleApi(req, res, url) {
  const p = url.pathname.replace(/^\/api/, '') || '/';
  const q = Object.fromEntries(url.searchParams);
  const method = req.method;
  const m = (re) => p.match(re);

  /* --- 登录与访问密码 ---
     这三个接口在 index.js 的门禁里被单独放行：没密码时只可能来自本机，
     有密码时 login 仍然必须能进（不然永远登不上）。 */
  if (p === '/login' && method === 'POST') {
    const ip = req.socket?.remoteAddress || 'unknown';
    const wait = loginBlocked(ip);
    if (wait > 0) throw new HttpError(429, `尝试次数太多，${Math.max(1, Math.ceil(wait / 60))} 分钟后再试`);
    const body = await readJson(req);
    if (!(await verifyPassword(body.password))) {
      noteLoginFailure(ip);
      throw new HttpError(401, '密码不对');
    }
    noteLoginSuccess(ip);
    issueSession(req, res);
    return json(res, { ok: true });
  }
  if (p === '/logout' && method === 'POST') {
    clearSession(res);
    return json(res, { ok: true });
  }
  if (p === '/auth/password' && method === 'POST') {
    const body = await readJson(req);
    await setPassword(body.password);
    // 刚设完密码就直接给一个会话：否则下一次请求立刻 401，白输一遍
    issueSession(req, res);
    return json(res, { ok: true, hasPassword: true });
  }
  if (p === '/auth/password' && method === 'DELETE') {
    clearPassword();
    clearSession(res);
    return json(res, { ok: true, hasPassword: false });
  }

  /* --- bootstrap --- */
  if (p === '/bootstrap' && method === 'GET') {
    const c = counts();
    const hasKey = !!apiKey();
    return json(res, {
      product: PRODUCT_NAME,
      counts: c,
      tagRoots: tagTree().length,
      hasKey,
      model: modelName(),
      modelConfigured: hasKey,
      firstRun: !hasKey && c.notes === 0,
      needsImport: c.notes === 0,
      hasPassword: hasPassword(),
      trashDays: TRASH_DAYS,
      observers: listObservers().filter((o) => o.ready),
    });
  }

  /* --- notes --- */
  if (p === '/notes' && method === 'GET') return json(res, listNotes(q));
  if (p === '/notes' && method === 'POST') {
    const body = await readJson(req);
    return json(res, createNote(body), 201);
  }
  if (p === '/notes/batch-tags' && method === 'POST') {
    return json(res, batchTagNotes(await readJson(req)));
  }
  let mm = m(/^\/notes\/([\w-]+)$/);
  if (mm) {
    const id = mm[1];
    if (method === 'GET') {
      const row = db.prepare('SELECT * FROM notes WHERE id=?').get(id);
      if (!row) throw new HttpError(404, '笔记不存在');
      return json(res, noteOut(row));
    }
    if (method === 'PATCH') return json(res, updateNote(id, await readJson(req)));
    if (method === 'DELETE') {
      db.prepare('UPDATE notes SET deleted_at=? WHERE id=?').run(now(), id);
      return json(res, { ok: true });
    }
  }

  /* --- 关联：一篇笔记指向另一篇。只存边，不改正文 --- */
  mm = m(/^\/notes\/([\w-]+)\/links$/);
  if (mm && method === 'POST') {
    const from = mm[1];
    const { to } = await readJson(req);
    const src = db.prepare('SELECT id FROM notes WHERE id=? AND deleted_at IS NULL').get(from);
    const dst = db.prepare('SELECT id FROM notes WHERE id=? AND deleted_at IS NULL').get(to);
    if (!src) throw new HttpError(404, '笔记不存在');
    if (!dst) throw new HttpError(404, '要关联的笔记不存在');
    if (from === to) throw new HttpError(400, '不能关联自己');
    db.prepare('INSERT OR IGNORE INTO note_links(from_id,to_id,created_at) VALUES(?,?,?)').run(from, to, now());
    return json(res, noteOut(db.prepare('SELECT * FROM notes WHERE id=?').get(from)));
  }
  mm = m(/^\/notes\/([\w-]+)\/links\/([\w-]+)$/);
  if (mm && method === 'DELETE') {
    db.prepare('DELETE FROM note_links WHERE from_id=? AND to_id=?').run(mm[1], mm[2]);
    const row = db.prepare('SELECT * FROM notes WHERE id=?').get(mm[1]);
    if (!row) throw new HttpError(404, '笔记不存在');
    return json(res, noteOut(row));
  }

  mm = m(/^\/notes\/([\w-]+)\/translate$/);
  if (mm && method === 'POST') {
    const id = mm[1];
    const body = await readJson(req);
    const styles = Array.isArray(body.styles) && body.styles.length ? body.styles : ['idiomatic', 'literal'];
    const row = db.prepare('SELECT * FROM notes WHERE id=?').get(id);
    if (!row) throw new HttpError(404, '笔记不存在');
    if (!row.body_text.trim()) throw new HttpError(400, '这条笔记没有正文可翻');

    const hash = crypto.createHash('sha1').update(row.body_text).digest('hex').slice(0, 16);
    const out = {};
    for (const style of styles) {
      const text = await translateNote(row.body_text, style);
      db.prepare(`INSERT INTO note_translations(note_id,style,body,source_hash,created_at) VALUES(?,?,?,?,?)
        ON CONFLICT(note_id,style) DO UPDATE SET body=excluded.body, source_hash=excluded.source_hash, created_at=excluded.created_at`)
        .run(id, style, text, hash, now());
      out[style] = text;
    }
    return json(res, { translations: out, stale: false });
  }

  /* --- 图片上传（前端把粘贴的图转 base64 传上来，后台落盘） --- */
  if (p === '/images' && method === 'POST') {
    const body = await readJson(req);
    const dataUrl = String(body.data || '');
    const mm2 = dataUrl.match(/^data:image\/(png|jpe?g|gif|webp);base64,(.+)$/);
    if (!mm2) throw new HttpError(400, '不支持的图片格式');
    const ext = mm2[1].toLowerCase().replace('jpeg', 'jpg');
    const buf = Buffer.from(mm2[2], 'base64');
    if (buf.length > 12 * 1024 * 1024) throw new HttpError(400, '图片超过 12MB');
    const dir = path.join(IMAGE_DIR, '_uploads');
    fs.mkdirSync(dir, { recursive: true });
    const name = `${uid()}.${ext}`;
    fs.writeFileSync(path.join(dir, name), buf);
    return json(res, { token: name, url: `/api/media/_uploads/${name}` });
  }

  /* --- 回顾：每日一组 + 往年今日 --- */
  if (p === '/review' && method === 'GET') return json(res, reviewPayload(q));
  if (p === '/home/week' && method === 'GET') return json(res, homeWeek());
  if (p === '/weekly' && method === 'GET') return json(res, weeklyPayload());

  /* --- 回收站 --- */
  if (p === '/trash' && method === 'GET') {
    const rows = db.prepare('SELECT * FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').all();
    return json(res, {
      items: rows.map((r) => {
        const del = new Date(`${r.deleted_at.replace(' ', 'T')}`).getTime();
        const left = TRASH_DAYS - Math.floor((Date.now() - del) / 864e5);
        return noteOut(r, { daysLeft: Math.max(left, 0) });
      }),
    });
  }
  mm = m(/^\/trash\/([\w-]+)\/restore$/);
  if (mm && method === 'POST') {
    db.prepare('UPDATE notes SET deleted_at=NULL WHERE id=?').run(mm[1]);
    return json(res, { ok: true });
  }
  mm = m(/^\/trash\/([\w-]+)$/);
  if (mm && method === 'DELETE') {
    hardDeleteNote(mm[1]);
    return json(res, { ok: true });
  }

  /* --- tags --- */
  if (p === '/tags/delete' && method === 'POST') {
    return json(res, deleteTag(await readJson(req)));
  }
  if (p === '/tags/rename' && method === 'POST') {
    return json(res, renameTag(await readJson(req)));
  }
  if (p === '/tags' && method === 'GET') return json(res, { tree: tagTree(), flat: tagStats(), counts: counts() });

  /* --- 导入 --- */
  if (p === '/import/suggest' && method === 'GET') {
    // 在项目根与上一级目录里找带 .html 的目录，省得让人手敲路径
    const roots = [path.resolve(APP_ROOT, '..'), path.resolve(APP_ROOT, '..', '..'), APP_ROOT];
    const found = [];
    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      for (const name of fs.readdirSync(root)) {
        if (name.startsWith('.') || name === 'node_modules') continue;
        const dir = path.join(root, name);
        try {
          if (!fs.statSync(dir).isDirectory()) continue;
          const html = fs.readdirSync(dir).filter((f) => /\.html?$/i.test(f));
          if (!html.length) continue;
          // 只认真正的 flomo 导出包（里面有 memo 块），否则会把普通网页目录也列出来
          const head = fs.readFileSync(path.join(dir, html[0]), 'utf8').slice(0, 300000);
          if (!head.includes('class="memo"')) continue;
          found.push({ dir, html: html[0], notes: head.split('class="memo"').length - 1 });
        } catch { /* 无权访问就跳过 */ }
      }
    }
    return json(res, { candidates: found.slice(0, 8) });
  }

  if (p === '/import/scan' && method === 'POST') {
    const { dir } = await readJson(req);
    if (!dir || !fs.existsSync(dir)) throw new HttpError(400, '目录不存在，请检查路径');
    const parsed = parsePackage(dir);
    const exists = parsed.notes.filter((n) => db.prepare('SELECT 1 FROM notes WHERE external_id=?').get(n.external_id)).length;
    return json(res, {
      dir,
      stats: parsed.stats,
      willImport: parsed.notes.length - exists,
      alreadyExists: exists,
      failures: parsed.failures.slice(0, 5),
      preview: parsed.notes.slice(-20).reverse().map((n) => ({
        createdAt: n.created_at, bodyText: n.body_text.slice(0, 300), tags: n.tags,
        images: n.images.length,
      })),
      tagTree: buildTreeFromNotes(parsed.notes),
    });
  }

  if (p === '/import/commit' && method === 'POST') {
    const { dir } = await readJson(req);
    if (!dir || !fs.existsSync(dir)) throw new HttpError(400, '目录不存在');
    const parsed = parsePackage(dir);
    const r = importPackage(parsed, dir);
    return json(res, { ...r, counts: counts() });
  }

  if (p === '/import/batches' && method === 'GET') {
    const rows = db.prepare('SELECT * FROM import_batches ORDER BY created_at DESC LIMIT 20').all();
    return json(res, { items: rows.map((r) => ({ ...r, stats: JSON.parse(r.stats) })) });
  }
  mm = m(/^\/import\/batches\/([\w-]+)\/rollback$/);
  if (mm && method === 'POST') return json(res, { removed: rollbackBatch(mm[1]) });

  /* --- 观察器 --- */
  if (p === '/observers' && method === 'GET') {
    return json(res, { items: listObservers().filter((o) => o.ready), counts: counts() });
  }

  // 只有范围、不绑观察器：观察台标题那行数字 + 点卡片前的最小条数判断
  if (p === '/observe/scope' && method === 'POST') {
    const body = await readJson(req);
    return json(res, scopeOf({
      windowSpec: body.window || 'all',
      tags: body.tags || [],
      untagged: !!body.untagged,
    }));
  }

  mm = m(/^\/observers\/([\w-]+)\/run$/);
  if (mm && method === 'GET') {
    // SSE：边生成边推。生成任务存在进程里（runs.js），这条连接只是其中一个看客：
    // 切菜单/刷新断开它，生成照跑；回来用下面的 /observe/runs/:id/stream 接上。
    const run = startObserverRun({
      observerId: mm[1],
      windowSpec: q.window || undefined,
      tags: (q.tags || '').split(',').filter(Boolean),
      untagged: q.untagged === '1',
      incremental: q.incremental !== '0',
    });
    streamRun(run, res);
    return true;
  }

  // 页面重新进来时先问：有没有还在跑的洞察？观察台据此把进度和已写出的正文接回来
  if (p === '/observe/runs' && method === 'GET') {
    return json(res, { items: listRuns() });
  }

  mm = m(/^\/observe\/runs\/([\w-]+)\/stream$/);
  if (mm && method === 'GET') {
    const run = getRun(mm[1]);
    if (!run) throw new HttpError(404, '这次生成已经结束，或服务重启过');
    streamRun(run, res);
    return true;
  }

  /* --- 报告 --- */
  if (p === '/reports' && method === 'GET') {
    const where = [];
    const args = [];
    if (q.observer) { where.push('observer_id=?'); args.push(q.observer); }
    if (q.status) { where.push('status=?'); args.push(q.status); }
    const rows = db.prepare(`SELECT * FROM reports ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY created_at DESC LIMIT 100`).all(...args);
    const s = db.prepare(`SELECT COUNT(*) total,
      SUM(CASE WHEN verdict IS NOT NULL AND verdict<>'' THEN 1 ELSE 0 END) judged,
      SUM(CASE WHEN verdict='insight' THEN 1 ELSE 0 END) insight
      FROM reports WHERE status LIKE 'done%'`).get();
    return json(res, {
      items: rows.map(reportOut),
      stats: { total: s?.total || 0, judged: s?.judged || 0, insight: s?.insight || 0 },
    });
  }
  mm = m(/^\/reports\/([\w-]+)$/);
  if (mm) {
    const id = mm[1];
    const row = db.prepare('SELECT * FROM reports WHERE id=?').get(id);
    if (!row) throw new HttpError(404, '报告不存在');
    if (method === 'GET') return json(res, reportOut(row));
    if (method === 'PATCH') {
      const body = await readJson(req);
      if (body.title) db.prepare('UPDATE reports SET title=? WHERE id=?').run(String(body.title).slice(0, 80), id);
      return json(res, { ok: true });
    }
    if (method === 'DELETE') {
      // 生成中的报告先别删：删了报告壳，后台完成后的观察会以无主数据写回来，
      // 再打开这个 id 就只能是「报告不存在」。超过 30 分钟视为卡死，允许删。
      if (row.status === 'running') {
        const age = Date.now() - new Date(String(row.created_at).replace(' ', 'T')).getTime();
        if (!(age > 30 * 60_000)) {
          throw new HttpError(409, '报告还在生成，等它完成或 30 分钟后再删');
        }
      }
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM observations WHERE report_id=?').run(id);
        db.prepare('DELETE FROM report_notes WHERE report_id=?').run(id);
        db.prepare('DELETE FROM prompts_used WHERE report_id=?').run(id);
        db.prepare('DELETE FROM reports WHERE id=?').run(id);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return json(res, { ok: true });
    }
  }

  /* 判定回路：说中了 / 早就知道 / 说得不对。判完会写进下一次生成的增量指令 */
  mm = m(/^\/reports\/([\w-]+)\/verdict$/);
  if (mm && method === 'POST') {
    const body = await readJson(req);
    const verdict = String(body.verdict || '');
    if (verdict && !['insight', 'known', 'wrong'].includes(verdict)) {
      throw new HttpError(400, '不认识的判定');
    }
    const row = db.prepare('SELECT id FROM reports WHERE id=?').get(mm[1]);
    if (!row) throw new HttpError(404, '报告不存在');
    db.prepare('UPDATE reports SET verdict=?, verdict_note=?, verdict_at=? WHERE id=?')
      .run(
        verdict || null,
        verdict ? String(body.note || '').slice(0, 500) : null,
        verdict ? now() : null,
        mm[1],
      );
    return json(res, { ok: true });
  }

  mm = m(/^\/reports\/([\w-]+)\/markdown$/);
  if (mm && method === 'GET') {
    const row = db.prepare('SELECT markdown,title FROM reports WHERE id=?').get(mm[1]);
    if (!row) throw new HttpError(404, '报告不存在');
    res.writeHead(200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(row.title)}.md"`,
    });
    return res.end(row.markdown || '');
  }

  /* --- 设置 --- */
  if (p === '/settings' && method === 'GET') {
    const s = allSettings();
    return json(res, {
      hasKey: !!apiKey(),
      keyMasked: apiKey() ? apiKey().slice(0, 6) + '••••' + apiKey().slice(-4) : '',
      model: modelName(),
      hasPassword: hasPassword(),
      // 手机上直接照着输的地址，省得自己在电脑上翻 IP
      lanUrls: (() => {
        const out = [];
        for (const list of Object.values(os.networkInterfaces())) {
          for (const n of list || []) {
            if (n.family === 'IPv4' && !n.internal) out.push(`http://${n.address}:${PORT}`);
          }
        }
        return out;
      })(),
      product: PRODUCT_NAME,
      counts: counts(),
      trashDays: TRASH_DAYS,
    });
  }
  if (p === '/settings' && method === 'PUT') {
    const body = await readJson(req);
    if (body.apiKey !== undefined) setSetting('deepseek_api_key', String(body.apiKey).trim());
    if (body.model) setSetting('model', body.model);
    // 访问密码不走这里：它要哈希、要发会话，单独走 /auth/password
    return json(res, { ok: true });
  }
  if (p === '/settings/test' && method === 'POST') {
    const body = await readJson(req);
    return json(res, await testConnection(body.apiKey));
  }

  /* --- 导出 --- */
  if (p === '/export/json' && method === 'GET') {
    purgeOldTrash();
    const notes = db.prepare('SELECT * FROM notes ORDER BY created_at').all().map((r) => noteOut(r));
    const reports = db.prepare('SELECT * FROM reports ORDER BY created_at').all().map((r) => reportOut(r, true));
    const payload = { product: PRODUCT_NAME, exportedAt: now(), counts: counts(), notes, reports, tags: tagStats() };
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="bingzhi-export-${now().slice(0, 10)}.json"`,
    });
    return res.end(JSON.stringify(payload, null, 2));
  }
  if (p === '/export/markdown' && method === 'GET') {
    const rows = db.prepare('SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY created_at').all();
    const out = [`# ${PRODUCT_NAME} 全量笔记导出`, '', `导出时间：${now().slice(0, 16)}　共 ${rows.length} 条`, ''];
    let lastDay = '';
    for (const r of rows) {
      const day = r.created_at.slice(0, 10);
      if (day !== lastDay) { out.push('', `## ${day}`, ''); lastDay = day; }
      const tags = db.prepare('SELECT tag_path FROM note_tags WHERE note_id=?').all(r.id).map((t) => '#' + t.tag_path).join(' ');
      out.push(`### ${r.created_at.slice(11, 16)}`, '', r.body_text || '（仅图片）', '', tags, '');
      // 关联只存边不在正文里，导出时补一行，免得导完就丢了
      const outs = db.prepare(`SELECT n.created_at, n.body_text FROM note_links l JOIN notes n ON n.id=l.to_id
        WHERE l.from_id=? AND n.deleted_at IS NULL ORDER BY n.created_at`).all(r.id);
      if (outs.length) {
        out.push(`> 关联：${outs.map((x) => `${x.created_at.slice(0, 16)} ${excerptOf(x.body_text, 24)}`).join('；')}`, '');
      }
      out.push('---', '');
    }
    res.writeHead(200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="bingzhi-notes-${now().slice(0, 10)}.md"`,
    });
    return res.end(out.join('\n'));
  }

  /* --- 统计 --- */
  if (p === '/stats' && method === 'GET') return json(res, statsPayload());

  throw new HttpError(404, `没有这个接口：${method} ${p}`);
}

function buildTreeFromNotes(notes) {
  const map = new Map();
  for (const n of notes) {
    for (const p of n.tags) {
      const segs = p.split('/');
      for (let i = 1; i <= segs.length; i++) {
        const key = segs.slice(0, i).join('/');
        if (!map.has(key)) map.set(key, { path: key, name: segs[i - 1], depth: i, branch: 0, exact: 0 });
        map.get(key).branch++;
        if (i === segs.length) map.get(key).exact++;
      }
    }
  }
  return [...map.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}
