#!/usr/bin/env node
/**
 * 校验观察器配置。加新视角时跑一遍：
 *
 *   npm run check:observers
 *
 * 只读，不改任何文件。有问题就列出并以非 0 退出。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(here, '..', 'observers');

const REQUIRED_REGISTRY = ['id', 'category', 'name', 'oneLiner', 'enabled'];
const REQUIRED_PROMPT = ['不摘抄原文', '数据不足', '不给空泛鼓励', 'Markdown'];
const CATEGORIES = new Set(['决策', '灵感', '觉察', '回顾']);

const errors = [];
const err = (msg) => errors.push(msg);

const registryPath = path.join(dir, 'registry.json');
if (!fs.existsSync(registryPath)) {
  console.error('找不到 observers/registry.json');
  process.exit(1);
}

let registry;
try {
  registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
} catch (e) {
  console.error(`registry.json 解析失败：${e.message}`);
  process.exit(1);
}

const list = Array.isArray(registry.observers) ? registry.observers : [];
if (!list.length) err('registry.json 里没有任何观察器');

const ids = new Set();
for (const [i, o] of list.entries()) {
  const where = `registry[${i}]${o && o.id ? ` (${o.id})` : ''}`;
  if (!o || typeof o !== 'object') { err(`${where}: 不是对象`); continue; }
  for (const k of REQUIRED_REGISTRY) {
    if (o[k] === undefined || o[k] === '') err(`${where}: 缺少 ${k}`);
  }
  if (o.id) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(o.id)) err(`${where}: id 要小写 kebab-case`);
    if (ids.has(o.id)) err(`${where}: id 重复`);
    ids.add(o.id);
  }
  if (o.category && !CATEGORIES.has(o.category)) {
    err(`${where}: category 只能是 ${[...CATEGORIES].join(' / ')}`);
  }
  if (o.enabled && !fs.existsSync(path.join(dir, `${o.id}.json`))) {
    err(`${where}: enabled=true 但没有 ${o.id}.json`);
  }
}

for (const id of ids) {
  const file = path.join(dir, `${id}.json`);
  if (!fs.existsSync(file)) continue;
  let obs;
  try {
    obs = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    err(`${id}.json: JSON 解析失败：${e.message}`);
    continue;
  }
  if (obs.id !== id) err(`${id}.json: id 与文件名不一致（文件里是 ${obs.id}）`);
  if (!obs.systemPrompt || [...obs.systemPrompt].length < 300) {
    err(`${id}.json: systemPrompt 缺失或太短`);
  } else {
    for (const kw of REQUIRED_PROMPT) {
      if (!obs.systemPrompt.includes(kw)) err(`${id}.json: systemPrompt 缺少规则「${kw}」`);
    }
  }
  if (obs.temperature !== undefined && (typeof obs.temperature !== 'number' || obs.temperature < 0 || obs.temperature > 2)) {
    err(`${id}.json: temperature 要在 0–2 之间`);
  }
}

// 文件存在但没登记：不报错，只提示，免得模板文件被误判
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.json') || f === 'registry.json' || f.startsWith('_')) continue;
  const id = f.slice(0, -'.json'.length);
  if (!ids.has(id)) console.warn(`提示：${f} 没登记在 registry.json 里，不会出现在界面上`);
}

if (errors.length) {
  console.error(`\n观察器配置有 ${errors.length} 个问题：\n`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`观察器配置通过：${ids.size} 个登记，${[...ids].filter((id) => fs.existsSync(path.join(dir, `${id}.json`))).length} 个有提示词。`);
