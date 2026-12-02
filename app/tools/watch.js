#!/usr/bin/env node
// 改完代码自动重启冰知。
//
// 监听 app/server、app/web/src、app/web/public、app/observers：
//   · 动了 web/ 下的东西 → 先 npm run build（前端产物是静态文件，必须重建）
//   · 任何改动 → launchctl kickstart -k，让 launchd 换一个干净进程
//
// 为什么用 kickstart 而不是 service.sh restart：
// restart 走 bootstrap，在受限的执行环境里会报 Input/output error；
// kickstart -k 只作用于已装载的任务，杀旧的、起新的，不需要重新装载。
//
// 用法：双击项目根目录的「自动重启.command」，或 node tools/watch.js

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LABEL = 'cn.bingzhi.server';
const PORT = Number(process.env.BINGZHI_PORT || 8787);
const UID = process.getuid();

// 只监听源码目录。绝不监听 web/dist —— 构建产物写进去会自己触发自己，变成死循环。
const WATCH_DIRS = [
  { dir: path.join(APP_ROOT, 'server'), web: false },
  { dir: path.join(APP_ROOT, 'web', 'src'), web: true },
  { dir: path.join(APP_ROOT, 'web', 'public'), web: true },
  { dir: path.join(APP_ROOT, 'observers'), web: false },
];

// 这两个是单文件，另挂在 app/ 下按文件名过滤（直接 watch 单个文件，
// 编辑器「写临时文件再改名」的保存方式会让监听断掉）
const FLAT_FILES = new Set(['index.html', 'vite.config.js']);

const t = () => new Date().toTimeString().slice(0, 8);
const say = (msg) => console.log(`${t()}  ${msg}`);
const bad = (msg) => console.log(`${t()}  ✗ ${msg}`);

function jobLoaded() {
  const r = spawnSync('launchctl', ['print', `gui/${UID}/${LABEL}`], { encoding: 'utf8' });
  return r.status === 0;
}

function health() {
  const r = spawnSync('curl', ['-s', '-m', '2', `http://127.0.0.1:${PORT}/api/health`], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}

function build() {
  say('构建前端…');
  const started = Date.now();
  const r = spawnSync('npm', ['run', 'build', '--silent'], {
    cwd: APP_ROOT,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${process.env.PATH || ''}:/opt/homebrew/bin:/usr/local/bin` },
  });
  if (r.status !== 0) {
    bad('构建失败，服务保持原样（不会带着坏代码重启）');
    const tail = `${r.stderr || ''}${r.stdout || ''}`.trim().split('\n').slice(-6);
    tail.forEach((l) => console.log(`        ${l}`));
    return false;
  }
  say(`构建完成 ${Date.now() - started}ms`);
  return true;
}

function restart() {
  const r = spawnSync('launchctl', ['kickstart', '-k', `gui/${UID}/${LABEL}`], { encoding: 'utf8' });
  if (r.status !== 0) {
    bad(`重启失败：${(r.stderr || '').trim() || `exit ${r.status}`}`);
    say('服务可能没装成常驻，先双击「安装常驻.command」');
    return;
  }
  // 等它真的能应答，而不是「命令返回了就算成功」
  for (let i = 0; i < 25; i++) {
    const h = health();
    const ok = typeof h?.pid === 'number';
    if (ok) {
      say(`已重启 · pid ${h.pid} · node ${h.node} · 库内 ${h.notes} 条`);
      return;
    }
    spawnSync('sleep', ['0.2']);
  }
  bad('重启后 5 秒内没有应答，看 app/data/logs/daemon.log');
}

let pendingWeb = false;
let timer = null;

// 改动指纹：路径 → 「mtime:大小」。
// 为什么需要它：vite build 把 public/ 拷进 dist/ 时，macOS 的 FSEvents 会把
// 事件回报成 public/ 下的源文件（实测 mtime 与大小都没变），不比对就会
// 构建 → 假事件 → 再构建，自己把自己转成死循环。
const seen = new Map();
const fingerprint = (p) => {
  try {
    const s = fs.statSync(p);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return null;
  }
};

function prime(dir) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) prime(p);
    else seen.set(p, fingerprint(p));
  }
}

function schedule(web) {
  pendingWeb = pendingWeb || web;
  clearTimeout(timer);
  timer = setTimeout(flush, 600); // 连按保存（编辑器会连写多次）只重启一次
}

let busy = false;
function flush() {
  if (busy) return schedule(pendingWeb);
  busy = true;
  const needBuild = pendingWeb;
  pendingWeb = false;
  if (!needBuild || build()) restart();
  busy = false;
}

// 只认「内容真的变了」的事件
function consider(absPath, web) {
  const fp = fingerprint(absPath);
  if (fp === null) {
    if (!seen.has(absPath)) return; // 本来就不存在
    seen.delete(absPath);
  } else {
    if (seen.get(absPath) === fp) return; // 假事件
    seen.set(absPath, fp);
  }
  say(`改动 ${path.relative(APP_ROOT, absPath)}`);
  schedule(web);
}

// —— 开跑前先自检，别让人对着一个什么都重启不了的窗口干等
if (!jobLoaded()) {
  console.log('');
  bad(`没找到常驻任务 ${LABEL}`);
  say('先双击项目根目录的「安装常驻.command」，装好再开这个窗口');
  process.exit(1);
}

const h0 = health();
say(`监听中 · ${WATCH_DIRS.map((w) => path.relative(APP_ROOT, w.dir)).join(' / ')} / index.html / vite.config.js`);
say(h0 ? `当前服务 pid ${h0.pid} · node ${h0.node} · 库内 ${h0.notes} 条` : '当前服务没有应答，保存任意文件会尝试拉起它');
say('改完保存即生效，Ctrl+C 退出监听（服务本身不受影响）');
console.log('');

for (const { dir, web } of WATCH_DIRS) {
  if (!fs.existsSync(dir)) continue;
  prime(dir);
  fs.watch(dir, { recursive: true }, (event, file) => {
    if (!file) return;
    // 忽略编辑器/系统垃圾文件，否则每次聚焦窗口都会白重启一次
    const base = path.basename(file);
    if (base.startsWith('.') || base.endsWith('~') || base.endsWith('.swp')) return;
    consider(path.join(dir, file), web);
  });
}

for (const name of FLAT_FILES) seen.set(path.join(APP_ROOT, name), fingerprint(path.join(APP_ROOT, name)));

fs.watch(APP_ROOT, (event, file) => {
  if (!file || !FLAT_FILES.has(file)) return;
  consider(path.join(APP_ROOT, file), file === 'index.html' || file === 'vite.config.js');
});

process.on('SIGINT', () => {
  console.log('');
  say('退出监听。服务仍在运行。');
  process.exit(0);
});
