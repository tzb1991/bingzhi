/** Flomo 导出包解析与导入（Node 移植，验收口径同 shaping/07-flomo-import-spec.md） */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import db, { uid, now } from './db.js';
import { IMAGE_DIR } from './config.js';
import { htmlToText, stripEmptyP, mdBoldToStrong, splitTags } from './text.js';

const MEMO_SPLIT = '<div class="memo">';const TIME_RE = /<div class="time">\s*([^<]+?)\s*<\/div>/;
const MARK_CONTENT = '<div class="content">';
const MARK_FILES = '<div class="files">';
const IMG_RE = /<img[^>]+src="([^"]+)"/gi;

/** 从展示用 HTML 里去掉某个标签文本（#标签 已在卡片底部单独显示） */
function stripTagFromHtml(html, tagPath) {
  const esc = tagPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[\\s>])#${esc}(?=[\\s<]|$)`, 'g');
  return html.replace(re, '$1').replace(/<p>\s+/g, '<p>');
}

export function findHtml(dir) {
  const files = fs.readdirSync(dir).filter((f) => /\.html?$/i.test(f));
  return files.length ? path.join(dir, files[0]) : null;
}

/** 单条 memo 解析。按结构标记切段，不依赖 </div> 配对（导出包缺一个闭合标签） */
export function parseMemo(block, exportDir) {
  const tm = block.match(TIME_RE);
  if (!tm) return { error: '缺少 time 节点' };
  const created_at = tm[1].trim();

  const iC = block.indexOf(MARK_CONTENT);
  if (iC < 0) return { error: '缺少 content 节点' };
  const iF = block.indexOf(MARK_FILES);
  let contentHtml = iF > iC
    ? block.slice(iC + MARK_CONTENT.length, iF)
    : block.slice(iC + MARK_CONTENT.length);

  contentHtml = mdBoldToStrong(stripEmptyP(contentHtml));

  const images = [];
  if (iF >= 0) {
    const tail = block.slice(iF);
    IMG_RE.lastIndex = 0;
    let m;
    while ((m = IMG_RE.exec(tail))) {
      const src = m[1];
      images.push({ src, exists: fs.existsSync(path.join(exportDir, src)) });
    }
  }

  const plain = htmlToText(contentHtml);
  const { tags, body } = splitTags(plain);
  // 标签已在界面上单独显示，正文里就不再重复出现（与 body_text 口径保持一致）
  const displayHtml = tags.reduce((h, t) => stripTagFromHtml(h, t.path), contentHtml);

  // 只有图没有字也是合法内容
  if (!body && !images.length) return { error: '正文与图片均为空' };

  const external_id = crypto
    .createHash('sha1')
    .update(created_at + '|' + body + '|' + images.map((i) => i.src).join(','))
    .digest('hex');

  return {
    note: {
      external_id,
      created_at,
      body_html: displayHtml,
      body_text: body,
      char_count: [...body].length,
      tags: tags.map((t) => t.path),
      images,
      has_image: images.length > 0,
    },
  };
}

