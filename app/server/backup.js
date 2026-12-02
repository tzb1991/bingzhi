import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { db } from './db.js';
import { APP_ROOT, DATA_DIR, IMAGE_DIR } from './config.js';

/**
 * 备份根目录：项目根下的 备份/。
 * 跟项目放在一起，整个目录搬走备份也跟着走，不会散落在 Documents 里。
 * 想放到外置硬盘或网盘，用 BINGZHI_BACKUP_DIR 指过去即可。
 * 只在这个目录里增删，不碰别处。
 */
export const BACKUP_ROOT = process.env.BINGZHI_BACKUP_DIR
  ? path.resolve(process.env.BINGZHI_BACKUP_DIR)
  : path.join(path.resolve(APP_ROOT, '..'), '备份');
const KEEP_DAYS = 7;
const NAME_RE = /^bingzhi-\d{4}-\d{2}-\d{2}$/;

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `bingzhi-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dirSize(dir) {
  let total = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) total += fs.statSync(p).size;
    }
  };
  try { walk(dir); } catch { /* 目录不存在 */ }
  return total;
}

function counts() {
  const q = (sql) => db.prepare(sql).get()?.c ?? 0;
  return {
    notes: q('SELECT COUNT(*) c FROM notes WHERE deleted_at IS NULL'),
    reports: q('SELECT COUNT(*) c FROM reports'),
    images: q('SELECT COUNT(*) c FROM note_images'),
  };
}

/** 清掉超过 KEEP_DAYS 的自家备份目录（只认 bingzhi-YYYY-MM-DD 这种名字） */
async function prune(log) {
  let removed = 0;
  let entries = [];
  try {
    entries = await fsp.readdir(BACKUP_ROOT, { withFileTypes: true });
  } catch {
    return 0;
  }
  const cutoff = Date.now() - KEEP_DAYS * 86400_000;
  for (const e of entries) {
    if (!e.isDirectory() || !NAME_RE.test(e.name)) continue;
    const day = e.name.slice(8);
    const t = Date.parse(`${day}T00:00:00`);
    if (!Number.isFinite(t) || t >= cutoff) continue;
    const target = path.join(BACKUP_ROOT, e.name);
    // 双保险：确认要删的确实在备份根目录下
    if (path.dirname(target) !== BACKUP_ROOT) continue;
    await fsp.rm(target, { recursive: true, force: true });
    removed++;
    log?.(`备份清理：${e.name} 已超过 ${KEEP_DAYS} 天`);
  }
  return removed;
}

/**
 * 每天最多备份一次。启动时调用，失败不中断服务。
 * @returns {{created: boolean, dir: string, mb?: string, skipped?: string}}
 */
export async function backupOnceDaily({ force = false, log = console.log } = {}) {
  if (process.env.BINGZHI_NO_BACKUP === '1') {
    return { created: false, dir: BACKUP_ROOT, skipped: 'BINGZHI_NO_BACKUP=1' };
  }

  await fsp.mkdir(BACKUP_ROOT, { recursive: true });
  const dir = path.join(BACKUP_ROOT, stamp());
  const manifest = path.join(dir, 'manifest.json');

  if (!force && fs.existsSync(manifest)) {
    await prune(log);
    return { created: false, dir, skipped: '今天已备份' };
  }

  // 上次备份中途失败会留下没有 manifest 的目录，先清掉重做
  if (fs.existsSync(dir) && !fs.existsSync(manifest)) {
    await fsp.rm(dir, { recursive: true, force: true });
  }
  await fsp.mkdir(dir, { recursive: true });

  // VACUUM INTO 生成一致的快照，避免直接拷贝 WAL 模式下正在写的 .db
  const dbFile = path.join(dir, 'bingzhi.db');
  if (fs.existsSync(dbFile)) await fsp.rm(dbFile, { force: true });
  db.exec(`VACUUM INTO '${dbFile.replace(/'/g, "''")}'`);

  if (fs.existsSync(IMAGE_DIR)) {
    await fsp.cp(IMAGE_DIR, path.join(dir, 'images'), { recursive: true });
  }

  const c = counts();
  fs.writeFileSync(
    manifest,
    JSON.stringify({ at: new Date().toISOString(), source: DATA_DIR, counts: c, keepDays: KEEP_DAYS }, null, 2),
  );

  const removed = await prune(log);
  const mb = (dirSize(dir) / 1048576).toFixed(1);
  log(`已备份：${dir}（${mb} MB，${c.notes} 条笔记 / ${c.reports} 份报告，保留 ${KEEP_DAYS} 天${removed ? `，清掉 ${removed} 份旧的` : ''}）`);
  return { created: true, dir, mb };
}
