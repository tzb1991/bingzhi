#!/usr/bin/env node
/**
 * 演示模式：生成一份示例数据并启动，端口 8788。
 *
 *   npm run demo
 *
 * 数据落在 app/.demo，和真实的 app/data 完全隔离——
 * 这个命令永远不会写到你的笔记库。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// 必须赶在 config.js 被 import 之前设置：数据目录是模块加载时读的
process.env.BINGZHI_DATA_DIR = process.env.BINGZHI_DATA_DIR || path.resolve(here, '..', '.demo');
process.env.BINGZHI_PORT = process.env.BINGZHI_PORT || '8788';
process.env.BINGZHI_NO_BACKUP = process.env.BINGZHI_NO_BACKUP || '1';

const { seedDemo } = await import('./seed-demo.js');
const created = seedDemo();
if (created) {
  console.log(`\n  已生成 ${created} 条示例笔记 + 1 份示例洞察（${process.env.BINGZHI_DATA_DIR}）`);
} else {
  console.log('\n  示例数据已存在，直接启动');
}

await import('./index.js');
