/** 观察器引擎：配置加载 / 窗口解析 / 上下文组装 / 增量指令 / 引用校验 / 落库 */
import fs from 'node:fs';
import path from 'node:path';
import db, { now, uid, modelName } from './db.js';
import { OBSERVER_DIR, MAX_CHARS_PER_RUN, TOKEN_PER_CHAR } from './config.js';
import { chatStream, ModelError } from './deepseek.js';
import {
  citeNumbers, validateCitations, stripBadCitations, parseObservations,
  checkStructure, normAngle, sameAngle,
} from './text.js';

/* ---------------- 配置 ---------------- */

export function loadRegistry() {
  const p = path.join(OBSERVER_DIR, 'registry.json');
  if (!fs.existsSync(p)) return { observers: [] };
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

export function listObservers() {
  const reg = loadRegistry();
  return reg.observers.map((o) => {
    const file = path.join(OBSERVER_DIR, `${o.id}.json`);
    const has = fs.existsSync(file);
    return { ...o, ready: has && !!o.enabled };
  });
}

export function loadObserver(id) {
  const file = path.join(OBSERVER_DIR, `${id}.json`);
  if (!fs.existsSync(file)) throw new Error(`观察器 ${id} 还没有 prompt 配置`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/* ---------------- 时间窗口 ---------------- */

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function resolveWindow(spec) {
  const today = new Date();
  const t = ymd(today);
  if (!spec || spec === 'week') {
    const d = new Date(today);
    const wd = (d.getDay() + 6) % 7; // 周一=0
    d.setDate(d.getDate() - wd);
    return { start: ymd(d), end: t, label: '本周', spec: 'week' };
  }
  if (spec === 'month') {
    return { start: `${today.getFullYear()}-${pad(today.getMonth() + 1)}-01`, end: t, label: '本月', spec: 'month' };
  }
  if (spec === 'all') return { start: null, end: null, label: '全部时间', spec: 'all' };
  if (/^\d+d$/.test(spec)) {
    const days = Number(spec.slice(0, -1));
    const d = new Date(today);
    d.setDate(d.getDate() - days);
    return { start: ymd(d), end: t, label: `近 ${days} 天`, spec };
  }
  if (spec.startsWith('custom:')) {
    const [, a, b] = spec.split(':');
    return { start: a, end: b, label: `${a} ~ ${b}`, spec };
  }
  throw new Error(`无法识别的时间范围：${spec}`);
}

/* ---------------- 取笔记 ---------------- */

export function fetchNotes({ start, end, tags = [], untagged = false }) {
  const where = ['n.deleted_at IS NULL'];
  const args = [];
  if (start) { where.push('n.day >= ?'); args.push(start); }
  if (end) { where.push('n.day <= ?'); args.push(end); }

  if (untagged) {
    where.push('NOT EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id = n.id)');
  } else if (tags.length) {
    const ors = tags.map(() => '(t.tag_path = ? OR t.tag_path LIKE ?)');
    args.push(...tags.flatMap((t) => [t, `${t}/%`]));
    where.push(`EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id = n.id AND (${ors.join(' OR ')}))`);
  }

  const sql = `SELECT n.id, n.created_at, n.body_text, n.char_count
               FROM notes n WHERE ${where.join(' AND ')}
               ORDER BY n.created_at ASC`;
  return db.prepare(sql).all(...args);
}

export function buildContext(notes) {
  return notes.map((n, i) => {
    const body = (n.body_text || '').trim() || '（此条无正文，仅图片）';
    return `[${i + 1}] ${n.created_at.slice(0, 10)}\n${body}`;
  }).join('\n\n');
}

/* ---------------- 预估 ---------------- */

export function estimate({ observerId, windowSpec, tags = [], untagged = false }) {
  const obs = loadObserver(observerId);
  const win = resolveWindow(windowSpec || obs.defaultWindow || 'week');
  const focus = untagged ? [] : (tags.length ? tags : (obs.defaultFocusTags || []));
  const notes = fetchNotes({ start: win.start, end: win.end, tags: focus, untagged });
  const chars = notes.reduce((s, n) => s + n.char_count, 0);
  const ctx = buildContext(notes);
  const estTokens = Math.round(chars * TOKEN_PER_CHAR + ctx.length * 0.15);

  const totalNotes = db.prepare('SELECT COUNT(*) c FROM notes WHERE deleted_at IS NULL').get().c;
  const actualStart = notes[0]?.created_at.slice(0, 10) || null;
  const actualEnd = notes[notes.length - 1]?.created_at.slice(0, 10) || null;

  const warnings = [];
  if (actualEnd) {
    const gap = Math.floor((Date.now() - new Date(`${actualEnd}T00:00:00`).getTime()) / 864e5);
    if (win.spec === 'all' && gap > 14) {
      warnings.push(`标注「全部时间」，但最新一条笔记是 ${actualEnd}，距今 ${gap} 天。最近的 ${gap} 天没有进入分析。`);
    }
    if (focus.length && notes.length < totalNotes * 0.3) {
      const cut = new Date(Date.now() - 90 * 864e5);
      const cutS = ymd(cut);
      const recentAll = db.prepare('SELECT COUNT(*) c FROM notes WHERE deleted_at IS NULL AND day >= ?').get(cutS).c;
      const recentHit = notes.filter((n) => n.created_at.slice(0, 10) >= cutS).length;
      warnings.push(`标签聚焦只覆盖 ${notes.length}/${totalNotes} 条笔记（${Math.round(notes.length / totalNotes * 100)}%）。最近 90 天你写了 ${recentAll} 条，其中带目标标签的 ${recentHit} 条。`);
    }
  }

  const sameRuns = db.prepare(
    `SELECT COUNT(*) c FROM reports WHERE observer_id=? AND window_spec=? AND IFNULL(focus_tags,'')=? AND status LIKE 'done%'`
  ).get(observerId, win.spec, focus.join(','))?.c || 0;

  return {
    observer: { id: obs.id, name: obs.name, category: obs.category, oneLiner: obs.oneLiner, minNotes: obs.minNotes },
    window: win,
    focusTags: focus,
    untagged,
    noteCount: notes.length,
    chars,
    estTokens,
    actualStart,
    actualEnd,
    minNotes: obs.minNotes,
    belowMin: notes.length < obs.minNotes,
    overLimit: chars > (obs.maxChars || MAX_CHARS_PER_RUN),
    sameRuns,
    warnings,
  };
}

/* ---------------- 增量观察 ---------------- */

function loadHistory(observerId) {
  return db.prepare(`
    SELECT o.id,o.title,o.angle_key,o.conclusion,o.verdict,o.verdict_note,o.created_at,r.window_label
    FROM observations o LEFT JOIN reports r ON r.id=o.report_id
    WHERE o.observer_id=? ORDER BY o.created_at ASC, o.seq ASC
  `).all(observerId);
}

function groupAngles(history) {
  const groups = new Map();
  const order = [];
  for (const h of history) {
    const k = normAngle(h.angle_key) || `__unnamed__${normAngle(h.title)}`;
    if (!groups.has(k)) {
      groups.set(k, { label: h.angle_key || h.title, count: 0, examples: [], latest: h, unnamed: !h.angle_key });
      order.push(k);
    }
    const g = groups.get(k);
    g.count++;
    if (!g.examples.includes(h.title)) g.examples.push(h.title);
    g.latest = h;
  }
  return order.map((k) => groups.get(k));
}

export function buildIncrementalBlock(observerId, enabled = true) {
  if (!enabled) return { text: '', meta: { round: 0, angles: 0, seen: 0 } };

  const history = loadHistory(observerId);
  const runs = db.prepare("SELECT COUNT(*) c FROM reports WHERE observer_id=? AND status LIKE 'done%'").get(observerId).c;
  if (!history.length) return { text: '', meta: { round: runs + 1, angles: 0, seen: 0 } };

  const clusters = groupAngles(history);
  const verbose = clusters.length <= 12;
  const recent = new Set(clusters.slice(-8));
  const lines = clusters.map((c) => {
    const h = c.latest;
    const desc = (h.conclusion || '').trim() || `（该组无结论句，原标题：${h.title}）`;
    const mark = { useful: '（已被确认）', known: '（用户早已知）', wrong: '（用户判定不成立）' }[h.verdict || ''] || '';
    const tail = c.count > 1 ? `　[同角度出现 ${c.count} 次]` : '';
    return verbose || recent.has(c)
      ? `- 角度名「${c.label}」${mark}：${desc.slice(0, 64)}${tail}`
      : `- 角度名「${c.label}」${mark}${tail}`;
  });

  const wrong = history.filter((h) => h.verdict === 'wrong');
  const known = history.filter((h) => h.verdict === 'known');

  const parts = [
    `【增量观察 · 第 ${runs + 1} 次运行】`,
    `这个观察器此前已跑过 ${runs} 次，累计看到 ${clusters.length} 个角度：`,
    ...lines,
  ];
  const unnamed = clusters.filter((c) => c.unnamed).length;
  if (unnamed) {
    parts.push(`（其中 ${unnamed} 个来自更早的报告，当时没有角度名，请按结论文本理解其含义；若本次与它们同角度，自行沿用同一角度名即可。）`);
  }
  if (wrong.length) {
    parts.push('\n【以下结论被用户判定为不成立，禁止再次输出同类判断】');
    wrong.forEach((h) => parts.push(`- 「${h.title}」${(h.conclusion || '').slice(0, 60)}` + (h.verdict_note ? `（用户原话：${h.verdict_note}）` : '')));
  }
  if (known.length) {
    parts.push('\n【以下结论用户说"早就知道"，属于没有信息量的话，本次要更深一层】');
    known.forEach((h) => parts.push(`- 「${h.title}」${(h.conclusion || '').slice(0, 60)}`));
  }
  parts.push(`
【本次要求】
1. 每组必须写一行「**角度**：角度名」（10 字以内）。
   如果这一组与上面某个角度是同一个角度，**必须原样照抄那个角度名**，不要换个说法。
   如果确实是新角度，自己起一个能概括"什么情境→什么反应"的名字。
2. 优先给出上面没有覆盖的角度。判断标准是"触发情境是否不同"，不是"换个说法"。
3. 如果本批笔记里确实只剩重复角度，允许复用其中一个，但必须在该组结论后单独加一行：
   **与上次的差别**：说明这次的证据、时间跨度或适用条件与上一次有什么不同。没有差别就不要写这一组。
4. 禁止为了避开旧角度而硬凑新角度。凑出来的角度是本次最严重的错误，比重复更糟。
5. 组数由证据决定，1-4 组都可以。`);

  return {
    text: parts.join('\n'),
    meta: { round: runs + 1, angles: clusters.length, seen: history.length },
  };
}

/* ---------------- 执行 ---------------- */

function buildMarkdown({ obs, win, focus, notes, actual, fmtIssues, warnings, citeStat, blockCount, newCnt, dupCnt, exhausted, sameRuns, incMeta, raw }) {
  const L = [];
  L.push(`# ${obs.name}`, '');
  L.push(`- 范围：${win.label}`);
  if (focus.length) L.push(`- 聚焦标签：${focus.map((t) => '`#' + t + '`').join('、')}`);
  if (actual[0]) L.push(`- 实际覆盖：${actual[0]} ~ ${actual[1]}`);
  L.push(`- 笔记数：${notes.length} 条`);
  L.push(`- 生成时间：${now().slice(0, 16)}`);
  L.push(incMeta.round
    ? `- 这是第 ${incMeta.round} 次观察` + (incMeta.seen ? `，此前累计 ${incMeta.angles} 个角度（${incMeta.seen} 条观察）` : '（首次）')
    : '- 独立分析模式：不带历史角度');
  L.push(`- 观察组数：${blockCount} 组` + (incMeta.seen ? `（新角度 ${newCnt} 组 / 与历史重复 ${dupCnt} 组）` : ''));
  L.push(`- 引用：${citeStat.total} 处编号 / ${citeStat.okNos.length} 个有效编号` + (citeStat.badNos.length ? `，已丢弃非法编号 ${citeStat.badNos.join(',')}` : ''));
  L.push(`- 原文核对：${citeStat.quotesOk}/${citeStat.quotesTotal} 条引用片段可在原文中找到`);
  L.push('');

  if (fmtIssues.length) {
    L.push('> **⚠ 结构问题**');
    fmtIssues.forEach((i) => L.push(`> - ${i}`));
    L.push('>', '> 结构不完整的报告不可用于判断，建议重新生成。', '');
  }
  if (warnings.length) {
    L.push('> **⚠ 覆盖期警示**');
    warnings.forEach((w) => L.push(`> ${w}`));
    L.push('');
  }
  if (exhausted) {
    L.push('> **⚠ 这个范围已经读完了**');
    L.push(`> 同一范围（${win.label}${focus.length ? ' / ' + focus.join(',') : ''}）此前已跑过 ${sameRuns} 次，本次 ${blockCount} 组全部是已有角度。`);
    L.push(`> 不是模型偷懒：这 ${notes.length} 条笔记能支撑的角度就这些，继续重跑同一范围不会得到新东西。`);
    L.push('> 要有新内容，换三样之一：**范围**、**观察器**、**给最近三个月的笔记补标签**。');
    L.push('');
  }
  L.push('---', '', raw.trim(), '');
  return L.join('\n');
}

/**
 * 跑一次观察。onEvent 收到 {type}: meta / delta / done / error
 * 返回 reportId
 */
export async function runObserver({ observerId, windowSpec, tags = [], untagged = false, incremental = true, onEvent = () => {} }) {
  const obs = loadObserver(observerId);
  const win = resolveWindow(windowSpec || obs.defaultWindow || 'week');
  const focus = untagged ? [] : (tags.length ? tags : (obs.defaultFocusTags || []));
  const notes = fetchNotes({ start: win.start, end: win.end, tags: focus, untagged });

  if (notes.length < obs.minNotes) {
    const e = new ModelError(`这个范围只有 ${notes.length} 条笔记，低于「${obs.name}」需要的 ${obs.minNotes} 条，看不出模式。换大一点的范围试试。`, 'too_few');
    onEvent({ type: 'error', code: 'too_few', message: e.message });
    return null;
  }

  const context = buildContext(notes);
  const chars = notes.reduce((s, n) => s + n.char_count, 0);
  const limit = obs.maxChars || MAX_CHARS_PER_RUN;

  // 超过单次上下文上限：宁可拦住，也不要发一个必然被截断的请求（分批归纳属第二批能力）
  if (chars > limit) {
    const msg = `这个范围有 ${chars.toLocaleString()} 字，超过单次分析上限 ${limit.toLocaleString()} 字。`
      + `缩小时间范围（例如选「近 90 天」），或去掉标签聚焦以外的范围，再跑一次。`;
    onEvent({ type: 'error', code: 'too_big', message: msg });
    return null;
  }

  const actual = [notes[0].created_at.slice(0, 10), notes[notes.length - 1].created_at.slice(0, 10)];

  const estTokens = Math.round(chars * TOKEN_PER_CHAR + context.length * 0.15);
  const inc = buildIncrementalBlock(observerId, incremental);

  // 覆盖期与重复运行警示（与 estimate 同口径，这里再算一次用于落库）
  const est = estimate({ observerId, windowSpec: win.spec, tags: focus, untagged });
  const warnings = est.warnings;
  const sameRuns = est.sameRuns;

  const system = inc.text ? `${obs.systemPrompt.replace(/\s+$/, '')}\n\n${inc.text}` : obs.systemPrompt;
  const user = `以下是「${win.label}」范围内的 ${notes.length} 条笔记，按时间升序编号。\n请按格式要求输出。\n\n${context}`;
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];

  const reportId = uid();
  db.prepare(`INSERT INTO reports
    (id,observer_id,title,window_label,window_spec,window_start,window_end,focus_tags,
     actual_start,actual_end,note_count,char_count,model,status,citations_ok,citations_bad,
     quotes_ok,quotes_bad,issues,warnings,round,new_angles,dup_angles,meta,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'running',0,0,0,0,'[]','[]',?,0,0,?,?)`)
    .run(reportId, obs.id, obs.name, win.label, win.spec, win.start || '', win.end || '',
      focus.join(','), actual[0], actual[1], notes.length, chars, modelName(),
      inc.meta.round, JSON.stringify({ estTokens, untagged, sameRuns }), now());

  // 编号映射先落库：流式中途失败也能溯源已生成部分
  const insRN = db.prepare('INSERT OR REPLACE INTO report_notes(report_id,no,note_id) VALUES(?,?,?)');
  notes.forEach((n, i) => insRN.run(reportId, i + 1, n.id));

  onEvent({
    type: 'meta',
    reportId,
    observer: { id: obs.id, name: obs.name, category: obs.category },
    window: win,
    focusTags: focus,
    noteCount: notes.length,
    chars,
    estTokens,
    actual,
    warnings,
    incremental: inc.meta,
    sameRuns,
  });

  let raw = '';
  let status = 'done';
  let errMessage = null;
  let usage = null;

  try {
    const r = await chatStream({
      messages,
      model: modelName(),
      temperature: obs.temperature ?? 0.3,
      onDelta: (d) => { raw += d; onEvent({ type: 'delta', text: d }); },
    });
    raw = r.text || raw;
    usage = r.usage;
  } catch (e) {
    status = raw ? 'partial' : 'failed';
    errMessage = e.message || String(e);
  }

  // 校验与结构检查
  const bodies = notes.map((n) => n.body_text || '');
  const maxNo = notes.length;
  let citeStat = { total: 0, okNos: [], badNos: [], quotesTotal: 0, quotesOk: 0, quotesBad: 0, badQuotes: [] };
  let cleaned = raw;
  let blocks = [];
  let fmtIssues = [];

  if (raw) {
    citeStat = validateCitations(raw, bodies);
    if (citeStat.badNos.length) cleaned = stripBadCitations(raw, maxNo);
    blocks = parseObservations(cleaned);
    fmtIssues = checkStructure(cleaned, blocks);
  }

  const prevHistory = loadHistory(observerId).filter((h) => h.created_at <= now());
  const prevLabels = prevHistory.map((h) => h.angle_key || h.title);
  const newCnt = blocks.filter((b) => !prevLabels.some((p) => sameAngle(p, b.angle || b.title))).length;
  const dupCnt = blocks.length - newCnt;
  const exhausted = sameRuns >= 2 && blocks.length > 0 && newCnt === 0;

  if (status === 'done' && fmtIssues.length && !blocks.length) status = 'bad_format';

  const markdown = buildMarkdown({
    obs, win, focus, notes, actual, fmtIssues, warnings, citeStat,
    blockCount: blocks.length, newCnt, dupCnt, exhausted, sameRuns,
    incMeta: inc.meta, raw: cleaned,
  });

  db.prepare(`UPDATE reports SET
      status=?, error=?, markdown=?, raw_output=?, citations_ok=?, citations_bad=?,
      quotes_ok=?, quotes_bad=?, issues=?, warnings=?, new_angles=?, dup_angles=?,
      meta=?, char_count=?, note_count=?, actual_start=?, actual_end=?
    WHERE id=?`).run(
    status, errMessage, markdown, cleaned, citeStat.okNos.length, citeStat.badNos.length,
    citeStat.quotesOk, citeStat.quotesBad, JSON.stringify(fmtIssues), JSON.stringify(warnings),
    newCnt, dupCnt,
    JSON.stringify({ estTokens, untagged, sameRuns, usage, badQuotes: citeStat.badQuotes }),
    chars, notes.length, actual[0], actual[1], reportId,
  );

  // 结构化观察条目
  const insObs = db.prepare(`INSERT INTO observations
    (id,report_id,observer_id,seq,title,angle_key,conclusion,evidence,counter,counter_note,selfcheck,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  db.exec('BEGIN');
  try {
    for (const b of blocks) {
      insObs.run(uid(), reportId, obs.id, b.seq, b.title, (b.angle || '').trim(), b.conclusion,
        JSON.stringify(b.evidence), JSON.stringify(b.counter), b.counterNote, b.selfcheck, now());
    }
    db.prepare('INSERT INTO prompts_used(id,report_id,observer_id,incremental,system,user,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(uid(), reportId, obs.id, inc.text, system, user, now());
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); }

  onEvent({
    type: status === 'failed' ? 'error' : 'done',
    reportId,
    status,
    message: errMessage,
    citations: citeStat,
    issues: fmtIssues,
    blocks: blocks.length,
    newAngles: newCnt,
    dupAngles: dupCnt,
    exhausted,
    usage,
  });

  return reportId;
}

/* ---------------- 翻译 ---------------- */

const TRANSLATE_PROMPTS = {
  idiomatic: `你是一位英文母语编辑。把用户给你的中文笔记改写成地道的英文。
要求：
1. 按英文表达习惯重写，不保留中文语序，不逐字直译。
2. 保留原意、语气与具体细节（人名、数字、事件不要模糊化）。
3. 这是私人笔记，不是文章，不要加标题、不要加解释、不要加任何前言后语。
4. 只输出英文译文本身。`,
  literal: `你是一位中英对照译者。把用户给你的中文笔记译成英文，用于语言学习。
要求：
1. 尽量贴近中文原句的语序与句式，宁可略显生硬，也要让读者能对照出中文结构。
2. 保留原意与具体细节。
3. 不要加标题、不要加解释、不要加注音或括号说明。
4. 只输出英文译文本身。`,
};

export async function translateNote(text, style) {
  const sys = TRANSLATE_PROMPTS[style];
  if (!sys) throw new Error(`未知的译文风格：${style}`);
  const { chat } = await import('./deepseek.js');
  const r = await chat({
    messages: [
      { role: 'system', content: sys },
      { role: 'user', content: text },
    ],
    temperature: 0.3,
    maxTokens: 1600,
  });
  return r.text.trim();
}
