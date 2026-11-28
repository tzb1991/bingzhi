/** 文本 / 标签 / 引用 / 观察条目解析 —— 与 prototype 的 Python 实现保持同一口径 */

/* ---------------- HTML ---------------- */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function unescapeHtml(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code] ?? m;
  });
}

export function htmlToText(fragment) {
  let s = String(fragment || '');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|li|ul|ol|blockquote|h[1-6]|div)>/gi, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = unescapeHtml(s);
  s = s.replace(/[ \t]+\n/g, '\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

export function stripEmptyP(fragment) {
  return String(fragment || '')
    .replace(/<p>\s*<\/p>/g, '')
    .replace(/<p>\s*(<br\s*\/?>)*\s*<\/p>/g, '')
    .trim();
}

export function mdBoldToStrong(text) {
  return String(text || '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

/* ---------------- 标签 ---------------- */

const TAG_RE = /(^|\s)#([^\s#<]+)/g;

/** 从正文纯文本里抽标签，并从正文里删掉标签文本
 *  逐行处理，避免全局替换把行首标签前的换行一起吃掉（那样这一行会黏到上一行去）；
 *  标签独占一行就整行不留，免得凭空多出一个空段 */
export function splitTags(plainText) {
  const tags = [];
  const seen = new Set();
  const text = String(plainText || '');

  /** 单行抽标签：返回删掉标签后的行，以及这一行是否被改过 */
  const stripLine = (line) => {
    TAG_RE.lastIndex = 0;
    let removed = false;
    const out = line.replace(TAG_RE, (m, lead, name) => {
      const raw = (name || '').trim();
      if (!raw) return m;
      if (/^\d+$/.test(raw)) return m; // #1 #2024 视为序号，原样留着
      const segs = raw.split('/').filter(Boolean).slice(0, 3);
      if (!segs.length) return m;
      const path = segs.join('/');
      if (!seen.has(path)) { seen.add(path); tags.push({ path }); }
      removed = true;
      return ' ';
    });
    return { out, removed };
  };

  const lines = [];
  for (const line of text.split('\n')) {
    const { out, removed } = stripLine(line);
    if (!removed) { lines.push(line); continue; }
    const kept = out.replace(/^\s+/, '').replace(/\s+$/, '');
    if (kept) lines.push(kept);
  }

  const cleaned = lines.join('\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { tags, body: cleaned };
}

/** 清掉每行行尾的隐形占位：半角空格、制表符、全角空格（U+3000），顺带去掉末尾空行
 *  只管行尾，行首缩进与行内空格一个字不动 */
export function trimLineEnds(raw) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t\u3000]+$/gm, '')
    .replace(/\n+$/, '');
}

/** 编辑器里用户手写的正文 → 清洗 + 抽标签
 *  支持的轻量标记：`- ` / `* ` 无序列表、`1. ` 有序列表、`**加粗**`、空行分段 */
export function normalizeUserBody(raw) {
  const text = trimLineEnds(raw);
  const { tags, body } = splitTags(text);
  // 抽掉标签后会留下一个空格，可能正好落在行尾，再清一次
  const clean = trimLineEnds(body);
  return { tags: tags.map((t) => t.path), bodyText: clean, bodyHtml: blocksToHtml(clean) };
}

const UL_RE = /^\s*([-*·•])\s+(.*)$/;
const OL_RE = /^\s*(\d{1,3}|[a-z])[.)]\s+(.*)$/;

