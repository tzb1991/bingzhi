#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PORT, WEB_DIST, IMAGE_DIR, PRODUCT_NAME } from './config.js';
import db, { counts, purgeOldTrash, cleanupOrphanReports, seedFromPrototype } from './db.js';
import { handleApi, HttpError } from './api.js';
import { hasPassword, hasSession, isLoopback, seedPasswordFromEnv } from './auth.js';
import { backupOnceDaily } from './backup.js';
import { log, logPath } from './log.js';
import { ensureIndexed } from './signals.js';

/* ------------------------------------------------------------------ *
 * 第一层：进程不因为「一个请求出错」而整体退出
 *
 * 单用户应用最怕的不是报错，是「整个站点没了」。所以任何没被接住的
 * 异常都只记账、不退出；只有短时间内连环崩（说明内存或库已经坏了）
 * 才主动退出，交给 launchd 重新拉起一个干净进程。
 * ------------------------------------------------------------------ */
let crashCount = 0;
let crashWindowStart = Date.now();

process.on('uncaughtException', (e) => {
  if (Date.now() - crashWindowStart > 60_000) {
    crashCount = 0;
    crashWindowStart = Date.now();
  }
  crashCount += 1;
  log.error(`未捕获异常（本次运行内第 ${crashCount} 次）`, e);
  if (crashCount >= 5) {
    log.error('一分钟内连续 5 次异常，进程状态已不可信，主动退出等待守护进程重启');
    process.exit(1);
  }
});

process.on('unhandledRejection', (e) => {
  log.error('未处理的 Promise 拒绝', e);
});

// launchd 停止服务时先礼后兵：关掉监听和数据库再走，避免 WAL 留下半截
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info(`收到 ${signal}，正在停止`);
  try { server.close(); } catch { /* 已关闭 */ }
  try { db.close(); } catch { /* 已关闭 */ }
  setTimeout(() => process.exit(0), 300).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

if (seedFromPrototype()) log.info('已沿用 prototype/config.json 里的 DeepSeek Key');

// Docker / systemd 冷启动时可以用 BINGZHI_PASSWORD 设一次密码，
// 设过就跳过——改密码仍然走设置页或 server/set-password.js
if (await seedPasswordFromEnv()) log.info('已按 BINGZHI_PASSWORD 设置访问密码');

// 信号索引：老库、导入后补一次；之后随笔记增改增量维护
try {
  const indexed = ensureIndexed();
  if (indexed) log.info(`已建立笔记信号索引：${indexed} 条`);
} catch (e) {
  log.error('建立笔记信号索引失败', e);
}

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
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function serveFile(req, res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  // dist/assets/ 下的文件名带内容哈希，改了就换名字，可以放心长缓存；
  // 其余（favicon、manifest、sw.js、icons/）文件名是固定的，必须每次回源校验，
  // 否则换完图标浏览器还拿一小时前的旧图（图标「没变」就是这么来的）。
  // 笔记图片按 uuid 分目录，同样不会重名，照旧长缓存。
  const rel = path.relative(WEB_DIST, filePath).split(path.sep).join('/');
  const hashed = rel.startsWith('assets/') || filePath.startsWith(IMAGE_DIR);
  const cache = ext === '.html' ? 'no-store' : hashed ? 'public, max-age=31536000, immutable' : 'no-cache';
  // 先读成功再写响应头：读文件失败会落到外层 catch 里正常回 500，
  // 不会「头已发出又写一次头」把整个进程带崩（ERR_HTTP_HEADERS_SENT）。
  // 静态资源和笔记图片都很小，一次性读进内存比流式 pipe 更稳。
  const buf = fs.readFileSync(filePath);
  // no-cache 只表示「每次回源」，不代表每次都要重传整个文件：带上 ETag，
  // 没变就 304，省掉图标的几百 KB 往返。
  const st = fs.statSync(filePath);
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  if (cache === 'no-cache' && req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': cache });
    res.end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': buf.length,
    'Cache-Control': cache,
    ETag: etag,
  });
  res.end(buf);
}

