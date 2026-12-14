import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUserBody, blocksToHtml, trimLineEnds, PERSON_RULE } from './text.js';

test('开头的 #标签 被抽出来，正文保持原样', () => {
  const r = normalizeUserBody('#个人成长/理财 今天算了算账\n第二行');
  assert.deepEqual(r.tags, ['个人成长/理财']);
  assert.equal(r.bodyText, '今天算了算账\n第二行');
});

test('一行里多个标签都能抽出来', () => {
  const r = normalizeUserBody('#a #b\n正文');
  assert.deepEqual(r.tags, ['a', 'b']);
  assert.equal(r.bodyText, '正文');
});

test('行尾空白被清掉，行内的空格不动', () => {
  assert.equal(trimLineEnds('第一行   \n第二行\t\n 第三行 A B  '), '第一行\n第二行\n 第三行 A B');
});

test('列表行合成 ul，粗体转 strong，空行分段', () => {
  const html = blocksToHtml('- a\n- b\n\n**加粗** 正文');
  assert.match(html, /<ul data-marker="dash"><li>a<\/li><li>b<\/li><\/ul>/);
  assert.match(html, /<strong>加粗<\/strong>/);
  assert.match(html, /<p>/);
});

test('人称规则要求用「你」，不要用「作者 / 用户 / 笔记主人」指代主人', () => {
  assert.match(PERSON_RULE, /一律用「你」/);
  assert.match(PERSON_RULE, /作者 \/ 用户 \/ 笔记主人/);
});
