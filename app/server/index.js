#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PORT, WEB_DIST, IMAGE_DIR, PRODUCT_NAME } from './config.js';
import { getSetting, counts, purgeOldTrash, seedFromPrototype } from './db.js';
import { handleApi, HttpError } from './api.js';
import { backupOnceDaily } from './backup.js';

if (seedFromPrototype()) console.log('已沿用 prototype/config.json 里的 DeepSeek Key');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.md': 'text/markdown; charset=utf-8',
};

function serveFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  // 先读成功再写响应头：读文件失败会落到外层 catch 里正常回 500，
  // 不会「头已发出又写一次头」把整个进程带崩（ERR_HTTP_HEADERS_SENT）。
  // 静态资源和笔记图片都很小，一次性读进内存比流式 pipe 更稳。
  const buf = fs.readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': buf.length,
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
  });
  res.end(buf);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  try {
    // 图片
    if (url.pathname.startsWith('/api/media/')) {
      const rel = decodeURIComponent(url.pathname.slice('/api/media/'.length));
      const target = path.join(IMAGE_DIR, rel);
      if (!target.startsWith(IMAGE_DIR) || !fs.existsSync(target)) {
        res.writeHead(404).end('not found');
        return;
      }
      return serveFile(res, target);
    }

    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }

    // 静态资源（前端构建产物）
    if (!fs.existsSync(WEB_DIST)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<pre style="font:14px/1.7 -apple-system,sans-serif;padding:40px">
前端还没构建。

在终端执行：
  cd ${path.dirname(WEB_DIST)}/..
  npm install
  npm run build
  npm start

或者直接双击项目根目录的 bingzhi.command。</pre>`);
      return;
    }

    let rel = url.pathname === '/' ? '/index.html' : url.pathname;
    let filePath = path.join(WEB_DIST, rel);
    if (!filePath.startsWith(WEB_DIST) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(WEB_DIST, 'index.html'); // SPA 回退
    }
    return serveFile(res, filePath);
  } catch (e) {
    // 头已经发出去了就别再 writeHead：否则一个请求的错误会抛
    // ERR_HTTP_HEADERS_SENT 直接终止进程，整站跟着一起挂。
    if (res.headersSent) {
      console.error('[api error]', req.method, url.pathname, e);
      if (!res.writableEnded) res.end();
      return;
    }
    const status = e instanceof HttpError ? e.status : 500;
    if (e instanceof HttpError) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: e.message, ...e.extra }));
    } else {
      console.error('[api error]', req.method, url.pathname, e);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: e.message || '服务器内部错误' }));
    }
  }
});

const host = getSetting('lan_access') === '1' ? '0.0.0.0' : '127.0.0.1';

// 回收站 30 天自动清理
const purged = purgeOldTrash();
if (purged) console.log(`回收站清理：${purged} 条超过 30 天的笔记已彻底删除`);

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`\n  端口 ${PORT} 已被占用。`);
    console.log(`  如果冰知已经在运行，直接打开：http://127.0.0.1:${PORT}`);
    console.log(`  想换端口启动：BINGZHI_PORT=8788 ./bingzhi.command\n`);
    process.exit(0);
  }
  console.error(e);
  process.exit(1);
});

server.listen(PORT, host, () => {
  const c = counts();
  const line = '─'.repeat(46);
  console.log(`\n${line}`);
  console.log(`  ${PRODUCT_NAME} 已启动`);
  console.log(`  本机打开：http://127.0.0.1:${PORT}`);
  if (host === '0.0.0.0') {
    const nets = os.networkInterfaces();
    for (const list of Object.values(nets)) {
      for (const n of list || []) {
        if (n.family === 'IPv4' && !n.internal) console.log(`  手机同一 WiFi：http://${n.address}:${PORT}`);
      }
    }
  }
  console.log(`  库内：${c.notes} 条笔记 / ${c.chars.toLocaleString()} 字 / ${c.reports} 份报告`);
  console.log(`${line}\n按 Ctrl+C 停止\n`);

  // 每天备份一次到 ~/Documents/冰知备份，失败只记一行，不影响使用
  backupOnceDaily().catch((e) => console.error(`备份失败：${e.message}`));
});
