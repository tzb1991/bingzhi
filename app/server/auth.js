/**
 * 访问鉴权：一个密码 + 一个签名 Cookie。
 *
 * 为什么用 Cookie 而不是 Bearer Token：洞察用 EventSource 拉流
 * （web/src/api.js:97），EventSource 不支持自定义请求头，只有 Cookie
 * 会跟着请求走。换 Token 会让「开始分析」和「重连接回」直接 401。
 *
 * 只有两种状态，没有第三种：
 *   没设密码 —— 只允许本机（loopback）。和以前「局域网关闭」时的安全级别一致。
 *   设了密码 —— 所有来源（含本机）都要登录，Cookie 有效期 30 天。
 *
 * 为什么不做「局域网免登录」：一旦挂到反向代理（Caddy / Tailscale）后面，
 * 远端地址全是代理 IP，「本机」判断必然失真。与其做一堆 X-Forwarded-For
 * 信任配置，不如统一登录——本机输一次密码的成本可以接受。
 */
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { getSetting, setSetting } from './db.js';

const scrypt = promisify(crypto.scrypt);

export const SESSION_COOKIE = 'bz_session';
const SESSION_DAYS = 30;
const SESSION_MAX_AGE = SESSION_DAYS * 86400 * 1000;

// 登录失败限流：同一来源 15 分钟内最多 5 次
const FAIL_WINDOW_MS = 15 * 60_000;
const FAIL_LIMIT = 5;
const fails = new Map();

/* ---------------- 地址与协议 ---------------- */

/** loopback 判断。只认 TCP 对端地址，不认任何请求头——请求头可以伪造 */
export function isLoopback(req) {
  const addr = req.socket?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

/** 是否已经在 HTTPS 下（Cookie 要加 Secure）。也看反向代理给的协议头 */
function isHttps(req) {
  if (req.socket?.encrypted) return true;
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

/* ---------------- 密码 ---------------- */

export function hasPassword() {
  return !!String(getSetting('access_password') || '').trim();
}

const derive = (password, salt) => scrypt(String(password), salt, 64);

export async function setPassword(password) {
  const pw = String(password || '');
  if (pw.length < 6) throw new Error('密码至少 6 位');
  if (pw.length > 200) throw new Error('密码太长了');
  const salt = crypto.randomBytes(16);
  const hash = await derive(pw, salt);
  setSetting('access_password', `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`);
}

export function clearPassword() {
  setSetting('access_password', '');
}

export async function verifyPassword(password) {
  const stored = String(getSetting('access_password') || '');
  if (!stored) return false;
  const [alg, saltB64, hashB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !hashB64) return false;
  const want = Buffer.from(hashB64, 'base64');
  const got = await derive(String(password || ''), Buffer.from(saltB64, 'base64'));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/* ---------------- 会话 ---------------- */

// 签名密钥建库后就不再变，缓存在进程里：每个请求都要验签，
// 不必每次都去 prepare 一条 SQL
let cachedSecret = null;
function secret() {
  if (cachedSecret) return cachedSecret;
  let s = getSetting('session_secret');
  if (!s) {
    s = crypto.randomBytes(32).toString('hex');
    setSetting('session_secret', s);
  }
  cachedSecret = s;
  return s;
}

const sign = (exp) => crypto.createHmac('sha256', secret()).update(String(exp)).digest('base64url');

export function issueSession(req, res) {
  const exp = Date.now() + SESSION_MAX_AGE;
  const token = `${exp}.${sign(exp)}`;
  const attrs = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 86400}`,
  ];
  if (isHttps(req)) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSession(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    if (!key) continue;
    try { out[key] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[key] = part.slice(i + 1).trim(); }
  }
  return out;
}

/** 只验签名与有效期；不做任何状态查询，所以每个请求都很便宜 */
export function hasSession(req) {
  const raw = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!raw) return false;
  const i = raw.lastIndexOf('.');
  if (i < 0) return false;
  const exp = raw.slice(0, i);
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  const got = Buffer.from(raw.slice(i + 1));
  const want = Buffer.from(sign(exp));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/* ---------------- 登录限流 ---------------- */

/** 返回还需等待的秒数；0 表示没被限流 */
export function loginBlocked(ip) {
  if (fails.size > 2000) fails.clear(); // 防御性上限，正常单人用不到
  const e = fails.get(ip);
  if (!e) return 0;
  if (Date.now() > e.resetAt) { fails.delete(ip); return 0; }
  return e.n >= FAIL_LIMIT ? Math.ceil((e.resetAt - Date.now()) / 1000) : 0;
}

export function noteLoginFailure(ip) {
  const now = Date.now();
  const e = fails.get(ip);
  if (!e || now > e.resetAt) fails.set(ip, { n: 1, resetAt: now + FAIL_WINDOW_MS });
  else e.n += 1;
}

export function noteLoginSuccess(ip) {
  fails.delete(ip);
}

/** 从环境变量兜底设一次密码（Docker / systemd 冷启动用；已设过就跳过） */
export async function seedPasswordFromEnv() {
  const pw = process.env.BINGZHI_PASSWORD;
  if (!pw || hasPassword()) return false;
  await setPassword(pw);
  return true;
}