/** 行 → HTML：列表行合并成 ul/ol（保留用户选的符号），空行分段，其余逐行成段（段内换行用 <br>） */
export function blocksToHtml(text) {
  const out = [];
  let para = [];
  let list = null; // { tag:'ul'|'ol', style:'dash'|'dot'|'1'|'a', items:string[] }

  const flushPara = () => {
    if (!para.length) return;
    const html = para.map((l) => escapeHtml(l).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')).join('<br>');
    out.push(`<p>${html}</p>`);
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    const items = list.items
      .map((l) => `<li>${escapeHtml(l).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')}</li>`)
      .join('');
    const attr = list.tag === 'ul' ? ` data-marker="${list.style}"` : (list.style === 'a' ? ' type="a"' : '');
    out.push(`<${list.tag}${attr}>${items}</${list.tag}>`);
    list = null;
  };

  for (const line of String(text || '').split('\n')) {
    const ul = line.match(UL_RE);
    const ol = ul ? null : line.match(OL_RE);
    if (ul || ol) {
      const kind = ul ? 'ul' : 'ol';
      const style = ul
        ? (ul[1] === '-' || ul[1] === '*' ? 'dash' : 'dot')
        : (/^\d/.test(ol[1]) ? '1' : 'a');
      flushPara();
      if (list && (list.tag !== kind || list.style !== style)) flushList();
      if (!list) list = { tag: kind, style, items: [] };
      list.items.push((ul ? ul[2] : ol[2]).trim());
      continue;
    }
    if (!line.trim()) { flushList(); flushPara(); continue; }
    flushList();
    para.push(line);
  }
  flushList();
  flushPara();
  return out.join('');
}

export function escapeHtml(s) {
  return String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* ---------------- 引用与观察条目 ---------------- */

export const CITE_RE = /\[(\d{1,3})\]/g;
const QUOTE_RE = /`?\[(\d{1,3})\]`?\s*[「“]([^」”]{2,80})[」”]/g;

export function citeNumbers(text) {
  const out = [];
  const re = new RegExp(CITE_RE.source, 'g');
  let m;
  while ((m = re.exec(text))) out.push(Number(m[1]));
  return out;
}

function normForMatch(s) {
  let x = String(s || '')
    .replace(/，/g, ',')
    .replace(/。/g, '.')
    .replace(/…/g, '')
    .replace(/[\s`*_~「」“”"'（）()【】\[\]]/g, '');
  return x; // 中文无需 NFKC 归一化，保留原字
}

/**
 * 校验引用：
 *  - 编号越界 → 收集，调用方决定是否剥离
 *  - 引用片段是否真的存在于该编号笔记里 → 95% 相似度判通过
 */
export function validateCitations(text, noteBodies) {
  const maxNo = noteBodies.length;
  const all = citeNumbers(text);
  const badNos = [...new Set(all.filter((n) => n < 1 || n > maxNo))].sort((a, b) => a - b);
  const okNos = [...new Set(all.filter((n) => n >= 1 && n <= maxNo))].sort((a, b) => a - b);

  const pairs = [];
  const re = new RegExp(QUOTE_RE.source, 'g');
  let m;
  while ((m = re.exec(text))) pairs.push({ no: Number(m[1]), quote: m[2] });

  let quotesOk = 0;
  let quotesBad = 0;
  const badQuotes = [];
  for (const p of pairs) {
    if (p.no < 1 || p.no > maxNo) { quotesBad++; badQuotes.push({ ...p, reason: '编号越界' }); continue; }
    const body = normForMatch(noteBodies[p.no - 1]);
    const q = normForMatch(p.quote);
    if (!q) continue;
    if (body.includes(q)) { quotesOk++; continue; }
    const hit = [...q].filter((ch) => body.includes(ch)).length / q.length;
    if (hit >= 0.9) quotesOk++;
    else { quotesBad++; badQuotes.push({ ...p, reason: `片段未找到(${Math.round(hit * 100)}%)` }); }
  }

  return {
    total: all.length,
    okNos,
    badNos,
    quotesTotal: pairs.length,
    quotesOk,
    quotesBad,
    badQuotes: badQuotes.slice(0, 20),
  };
}

/** 把非法的 [N] 从正文里剥掉（保留其余文字），并返回清洗后的文本 */
export function stripBadCitations(text, maxNo) {
  return String(text || '').replace(/\s?\[(\d{1,3})\]/g, (full, n) => {
    const no = Number(n);
    return no >= 1 && no <= maxNo ? full : '';
  });
}

const BLOCK_RE = /^##\s*观察\s*(\d+)\s*[·・.]\s*(.+?)\s*$/gm;
const ITEM_RE = /^\s*[-*]?\s*\[(\d{1,3})\]\s*[「“"'](.+?)[」”"']\s*(?:→|->|—>|=>|：)\s*(.*)$/;
const CITE_ONLY_RE = /^\s*[-*]?\s*\[(\d{1,3})\]/;

function itemsOf(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    let m = line.match(ITEM_RE);
    if (m) { out.push({ no: Number(m[1]), quote: m[2].trim(), why: m[3].trim() }); continue; }
    m = line.match(CITE_ONLY_RE);
    if (m) out.push({ no: Number(m[1]), quote: '', why: line.trim() });
  }
  return out;
}

function splitSections(content) {
  let conclusion = '';
  const cm = content.match(/\*\*结论\*\*\s*[:：]\s*(.+)/);
  if (cm) conclusion = cm[1].trim();

  let evPart = content;
  let ctPart = '';
  const idx = content.indexOf('**反例**');
  if (idx >= 0) { evPart = content.slice(0, idx); ctPart = content.slice(idx + 6); }
  const ei = evPart.indexOf('**证据**');
  if (ei >= 0) evPart = evPart.slice(ei + 6);

  const evidence = itemsOf(evPart);
  const counter = itemsOf(ctPart);

  const noteLines = [];
  for (const line of ctPart.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    if (ITEM_RE.test(line) || CITE_ONLY_RE.test(line)) continue;
    if (/^\*{0,2}\s*自检/.test(s)) continue;
    noteLines.push(s);
  }
  const counterNote = noteLines.join(' ').trim();

  // 自检行可能出现在任意位置，也可能写成 **自检**：
  let selfcheck = '';
  for (const line of content.split('\n')) {
    const s = line.replace(/^[\s\-*>]+/, '').trim();
    const m = s.match(/^\*{0,2}\s*自检\s*\*{0,2}\s*[:：]?\s*(.*)$/);
    if (m) { selfcheck = m[1].replace(/^\*+|\*+$/g, '').trim(); break; }
  }
  if (!selfcheck && counterNote) selfcheck = counterNote;

  return { conclusion, evidence, counter, counterNote, selfcheck };
}

export function parseObservations(raw) {
  const text = String(raw || '');
  const marks = [];
  const re = new RegExp(BLOCK_RE.source, 'gm');
  let m;
  while ((m = re.exec(text))) marks.push({ seq: Number(m[1]), title: m[2].trim().replace(/^\*+|\*+$/g, '').trim(), start: m.index, end: re.lastIndex });

  const out = [];
  for (let i = 0; i < marks.length; i++) {
    const mk = marks[i];
    let block = text.slice(mk.end, i + 1 < marks.length ? marks[i + 1].start : text.length);
    const q = block.search(/^##\s*一个提问/m);
    if (q >= 0) block = block.slice(0, q);
    block = block.replace(/\n---/g, '\n');
    const am = block.match(/\*\*角度\*\*\s*[:：]\s*(.+)/);
    const angle = am ? am[1].trim() : '';
    const sec = splitSections(block);
    out.push({ seq: mk.seq, title: mk.title, angle, ...sec });
  }
  return out;
}

/** 结构检查：每组都要有角度 / 结论 / ≥3 条证据 / 反例 / 自检 */
export function checkStructure(raw, blocks) {
  const issues = [];
  if (!blocks.length) issues.push('没有任何「## 观察 N · 标签」块');
  for (const b of blocks) {
    if (!b.angle) issues.push(`观察 ${b.seq}「${b.title}」缺少「**角度**」行（无法与历史去重）`);
    if (!b.conclusion) issues.push(`观察 ${b.seq}「${b.title}」缺少结论句`);
    else if (b.conclusion.length > 60) issues.push(`观察 ${b.seq} 结论句 ${b.conclusion.length} 字，超过 60 字上限`);
    if (b.evidence.length < 3) issues.push(`观察 ${b.seq} 证据仅 ${b.evidence.length} 条，少于 3 条`);
    if (!b.counter.length && !(b.counterNote || '').includes('未找到反例')) issues.push(`观察 ${b.seq} 没有反例段`);
    if (!b.selfcheck) issues.push(`观察 ${b.seq} 缺少自检说明`);
  }
  if (!/^##\s*一个提问/m.test(String(raw || ''))) issues.push('缺少「## 一个提问」段');
  return issues;
}

const PUNCT_RE = /[\s，。、；：！？…—\-·,.;:!?\\s"'“”‘’()（）\[\]【】<>《》/\\|*#`~]+/g;

/** 角度名归一化：只用精确匹配，不做相似度（实测同一角度字面相似度仅 0.09） */
export function normAngle(label) {
  return String(label || '').replace(PUNCT_RE, '').slice(0, 40);
}

export function sameAngle(a, b) {
  return normAngle(a) === normAngle(b);
}