export function parsePackage(exportDir) {
  const htmlPath = findHtml(exportDir);
  if (!htmlPath) throw new Error('这个目录下没有 .html 文件，请选择 flomo 导出包解压后的目录');
  const doc = fs.readFileSync(htmlPath, 'utf8');
  const blocks = doc.split(MEMO_SPLIT).slice(1);
  if (!blocks.length) throw new Error('没有匹配到任何 .memo 块，导出格式可能已变化');

  const notes = [];
  const failures = [];
  const seen = new Set();
  let duplicates = 0;

  blocks.forEach((b, i) => {
    const r = parseMemo(b, exportDir);
    if (r.error) { failures.push({ index: i, reason: r.error, rawHead: b.trim().slice(0, 160) }); return; }
    if (seen.has(r.note.external_id)) { duplicates++; return; }
    seen.add(r.note.external_id);
    notes.push(r.note);
  });

  notes.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));

  const chars = notes.map((n) => n.char_count).sort((a, b) => a - b);
  const stats = {
    htmlFile: path.basename(htmlPath),
    memoBlocks: blocks.length,
    parsed: notes.length,
    failed: failures.length,
    duplicates,
    untagged: notes.filter((n) => !n.tags.length).length,
    multiTag: notes.filter((n) => n.tags.length > 1).length,
    withImage: notes.filter((n) => n.has_image).length,
    imageRefs: notes.reduce((s, n) => s + n.images.length, 0),
    imageMissing: notes.reduce((s, n) => s + n.images.filter((i) => !i.exists).length, 0),
    totalChars: notes.reduce((s, n) => s + n.char_count, 0),
    charMin: chars[0] || 0,
    charMedian: chars[Math.floor(chars.length / 2)] || 0,
    charP90: chars[Math.floor(chars.length * 0.9)] || 0,
    charMax: chars[chars.length - 1] || 0,
    dateRange: notes.length ? [notes[0].created_at, notes[notes.length - 1].created_at] : [],
  };

  return { notes, failures, stats, exportDir, htmlPath };
}

/** 把解析结果写入数据库；返回 { imported, skipped, batchId } */
export function importPackage(parsed, sourceLabel) {
  const batchId = uid();
  const ts = now();
  let imported = 0;
  let skipped = 0;
  const existsStmt = db.prepare('SELECT id FROM notes WHERE external_id=?');
  const insNote = db.prepare(`INSERT INTO notes
    (id,external_id,created_at,day,body_text,body_html,char_count,has_image,import_batch_id,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const insTag = db.prepare('INSERT OR IGNORE INTO note_tags(note_id,tag_path) VALUES(?,?)');
  const insImg = db.prepare('INSERT OR REPLACE INTO note_images(note_id,src,stored,missing) VALUES(?,?,?,?)');

  db.exec('BEGIN');
  try {
    for (const n of parsed.notes) {
      if (existsStmt.get(n.external_id)) { skipped++; continue; }
      const id = uid();
      const day = n.created_at.slice(0, 10);
      insNote.run(id, n.external_id, n.created_at, day, n.body_text, n.body_html,
        n.char_count, n.has_image ? 1 : 0, batchId, ts);
      for (const t of n.tags) insTag.run(id, t);

      if (n.images.length) {
        const dir = path.join(IMAGE_DIR, id);
        fs.mkdirSync(dir, { recursive: true });
        for (const im of n.images) {
          let stored = '';
          if (im.exists) {
            const base = path.basename(im.src);
            const dest = path.join(dir, base);
            try {
              fs.copyFileSync(path.join(parsed.exportDir, im.src), dest);
              stored = `${id}/${base}`;
            } catch { stored = ''; }
          }
          insImg.run(id, im.src, stored, stored ? 0 : 1);
        }
      }
      imported++;
    }
    db.prepare('INSERT INTO import_batches(id,source,stats,created_at,rolled_back) VALUES(?,?,?,?,0)')
      .run(batchId, sourceLabel, JSON.stringify({ ...parsed.stats, imported, skipped }), ts);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  return { batchId, imported, skipped };
}

export function rollbackBatch(batchId) {
  const rows = db.prepare('SELECT id FROM notes WHERE import_batch_id=?').all(batchId);
  for (const r of rows) {
    db.prepare('DELETE FROM note_tags WHERE note_id=?').run(r.id);
    db.prepare('DELETE FROM note_images WHERE note_id=?').run(r.id);
    db.prepare('DELETE FROM note_translations WHERE note_id=?').run(r.id);
    db.prepare('DELETE FROM notes WHERE id=?').run(r.id);
    fs.rmSync(path.join(IMAGE_DIR, r.id), { recursive: true, force: true });
  }
  db.prepare('UPDATE import_batches SET rolled_back=1 WHERE id=?').run(batchId);
  return rows.length;
}
