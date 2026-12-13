#!/usr/bin/env node
/**
 * 忘掉密码、或者手边没有浏览器时的逃生口。
 *
 *   node server/set-password.js            交互输入（推荐，不回显）
 *   node server/set-password.js 新密码      直接设（会留在 shell 历史里）
 *   node server/set-password.js --clear    关掉密码，回到「只允许本机」
 *
 * 服务在跑的时候也能用：密码是每个请求现读的，改完立刻生效，不用重启。
 */
import { hasPassword, setPassword, clearPassword } from './auth.js';
import db from './db.js';

function askHidden(question) {
  process.stdout.write(question);
  return new Promise((resolve) => {
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let buf = '';
    const done = (value) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      process.stdout.write('\n');
      resolve(value);
    };
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n') return done(buf);
      if (ch === '\u0003') { // Ctrl+C
        stdin.setRawMode(false);
        process.stdout.write('\n');
        process.exit(130);
      }
      if (ch === '\u007f' || ch === '\b') {
        if (buf) { buf = buf.slice(0, -1); process.stdout.write('\b \b'); }
        return undefined;
      }
      buf += ch;
      process.stdout.write('*');
      return undefined;
    };
    stdin.on('data', onData);
  });
}

/** 管道输入：只取第一行，不做二次确认（自动化场景本来就不会有人盯屏幕） */
async function readPiped() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8').split('\n')[0].trim();
}

async function main() {
  const arg = process.argv[2];

  if (arg === '--clear') {
    clearPassword();
    console.log(hasPassword() ? '清除失败' : '已关闭访问密码：之后只有本机能打开。');
    return;
  }

  if (arg && !arg.startsWith('--')) {
    await setPassword(arg);
    console.log(`已设置访问密码（${arg.length} 位）。服务不用重启，立刻生效。`);
    return;
  }

  if (arg) throw new Error(`不认识的参数：${arg}`);

  // 非交互（echo 密码 | node ...）：读一行就用，不追问
  if (!process.stdin.isTTY) {
    const piped = await readPiped();
    if (!piped) throw new Error('没有从标准输入读到密码');
    await setPassword(piped);
    console.log('已设置访问密码。服务不用重启，立刻生效。');
    return;
  }

  const first = await askHidden('新密码（至少 6 位，输入不回显）：');
  const again = await askHidden('再输一遍：');
  if (first !== again) throw new Error('两次输入不一致，没有改动');
  await setPassword(first);
  console.log('已设置访问密码。服务不用重启，立刻生效。');
}

main()
  .catch((e) => {
    console.error(`设置失败：${e.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    try { db.close(); } catch { /* 已经关了 */ }
  });
