#!/usr/bin/env node
/** 开发模式：同时起后端（8787）与 vite 前端（5173，已代理 /api） */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const procs = [];

function run(cmd, args, label) {
  const p = spawn(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  p.on('exit', (code) => {
    if (code && code !== 0) console.log(`[${label}] 退出码 ${code}`);
    stopAll();
  });
  procs.push(p);
  return p;
}

function stopAll() {
  for (const p of procs) { try { p.kill(); } catch { /* ignore */ } }
  process.exit(0);
}

process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);

run(process.execPath, ['server/index.js'], 'server');
run('npx', ['vite', '--open'], 'vite');
