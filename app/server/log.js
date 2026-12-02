/**
 * 日志落盘。
 *
 * 只做一件事：把发生过的错误留在磁盘上，出问题时能翻。写日志本身
 * 绝不能反过来搞挂服务，所以每一处 fs 调用都吞异常。
 *
 * 文件：data/logs/bingzhi-YYYY-MM-DD.log，保留 7 天。
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';

const LOG_DIR = path.join(DATA_DIR, 'logs');
const KEEP_DAYS = 7;

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hms = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export function logPath(d = new Date()) {
  return path.join(LOG_DIR, `bingzhi-${ymd(d)}.log`);
}

let dirReady = false;

function ensureDir() {
  if (dirReady) return true;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    dirReady = true;
    // 顺手清理过期日志，失败无所谓
    const cutoff = Date.now() - KEEP_DAYS * 86400000;
    for (const f of fs.readdirSync(LOG_DIR)) {
      if (!/^bingzhi-\d{4}-\d{2}-\d{2}\.log$/.test(f)) continue;
      const p = path.join(LOG_DIR, f);
      try {
        if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
      } catch { /* 单个文件删不掉不影响别的 */ }
    }
    return true;
  } catch {
    return false;
  }
}

function stringify(a) {
  if (a instanceof Error) return a.stack || `${a.name}: ${a.message}`;
  if (typeof a === 'string') return a;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
}

function write(level, args) {
  const line = `${ymd()} ${hms()} [${level}] ${args.map(stringify).join(' ')}`;
  if (level === 'ERROR') console.error(line);
  else console.log(line);
  if (!ensureDir()) return;
  try {
    fs.appendFileSync(logPath(), line + '\n');
  } catch { /* 磁盘满、权限变了，都不能影响主流程 */ }
}

export const log = {
  info: (...a) => write('INFO', a),
  warn: (...a) => write('WARN', a),
  error: (...a) => write('ERROR', a),
};
