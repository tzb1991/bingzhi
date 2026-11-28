import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const APP_ROOT = path.resolve(here, '..');
export const DATA_DIR = path.join(APP_ROOT, 'data');
export const IMAGE_DIR = path.join(DATA_DIR, 'images');
export const DB_PATH = path.join(DATA_DIR, 'bingzhi.db');
export const WEB_DIST = path.join(APP_ROOT, 'web', 'dist');
export const OBSERVER_DIR = path.join(APP_ROOT, 'observers');

export const PRODUCT_NAME = '冰知';

export const PORT = Number(process.env.BINGZHI_PORT || 8787);
// 默认只监听本机。想用手机在同一 WiFi 下访问，在设置页打开「局域网访问」后重启。
export const DEFAULT_HOST = '127.0.0.1';
export const LAN_HOST = '0.0.0.0';

export const MAX_CHARS_PER_RUN = 80000;
export const TOKEN_PER_CHAR = 0.62; // 实测：11,314 中文字 → 7,663 prompt token
export const TRASH_DAYS = 30;
