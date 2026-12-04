/**
 * 笔记信号索引：把每篇笔记里的「可观测标记」抽成结构化字段。
 *
 * 为什么要有这一层：现在的观察器每次把原文整个丢给模型，模型只能看到写了什么，
 * 看不到「哪个领域没写」「绝对化词密度」「承诺了却没闭环」。把这些变成可查询的
 * 事实，综合诊断才有地基，也才能复用（索引一次，多次分析）。
 *
 * 只做规则抽取，不判断对错：信号是「出现了什么词」，结论由诊断层给。
 */

import db from './db.js';

/** 领域：一篇笔记命中一个词就算涉及该领域（只用于覆盖度，不判断深浅） */
const DOMAINS = [
  ['工作', ['工作', '项目', '会议', '客户', '老板', '同事', '需求', '上线', '汇报', '方案', '产品', '代码', '加班', '公司', '招聘', '面试']],
  ['关系', ['父母', '妈妈', '爸', '孩子', '老婆', '老公', '伴侣', '朋友', '家人', '婆婆', '亲戚', '吵架', '关系', '沟通']],
  ['身体', ['睡', '失眠', '累', '疲惫', '头疼', '胃', '运动', '跑步', '生病', '医院', '体检', '身体', '肩', '腰']],
  ['金钱', ['钱', '工资', '收入', '花销', '消费', '攒', '投资', '理财', '房贷', '房租', '预算']],
  ['学习', ['书', '读', '课程', '学习', '论文', '考试', '练习', '笔记']],
  ['自我', ['情绪', '焦虑', '反思', '内心', '习惯', '性格', '状态']],
  ['娱乐', ['电影', '剧', '游戏', '旅行', '音乐', '综艺', '追剧']],
];

const EMOTIONS = {
  pos: ['开心', '高兴', '兴奋', '满足', '踏实', '平静', '感激', '喜欢', '享受', '轻松', '期待', '温暖', '感动'],
  neg: ['焦虑', '烦', '累', '沮丧', '生气', '难受', '委屈', '害怕', '愧疚', '失望', '孤独', '无力', '崩溃', '压抑', '紧张', '后悔'],
};

const MARKERS = {
  /* 绝对化 / 应该式：CBT 认知歪曲里最容易用词面抓到的两类 */
  absolutism: ['总是', '从来', '永远', '必须', '应该', '一定', '所有人', '绝不', '完全', '每次', '从不', '根本没有', '只能'],
  /* 回避：先退开再说的语言 */
  avoidance: ['算了', '不想', '躲', '逃避', '不敢', '再说吧', '以后再说', '放弃', '躺平', '拖着', '装作没', '避开'],
  /* 承诺：打算要做的事，用来对照后来有没有闭环 */
  commitment: ['打算', '准备', '计划', '下周', '明天', '要开始', '一定要', '决定'],
  /* 身体：情绪落到身体上的说法 */
  body: ['睡不着', '头疼', '胃疼', '心跳', '喘不过', '肩膀', '腰疼', '失眠', '疲惫'],
  /* 决策：纠结与权衡 */
  decision: ['纠结', '要不要', '选哪', '但是', '不知道该怎么办', '犹豫', '取舍'],
};

const DOMAIN_NAMES = DOMAINS.map(([name]) => name);
const MARKER_KEYS = Object.keys(MARKERS);

const hit = (text, list) => list.filter((w) => text.includes(w));

/** 抽一篇笔记的信号；纯函数，方便单独跑 */
export function extractSignals(raw) {
  const text = String(raw || '');
  const out = { domains: [], emotions: { pos: [], neg: [] }, absolutism: [], avoidance: [], commitment: [], body: [], decision: [] };
  if (!text.trim()) return out;
  for (const [name, words] of DOMAINS) {
    if (words.some((w) => text.includes(w))) out.domains.push(name);
  }
  out.emotions.pos = hit(text, EMOTIONS.pos);
  out.emotions.neg = hit(text, EMOTIONS.neg);
  for (const key of MARKER_KEYS) out[key] = hit(text, MARKERS[key]);
  return out;
}

/** 写一篇的索引（笔记保存时调用） */
export function indexNote(noteId, bodyText) {
  if (!noteId) return;
  const payload = JSON.stringify(extractSignals(bodyText));
  db.prepare(`INSERT INTO note_signals (note_id, payload, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(note_id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at`)
    .run(noteId, payload, new Date().toISOString());
}

/** 全量重建：老库升级、解析规则改了以后跑 */
export function reindexAll() {
  const rows = db.prepare('SELECT id, body_text FROM notes WHERE deleted_at IS NULL').all();
  const stmt = db.prepare(`INSERT INTO note_signals (note_id, payload, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(note_id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at`);
  const now = new Date().toISOString();
  // node:sqlite 没有 better-sqlite3 的 db.transaction()，手写事务
  db.exec('BEGIN');
  try {
    for (const r of rows) stmt.run(r.id, JSON.stringify(extractSignals(r.body_text)), now);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* 已经回滚 */ }
    throw e;
  }
  return rows.length;
}

/** 启动时补索引：笔记比索引多就跑一遍（不会删已删笔记的索引，量很小） */
export function ensureIndexed() {
  const notes = db.prepare('SELECT COUNT(*) c FROM notes WHERE deleted_at IS NULL').get().c;
  const indexed = db.prepare('SELECT COUNT(*) c FROM note_signals').get().c;
  if (indexed >= notes) return null;
  return reindexAll();
}

const top = (map, n = 6) => [...map.entries()]
  .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  .slice(0, n)
  .map(([term, notes]) => ({ term, notes }));

/** 一批笔记的信号摘要，直接进诊断 prompt */
export function summarize(notes) {
  const domains = new Map();
  const pos = new Map();
  const neg = new Map();
  const markers = Object.fromEntries(MARKER_KEYS.map((k) => [k, new Map()]));
  let notesWithNegative = 0;
  let notesWithAbsolutism = 0;
  let notesWithCommitment = 0;

  for (const note of notes) {
    const s = extractSignals(note.body_text);
    for (const d of s.domains) domains.set(d, (domains.get(d) || 0) + 1);
    for (const w of s.emotions.pos) pos.set(w, (pos.get(w) || 0) + 1);
    for (const w of s.emotions.neg) neg.set(w, (neg.get(w) || 0) + 1);
    for (const key of MARKER_KEYS) {
      for (const w of s[key]) markers[key].set(w, (markers[key].get(w) || 0) + 1);
    }
    if (s.emotions.neg.length) notesWithNegative += 1;
    if (s.absolutism.length) notesWithAbsolutism += 1;
    if (s.commitment.length) notesWithCommitment += 1;
  }

  const total = notes.length || 1;
  const domainRows = [...domains.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, notes: count, share: Math.round((count / total) * 100) }));

  return {
    notes: notes.length,
    domains: domainRows,
    missingDomains: DOMAIN_NAMES.filter((name) => !domains.has(name)),
    emotions: {
      positive: [...pos.values()].reduce((a, b) => a + b, 0),
      negative: [...neg.values()].reduce((a, b) => a + b, 0),
      notesWithNegative,
      topPositive: top(pos, 5),
      topNegative: top(neg, 5),
    },
    markers: Object.fromEntries(MARKER_KEYS.map((k) => [k, top(markers[k], 6)])),
    notesWithAbsolutism,
    notesWithCommitment,
  };
}

export { DOMAIN_NAMES, MARKER_KEYS };
