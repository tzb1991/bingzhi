/**
 * 列表标记与标签的共用口径（纯函数，方便直接跑 node 校验）
 *
 *  - `#标签` 是元信息，写的时候上色与正文分开；
 *  - 列表标记永远落在正文前（标签之后）；
 *  - 列表按钮连点循环：无序 - → · → 取消；有序 1. → a. → 取消。
 */

export const UL_MARKS = ['-', '·'];
export const OL_MARKS = ['1.', 'a.'];
export const MARK_RE = /^([ \t]*)([-*·•]|\d{1,3}[.)]|[a-z][.)])([ \t]+)/;
export const LEAD_TAGS_RE = /^((?:#[^\s#]+[ \t]+)+)/;

/** 一行拆成「标记 / 开头标签 / 正文」，标记写在标签前或标签后都认得出来 */
export function splitLine(line) {
  let s = String(line || '');
  let mark = '';
  let lead = '';
  for (let guard = 0; guard < 4; guard++) {
    if (!mark) {
      const mm = s.match(MARK_RE);
      if (mm) { mark = mm[2]; s = s.slice(mm[0].length); continue; }
    }
    if (!lead) {
      const ml = s.match(LEAD_TAGS_RE);
      if (ml) { lead = ml[1]; s = s.slice(ml[1].length); continue; }
    }
    break;
  }
  return { mark, lead, body: s };
}

export const kindOfMark = (m) => (!m ? null : /^[-*·•]$/.test(m) ? 'ul' : 'ol');
export const ulStyle = (m) => (/^\d|[a-z]/i.test(m) ? '·' : (m === '*' || m === '-' ? '-' : '·'));
export const olStyle = (m) => (/^[a-z]/i.test(m) ? 'a.' : '1.');

export const markOf = (style, i) => {
  if (style === '1.') return `${i + 1}.`;
  if (style === 'a.') return `${String.fromCharCode(97 + (i % 26))}.`;
  return style;
};

/** 回车续标记：1. → 2.、a. → b.、- 和 · 原样 */
export const nextMarkOf = (m) => {
  if (/^[-*·•]$/.test(m)) return m;
  const delim = m.endsWith(')') ? ')' : '.';
  const head = m.slice(0, -1);
  if (/^\d+$/.test(head)) return `${Number(head) + 1}${delim}`;
  return `${String.fromCharCode(head.toLowerCase().charCodeAt(0) + 1)}${delim}`;
};

/** 给一段行套/换/去列表标记，返回新的行数组与最终样式（null = 已取消） */
export function applyListBlock(lines, kind) {
  const parsed = lines.map(splitLine);
  const cycle = kind === 'ul' ? UL_MARKS : OL_MARKS;
  const styleOf = kind === 'ul' ? ulStyle : olStyle;

  if (parsed.every((p) => !p.mark && !p.lead && !p.body.trim())) {
    return { lines: [`${cycle[0]} `], style: cycle[0] };
  }

  const filled = parsed.filter((p) => p.mark || p.body.trim());
  const allKind = filled.length > 0 && filled.every((p) => kindOfMark(p.mark) === kind);
  let style = cycle[0];
  if (allKind) {
    const uniq = [...new Set(filled.map((p) => styleOf(p.mark)))];
    const cur = uniq.length === 1 ? uniq[0] : cycle[0];
    const idx = cycle.indexOf(cur);
    style = idx + 1 < cycle.length ? cycle[idx + 1] : null; // null = 取消
  }

  let n = 0;
  const out = parsed.map((p, i) => {
    if (!p.mark && !p.lead && !p.body.trim()) return lines[i]; // 空行不碰
    if (!style) return `${p.lead}${p.body}`;
    const mk = markOf(style, n);
    n += 1;
    return `${p.lead}${mk} ${p.body}`;
  });
  return { lines: out, style };
}

/** 高亮层分段：标签 → {c:'tag'}，行首标记 → {c:'mk'}，其余原色 */
export function segmentsOf(text) {
  const src = String(text || '');
  const out = [];
  let i = 0;
  let lineStart = true;
  while (i < src.length) {
    if (lineStart) {
      const mm = src.slice(i).match(MARK_RE);
      if (mm) { out.push({ t: mm[0], c: 'mk' }); i += mm[0].length; lineStart = false; continue; }
    }
    const ch = src[i];
    if (ch === '\n') { out.push({ t: ch, c: '' }); i += 1; lineStart = true; continue; }
    if (ch === '#' && (lineStart || /\s/.test(src[i - 1]))) {
      let j = i + 1;
      while (j < src.length && !/[\s#]/.test(src[j])) j += 1;
      if (j > i + 1) { out.push({ t: src.slice(i, j), c: 'tag' }); i = j; lineStart = false; continue; }
    }
    // 空白：只标「夹在正文中间的全角空格」——它是真陷阱（看不见却占一个字宽）。
    // 行首/行尾的空白一律不标：保存时本来就会清掉行尾空白，标出来反而在
    // 自动换行时变成下一行行首的一个灰块，看着像凭空多敲了一个字符。
    if (/[ \t\u00a0\u3000]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[ \t\u00a0\u3000]/.test(src[j])) j += 1;
      const run = src.slice(i, j);
      const atLineStart = i === 0 || src[i - 1] === '\n';
      const atLineEnd = j >= src.length || src[j] === '\n';
      const wide = run.includes('\u3000') || run.includes('\u00a0');
      out.push({ t: run, c: wide && !atLineStart && !atLineEnd ? 'sp' : '' });
      i = j;
      lineStart = false;
      continue;
    }
    let j = i + 1;
    while (j < src.length && src[j] !== '\n' && !/[\s\u3000]/.test(src[j])
      && !(src[j] === '#' && /\s/.test(src[j - 1]))) j += 1;
    out.push({ t: src.slice(i, j), c: '' });
    i = j;
    lineStart = false;
  }
  return out;
}

/* ---------------- 读的时候：标签接在正文前面 ---------------- */

const escHtml = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * 标签是正文的引子，不是元信息：把它拼到第一段最前面，跟正文同一行。
 * 后端存的 body_html 里没有标签（保存时被抽出来单独存了），显示时在这儿补回来。
 * 正文以列表开头（没有 <p>）时，标签单独占一行，不去破坏列表结构。
 */
export function htmlWithTags(html, tags) {
  const list = (tags || []).filter(Boolean);
  if (!list.length) return html || '';
  const chips = list.map((t) => `<span class="body-tag">#${escHtml(t)}</span>`).join(' ');
  const s = String(html || '');
  return /^<p>/.test(s) ? s.replace(/^<p>/, `<p>${chips} `) : `<p>${chips}</p>${s}`;
}