function health(req, res) {
  let dbOk = true;
  let notes = 0;
  try {
    const r = db.prepare('SELECT COUNT(*) AS n FROM notes WHERE deleted_at IS NULL').get();
    notes = r?.n ?? 0;
  } catch (e) {
    dbOk = false;
    log.error('健康检查读库失败', e);
  }
  const payload = {
    ok: dbOk,
    product: PRODUCT_NAME,
    uptime: Math.round(process.uptime()),
  };
  // 库内条数和日志路径只给本机看：对公网探活没有用，
  // 但会泄露「这台机器上有多少篇日记、文件放在哪」
  if (isLoopback(req)) {
    payload.pid = process.pid;
    payload.node = process.version;
    payload.notes = notes;
    payload.log = logPath();
  }
  const body = JSON.stringify(payload);
  res.writeHead(dbOk ? 200 : 503, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/* 访问控制只有两档，逐请求现判，改完设置立刻生效、不用重启：
   没设密码 → 只允许本机；
   设了密码 → 所有来源（含本机）都要登录。 */
function denyPage(res, title, lines) {
  res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<pre style="font:14px/1.8 -apple-system,sans-serif;padding:40px">
${title}

${lines.join('\n')}</pre>`);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  try {
    // 守护脚本用它判断「起来了没有」。公网只回 ok 与运行时长
    if (url.pathname === '/api/health') return health(req, res);

    // 登录 / 登出要在门禁之前放行，否则设了密码就永远进不去
    const isAuthRoute = url.pathname === '/api/login' || url.pathname === '/api/logout';

    if (!hasPassword()) {
      // 一个密码都没设时，只允许本机——这是唯一安全的选择
      if (!isLoopback(req)) {
        return denyPage(res, '还没有设置访问密码。', [
          '在运行冰知的那台电脑上打开「设置 → 访问」，设一个密码，',
          '手机和别的电脑就能连了。',
          '',
          '手边没有浏览器（比如这是一台服务器）：',
          '  cd app && node server/set-password.js',
        ]);
      }
    } else if (!isAuthRoute && !hasSession(req)) {
      // 设了密码：接口一律 401，前端据此跳登录页；静态资源照发，
      // 否则登录页自己都加载不出来
      if (url.pathname.startsWith('/api/')) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: '需要登录', auth: true }));
        return;
      }
    }

    // 图片
    if (url.pathname.startsWith('/api/media/')) {
      const rel = decodeURIComponent(url.pathname.slice('/api/media/'.length));
      const target = path.join(IMAGE_DIR, rel);
      if (!target.startsWith(IMAGE_DIR) || !fs.existsSync(target)) {
        res.writeHead(404).end('not found');
        return;
      }
      return serveFile(req, res, target);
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
    return serveFile(req, res, filePath);
  } catch (e) {
    // 头已经发出去了就别再 writeHead：否则一个请求的错误会抛
    // ERR_HTTP_HEADERS_SENT 直接终止进程，整站跟着一起挂。
    if (res.headersSent) {
      log.error(`[api error] ${req.method} ${url.pathname}（响应头已发出）`, e);
      if (!res.writableEnded) res.end();
      return;
    }
    const status = e instanceof HttpError ? e.status : 500;
    if (e instanceof HttpError) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: e.message, ...e.extra }));
    } else {
      log.error(`[api error] ${req.method} ${url.pathname}`, e);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: e.message || '服务器内部错误' }));
    }
  }
});

// 客户端半路断开（手机切后台、Wi-Fi 换网）会触发，不处理会让默认行为打出
// 一坨栈；这里只静默收尾，不当成服务端错误。
server.on('clientError', (err, socket) => {
  if (err.code === 'ECONNRESET' || !socket.writable) {
    try { socket.destroy(); } catch { /* 已经没了 */ }
    return;
  }
  try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch { /* 已经没了 */ }
});

// 单个请求不设超时：观察器是 SSE 长连接，一跑几分钟，掐了反而出错
server.requestTimeout = 0;
server.headersTimeout = 60_000;

// 始终监听全部网卡：谁能进由上面的鉴权逐请求判定，
// 设了密码改完立即生效，不需要重启。
const host = '0.0.0.0';

// 回收站 30 天自动清理
try {
  const purged = purgeOldTrash();
  if (purged) log.info(`回收站清理：${purged} 条超过 30 天的笔记已彻底删除`);
} catch (e) {
  log.error('回收站清理失败', e);
}

// 历史无主报告数据：报告壳已删、观察/prompt 还留着，读库时只会让页面 404
try {
  const orphan = cleanupOrphanReports();
  if (orphan.obs || orphan.prompts || orphan.rn) {
    log.info(`清理无主报告数据：观察 ${orphan.obs} 条 / prompt ${orphan.prompts} 条 / 编号 ${orphan.rn} 条`);
  }
} catch (e) {
  log.error('清理无主报告数据失败', e);
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    // 退出码 0：守护进程看到「正常退出」就不会反复重启抢端口
    console.log(`\n  端口 ${PORT} 已被占用。`);
    console.log(`  如果冰知已经在运行，直接打开：http://127.0.0.1:${PORT}`);
    console.log(`  想换端口启动：BINGZHI_PORT=8788 ./bingzhi.command\n`);
    process.exit(0);
  }
  log.error('HTTP 服务出错', e);
  process.exit(1);
});

server.listen(PORT, host, () => {
  const c = counts();
  const line = '─'.repeat(46);
  log.info(`服务启动 pid=${process.pid} node=${process.version} 端口=${PORT} 访问=${hasPassword() ? '密码' : '仅本机'}`);
  console.log(`\n${line}`);
  console.log(`  ${PRODUCT_NAME} 已启动`);
  console.log(`  本机打开：http://127.0.0.1:${PORT}`);
  if (hasPassword()) {
    const nets = os.networkInterfaces();
    for (const list of Object.values(nets)) {
      for (const n of list || []) {
        if (n.family === 'IPv4' && !n.internal) console.log(`  同一 WiFi：http://${n.address}:${PORT}`);
      }
    }
    console.log(`  手机访问：已设密码，任意网络都能打开（外网需 Tailscale 或公网地址）`);
  } else {
    console.log(`  手机访问：未开启（「设置 → 访问」里设一个密码，立刻生效）`);
  }
  console.log(`  库内：${c.notes} 条笔记 / ${c.chars.toLocaleString()} 字 / ${c.reports} 份报告`);
  console.log(`  日志：${logPath()}`);
  console.log(`${line}\n按 Ctrl+C 停止\n`);

  // 每天备份一次到项目根下的 备份/，失败只记一行，不影响使用
  backupOnceDaily().catch((e) => log.error(`备份失败：${e.message}`));
  // 常驻服务可能几周不重启：每 6 小时检查一次；backupOnceDaily 自己判断今天有没有备份过
  setInterval(() => {
    backupOnceDaily().catch((e) => log.error(`定时备份失败：${e.message}`));
  }, 6 * 3600_000).unref();
});
