/** 观察器引擎：配置加载 / 窗口解析 / 上下文组装 / 增量指令 / 正文清洗 / 落库 */
import fs from 'node:fs';
import path from 'node:path';
import db, { now, uid, modelName } from './db.js';
import { OBSERVER_DIR, MAX_CHARS_PER_RUN, TOKEN_PER_CHAR } from './config.js';
import { chat, chatStream, ModelError } from './deepseek.js';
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
    observer: { id: obs.id, name: obs.name, category: obs.category, oneLiner: obs.oneLiner },
    window: win,
    focusTags: focus,
    untagged,
    noteCount: notes.length,
    chars,
    estTokens,
    actualStart,
    actualEnd,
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
const VERDICT_LABEL = {
  insight: '说中了，之前没意识到',
  known: '说对了，但早就知道',
  wrong: '说得不对',
};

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

  // 笔记主人自己判过的，比模型猜「写过哪些角度」更可信：直接决定这次往哪走
  const judged = db.prepare(`
    SELECT raw_output, verdict, verdict_note FROM reports
    WHERE observer_id=? AND status LIKE 'done%' AND verdict IS NOT NULL AND verdict<>''
    ORDER BY verdict_at DESC LIMIT 5
  `).all(observerId);

  const feedback = judged.map((r) => {
    const flat = String(r.raw_output || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const note = String(r.verdict_note || '').trim().slice(0, 80);
    const label = VERDICT_LABEL[r.verdict] || r.verdict;
    return `- 「${label}」：${flat}${String(r.raw_output || '').replace(/\s+/g, ' ').trim().length > 60 ? '…' : ''}${note ? `（理由：${note}）` : ''}`;
  });

  const feedbackBlock = feedback.length
    ? `\n\n【笔记主人对过去判断的反馈】\n${feedback.join('\n')}\n按反馈调整：被标「说对了，但早就知道」或「说得不对」的，不要再用同样的角度写一遍；被标「说中了，之前没意识到」的，可以继续深挖，但要更深一层。`
    : '';

  return {
    text: `\n\n【此前已经写过的判断（不要重复；要么在它上面再深一层，要么指出它站不住的地方）】\n${lines.join('\n')}\n\n如果这次没有比上面更进一步的发现，宁可写得短一些，也不要换个说法把旧结论重写一遍。${feedbackBlock}`,
    meta: { round, seen: rows.length, judged: feedback.length },
  };
}

/* ---------------- 预扫：触发源计数 ---------------- */

/* 分批读的时候，模型每批只看得到一段，「出现三次才算模式」这类频次判断会退化成本批计数。
   所以生成之前先单独跑一遍只做计数的扫描，把全量计数表塞进 system prompt。
   扫描本身也按同样的分批评分，标签用「此前已经出现过的」清单拉齐，避免同一种触发源被写成两种说法。 */

const TRIGGER_SCAN_SYSTEM = `你是一个只做计数、不写判断的标注员。你会看到按时间升序编号的笔记原文，编号全局唯一。

任务：找出这些笔记里出现过的情绪触发源，逐个记下它出现在哪几条笔记、最强的那次反应有多强。你的输出会给另一个写判断的模型用，所以只给计数，不评价、不总结、不建议。

规则：
1. 触发源写成具体的事，不超过 14 个字。写「汇报被当众打断」「约好的事被临时取消」；不要写「工作压力」「人际关系」「情绪问题」这类空词。
2. 同一条笔记里同一个触发源只记一次；一条笔记里有几个触发源就分别记几条。
3. 强度只认笔记里写明的反应：强＝哭出来、激烈争执、气到发抖、摔门而出、整夜睡不着这类明显反应；中＝写了明确的情绪词和应对动作（很烦、不想回消息、躲着人）；弱＝只是轻微起伏（有点烦、不太顺、心里堵）。拿不准记「弱」。
4. 只记作者自己的情绪反应：笔记里别人的情绪不算，只写了事、没写作者反应的也不记。
5. 正向触发同样要记，比如一被肯定就干劲拉满。
6. 此前各批已经出现过的触发源（能归进去就照抄这个标签，不要换一种说法）：{{KNOWN}}
7. 只输出一个 json 对象，不要解释文字，不要代码块。格式：
{"triggers":[{"label":"汇报被当众打断","strength":"强","notes":[12,45],"reaction":"当天不再回工作消息"}]}
reaction 可选，最多 12 个字，写最常见的那种反应。`;

/** 预扫失败时给生成模型的说明：频次没有全局依据，正文要按「拿不准」处理 */
function prescanFailure(reason) {
  return `【全量触发源计数】这一遍没跑成（${reason}）。频次没有全局依据，只能按当前这批笔记粗看；拿不准就在正文里写明拿不准。`;
}

const SCAN_RANK = { 弱: 0, 中: 1, 强: 2 };
const SCAN_LABEL_MAX = 20;
const SCAN_LIST_MAX = 24;
const SCAN_NOTES_SHOWN = 12;

