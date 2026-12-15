/**
 * 观察器引擎的回归测试：不调模型，只测「读哪些笔记、覆盖期怎么算、什么时候拒绝跑」。
 * 用临时数据目录，不碰 app/data。
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingzhi-observer-'));
process.env.BINGZHI_DATA_DIR = dir;
process.env.BINGZHI_NO_BACKUP = '1';

const { default: db, uid } = await import('./db.js');
const {
  scopeOf, estimate, runObserver, cleanProse, loadObserver, resolveWindow, buildIncrementalBlock,
} = await import('./observers.js');

after(() => {
  try { db.close(); } catch { /* 已关 */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

function addNote(day, text, tags = []) {
  const id = uid();
  const created = `${day} 09:00:00`;
  db.prepare(`INSERT INTO notes
    (id, external_id, created_at, day, body_text, body_html, char_count, has_image, font_size, updated_at)
    VALUES(?,?,?,?,?,?,?,0,'md',?)`)
    .run(id, `test-${id}`, created, day, text, `<p>${text}</p>`, [...text].length, created);
  for (const t of tags) db.prepare('INSERT OR IGNORE INTO note_tags(note_id, tag_path) VALUES(?,?)').run(id, t);
  return id;
}

addNote('2025-01-10', '很早的一条', ['读书']);
addNote('2025-09-01', '最近的一条', ['读书']);
addNote('2025-09-02', '另一条', ['情绪']);
addNote('2025-09-03', '带子标签的一条', ['个人成长/理财']);

test('覆盖期取实际笔记的最早和最晚日期，不是窗口名', () => {
  const s = scopeOf({ windowSpec: 'all' });
  assert.equal(s.actualStart, '2025-01-10');
  assert.equal(s.actualEnd, '2025-09-03');
  assert.equal(s.noteCount, 4);
});

test('标签聚焦会让「全部时间」实际只覆盖带该标签的笔记', () => {
  const s = scopeOf({ windowSpec: 'all', tags: ['情绪'] });
  assert.equal(s.actualStart, '2025-09-02');
  assert.equal(s.actualEnd, '2025-09-02');
  assert.equal(s.noteCount, 1);
});

test('按父标签筛选会带上子标签', () => {
  const s = scopeOf({ windowSpec: 'all', tags: ['个人成长'] });
  assert.equal(s.noteCount, 1);
  assert.equal(s.actualStart, '2025-09-03');
});

test('「全部时间」里最新一条很久以前时，给出覆盖期警示', () => {
  const e = estimate({ observerId: 'decision-dilemma', windowSpec: 'all' });
  assert.ok(e.warnings.some((w) => w.includes('标注「全部时间」')), '应有「全部时间」覆盖期警示');
});

test('窗口里没有笔记时不调模型：直接报 no_notes，不落报告', async () => {
  const before = db.prepare('SELECT COUNT(*) c FROM reports').get().c;
  const events = [];
  const result = await runObserver({
    observerId: 'decision-dilemma',
    windowSpec: 'custom:2000-01-01:2000-01-02',
    onEvent: (e) => events.push(e),
  });
  assert.equal(result, null);
  assert.ok(events.some((e) => e.type === 'error' && e.code === 'no_notes'), '应收到 no_notes');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reports').get().c, before, '不该写入报告');
});

test('cleanProse 收掉标题、编号、加粗、列表符号、引用编号与行尾空白', () => {
  const out = cleanProse('# 标题\n\n- 第一条\n- 第二条\n\n**结论**：1. 说明 [3]\n\n\n\n 结尾 ');
  assert.ok(!out.includes('#'), '不应留标题符号');
  assert.ok(!out.includes('**'), '不应留加粗');
  assert.ok(!out.includes('[3]'), '不应留引用编号');
  assert.ok(out.includes('结论：'), '中文冒号前的空格应被清掉');
  assert.ok(out.includes('说明'));
  assert.ok(!out.includes('\n\n\n'), '不应有连续三个换行');
});

test('启用的观察器提示词保留了核心硬规则', () => {
  for (const id of ['decision-dilemma', 'emotion-triggers']) {
    const o = loadObserver(id);
    assert.ok(o.systemPrompt && o.systemPrompt.length > 500, `${id} 提示词缺失或过短`);
    for (const kw of ['不摘抄原文', '数据不足', '不给空泛鼓励', 'Markdown']) {
      assert.ok(o.systemPrompt.includes(kw), `${id} 提示词缺少规则：${kw}`);
    }
  }
});

test('resolveWindow 认自定义区间，不认识的直接报错', () => {
  const w = resolveWindow('custom:2025-01-01:2025-02-01');
  assert.equal(w.start, '2025-01-01');
  assert.equal(w.end, '2025-02-01');
  assert.throws(() => resolveWindow('nonsense'), /无法识别的时间范围/);
});

test('判定会写进下一次的增量指令', () => {
  const insert = db.prepare(`INSERT INTO reports
    (id, observer_id, title, window_label, window_spec, status, raw_output,
     verdict, verdict_note, verdict_at, created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  insert.run(uid(), 'decision-dilemma', '判过的', '近 90 天', '{"window":"90d","tags":[]}', 'done',
    '这是一段此前的判断，讲的是接不接那个项目。', 'known', '这条我早就知道了', '2026-01-01 10:00:00', '2026-01-01 10:00:00');
  insert.run(uid(), 'decision-dilemma', '判错的', '近 90 天', '{"window":"90d","tags":[]}', 'done',
    '这是一段说错了的判断。', 'wrong', '', '2026-01-02 10:00:00', '2026-01-02 10:00:00');

  const inc = buildIncrementalBlock('decision-dilemma', true);
  assert.match(inc.text, /笔记主人对过去判断的反馈/);
  assert.match(inc.text, /说对了，但早就知道/);
  assert.match(inc.text, /这条我早就知道了/);
  assert.match(inc.text, /说得不对/);
  assert.ok(inc.meta.judged >= 2);
});
