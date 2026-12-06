/** 观察器引擎：配置加载 / 窗口解析 / 上下文组装 / 增量指令 / 正文清洗 / 落库 */
import fs from 'node:fs';
import path from 'node:path';
import db, { now, uid, modelName } from './db.js';
import { OBSERVER_DIR, MAX_CHARS_PER_RUN, TOKEN_PER_CHAR } from './config.js';
import { chatStream, ModelError } from './deepseek.js';
import { PERSON_RULE } from './text.js';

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

export function buildContext(notes, offset = 0) {
  return notes.map((n, i) => {
    const body = (n.body_text || '').trim() || '（此条无正文，仅图片）';
    return `[${offset + i + 1}] ${n.created_at.slice(0, 10)}\n${body}`;
  }).join('\n\n');
}

/** 把一批笔记按字数切成若干段，每段不超过单批上限的九成；编号始终是全局的 */
export function planBatches(notes, limit, ratio = 0.9) {
  const budget = Math.max(1, Math.floor(limit * ratio));
  const out = [];
  let from = 0;
  let acc = 0;
  notes.forEach((n, i) => {
    const c = n.char_count || (n.body_text || '').length;
    if (i > from && acc + c > budget) {
      out.push({ from, to: i });
      from = i;
      acc = 0;
    }
    acc += c;
  });
  if (from < notes.length) out.push({ from, to: notes.length });
  return out.length ? out : [{ from: 0, to: notes.length }];
}

/** 范围本身有多大（不绑观察器）：观察台标题那行「N 条笔记 / N 标签 / N 天」，
 *  以及点卡片前判断够不够这个观察器的最小条数 */
export function scopeOf({ windowSpec, tags = [], untagged = false } = {}) {
  const win = resolveWindow(windowSpec || 'all');
  const where = ['n.deleted_at IS NULL'];
  const args = [];
  if (win.start) { where.push('n.day >= ?'); args.push(win.start); }
  if (win.end) { where.push('n.day <= ?'); args.push(win.end); }

  if (untagged) {
    where.push('NOT EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id = n.id)');
  } else if (tags.length) {
    const ors = tags.map(() => '(t.tag_path = ? OR t.tag_path LIKE ?)');
    args.push(...tags.flatMap((t) => [t, `${t}/%`]));
    where.push(`EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id = n.id AND (${ors.join(' OR ')}))`);
  }

  const w = where.join(' AND ');
  const r = db.prepare(`SELECT COUNT(*) c, IFNULL(SUM(n.char_count),0) ch, MIN(n.day) s, MAX(n.day) e FROM notes n WHERE ${w}`).get(...args);
  const tagCount = untagged ? 0 : db.prepare(
    `SELECT COUNT(DISTINCT nt.tag_path) c FROM note_tags nt JOIN notes n ON n.id = nt.note_id WHERE ${w}`
  ).get(...args).c;

  const days = r.s && r.e
    ? Math.round((new Date(`${r.e}T00:00:00`) - new Date(`${r.s}T00:00:00`)) / 864e5) + 1
    : 0;
  return {
    window: win,
    noteCount: r.c,
    tagCount,
    days,
    chars: r.ch,
    overLimit: r.ch > MAX_CHARS_PER_RUN,
    actualStart: r.s,
    actualEnd: r.e,
  };
}

/* ---------------- 预估 ---------------- */

