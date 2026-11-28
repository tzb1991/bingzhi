#!/usr/bin/env node
/** 命令行导入：node server/import-cli.js <flomo导出包目录>  （不开界面也能先把库建好） */
import { parsePackage, importPackage } from './flomo.js';
import { counts, tagTree } from './db.js';

const dir = process.argv[2];
if (!dir) {
  console.error('用法: node server/import-cli.js <flomo 导出包目录>');
  process.exit(1);
}

const parsed = parsePackage(dir);
console.log('解析结果：');
console.log(JSON.stringify(parsed.stats, null, 2));
if (parsed.failures.length) {
  console.log('\n失败样本：');
  parsed.failures.slice(0, 5).forEach((f) => console.log(' -', f.reason, '|', f.rawHead.slice(0, 80)));
}

const r = importPackage(parsed, dir);
console.log(`\n导入完成：新增 ${r.imported} 条，已存在跳过 ${r.skipped} 条，批次 ${r.batchId}`);

const c = counts();
console.log('库内统计：', JSON.stringify(c, null, 2));
const show = (nodes, indent = 0) => nodes.forEach((n) => {
  console.log('  '.repeat(indent) + `#${n.name}  分支 ${n.branch_count}` + (n.exact_count !== n.branch_count ? ` / 本级 ${n.exact_count}` : ''));
  show(n.children, indent + 1);
});
console.log('\n标签树：');
show(tagTree());
