import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, IMAGE_DIR, DB_PATH, TRASH_DAYS, APP_ROOT } from './config.js';

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(IMAGE_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
// 多设备同时访问同一份库时（手机在写、电脑在读），写锁等待 5 秒再报错，
// 而不是立刻抛 SQLITE_BUSY。单用户并发极低，5 秒足够错开。
db.exec('PRAGMA busy_timeout = 5000');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS notes (
  id              TEXT PRIMARY KEY,
  external_id     TEXT UNIQUE NOT NULL,
  created_at      TEXT NOT NULL,
  day             TEXT NOT NULL,
  body_text       TEXT NOT NULL,
  body_html       TEXT NOT NULL,
  char_count      INTEGER NOT NULL DEFAULT 0,
  has_image       INTEGER NOT NULL DEFAULT 0,
  link_json       TEXT,
  deleted_at      TEXT,
  font_size       TEXT NOT NULL DEFAULT 'md',
  import_batch_id TEXT,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_created ON notes(created_at);
CREATE INDEX IF NOT EXISTS idx_notes_day     ON notes(day);
CREATE INDEX IF NOT EXISTS idx_notes_deleted ON notes(deleted_at);

CREATE TABLE IF NOT EXISTS note_tags (
  note_id   TEXT NOT NULL,
  tag_path  TEXT NOT NULL,
  PRIMARY KEY (note_id, tag_path)
);
CREATE INDEX IF NOT EXISTS idx_tag_path ON note_tags(tag_path);

CREATE TABLE IF NOT EXISTS note_images (
  note_id  TEXT NOT NULL,
  src      TEXT NOT NULL,
  stored   TEXT NOT NULL,
  missing  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (note_id, src)
);
CREATE INDEX IF NOT EXISTS idx_img_note ON note_images(note_id);

CREATE TABLE IF NOT EXISTS note_translations (
  note_id     TEXT NOT NULL,
  style       TEXT NOT NULL,
  body        TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (note_id, style)
);

/* 笔记之间的关联：一条边 = 「这篇提到了那篇」。只存边，不写进正文，
   这样正文始终干净（搜索、导出、喂给模型都不带内部 id） */
CREATE TABLE IF NOT EXISTS note_links (
  from_id    TEXT NOT NULL,
  to_id      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS idx_links_to ON note_links(to_id);

CREATE TABLE IF NOT EXISTS import_batches (
  id          TEXT PRIMARY KEY,
  source      TEXT NOT NULL,
  stats       TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  rolled_back INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS reports (
  id            TEXT PRIMARY KEY,
  observer_id   TEXT NOT NULL,
  title         TEXT NOT NULL,
  window_label  TEXT NOT NULL,
  window_spec   TEXT NOT NULL,
  window_start  TEXT,
  window_end    TEXT,
  focus_tags    TEXT,
  actual_start  TEXT,
  actual_end    TEXT,
  note_count    INTEGER NOT NULL DEFAULT 0,
  char_count    INTEGER NOT NULL DEFAULT 0,
  model         TEXT,
  status        TEXT NOT NULL,
  error         TEXT,
  citations_ok  INTEGER DEFAULT 0,
  citations_bad INTEGER DEFAULT 0,
  quotes_ok     INTEGER DEFAULT 0,
  quotes_bad    INTEGER DEFAULT 0,
  issues        TEXT,
  warnings      TEXT,
  round         INTEGER DEFAULT 1,
  new_angles    INTEGER DEFAULT 0,
  dup_angles    INTEGER DEFAULT 0,
  markdown      TEXT,
  raw_output    TEXT,
  meta          TEXT,
  verdict       TEXT,
  verdict_note  TEXT,
  verdict_at    TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at);
CREATE INDEX IF NOT EXISTS idx_reports_observer ON reports(observer_id);

CREATE TABLE IF NOT EXISTS report_notes (
  report_id TEXT NOT NULL,
  no        INTEGER NOT NULL,
  note_id   TEXT NOT NULL,
  PRIMARY KEY (report_id, no)
);

CREATE TABLE IF NOT EXISTS observations (
  id           TEXT PRIMARY KEY,
  report_id    TEXT NOT NULL,
  observer_id  TEXT NOT NULL,
  seq          INTEGER NOT NULL,
  title        TEXT NOT NULL,
  angle_key    TEXT NOT NULL,
  conclusion   TEXT,
  evidence     TEXT,
  counter      TEXT,
  counter_note TEXT,
  selfcheck    TEXT,
  saved_note_id TEXT,
  verdict      TEXT,
  verdict_note TEXT,
  verdict_at   TEXT,
  verdict_by   TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_obs_report   ON observations(report_id);
CREATE INDEX IF NOT EXISTS idx_obs_observer ON observations(observer_id);
CREATE INDEX IF NOT EXISTS idx_obs_verdict  ON observations(verdict);

CREATE TABLE IF NOT EXISTS prompts_used (
  id          TEXT PRIMARY KEY,
  report_id   TEXT,
  observer_id TEXT NOT NULL,
  incremental TEXT,
  system      TEXT NOT NULL,
  user        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

/* 笔记信号索引：领域/情绪/绝对化词等可观测标记，诊断层的地基 */
CREATE TABLE IF NOT EXISTS note_signals (
  note_id    TEXT PRIMARY KEY,
  payload    TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

/* 用户明确说过「不像我」的判断：下次生成时禁止再提同角度 */
CREATE TABLE IF NOT EXISTS rejected_claims (
  id         TEXT PRIMARY KEY,
  statement  TEXT NOT NULL,
  note       TEXT,
  created_at TEXT NOT NULL
);

/* 假设库：诊断卡片落成可复检的假设，状态机 open → confirmed / refuted */
CREATE TABLE IF NOT EXISTS hypotheses (
  id                TEXT PRIMARY KEY,
  diagnosis_id      TEXT,
  title             TEXT NOT NULL,
  layer             TEXT NOT NULL,
  statement         TEXT NOT NULL,
  cost              TEXT,
  counter           TEXT,
  confidence        TEXT,
  falsify           TEXT,
  experiment_plan   TEXT,
  experiment_metric TEXT,
  check_after_days  INTEGER,
  check_due         TEXT NOT NULL,
  blindspot         TEXT,
  evidence          TEXT,
  status            TEXT NOT NULL DEFAULT 'open',
  verdict           TEXT,
  verdict_note      TEXT,
  verdict_at        TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hyp_status ON hypotheses(status);
CREATE INDEX IF NOT EXISTS idx_hyp_due    ON hypotheses(check_due);

/* 综合诊断：一批假设卡（JSON），不是观察报告 */
CREATE TABLE IF NOT EXISTS diagnoses (
  id           TEXT PRIMARY KEY,
  status       TEXT NOT NULL,
  error        TEXT,
  window_label TEXT NOT NULL,
  window_spec  TEXT NOT NULL,
  tags         TEXT,
  note_count   INTEGER NOT NULL DEFAULT 0,
  char_count   INTEGER NOT NULL DEFAULT 0,
  model        TEXT,
  payload      TEXT,
  signals      TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_diagnoses_created ON diagnoses(created_at);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);
`;

db.exec(SCHEMA);

/* 老库补列：CREATE TABLE IF NOT EXISTS 不会给已有表加新列 */
const noteCols = db.prepare('PRAGMA table_info(notes)').all().map((c) => c.name);
if (!noteCols.includes('font_size')) {
  db.exec("ALTER TABLE notes ADD COLUMN font_size TEXT NOT NULL DEFAULT 'md'");
}

const obsCols = db.prepare('PRAGMA table_info(observations)').all().map((c) => c.name);
if (!obsCols.includes('saved_note_id')) {
  db.exec('ALTER TABLE observations ADD COLUMN saved_note_id TEXT');
}

// 判定回路：一篇洞察生成后，笔记主人给它判一档，下次生成拿这个调整
const reportCols = db.prepare('PRAGMA table_info(reports)').all().map((c) => c.name);
for (const col of ['verdict', 'verdict_note', 'verdict_at']) {
  if (!reportCols.includes(col)) db.exec(`ALTER TABLE reports ADD COLUMN ${col} TEXT`);
}

const p2 = (n) => String(n).padStart(2, '0');

/** 本地时间 YYYY-MM-DD HH:mm:ss（不能用 toISOString，那是 UTC，会让时间戳差 8 小时） */
export const now = () => {
  const d = new Date();
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
};

/** 本地日期 YYYY-MM-DD。统计、回顾、搜索的时间口径都走这里，避免 UTC 差一天 */
export const ymd = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const uid = () => crypto.randomUUID();

/* ---------------- settings ---------------- */

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return row ? row.value : fallback;
}

export function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, value == null ? '' : String(value));
}

export function allSettings() {
  const out = {};
  for (const r of db.prepare('SELECT key,value FROM settings').all()) out[r.key] = r.value;
  return out;
}

export function apiKey() {
  return (getSetting('deepseek_api_key') || process.env.DEEPSEEK_API_KEY || '').trim();
}

/** 首次启动时，如果 prototype/config.json 里已经配过 Key，直接沿用，省一次手填 */
export function seedFromPrototype() {
  if (getSetting('deepseek_api_key')) return false;
  const p = path.join(APP_ROOT, '..', 'prototype', 'config.json');
  if (!fs.existsSync(p)) return false;
  try {
    const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (cfg.deepseek_api_key) {
      setSetting('deepseek_api_key', String(cfg.deepseek_api_key).trim());
      if (cfg.model) setSetting('model', cfg.model);
      return true;
    }
  } catch { /* 忽略 */ }
  return false;
}

export function modelName() {
  return getSetting('model') || 'deepseek-chat';
}

/* ---------------- count helpers ---------------- */

export function counts() {
  const one = (sql, ...a) => db.prepare(sql).get(...a)?.c || 0;
  return {
    notes: one('SELECT COUNT(*) c FROM notes WHERE deleted_at IS NULL'),
    untagged: one(`SELECT COUNT(*) c FROM notes n WHERE n.deleted_at IS NULL
                   AND NOT EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id=n.id)`),
    tags: one('SELECT COUNT(DISTINCT tag_path) c FROM note_tags t JOIN notes n ON n.id=t.note_id WHERE n.deleted_at IS NULL'),
    chars: one('SELECT COALESCE(SUM(char_count),0) c FROM notes WHERE deleted_at IS NULL'),
    images: one(`SELECT COUNT(*) c FROM note_images i JOIN notes n ON n.id=i.note_id WHERE n.deleted_at IS NULL`),
    reports: one('SELECT COUNT(*) c FROM reports'),
    trash: one('SELECT COUNT(*) c FROM notes WHERE deleted_at IS NOT NULL'),
  };
}

/* ---------------- tags ---------------- */

/** 返回扁平列表 [{path,name,depth,parent,branch_count,exact_count}]，含「未分类」不入内 */
export function tagStats() {
  const rows = db.prepare(`
    SELECT t.tag_path AS path, COUNT(*) AS exact_count
    FROM note_tags t JOIN notes n ON n.id = t.note_id
    WHERE n.deleted_at IS NULL
    GROUP BY t.tag_path
  `).all();

  const map = new Map(); // path -> {exact, branch:Set}
  const touch = (p) => {
    if (!map.has(p)) map.set(p, { exact: 0, branch: 0 });
    return map.get(p);
  };
  for (const r of rows) {
    const segs = r.path.split('/');
    // 每一层父节点都记一次「分支命中」
    for (let i = 1; i <= segs.length; i++) {
      const p = segs.slice(0, i).join('/');
      touch(p).branch += r.exact_count;
      if (i === segs.length) touch(p).exact += r.exact_count;
    }
  }

  const out = [];
  for (const [p, v] of map) {
    const segs = p.split('/');
    out.push({
      path: p,
      name: segs[segs.length - 1],
      depth: segs.length,
      parent: segs.length > 1 ? segs.slice(0, -1).join('/') : null,
      branch_count: v.branch,
      exact_count: v.exact,
    });
  }
  out.sort((a, b) => (a.path < b.path ? -1 : 1));
  return out;
}

/** 把扁平标签组装成树 */
export function tagTree() {
  const flat = tagStats();
  const byPath = new Map();
  const roots = [];
  for (const n of flat) byPath.set(n.path, { ...n, children: [] });
  for (const n of flat) {
    const node = byPath.get(n.path);
    if (n.parent && byPath.has(n.parent)) byPath.get(n.parent).children.push(node);
    else roots.push(node);
  }
  const sortTree = (arr) => {
    arr.sort((a, b) => b.branch_count - a.branch_count || (a.name < b.name ? -1 : 1));
    arr.forEach((x) => sortTree(x.children));
  };
  sortTree(roots);
  return roots;
}

/* ---------------- 回收站自动清理 ---------------- */

export function purgeOldTrash() {
  const d = new Date(Date.now() - TRASH_DAYS * 864e5);
  const cut = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  const rows = db.prepare('SELECT id FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?').all(cut);
  for (const r of rows) hardDeleteNote(r.id);
  return rows.length;
}

/** 删除报告时如果生成任务还没结束，后台完成后的观察会以无主数据写回库；
 *  启动时清一次，避免它们永远占着库、让页面找不到对应的报告。 */
export function cleanupOrphanReports() {
  const obs = db.prepare('DELETE FROM observations WHERE report_id NOT IN (SELECT id FROM reports)').run().changes;
  const prompts = db.prepare('DELETE FROM prompts_used WHERE report_id IS NOT NULL AND report_id NOT IN (SELECT id FROM reports)').run().changes;
  const rn = db.prepare('DELETE FROM report_notes WHERE report_id NOT IN (SELECT id FROM reports)').run().changes;
  return { obs, prompts, rn };
}

export function hardDeleteNote(id) {
  db.prepare('DELETE FROM note_tags WHERE note_id=?').run(id);
  db.prepare('DELETE FROM note_images WHERE note_id=?').run(id);
  db.prepare('DELETE FROM note_translations WHERE note_id=?').run(id);
  db.prepare('DELETE FROM note_links WHERE from_id=? OR to_id=?').run(id, id);
  db.prepare('DELETE FROM notes WHERE id=?').run(id);
  fs.rmSync(path.join(IMAGE_DIR, id), { recursive: true, force: true });
}

export default db;
