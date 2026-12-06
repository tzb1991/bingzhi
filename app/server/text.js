/** 文本 / 标签 / 引用 / 观察条目解析 —— 与 prototype 的 Python 实现保持同一口径 */

/* ---------------- HTML ---------------- */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** 所有给模型看的硬规则里共用：称呼笔记主人一律用「你」 */
export const PERSON_RULE = [
  '【人称】指笔记主人时一律用「你」（判断、线索、结尾提问都一样）；描述笔记里的其他人时正常用「他 / 她」。不要用「作者 / 用户 / 笔记主人」指代主人。',
  '引用原文时照原样引用，不要改原文里的人称。',
].join('\n');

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
