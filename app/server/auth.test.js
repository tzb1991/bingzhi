/**
 * 访问控制的回归测试：密码哈希、会话 Cookie、登录限流。
 * 用临时数据目录，不碰 app/data。
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingzhi-auth-'));
process.env.BINGZHI_DATA_DIR = dir;

const { default: db } = await import('./db.js');
const auth = await import('./auth.js');

after(() => {
  try { db.close(); } catch { /* 已关 */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('密码至少 6 位', async () => {
  await assert.rejects(() => auth.setPassword('12345'), /至少 6 位/);
});

test('设了密码才能通过校验，错的过不了', async () => {
  await auth.setPassword('secret-123');
  assert.equal(auth.hasPassword(), true);
  assert.equal(await auth.verifyPassword('secret-123'), true);
  assert.equal(await auth.verifyPassword('wrong-123'), false);
});

test('会话 Cookie 能签发、能验证，改一个字符就失效', () => {
  const headers = {};
  const res = { setHeader: (k, v) => { headers[k.toLowerCase()] = v; } };
  auth.issueSession({ socket: {}, headers: {} }, res);

  const setCookie = headers['set-cookie'];
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);

  const cookie = setCookie.split(';')[0];
  assert.equal(auth.hasSession({ headers: { cookie } }), true);

  const tampered = cookie.slice(0, -1) + (cookie.endsWith('A') ? 'B' : 'A');
  assert.equal(auth.hasSession({ headers: { cookie: tampered } }), false);
});

test('没有 Cookie 或者乱填的 Cookie 都不算登录', () => {
  assert.equal(auth.hasSession({ headers: {} }), false);
  assert.equal(auth.hasSession({ headers: { cookie: 'bz_session=garbage' } }), false);
});

test('登录失败 5 次后被限流，成功一次就清零', () => {
  const ip = '10.0.0.9';
  for (let i = 0; i < 5; i += 1) auth.noteLoginFailure(ip);
  assert.ok(auth.loginBlocked(ip) > 0);
  auth.noteLoginSuccess(ip);
  assert.equal(auth.loginBlocked(ip), 0);
});

test('清除密码后回到未设置状态', () => {
  auth.clearPassword();
  assert.equal(auth.hasPassword(), false);
});
