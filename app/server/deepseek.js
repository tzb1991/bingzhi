/** DeepSeek 调用层（薄抽象，便于以后换模型） */
import { apiKey, modelName } from './db.js';

const BASE = 'https://api.deepseek.com';

export class ModelError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

function auth(key) {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
}

/** 连通性 + 余额。返回 {ok, balance, message} */
export async function testConnection(keyOverride) {
  const key = (keyOverride || apiKey() || '').trim();
  if (!key) return { ok: false, kind: 'nokey', message: '还没有填写 API Key' };

  try {
    const r = await fetch(`${BASE}/user/balance`, { headers: auth(key) });
    if (r.status === 401) return { ok: false, kind: 'auth', message: 'Key 无效（401），请检查是否复制完整' };
    if (r.ok) {
      const d = await r.json();
      const info = (d.balance_infos || [])[0] || {};
      return {
        ok: true,
        balance: info.total_balance ?? null,
        currency: info.currency ?? 'CNY',
        available: d.is_available !== false,
        message: d.is_available === false ? 'Key 可用，但余额不足' : 'Key 可用',
      };
    }
  } catch (e) {
    return { ok: false, kind: 'network', message: `连不上 DeepSeek：${e.message}` };
  }

  // 余额接口不可用时退化为最小对话探测
  try {
    const r = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: auth(key),
      body: JSON.stringify({
        model: modelName(),
        messages: [{ role: 'user', content: '回复"ok"两个字符即可' }],
        max_tokens: 8,
      }),
    });
    if (r.status === 401) return { ok: false, kind: 'auth', message: 'Key 无效（401）' };
    if (r.status === 402) return { ok: false, kind: 'balance', message: '余额不足（402）' };
    if (!r.ok) return { ok: false, kind: 'http', message: `HTTP ${r.status}：${(await r.text()).slice(0, 160)}` };
    return { ok: true, message: 'Key 可用（未能读取余额）' };
  } catch (e) {
    return { ok: false, kind: 'network', message: `连不上 DeepSeek：${e.message}` };
  }
}

async function precheck(r, key) {
  if (r.status === 401) throw new ModelError('Key 无效或已失效（401），请到设置页重新填写', 'auth');
  if (r.status === 402) throw new ModelError('DeepSeek 余额不足（402），请充值后再试', 'balance');
  if (r.status === 429) throw new ModelError('请求太频繁（429），等一会儿再试', 'rate');
  if (r.status === 400) throw new ModelError(`请求被拒绝（400）：${(await r.text()).slice(0, 200)}`, 'bad');
  if (!r.ok) throw new ModelError(`DeepSeek 返回 HTTP ${r.status}：${(await r.text()).slice(0, 200)}`, 'http');
}

/** 流式对话：onDelta(text) 边到边回调，返回 {text, usage} */
export async function chatStream({ messages, model, temperature = 0.3, onDelta, signal }) {
  const key = apiKey();
  if (!key) throw new ModelError('还没有配置 DeepSeek API Key', 'nokey');

  const r = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: auth(key),
    signal,
    body: JSON.stringify({
      model: model || modelName(),
      messages,
      temperature,
      stream: true,
      stream_options: { include_usage: true },
    }),
  });
  await precheck(r, key);

  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  let usage = null;

  for await (const chunk of r.body) {
    buf += decoder.decode(chunk, { stream: true });
    const parts = buf.split('\n');
    buf = parts.pop() ?? '';
    for (const line of parts) {
      const s = line.trim();
      if (!s.startsWith('data:')) continue;
      const payload = s.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload);
        const delta = json.choices?.[0]?.delta?.content || '';
        if (delta) { text += delta; onDelta?.(delta); }
        if (json.usage) usage = json.usage;
      } catch { /* 忽略半包 */ }
    }
  }
  return { text, usage };
}

/** 一次性对话（短任务用：翻译） */
export async function chat({ messages, model, temperature = 0.3, maxTokens = 2000, responseFormat = null }) {
  const key = apiKey();
  if (!key) throw new ModelError('还没有配置 DeepSeek API Key', 'nokey');

  const r = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: auth(key),
    body: JSON.stringify({
      model: model || modelName(),
      messages,
      temperature,
      max_tokens: maxTokens,
      ...(responseFormat ? { response_format: responseFormat } : {}),
    }),
  });
  await precheck(r, key);
  const d = await r.json();
  return { text: d.choices?.[0]?.message?.content || '', usage: d.usage };
}
