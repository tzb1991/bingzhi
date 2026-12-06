/**
 * 综合诊断：把信号索引 + 已有结论 + 原文，压成 1–3 张可证伪的假设卡。
 *
 * 和观察器的区别：
 * - 观察器：一个视角、一次跑、输出观察组；
 * - 诊断：跨领域取信号、读历史结论、输出「假设 / 反例 / 代价 / 置信度 / 证伪条件 / 实验」。
 *
 * 这里不做自由文本：模型必须返回 JSON，执行器校验证据编号与原文片段，
 * 不合格的卡直接丢弃——宁可少给，不给编造的。
 */

import { randomUUID } from 'node:crypto';
import db from './db.js';
import { scopeOf, fetchNotes, buildContext, resolveWindow } from './observers.js';
import { summarize } from './signals.js';
import { chat } from './deepseek.js';
import { log } from './log.js';
import { createFromDiagnosis, openHypotheses, rejectedClaims } from './hypotheses.js';

const MIN_NOTES = 8;
const MAX_CONTEXT_CHARS = 45000;
const MAX_CARDS = 3;

const SYSTEM = `你是一个做「行为与认知诊断」的分析师，不是聊天助手，也不是鼓励师。

你只根据给定的笔记和信号做推断。目标是让作者看见自己没看见的东西，而不是让他舒服：
宁可给出一个可以被推翻的判断，也不要给正确但没用的废话。

硬规则（违反任何一条，这张卡会被系统丢弃）：
1. 只写「在什么情境下、反复出现什么反应」。禁止人格标签（不许说“你是 XX 型 / XX 人格 / 回避型”），禁止形容词表扬。
2. 每张卡必须写代价：这个模式让他付出了什么（时间 / 关系 / 机会 / 情绪）。写不出代价就不要写这张卡。
3. 每张卡必须有反例：找出与该判断相反的笔记。找不到就写“未找到反例”，并说明为什么还成立。
4. 每张卡必须有证伪条件：“如果这条不成立，你应该看到……”必须是可观察的事实。
5. 置信度只能按证据给：低 / 中 / 高。证据少于 3 条、或只覆盖 1 个领域时，最高只能给“中”。
6. 证据必须写编号 [N] 并带原文片段（照抄 8–40 字）；编号或片段对不上会被系统丢弃。
7. 盲区：指出「样本里明显没写、但会让判断不完整」的东西，并注明“没写不等于没有”。
8. 层级四选一：行为 / 调节 / 认知 / 需求。先从行为层找模式；证据够再往认知、需求走，不要一上来讲内心。
9. 实验必须小：本周就能做，if-then 写法，带观察指标和复检天数（7–30 天）。
10. 只输出 JSON，不要解释、不要 markdown 代码块。

输出格式：
{
  "cards": [
    {
      "title": "≤12 字",
      "layer": "行为|调节|认知|需求",
      "statement": "情境 → 反应（≤60 字）",
      "evidence": [{"no": 1, "quote": "原文片段"}],
      "counter": "反例，或未找到反例的理由",
      "cost": "这个模式让你付出了什么",
      "confidence": "低|中|高",
      "falsify": "如果这条不成立，你应该看到……",
      "experiment": {"plan": "如果……就……", "metric": "怎么算做到了", "checkAfterDays": 14},
      "blindspot": "这条判断没覆盖到的可能"
    }
  ],
  "blindspots": ["整份样本里你看不见的一类证据（1–2 条）"],
  "question": "只有作者本人能回答的一个具体问题"
}`;