/** 模型偶尔会包代码块或多说两句：先从原文解析，失败再截第一个 { 到最后一个 } */
export function parseScanJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
  const direct = parse(raw);
  if (direct) return direct;
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  return a >= 0 && b > a ? parse(raw.slice(a, b + 1)) : null;
}

/** 把一批扫描结果并进总表：同名标签合并笔记、取最高强度；编号限定在本批范围内，防止模型算错 */
export function mergeScanRows(acc, rows, from, to) {
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    const label = String(row?.label || '').trim().replace(/[。，、；：\s]+$/, '').slice(0, SCAN_LABEL_MAX);
    if (!label) continue;
    const strength = SCAN_RANK[row?.strength] === undefined ? '弱' : row.strength;
    const nums = Array.isArray(row?.notes)
      ? row.notes.filter((n) => Number.isInteger(n) && n >= from && n <= to)
      : [];
    if (!nums.length) continue;
    const cur = acc.get(label) || { label, strength, notes: new Set(), reaction: '' };
    nums.forEach((n) => cur.notes.add(n));
    if (SCAN_RANK[strength] > SCAN_RANK[cur.strength]) cur.strength = strength;
    const reaction = String(row?.reaction || '').trim().slice(0, 16);
    if (!cur.reaction && reaction) cur.reaction = reaction;
    acc.set(label, cur);
  }
}

/** 一次扫描调用。JSON 模式在个别模型/版本上不可用，请求失败或输出被替换成空白时，
 *  退回纯提示词约束再试一次；认证、余额这类错误直接上抛，让上层收手。 */
async function scanBatch(system, user) {
  const ask = async (responseFormat) => (await chat({
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature: 0.1,
    maxTokens: 6000,
    ...(responseFormat ? { responseFormat } : {}),
  })).text;

  let text = '';
  try {
    text = await ask({ type: 'json_object' });
  } catch (e) {
    if (e instanceof ModelError && (e.kind === 'auth' || e.kind === 'balance' || e.kind === 'nokey')) throw e;
    text = await ask(null);
  }
  let obj = parseScanJson(text);
  if (!obj) obj = parseScanJson(await ask(null));
  return obj;
}

async function scanTriggerCount(notes, { limit, onProgress }) {
  const batches = planBatches(notes, limit);
  const acc = new Map();
  let scanned = 0;
  let failed = 0;

  for (let i = 0; i < batches.length; i++) {
    onProgress?.(i + 1, batches.length);
    const b = batches[i];
    const slice = notes.slice(b.from, b.to);
    const known = [...acc.keys()].slice(-40);
    const system = TRIGGER_SCAN_SYSTEM.replace(
      '{{KNOWN}}',
      known.length ? known.map((k) => `「${k}」`).join('、') : '（暂无，这是第一批）',
    );
    const user = `以下是第 ${i + 1}/${batches.length} 批笔记，共 ${slice.length} 条。编号只用来定位。\n\n${buildContext(slice, b.from)}`;

    let obj = null;
    try {
      obj = await scanBatch(system, user);
    } catch (e) {
      // 认证/余额错误没有重试的意义：收手，让后面的生成把真正的错误报出来
      if (e instanceof ModelError && (e.kind === 'auth' || e.kind === 'balance' || e.kind === 'nokey')) {
        console.error('[prescan] 中止：%s', e.message);
        return {
          text: prescanFailure(e.message),
          counts: false,
          meta: { kind: 'trigger-count', ok: false, error: e.message, scanned, total: notes.length },
        };
      }
      // 计数失败不该拖垮整次观察：记下来，正文按数据不足处理
      console.error('[prescan] 第 %d/%d 批调用失败：%s', i + 1, batches.length, e.message);
      failed++;
      continue;
    }

    if (!obj || !Array.isArray(obj.triggers)) {
      console.error('[prescan] 第 %d/%d 批没有解析出 triggers', i + 1, batches.length);
      failed++;
      continue;
    }
    mergeScanRows(acc, obj.triggers, b.from + 1, b.to);
    scanned += slice.length;
  }

  // 一批都没扫成和「扫了但没东西」不是一回事，别让正文把失败当成数据不足
  if (!scanned && batches.length) {
    return {
      text: prescanFailure(`${batches.length} 批都没有结果`),
      counts: false,
      meta: { kind: 'trigger-count', ok: false, error: 'all batches failed', scanned, total: notes.length, batches: batches.length, failed },
    };
  }

  const head = scanned === notes.length
    ? `【全量触发源计数】另一遍逐条扫过本次范围内全部 ${notes.length} 条笔记，按「触发源 → 出现过它的笔记编号 → 最强反应」计数。`
    : `【全量触发源计数】另一遍只扫出 ${scanned}/${notes.length} 条笔记（其余没扫成），计数可能偏少。`;
  const tail = '判断「反复」时以这份计数为准，不要只按当前这一批去数；表里没有的触发源不要当作模式写。笔记编号与正文编号一致，只用来定位，不要写进正文。';

  const items = [...acc.values()]
    .sort((a, b) => b.notes.size - a.notes.size || SCAN_RANK[b.strength] - SCAN_RANK[a.strength])
    .slice(0, SCAN_LIST_MAX);

  if (!items.length) {
    return {
      text: `${head}\n没有扫出可用的触发源，本轮按数据不足处理。\n${tail}`,
      counts: false,
      meta: { kind: 'trigger-count', ok: scanned > 0, scanned, total: notes.length, triggers: 0, batches: batches.length, failed },
    };
  }

  const lines = items.map((t) => {
    const nums = [...t.notes].sort((a, b) => a - b);
    const shown = nums.slice(0, SCAN_NOTES_SHOWN).join('、');
    const more = nums.length > SCAN_NOTES_SHOWN ? '…' : '';
    const reaction = t.reaction ? `｜常见反应：${t.reaction}` : '';
    return `- ${t.label}｜${nums.length} 条（笔记 ${shown}${more}）｜最强反应：${t.strength}${reaction}`;
  });
  const omitted = acc.size > items.length ? `\n（还有 ${acc.size - items.length} 个出现更少的触发源没有列出）` : '';

  return {
    text: `${head}\n${lines.join('\n')}${omitted}\n${tail}`,
    counts: true,
    meta: {
      kind: 'trigger-count', ok: true, scanned, total: notes.length,
      triggers: acc.size, listed: items.length, batches: batches.length, failed,
    },
  };
}