export function estimate({ observerId, windowSpec, tags = [], untagged = false }) {
  const obs = loadObserver(observerId);
  const win = resolveWindow(windowSpec || obs.defaultWindow || 'week');
  const focus = untagged ? [] : tags;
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

/** 此前跑过几次 */
function doneRuns(observerId) {
  return db.prepare("SELECT COUNT(*) c FROM reports WHERE observer_id=? AND status LIKE 'done%'").get(observerId).c;
}

/** 此前写过什么：只给开头一小段，够模型避开重复，又不至于把旧判断抄回来 */
export function buildIncrementalBlock(observerId, enabled = true) {
  const round = doneRuns(observerId) + 1;
  if (!enabled) return { text: '', meta: { round: 0, seen: 0 } };

  const rows = db.prepare(`
    SELECT raw_output FROM reports
    WHERE observer_id=? AND status LIKE 'done%' AND raw_output IS NOT NULL AND raw_output<>''
    ORDER BY created_at DESC LIMIT 8
  `).all(observerId);
  if (!rows.length) return { text: '', meta: { round, seen: 0 } };

  const lines = rows.map((r) => {
    const flat = String(r.raw_output || '').replace(/\s+/g, ' ').trim();
    return `- ${flat.slice(0, 80)}${flat.length > 80 ? '…' : ''}`;
  });

  return {
    text: `\n\n【此前已经写过的判断（不要重复；要么在它上面再深一层，要么指出它站不住的地方）】\n${lines.join('\n')}\n\n如果这次没有比上面更进一步的发现，宁可写得短一些，也不要换个说法把旧结论重写一遍。`,
    meta: { round, seen: rows.length },
  };
}

/* ---------------- 执行 ---------------- */

/** 导出用的 Markdown：一层薄信息 + 正文，正文本身就是成段的自然语言 */
function buildMarkdown({ obs, win, focus, notes, actual, warnings, incMeta, raw, batchCount = 1 }) {
  const L = [];
  L.push(`# ${obs.name}`, '');
  L.push(`- 范围：${win.label}`);
  if (focus.length) L.push(`- 聚焦标签：${focus.map((t) => '`#' + t + '`').join('、')}`);
  if (actual[0]) L.push(`- 实际覆盖：${actual[0]} ~ ${actual[1]}`);
  L.push(`- 笔记数：${notes.length} 条`);
  if (batchCount > 1) L.push(`- 读取方式：一次读不完，分 ${batchCount} 批读完，结果合并成这一份`);
  L.push(`- 生成时间：${now().slice(0, 16)}`);
  if (incMeta.round) L.push(`- 这是第 ${incMeta.round} 次观察`);
  L.push('');
  if (warnings.length) {
    L.push('> **⚠ 覆盖期警示**');
    warnings.forEach((w) => L.push(`> ${w}`));
    L.push('');
  }
  L.push('---', '', raw.trim(), '');
  return L.join('\n');
}

/** 模型偶尔还是会带编号、标题、列表符号：收成干净段落，读起来才像一篇判断 */
export function cleanProse(raw) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\[(\d{1,3})\]/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*[-*_]{3,}\s*$/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/[ \t]+$/gm, '')
    .replace(/[ \t]+([，。；：！？、])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}


/**
 * 跑一次观察。onEvent 收到 {type}: meta / delta / done / error
 * 返回 reportId
 */
export async function runObserver({ observerId, windowSpec, tags = [], untagged = false, incremental = true, onEvent = () => {} }) {
  const obs = loadObserver(observerId);
  const win = resolveWindow(windowSpec || obs.defaultWindow || 'week');
  const focus = untagged ? [] : tags;
  const notes = fetchNotes({ start: win.start, end: win.end, tags: focus, untagged });

  if (notes.length < obs.minNotes) {
    const e = new ModelError(`这个范围只有 ${notes.length} 条笔记，低于「${obs.name}」需要的 ${obs.minNotes} 条，看不出模式。换大一点的范围试试。`, 'too_few');
    onEvent({ type: 'error', code: 'too_few', message: e.message });
    return null;
  }

  const chars = notes.reduce((s, n) => s + n.char_count, 0);
  const limit = obs.maxChars || MAX_CHARS_PER_RUN;
  // 一次读不完就分批读：每批沿用全局编号，各批的观察最后合成一份报告
  const batches = chars > limit ? planBatches(notes, limit) : [{ from: 0, to: notes.length }];
  const multi = batches.length > 1;

  const actual = [notes[0].created_at.slice(0, 10), notes[notes.length - 1].created_at.slice(0, 10)];

  // 只作粗略估算、落进 meta 备查；不再依赖组装好的 context（分批后它在循环里才有）
  const estTokens = Math.round(chars * TOKEN_PER_CHAR * 1.2);
  const inc = buildIncrementalBlock(observerId, incremental);

  // 覆盖期与重复运行警示（与 estimate 同口径，这里再算一次用于落库）
  const est = estimate({ observerId, windowSpec: win.spec, tags: focus, untagged });
  const warnings = est.warnings;
  const sameRuns = est.sameRuns;

  const system = `${obs.systemPrompt.replace(/\s+$/, '')}\n\n${PERSON_RULE}${inc.text ? `\n\n${inc.text}` : ''}`;

  const reportId = uid();
  db.prepare(`INSERT INTO reports
    (id,observer_id,title,window_label,window_spec,window_start,window_end,focus_tags,
     actual_start,actual_end,note_count,char_count,model,status,citations_ok,citations_bad,
     quotes_ok,quotes_bad,issues,warnings,round,new_angles,dup_angles,meta,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'running',0,0,0,0,'[]','[]',?,0,0,?,?)`)
    .run(reportId, obs.id, obs.name, win.label, win.spec, win.start || '', win.end || '',
      focus.join(','), actual[0], actual[1], notes.length, chars, modelName(),
      inc.meta.round, JSON.stringify({ estTokens, untagged, sameRuns, batches: batches.length }), now());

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
    batches: batches.length,
    warnings,
    incremental: inc.meta,
    sameRuns,
  });

  let lastUser = '';
  const raws = [];
  let status = 'done';
  let errMessage = null;
  let usage = null;

  for (let i = 0; i < batches.length; i++) {
    const bat = batches[i];
    const slice = notes.slice(bat.from, bat.to);
    const context = buildContext(slice, bat.from);
    if (multi) onEvent({ type: 'progress', batch: i + 1, total: batches.length });
    if (i > 0) onEvent({ type: 'delta', text: '\n\n' });

    // 分批时把「这是第几批、编号范围」写清楚；编号只用来定位，正文里不许出现
    const user = multi
      ? `以下是「${win.label}」范围内全部 ${notes.length} 条笔记中的第 ${i + 1}/${batches.length} 批（本批 ${slice.length} 条）。\n`
        + `笔记编号是全篇统一编好的 [${bat.from + 1}]–[${bat.to}]，只帮你定位，正文里不要出现编号。\n`
        + `只写这一批能支撑的判断，不要替其他批次下结论。按上面的写法写。\n\n${context}`
      : `以下是「${win.label}」范围内的 ${notes.length} 条笔记，按时间升序编号（编号只帮你定位，正文里不要出现）。\n按上面的写法写。\n\n${context}`;
    lastUser = user;

    let piece = '';
    try {
      const r = await chatStream({
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        model: modelName(),
        temperature: obs.temperature ?? 0.3,
        onDelta: (d) => { piece += d; onEvent({ type: 'delta', text: d }); },
      });
      piece = r.text || piece;
      usage = r.usage || usage;
      if (piece) raws.push(piece);
    } catch (e) {
      errMessage = e.message || String(e);
      if (piece) raws.push(piece);
    }
  }

  if (!raws.length) status = 'failed';
  else if (raws.length < batches.length) status = 'partial';

  // 生成期间报告被删：不要再写观察/prompt，否则会留下一堆无主数据，
  // 下次打开那个 id 只会看到「报告不存在」。
  if (!db.prepare('SELECT 1 FROM reports WHERE id=?').get(reportId)) {
    onEvent({ type: 'error', message: '这份报告在生成过程中被删除了，结果没有保存', code: 'deleted' });
    return reportId;
  }

  const prose = cleanProse(raws.join('\n\n'));
  if (!prose) status = 'failed';

  const markdown = buildMarkdown({
    obs, win, focus, notes, actual, warnings, incMeta: inc.meta, raw: prose, batchCount: batches.length,
  });

  db.prepare(`UPDATE reports SET
      status=?, error=?, markdown=?, raw_output=?, citations_ok=0, citations_bad=0,
      quotes_ok=0, quotes_bad=0, issues='[]', warnings=?, new_angles=0, dup_angles=0,
      meta=?, char_count=?, note_count=?, actual_start=?, actual_end=?
    WHERE id=?`).run(
    status, errMessage, markdown, prose, JSON.stringify(warnings),
    JSON.stringify({ estTokens, untagged, sameRuns, batches: batches.length, usage }),
    chars, notes.length, actual[0], actual[1], reportId,
  );

  try {
    db.prepare('INSERT INTO prompts_used(id,report_id,observer_id,incremental,system,user,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(uid(), reportId, obs.id, inc.text, system, lastUser, now());
  } catch (e) { console.error('[observe] prompt 落库失败:', e); }

  onEvent({
    type: status === 'failed' ? 'error' : 'done',
    reportId,
    status,
    message: errMessage,
    text: prose,
    chars: prose.length,
    batches: batches.length,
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