const str = (v) => String(v == null ? '' : v).trim();
const norm = (s) => String(s || '')
  .replace(/\s+/g, '')
  .replace(/[，。、；：！？…—\-·,.;:!?"'“”‘’()（）\[\]【】<>《》/\\|*#`~]/g, '');

function parseJson(text) {
  const raw = String(text || '').replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('模型返回的不是 JSON');
  return JSON.parse(raw.slice(a, b + 1));
}

/** 校验一张卡：证据必须能对上原文，缺关键字段就整张丢掉 */
function validateCards(raw, notes) {
  const cards = [];
  const issues = [];
  const list = Array.isArray(raw.cards) ? raw.cards.slice(0, MAX_CARDS) : [];

  for (const c of list) {
    const title = str(c.title).slice(0, 24);
    const statement = str(c.statement).slice(0, 120);
    const label = title || statement || '未命名';
    if (!statement) { issues.push(`「${label}」缺结论句，已丢弃`); continue; }

    const evidence = [];
    for (const e of Array.isArray(c.evidence) ? c.evidence : []) {
      const no = Number(e && e.no);
      const quote = str(e && e.quote).slice(0, 80);
      const note = notes[no - 1];
      if (!note || quote.length < 4) continue;
      if (!norm(note.body_text).includes(norm(quote))) continue;
      evidence.push({ no, quote, noteId: note.id, date: note.created_at.slice(0, 10) });
    }
    if (evidence.length < 2) { issues.push(`「${label}」有效证据不足，已丢弃`); continue; }

    const counter = str(c.counter);
    const cost = str(c.cost);
    const falsify = str(c.falsify);
    if (!counter || !cost || !falsify) {
      issues.push(`「${label}」缺代价/反例/证伪条件，已丢弃`);
      continue;
    }

    const exp = c.experiment && typeof c.experiment === 'object' ? c.experiment : {};
    const plan = str(exp.plan);
    if (!plan) { issues.push(`「${label}」没有实验，已丢弃`); continue; }
    const days = Math.min(30, Math.max(7, Number(exp.checkAfterDays) || 14));

    cards.push({
      title: label,
      layer: ['行为', '调节', '认知', '需求'].includes(str(c.layer)) ? str(c.layer) : '行为',
      statement,
      evidence,
      counter,
      cost,
      confidence: ['低', '中', '高'].includes(str(c.confidence)) ? str(c.confidence) : '低',
      falsify,
      experiment: { plan, metric: str(exp.metric), checkAfterDays: days },
      blindspot: str(c.blindspot),
    });
  }

  return {
    payload: {
      cards,
      blindspots: (Array.isArray(raw.blindspots) ? raw.blindspots : []).map(str).filter(Boolean).slice(0, 2),
      question: str(raw.question).slice(0, 200),
      issues,
    },
    dropped: list.length - cards.length,
  };
}

/** 最近的观察结论：让诊断站在已有分析上，而不是复述 */
function recentConclusions(limit = 10) {
  return db.prepare(`
    SELECT o.title, o.conclusion, o.angle_key
    FROM observations o JOIN reports r ON r.id = o.report_id
    WHERE r.status LIKE 'done%' AND o.conclusion IS NOT NULL AND o.conclusion <> ''
    ORDER BY o.created_at DESC LIMIT ?
  `).all(limit);
}

export async function runDiagnosis({ windowSpec = 'all', tags = [], untagged = false, onEvent = () => {} } = {}) {
  const scope = scopeOf({ windowSpec, tags, untagged });
  if (scope.noteCount < MIN_NOTES) {
    const e = new Error(`样本太少：${scope.noteCount} 条，至少 ${MIN_NOTES} 条才做诊断`);
    e.kind = 'too_few';
    throw e;
  }

  onEvent({ type: 'stage', stage: 'signals', message: '正在读信号…' });
  const win = resolveWindow(windowSpec || 'all');
  let notes = fetchNotes({ start: win.start, end: win.end, tags, untagged });

  // 超长时保留最近的笔记：近因比远期更能说明「现在卡在哪」
  let chars = notes.reduce((s, n) => s + (n.char_count || 0), 0);
  let truncated = 0;
  if (chars > MAX_CONTEXT_CHARS) {
    const kept = [];
    let acc = 0;
    for (let i = notes.length - 1; i >= 0; i -= 1) {
      const c = notes[i].char_count || 0;
      if (kept.length && acc + c > MAX_CONTEXT_CHARS) break;
      kept.unshift(notes[i]);
      acc += c;
    }
    truncated = notes.length - kept.length;
    notes = kept;
    chars = acc;
  }

  const signals = summarize(notes);
  const conclusions = recentConclusions();
  const history = conclusions.length
    ? conclusions.map((c, i) => `${i + 1}. [${c.angle_key || '角度'}] ${c.conclusion}`).join('\n')
    : '（还没有历史结论）';

  onEvent({
    type: 'stage',
    stage: 'thinking',
    message: `读 ${notes.length} 条笔记，正在找模式和盲区…`,
  });

  const openHyp = openHypotheses(6);
  const rejected = rejectedClaims(8);
  const hypText = openHyp.length
    ? openHyp.map((h, i) => `${i + 1}. [${h.layer}] ${h.statement}（${h.checkDue} 复检）`).join('\n')
    : '（还没有待检验的假设）';

  const user = [
    `【范围】${win.label}，${notes.length} 条笔记${truncated ? `（样本过长，只取最近 ${notes.length} 条，另有 ${truncated} 条未送入）` : ''}`,
    `【信号摘要】\n${JSON.stringify(signals)}`,
    `【还在检验的假设（不要重复；有新证据能推翻它就直接说）】\n${hypText}`,
    `【用户明确说过「不像我」的判断（禁止再输出同角度）】\n${rejected.length ? rejected.map((x, i) => `${i + 1}. ${x}`).join('\n') : '（暂无）'}`,
    `【已有结论（不要复述；要在此基础上更深一层，或指出它站不住的地方）】\n${history}`,
    `【笔记】\n${buildContext(notes)}`,
  ].join('\n\n');

  /* 用 deepseek-chat 而不是全局设置的 reasoner：这是结构化抽取，不需要长思维链，
     reasoner 的 reasoning_content 还会把输出预算挤掉（实测 content 为空） */
  const { text, usage } = await chat({
    messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }],
    model: 'deepseek-chat',
    temperature: 0.4,
    maxTokens: 4000,
    responseFormat: { type: 'json_object' },
  });
  if (!String(text || '').trim()) {
    log.error(`诊断返回空内容 usage=${JSON.stringify(usage || null)}`);
    throw new Error('模型返回了空内容，请再试一次');
  }

  let parsed;
  try { parsed = parseJson(text); } catch (e) {
    log.error(`诊断输出无法解析（前 600 字）：${String(text).slice(0, 600)}`);
    throw new Error(`模型输出无法解析：${e.message}`);
  }
  const { payload, dropped } = validateCards(parsed, notes);
  if (!payload.cards.length) {
    throw new Error(`这次没有合格的假设卡（${payload.issues.join('；') || '模型未给出结构'}）`);
  }
  payload.meta = { dropped, truncated, model: null, usage };

  const id = randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(`INSERT INTO diagnoses
    (id, status, error, window_label, window_spec, tags, note_count, char_count, model, payload, signals, created_at)
    VALUES (?, 'done', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, win.label, win.spec || windowSpec, tags.join(','), notes.length, chars, usage && usage.model ? usage.model : null, JSON.stringify(payload), JSON.stringify(signals), createdAt);

  const created = createFromDiagnosis(id, payload.cards);

  return {
    id,
    createdAt,
    windowLabel: win.label,
    noteCount: notes.length,
    charCount: chars,
    cards: payload.cards,
    blindspots: payload.blindspots,
    question: payload.question,
    issues: payload.issues,
    dropped,
    truncated,
    hypotheses: created.length,
  };
}

const rowOut = (row) => (row ? {
  id: row.id,
  createdAt: row.created_at,
  windowLabel: row.window_label,
  noteCount: row.note_count,
  charCount: row.char_count,
  ...(row.payload ? JSON.parse(row.payload) : { cards: [] }),
} : null);

export function latestDiagnosis() {
  return rowOut(db.prepare("SELECT * FROM diagnoses WHERE status='done' ORDER BY created_at DESC LIMIT 1").get());
}

export function listDiagnoses(limit = 10) {
  return db.prepare("SELECT * FROM diagnoses WHERE status='done' ORDER BY created_at DESC LIMIT ?")
    .all(limit).map(rowOut);
}