async function runPrescan(kind, notes, { limit, onProgress }) {
  if (kind !== 'trigger-count') {
    console.error('[prescan] 不认识的预扫类型：%s', kind);
    return { text: '', counts: false, meta: { kind, ok: false, error: 'unknown kind' } };
  }
  try {
    return await scanTriggerCount(notes, { limit, onProgress });
  } catch (e) {
    console.error('[prescan] 失败：%s', e.message);
    return {
      text: prescanFailure(e.message),
      counts: false,
      meta: { kind, ok: false, error: e.message },
    };
  }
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

  // 只要范围里还有笔记就能跑：样本够不够，交给模型在正文里自己说
  if (!notes.length) {
    const e = new ModelError('这个范围里没有笔记。换一个范围，或先去记一条。', 'no_notes');
    onEvent({ type: 'error', code: 'no_notes', message: e.message });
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
    prescan: obs.prescan && multi ? obs.prescan : null,
    sameRuns,
  });

  // 预扫放在报告壳建好之后：界面先拿到范围信息，再显示「正在数触发源」。
  // 只有这次分析确实要分批（≥2 批）才跑：单批的模型已经看得到全部笔记，不需要多花一趟。
  let prescan = { text: '', counts: false, meta: null };
  if (obs.prescan && multi) {
    prescan = await runPrescan(obs.prescan, notes, {
      limit,
      onProgress: (batch, total) => onEvent({ type: 'progress', phase: 'prescan', batch, total }),
    });
    onEvent({ type: 'progress', phase: 'generate' });
  }

  const system = `${obs.systemPrompt.replace(/\s+$/, '')}\n\n${PERSON_RULE}${inc.text ? `\n\n${inc.text}` : ''}${prescan.text ? `\n\n${prescan.text}` : ''}`;

  let lastUser = '';
  const raws = [];
  let status = 'done';
  let errMessage = null;
  let usage = null;

  for (let i = 0; i < batches.length; i++) {
    const bat = batches[i];
    const slice = notes.slice(bat.from, bat.to);
    const context = buildContext(slice, bat.from);
    if (multi) onEvent({ type: 'progress', phase: 'batch', batch: i + 1, total: batches.length });
    if (i > 0) onEvent({ type: 'delta', text: '\n\n' });

    // 分批时把「这是第几批、编号范围」写清楚；编号只用来定位，正文里不许出现。
    // 有预扫计数时，频次按计数表说，不再按单批去数。
    const user = multi
      ? `以下是「${win.label}」范围内全部 ${notes.length} 条笔记中的第 ${i + 1}/${batches.length} 批（本批 ${slice.length} 条）。\n`
        + `笔记编号是全篇统一编好的 [${bat.from + 1}]–[${bat.to}]，只帮你定位，正文里不要出现编号。\n`
        + (prescan.counts
          ? `「反复」的频次按 system 里的【全量触发源计数】说，不要只按本批去数；链条细节只写这一批能支撑的，不要替其他批次编造。按上面的写法写。\n\n${context}`
          : `只写这一批能支撑的判断，不要替其他批次下结论。按上面的写法写。\n\n${context}`)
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
    JSON.stringify({ estTokens, untagged, sameRuns, batches: batches.length, usage, prescan: prescan.meta }),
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
