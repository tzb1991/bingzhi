import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import {
  SafeHtml, Modal, ConfirmDialog, useToast, fmtDateTime, Spinner, copyToClipboard,
} from '../ui.jsx';
import { useApp } from '../App.jsx';
import {
  UL_MARKS, OL_MARKS, splitLine, nextMarkOf, applyListBlock, segmentsOf, htmlWithTags,
} from '../textmarks.js';
import { readDraft, writeDraft, clearDraft } from '../drafts.js';
import WeeklyCard from '../components/WeeklyCard.jsx';
import { appendSnapshot, listSnapshots } from '../draft-history.js';

/* 首页页头：今天几号、星期几。只在打开页面时算一次，跨天刷新即可 */
const TODAY = new Date();
const TODAY_LABEL = `${TODAY.getMonth() + 1} 月 ${TODAY.getDate()} 日 · ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][TODAY.getDay()]}`;

/* ---------------- 输入框 ---------------- */

const FONT_SIZES = [
  { key: 'sm', label: '小', px: 13 },
  { key: 'md', label: '标准', px: 14.5 },
  { key: 'lg', label: '大', px: 16.5 },
];
const FONT_PX = Object.fromEntries(FONT_SIZES.map((f) => [f.key, f.px]));

const IconImage = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4.5" width="18" height="15" rx="2.6" />
    <circle cx="8.6" cy="9.6" r="1.5" />
    <path d="M4 17.2 9.4 12l3.4 3.2 2.7-2.4L20 16.8" />
  </svg>
);
const IconListUl = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
    <path d="M9 6.5h11M9 12h11M9 17.5h11" />
    <circle cx="4.6" cy="6.5" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="4.6" cy="12" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="4.6" cy="17.5" r="1.15" fill="currentColor" stroke="none" />
  </svg>
);
const IconListOl = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9.5 6.5h10.5M9.5 12H20M9.5 17.5H20" />
    <path d="M3.4 5.2 4.6 4.6v3.6" />
    <path d="M3.2 11.1a1.35 1.35 0 0 1 2.2 1c0 .9-2.2 1.7-2.2 2.5h2.4" />
    <path d="M3.3 16.4h2.2l-1.3 1.5a1.2 1.2 0 1 1-.7 2.1" />
  </svg>
);
const IconSend = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4.5 12h13M12 6.2 17.8 12 12 17.8" />
  </svg>
);

/* 列表标记与标签口径都是纯函数，见 ../textmarks.js */
const LIST_HINT = {
  ul: `无序列表：${UL_MARKS.join(' → ')} → 取消`,
  ol: `有序列表：${OL_MARKS.join(' → ')} → 取消`,
};

/* ---------------- 关联笔记 ---------------- */

const excerptOf = (n, len = 46) => {
  const raw = n && n.excerpt !== undefined ? n.excerpt : n?.bodyText;
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, len) || '（仅图片）';
};
const shortTime = (s) => (s ? `${s.slice(5, 10)} ${s.slice(11, 16)}` : '');

/** 快照时间：本地时区的「月-日 时:分」 */
const stampOf = (ts) => {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** 草稿是多久以前的：只给个大概，不报精确到秒 */
const agoText = (ts) => {
  const min = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.round(h / 24)} 天前`;
};

const IconLink = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
    <circle cx="7.4" cy="12" r="3.1" />
    <circle cx="16.6" cy="12" r="3.1" />
    <path d="M10.5 12h3" />
  </svg>
);

/** 选一篇已有笔记来关联：留空看最近的，打字就是全文搜索。
 *  以浮层挂在编辑器下方（absolute），盖住后面的笔记而不是把它们顶下去。 */
function LinkPicker({ open, exclude = [], onPick, onClose }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [idx, setIdx] = useState(0);
  const [dir, setDir] = useState('down');   // 下方空间不够就往上开
  const [listMax, setListMax] = useState(282);
  const inputRef = useRef(null);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setQ('');
    setIdx(0);
    const t = setTimeout(() => inputRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const r = await api.notes({ q, limit: 20 });
        if (alive) { setItems(r.items.filter((n) => !exclude.includes(n.id))); setIdx(0); }
      } catch { if (alive) setItems([]); } finally { if (alive) setBusy(false); }
    }, q ? 200 : 0);
    return () => { alive = false; clearTimeout(t); };
    // exclude 变化不必重查，交给调用方在打开时决定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, open]);

  // 浮层开着时点外面就收起
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!boxRef.current?.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, onClose]);

  // 编辑器贴着屏幕底部时往下开就看不见了：算一下剩余空间，不够就翻到上面
  useEffect(() => {
    if (!open) return undefined;
    const box = boxRef.current;
    const host = box?.parentElement;
    if (!host) return undefined;
    const r = host.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const above = r.top;
    setDir(below < 300 && above > below ? 'up' : 'down');
    setListMax(Math.max(120, Math.min(282, Math.max(below, above) - 96)));
    return undefined;
  }, [open]);

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, items.length - 1)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); return; }
    if (e.key === 'Enter') { e.preventDefault(); if (items[idx]) onPick(items[idx]); else if (items[0]) onPick(items[0]); return; }
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  if (!open) return null;
  return (
    <div className={`link-pop ${dir === 'up' ? 'up' : ''}`} ref={boxRef} onMouseDown={(e) => e.stopPropagation()}>
      <input
        ref={inputRef}
        className="input link-pop-input"
        placeholder="打几个字搜正文，留空看最近写的"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="link-pop-list" style={{ maxHeight: listMax }}>
        {items.map((n, i) => (
          <button
            key={n.id}
            className={`link-item ${i === idx ? 'on' : ''}`}
            onMouseEnter={() => setIdx(i)}
            onMouseDown={(e) => { e.preventDefault(); onPick(n); }}
          >
            <span className="link-item-time">{shortTime(n.createdAt)}</span>
            <span className="link-item-text">{excerptOf(n, 60)}</span>
          </button>
        ))}
        {!items.length && (
          <div className="small muted" style={{ padding: '10px 4px' }}>
            {busy ? '查找中…' : (q ? '没搜到笔记' : '还没有可关联的笔记')}
          </div>
        )}
      </div>
      <div className="link-pop-hint">↑↓ 选择 · Enter 关联 · Esc 收起</div>
    </div>
  );
}

/* ---------------- 编辑器：新建与就地编辑共用同一套内核 ---------------- */

/** 编辑一篇已有笔记时，把它身上的标签写回正文最前面。
 *  标签本来就属于正文（写入时被抽出来单独存），编辑时不摆回正文，保存后就会丢 */
const bodyWithTags = (note) => {
  if (!note) return '';
  const tags = (note.tags || []).map((t) => `#${t}`);
  const body = note.bodyText || '';
  if (!tags.length) return body;
  return body ? `${tags.join(' ')}\n${body}` : tags.join(' ');
};

function NoteEditor({
  tagsFlat,
  note = null,
  onSubmit,
  onCancel,
  onOpenChain,
}) {
  const editing = !!note;
  const baseline = bodyWithTags(note);
  const draftKey = editing ? note.id : null;
  const origLinks = (note?.links || []).map((l) => ({ id: l.id, createdAt: l.createdAt, excerpt: l.excerpt }));
  const origLinkIds = origLinks.map((l) => l.id);
  const origFont = note?.fontSize || 'md';
  /* 进编辑器这一刻读一次草稿：有就铺回输入框，并给一条可丢弃的提示。
     编辑态下草稿和原文没差别就当没有，免得每次点编辑都冒出一条没用的提醒 */
  const [draft] = useState(() => {
    const d = readDraft(draftKey);
    if (!d) return null;
    if (!editing) return d;
    const sameLinks = d.links.length === origLinkIds.length && d.links.every((l) => origLinkIds.includes(l.id));
    return d.text === baseline && sameLinks && d.fontSize === origFont ? null : d;
  });
  const [draftAt, setDraftAt] = useState(draft ? draft.at : 0);
  const [text, setText] = useState(() => (draft ? draft.text : baseline));
  const [images, setImages] = useState(() => (draft ? draft.images : []));  // 新建时才收集新图；编辑不改图片
  const [fontSize, setFontSize] = useState(() => (draft ? draft.fontSize : origFont));
  const [aaOpen, setAaOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pop, setPop] = useState(null);           // {query, index, start, end}
  // 组字期间照常分色；只有输入法把预编辑字留在 DOM 没进 state 时才退回普通显示
  const [imeLag, setImeLag] = useState(false);
  const [links, setLinks] = useState(() => (draft ? draft.links : origLinks));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [askDiscard, setAskDiscard] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRows, setHistoryRows] = useState(null);   // null = 正在读
  const atRef = useRef(null);                     // 唤起选择器时那个 @ 的位置
  /* 刚插完标签、还没补分隔空格：行尾直接补空格会让光标离字一个字宽，
     看起来像凭空多了个空格；等用户真接着写时再补 */
  const tagGapRef = useRef(null);
  const ref = useRef(null);
  const ghostRef = useRef(null);
  const fileRef = useRef(null);
  const toast = useToast();

  const linkIds = links.map((l) => l.id);
  const dirty = editing && (
    text !== baseline
    || fontSize !== (note.fontSize || 'md')
    || linkIds.length !== origLinkIds.length
    || linkIds.some((id) => !origLinkIds.includes(id))
  );

  /* 草稿只写 localStorage：内容与基线一样就清掉，提交、放弃时也清，
     免得下次进来自动铺回一份已经不需要的文本 */
  const liveRef = useRef(null);
  liveRef.current = { text, fontSize, images, links };
  const metaRef = useRef(null);
  metaRef.current = { editing, draftKey, baseline, origLinkIds, origFont };
  const busyRef = useRef(false);
  busyRef.current = busy;
  /* 这份草稿是不是本输入框写下的：空输入框不该去清别人（另一个标签页、
     上次恢复出来又还没动过）留下的草稿，只有自己写过/恢复过才负责清 */
  const ownsDraftRef = useRef(Boolean(draft));

  const saveDraft = useCallback(() => {
    const m = metaRef.current;
    const v = liveRef.current;
    if (!m || !v || busyRef.current) return;
    const sameLinks = v.links.length === m.origLinkIds.length && v.links.every((l) => m.origLinkIds.includes(l.id));
    const meaningful = m.editing
      ? !(v.text === m.baseline && sameLinks && v.fontSize === m.origFont)
      : Boolean(v.text.trim() || v.images.length || v.links.length);
    if (meaningful) {
      writeDraft(m.draftKey, v);
      ownsDraftRef.current = true;
    } else if (ownsDraftRef.current) {
      clearDraft(m.draftKey);
      ownsDraftRef.current = false;
    }
  }, []);

  // 打字停下 500ms 落一次；关页面、手机切后台时再同步落一次（崩溃也留得住）
  useEffect(() => {
    const t = setTimeout(saveDraft, 500);
    return () => clearTimeout(t);
  }, [text, fontSize, images, links, saveDraft]);

  useEffect(() => {
    const onHide = () => saveDraft();
    const onVisibility = () => { if (document.visibilityState === 'hidden') saveDraft(); };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [saveDraft]);

  // 改已有笔记时每停 2 秒留一版快照；新建还没 id，草稿就够了
  useEffect(() => {
    if (!editing || text === baseline) return undefined;
    const t = setTimeout(() => { appendSnapshot(note.id, text, fontSize); }, 2000);
    return () => clearTimeout(t);
  }, [editing, note?.id, baseline, text, fontSize]);

  const autoGrow = (ratio) => {
    const el = ref.current;
    if (!el) return;
    const max = window.innerHeight * (ratio || (editing ? 0.62 : 0.45));
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
  };

  /** 程序化改文本：textarea 是非受控的（受控值回写会打断中文输入法的组字），
   *  所以 DOM 与 state 必须一起改，光标由调用方随后摆 */
  const writeText = (next) => {
    if (ref.current) ref.current.value = next;
    setText(next);
  };

  const openHistory = async () => {
    setHistoryOpen(true);
    setHistoryRows(null);
    setHistoryRows(await listSnapshots(note.id));
  };

  /** 回退到某一版：先把当前这版也留一版，回退本身也可再退回来 */
  const rollbackTo = (row) => {
    if (text.trim() && text !== row.text) appendSnapshot(note.id, text, fontSize);
    writeText(row.text);
    setFontSize(row.fontSize || 'md');
    setHistoryOpen(false);
    requestAnimationFrame(() => autoGrow());
    toast('已回退到这一版，记得保存', 'ok');
  };

  /** 丢弃恢复出来的草稿：编辑态退回原文，新建态退回空框 */
  const dropDraft = () => {
    clearDraft(draftKey);
    ownsDraftRef.current = false;
    setDraftAt(0);
    if (editing) {
      writeText(baseline);
      setFontSize(origFont);
      setLinks(origLinks);
    } else {
      writeText('');
      setImages([]);
      setLinks([]);
      setFontSize('md');
    }
    requestAnimationFrame(() => autoGrow());
  };

  // 挂载：编辑态把光标放到末尾，接着往下写就行
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    autoGrow();
    if (editing) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      return;
    }
    const t = setTimeout(() => el.focus(), 60);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const makeTagOptions = (query) => {
    const q = String(query || '').toLowerCase();
    const hits = tagsFlat
      .filter((t) => !q || t.path.toLowerCase().includes(q))
      .slice(0, 8)
      .map((t) => ({ path: t.path, count: t.branch_count, isNew: false }));
    if (query && !tagsFlat.some((t) => t.path === query)) {
      hits.push({ path: query, count: null, isNew: true });
    }
    return hits;
  };

  const options = useMemo(
    () => (pop ? makeTagOptions(pop.query) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pop?.query, tagsFlat],
  );

  const syncPopup = (val, caret) => {
    const before = val.slice(0, caret);
    const m = before.match(/(^|\s)#([^\s#]*)$/);
    if (!m) { setPop(null); return; }
    // 高亮要和回车行为一致：输入的是新标签就高亮「新建」，是已有标签就高亮那一项
    const list = makeTagOptions(m[2]);
    const exact = list.findIndex((o) => o.path === m[2] && !o.isNew);
    const fresh = list.findIndex((o) => o.isNew);
    const index = exact >= 0 ? exact : (m[2] && fresh >= 0 ? fresh : 0);
    setPop({ query: m[2], index, start: caret - m[2].length - 1, end: caret, touched: false });
  };

  const onChange = (e) => {
    let val = e.target.value;
    let caret = e.target.selectionStart ?? val.length;

    // 标签刚插完、后面还空着：等第一个非空白字符进来，再把分隔空格补上
    const gap = tagGapRef.current;
    if (gap) {
      const composing = e.nativeEvent?.isComposing;
      if (composing) {
        // 组字中不打断输入法，等提交后再补
      } else if (caret > gap.at && val[gap.at] && !/\s/.test(val[gap.at])) {
        val = val.slice(0, gap.at) + ' ' + val.slice(gap.at);
        caret += 1;
        if (ref.current) {
          ref.current.value = val;
          ref.current.setSelectionRange(caret, caret);
        }
        tagGapRef.current = null;
      } else {
        tagGapRef.current = null;
      }
    }

    setText(val);
    autoGrow();
    syncPopup(val, caret);
    // 打出 @ 就唤起关联选择器；@ 先留在正文里，取消的话它就是个普通的 @
    if (val.length > text.length && val[caret - 1] === '@' && (caret === 1 || /\s/.test(val[caret - 2]))) {
      atRef.current = caret - 1;
      setPickerOpen(true);
    }
  };

  /** 选中一篇笔记：变成输入框下方的一枚关联，同时把刚才那个 @ 收掉，正文保持干净 */
  const pickLink = (n) => {
    setLinks((l) => (l.some((x) => x.id === n.id) ? l : [...l, { id: n.id, createdAt: n.createdAt, excerpt: excerptOf(n) }]));
    const at = atRef.current;
    atRef.current = null;
    setPickerOpen(false);
    if (at != null && text[at] === '@') {
      const next = text.slice(0, at) + text.slice(at + 1);
      writeText(next);
      requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(at, at);
        autoGrow();
      });
    } else {
      ref.current?.focus();
    }
  };

  const applyTag = (path) => {
    if (!pop) return;
    const after = text.slice(pop.end);
    const needGap = after.length > 0 && !/^\s/.test(after);
    const insert = `#${path}${needGap ? ' ' : ''}`;
    const next = text.slice(0, pop.start) + insert + text.slice(pop.end);
    tagGapRef.current = needGap ? null : { at: pop.start + 1 + path.length };
    writeText(next);
    setPop(null);
    requestAnimationFrame(() => {
      const pos = pop.start + insert.length;
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
      autoGrow();
    });
  };

  /** 在光标处插入（替换选区），并维护光标位置 */
  const insertAtCaret = (raw) => {
    tagGapRef.current = null;
    const el = ref.current;
    if (!el) return;
    const cur = el.value;
    const s = el.selectionStart ?? cur.length;
    const e = el.selectionEnd ?? s;
    const next = cur.slice(0, s) + raw + cur.slice(e);
    writeText(next);
    const pos = s + raw.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
      autoGrow();
      syncPopup(next, pos);
    });
  };

  /** 工具条「#」：补一个空格再插 #，顺带把标签下拉唤出来 */
  const insertTagMark = () => {
    const el = ref.current;
    if (!el) return;
    setAaOpen(false);
    const s = el.selectionStart ?? text.length;
    const needSpace = s > 0 && !/\s/.test(text[s - 1]);
    insertAtCaret(`${needSpace ? ' ' : ''}#`);
  };

  /** 列表：标记插在正文前（标签之后），连点循环换符号，第三下取消 */
  const toggleList = (kind) => {
    tagGapRef.current = null;
    const el = ref.current;
    if (!el) return;
    const cur = el.value;
    const s = el.selectionStart ?? 0;
    const e = el.selectionEnd ?? s;
    const start = cur.lastIndexOf('\n', s - 1) + 1;
    const nl = cur.indexOf('\n', e);
    const end = nl === -1 ? cur.length : nl;
    const lines = cur.slice(start, end).split('\n');
    const out = applyListBlock(lines, kind).lines.join('\n');
    const next = cur.slice(0, start) + out + cur.slice(end);
    writeText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + out.length, start + out.length);
      autoGrow();
    });
  };

  const pickFiles = async (e) => {
    const files = [...(e.target.files || [])].filter((f) => f.type.startsWith('image/'));
    e.target.value = '';
    await uploadFiles(files);
  };

  const uploadFiles = async (files) => {
    for (const f of files.slice(0, 6)) {
      const dataUrl = await new Promise((res) => {
        const fr = new FileReader();
        fr.onload = () => res(fr.result);
        fr.readAsDataURL(f);
      });
      try {
        const r = await api.uploadImage(dataUrl);
        setImages((l) => [...l, r]);
      } catch (err) { toast(`图片没传上：${err.message}`, 'err'); }
    }
  };

  const onKeyDown = (e) => {
    if (pop && options.length) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPop((p) => ({ ...p, index: Math.min(p.index + 1, options.length - 1), touched: true }));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPop((p) => ({ ...p, index: Math.max(p.index - 1, 0), touched: true }));
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.shiftKey)) {
        e.preventDefault();
        const typed = pop.query.trim();
        const exact = options.find((o) => o.path === typed && !o.isNew);
        // 只有用方向键/鼠标点过建议项，才当成「选择已有」；
        // 直接打字后回车，如果输入的不是已有标签，就按新标签落下来。
        const pick = (e.key === 'Tab' || pop.touched || !typed)
          ? options[pop.index]
          : (exact || { path: typed, isNew: true });
        if (pick) applyTag(pick.path);
        return;
      }
      if (e.key === 'Escape') { setPop(null); return; }
    }
    // 列表里回车自动续上标记；空标记回车则退出列表（标签留着）
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      const el = ref.current;
      const s = el?.selectionStart ?? -1;
      if (s >= 0) {
        const cur = el.value;
        const lineStart = cur.lastIndexOf('\n', s - 1) + 1;
        const p = splitLine(cur.slice(lineStart, s));
        if (p.mark) {
          e.preventDefault();
          const quit = !p.body.trim();
          const ins = quit ? '' : `\n${nextMarkOf(p.mark)} `;
          const next = quit
            ? cur.slice(0, lineStart) + p.lead + cur.slice(s)
            : cur.slice(0, s) + ins + cur.slice(s);
          const pos = quit ? lineStart + p.lead.length : s + ins.length;
          writeText(next);
          const el2 = el;
          requestAnimationFrame(() => {
            el2.focus();
            el2.setSelectionRange(pos, pos);
            autoGrow();
          });
          return;
        }
      }
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submit(); return; }
    if (e.key === 'Escape' && editing && !busy) { e.preventDefault(); requestCancel(); }
  };

  const onPaste = async (e) => {
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length || editing) return;
    e.preventDefault();
    await uploadFiles(files);
  };

  const submit = async () => {
    if (busy) return;
    if (!editing && !text.trim() && !images.length) return;
    setBusy(true);
    try {
      await onSubmit({ body: text, fontSize, images: images.map((i) => i.token), links: linkIds });
      clearDraft(draftKey);
      ownsDraftRef.current = false;
      if (!editing) {
        setText(''); setImages([]); setLinks([]); setPop(null); setAaOpen(false); setFontSize('md');
        if (ghostRef.current) ghostRef.current.style.transform = '';
        if (ref.current) {
          ref.current.value = '';
          ref.current.style.height = 'auto';
          ref.current.focus();
        }
      }
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const requestCancel = () => {
    if (busy) return;
    if (dirty) { setAskDiscard(true); return; }
    onCancel?.();
  };

  const empty = !text.trim() && !images.length;
  const segments = segmentsOf(text);
  const count = [...text].length;

  return (
    <div className={`composer ${editing ? 'composer-inline' : ''}`}>
      {draftAt > 0 && (
        <div className="composer-draft">
          <span>上次没记完的草稿（{agoText(draftAt)}）已恢复</span>
          <button type="button" className="draft-drop" onClick={dropDraft}>丢弃</button>
        </div>
      )}
      <div className="composer-inner">
        {!imeLag && (
          <div className="composer-ghost" ref={ghostRef} aria-hidden="true" style={{ fontSize: FONT_PX[fontSize] }}>
            {text ? segments.map((sg, i) => (
              sg.c ? <span key={i} className={`tk-${sg.c}`}>{sg.t}</span> : <React.Fragment key={i}>{sg.t}</React.Fragment>
            )) : <span className="ph">{editing ? '正文…' : '现在脑子里飘着什么？'}</span>}
            {text.endsWith('\n') ? '\u200b' : null}
          </div>
        )}
        {/* 非受控：中文输入法组字时由浏览器掌控 DOM，React 只跟着读，不回写 value */}
        <textarea
          ref={ref}
          defaultValue={text}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onScroll={(e) => {
            if (ghostRef.current) ghostRef.current.style.transform = `translateY(${-e.target.scrollTop}px)`;
          }}
          onCompositionUpdate={() => {
            const el = ref.current;
            if (el) setImeLag(el.value.length > text.length);
          }}
          onCompositionEnd={() => setImeLag(false)}
          onBlur={() => setTimeout(() => { setPop(null); setAaOpen(false); setImeLag(false); }, 160)}
          placeholder={editing ? '正文…' : '现在脑子里飘着什么？'}
          spellCheck={false}
          rows={1}
          className={imeLag ? 'ime-lag' : ''}
          style={{ fontSize: FONT_PX[fontSize] }}
        />
      </div>

      {images.length > 0 && (
        <div className="composer-thumbs">
          {images.map((im) => (
            <div className="rm" key={im.token}>
              <img src={im.url} alt="" />
              <b onClick={() => setImages((l) => l.filter((x) => x.token !== im.token))}>×</b>
            </div>
          ))}
        </div>
      )}
      {editing && note.images?.length > 0 && (
        <div className="composer-thumbs">
          {note.images.filter((im) => im.url).map((im, i) => (
            <div className="rm" key={i}><img src={im.url} alt="" /></div>
          ))}
        </div>
      )}
      {links.length > 0 && (
        <div className="composer-links">
          {links.map((l) => (
            <span className="link-chip" key={l.id}>
              <span className="link-chip-time">{shortTime(l.createdAt)}</span>
              <span className="link-chip-text">{l.excerpt}</span>
              <b onClick={() => setLinks((x) => x.filter((i) => i.id !== l.id))} title="取消关联">×</b>
            </span>
          ))}
        </div>
      )}

      <div className="composer-bar">
        <div className="composer-tools">
          {/* 别让按钮抢走输入框焦点：一 blur，输入框 onBlur 的 160ms 兜底就会把刚弹出的标签下拉关掉 */}
          <button className="tool-btn" title="标签" aria-label="插入标签" onMouseDown={(e) => e.preventDefault()} onClick={insertTagMark}>#</button>
          <button
            className={`tool-btn tool-at ${pickerOpen ? 'on' : ''}`}
            title="关联一篇笔记（也可直接打 @）"
            aria-label="关联笔记"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => { atRef.current = null; setPickerOpen(true); }}
          >
            @
          </button>
          {!editing && (
            <button className="tool-btn" title="图片" aria-label="插入图片" onClick={() => fileRef.current?.click()}>
              <IconImage />
            </button>
          )}
          <span className="tool-sep" />
          <button
            className={`tool-btn tool-aa ${aaOpen ? 'on' : ''}`}
            title="字号"
            aria-label="字号"
            aria-expanded={aaOpen}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { setAaOpen((v) => !v); setPop(null); }}
          >
            Aa
          </button>
          <button className="tool-btn" title={LIST_HINT.ol} aria-label="有序列表" onClick={() => toggleList('ol')}>
            <IconListOl />
          </button>
          <button className="tool-btn" title={LIST_HINT.ul} aria-label="无序列表" onClick={() => toggleList('ul')}>
            <IconListUl />
          </button>
          {editing && (
            <>
              <span className="tool-sep" />
              <button
                className="tool-txt"
                title="顺着关联一层层往前往后追"
                onClick={() => onOpenChain?.(note)}
              >
                链路{(note.links?.length || 0) + (note.backlinks?.length || 0) > 0
                  ? ` ${(note.links?.length || 0) + (note.backlinks?.length || 0)}`
                  : ''}
              </button>
              <button
                className="tool-txt"
                title="这篇在本机留下的最近 20 版，可以回退"
                onClick={openHistory}
              >
                历史
              </button>
            </>
          )}
        </div>

        {editing ? (
          <>
            <span className="hint">{count} 字</span>
            <button className="btn btn-sm btn-ghost" onClick={requestCancel} disabled={busy}>取消</button>
            <button className="btn btn-sm btn-primary" onClick={submit} disabled={busy || !dirty}>
              {busy ? '保存中' : dirty ? '保存' : '已保存'}
            </button>
          </>
        ) : (
          <>
            <span className="hint">⌘ + Enter 记下</span>
            <button className="send-btn" onClick={submit} disabled={busy || empty} title="记下（⌘ + Enter）" aria-label="记下">
              {busy ? <Spinner /> : <IconSend />}
            </button>
          </>
        )}

        {aaOpen && (
          <div className="aa-pop">
            {FONT_SIZES.map((f) => (
              <button
                key={f.key}
                className={`aa-item ${fontSize === f.key ? 'on' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { setFontSize(f.key); setAaOpen(false); autoGrow(); ref.current?.focus(); }}
              >
                <span style={{ fontSize: Math.max(f.px - 1, 12) }}>{f.label}</span>
                <span className="aa-sample" style={{ fontSize: f.px }}>字</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={pickFiles} />

      <LinkPicker
        open={pickerOpen}
        exclude={[...(editing ? [note.id] : []), ...linkIds]}
        onPick={pickLink}
        onClose={() => { atRef.current = null; setPickerOpen(false); ref.current?.focus(); }}
      />

      {pop && options.length > 0 && (
        <div className="tag-pop" style={{ top: '100%', left: 12, marginTop: 4 }}>
          {options.map((o, i) => (
            <div
              key={o.path + i}
              className={`tag-pop-item ${i === pop.index ? 'on' : ''} ${o.isNew ? 'tag-pop-new' : ''}`}
              onMouseEnter={() => setPop((p) => (p ? { ...p, index: i, touched: true } : p))}
              onMouseDown={(e) => { e.preventDefault(); applyTag(o.path); }}
            >
              <span>#{o.path}</span>
              {o.isNew ? <span className="cnt">新建</span> : <span className="cnt">{o.count}</span>}
            </div>
          ))}
          <div className="tag-pop-hint">↑↓ 选已有 · 直接回车按当前输入新建</div>
        </div>
      )}

      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        size="sm"
        layerClass="history"
        head={<h3 className="confirm-title">这篇的本地快照</h3>}
        foot={<button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setHistoryOpen(false)}>关闭</button>}
      >
        {historyRows === null ? (
          <div className="history-empty">正在读取…</div>
        ) : historyRows.length === 0 ? (
          <div className="history-empty">还没有快照。接着改，停下来 2 秒就会存一版，最多留 20 版。</div>
        ) : (
          <div className="history-list">
            {historyRows.map((row) => (
              <button type="button" key={row.id} className="history-item" onClick={() => rollbackTo(row)}>
                <span className="history-time">{stampOf(row.at)}</span>
                <span className="history-text">{String(row.text).replace(/\s+/g, ' ').trim().slice(0, 60) || '（只有图片）'}</span>
                <span className="history-go">回退</span>
              </button>
            ))}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={askDiscard}
        title="放弃这次修改？"
        desc="正文改过但还没保存，收起就没了。"
        confirmText="放弃修改"
        cancelText="继续编辑"
        onCancel={() => setAskDiscard(false)}
        onConfirm={() => { setAskDiscard(false); clearDraft(draftKey); onCancel?.(); }}
      />
    </div>
  );
}

/** 顶部新建框：其实就是编辑器的「新建态」 */
function Composer({ onCreated, tagsFlat }) {
  return (
    <NoteEditor
      tagsFlat={tagsFlat}
      onSubmit={async (payload) => {
        const note = await api.createNote({
          body: payload.body,
          images: payload.images,
          fontSize: payload.fontSize,
          links: payload.links,
        });
        onCreated(note);
      }}
    />
  );
}

/* ---------------- 卡片 ---------------- */

// 折叠高度：约 6 行正文。超过就收起，留「展开全文」手动拉开
const CLAMP_PX = 168;
const CLAMP_TOLERANCE = 24; // 少一点点不折，免得为了半行字多一个按钮

function copyTextOf(note) {
  const parts = [note.bodyText || ''];
  const imgs = (note.images || []).filter((im) => im.url).map((im) => im.url);
  if (imgs.length) parts.push(imgs.join('\n'));
  return parts.filter(Boolean).join('\n\n');
}

function NoteCard({
  note, onEdit, onDelete, onOpen, onChain, onTranslate,
  editing, tagsFlat, onSaved, onCancelEdit, flash,
  selectable, selected, onSelect,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [needsClamp, setNeedsClamp] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const bodyRef = useRef(null);
  const menuRef = useRef(null);
  const toast = useToast();

  // 标签跟正文同一行：拼进第一段，读起来是「#每日随笔 生活应该…」而不是头顶一排徽章
  const tagKey = (note.tags || []).join('|');
  const bodyHtml = useMemo(() => htmlWithTags(note.bodyHtml, note.tags), [note.bodyHtml, tagKey]);

  // 量真实内容高度；max-height 不影响 scrollHeight，所以折叠状态下也能量准
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    setNeedsClamp(el.scrollHeight > CLAMP_PX + CLAMP_TOLERANCE);
  }, [bodyHtml, note.fontSize]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocDown = (e) => { if (!menuRef.current?.contains(e.target)) setMenuOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const copy = async () => {
    const ok = await copyToClipboard(copyTextOf(note));
    toast(ok ? '已复制这篇笔记' : '复制失败，请手动选中文字', ok ? 'ok' : 'err');
  };

  const clamped = needsClamp && !expanded;

  // 就地编辑：卡片原地变成输入框，不再盖一层弹窗——上下文的笔记仍然看得见
  if (editing) {
    return (
      <div className="note note-edit" data-note-id={note.id}>
        <div className="note-meta">
          <span className="note-time">{fmtDateTime(note.createdAt)}</span>
        </div>
        <NoteEditor
          note={note}
          tagsFlat={tagsFlat}
          onCancel={onCancelEdit}
          onOpenChain={onChain}
          onSubmit={async (p) => {
            const n = await api.updateNote(note.id, { body: p.body, fontSize: p.fontSize, links: p.links });
            onSaved(n);
          }}
        />
      </div>
    );
  }

  return (
    <div
      className={`note ${menuOpen ? 'menu-open' : ''} ${flash ? 'note-flash' : ''}`}
      data-note-id={note.id}
    >
      <div className="note-meta">
        {selectable && (
          <label className="note-select" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={selected} onChange={() => onSelect(note.id)} />
          </label>
        )}
        <span className="note-time">{fmtDateTime(note.createdAt)}</span>
        {note.translations && Object.keys(note.translations).length > 0 && <span className="chip">EN</span>}

        <div className="note-menu" ref={menuRef}>
          <button
            className="note-menu-btn"
            title="更多操作"
            aria-label="更多操作"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
            </svg>
          </button>
          {menuOpen && (
            <div className="note-menu-pop" role="menu">
              <button role="menuitem" onClick={() => { setMenuOpen(false); onEdit(note); }}>编辑</button>
              <button role="menuitem" onClick={() => { setMenuOpen(false); copy(); }}>复制全文</button>
              <button role="menuitem" onClick={() => { setMenuOpen(false); onTranslate(note); }}>
                {Object.keys(note.translations || {}).length ? '看译文' : '译成英文'}
              </button>
              <button role="menuitem" className="danger" onClick={() => { setMenuOpen(false); onDelete(note); }}>删除</button>
            </div>
          )}
        </div>
      </div>

      <div
        ref={bodyRef}
        className={`note-clamp ${clamped ? 'on' : ''}`}
        style={clamped ? { maxHeight: CLAMP_PX } : undefined}
      >
        <SafeHtml className={`note-body fs-${note.fontSize || 'md'}`} html={bodyHtml} />
      </div>

      {needsClamp && (
        <button className="note-expand" onClick={() => setExpanded((v) => !v)}>
          {expanded ? '收起' : '展开全文'}
        </button>
      )}

      {note.images?.length > 0 && (
        <div className="note-imgs">
          {note.images.map((im, i) => im.url
            ? <img key={i} src={im.url} alt="" loading="lazy" />
            : <div key={i} className="chip chip-warn">图片丢失</div>)}
        </div>
      )}
      {note.link?.title && (
        <div className="note-link">
          <b>{note.link.title}</b>
          <span>{note.link.site || ''}{note.link.desc ? ` · ${note.link.desc}` : ''}</span>
        </div>
      )}

      {(note.links?.length > 0 || note.backlinks?.length > 0) && (
        <div className="note-links">
          <span className="note-links-label">关联</span>
          {(note.links || []).slice(0, 4).map((l) => (
            <button key={l.id} className="link-chip" onClick={() => onOpen(l.id)} title={l.excerpt}>
              <span className="link-chip-time">{shortTime(l.createdAt)}</span>
              <span className="link-chip-text">{l.excerpt}</span>
            </button>
          ))}
          {note.links?.length > 4 && <span className="chip">另有 {note.links.length - 4} 篇</span>}
          {note.backlinks?.length > 0 && (
            <button className="note-backlink" onClick={() => onChain(note)} title="顺着引用链往上看">
              ↖ 被 {note.backlinks.length} 篇提到
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------- 链路：一层层往外剥（点 ▸ 才去取下一层，不一开就发一堆请求） ---------------- */

const CHAIN_MAX = 5;

const IconChevron = ({ open }) => (
  <svg
    width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
    style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform .12s' }}
  >
    <path d="M9 5l7 7-7 7" />
  </svg>
);

function ChainBranch({ id, createdAt, excerpt, dir, depth, path, onOpen }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const maxed = depth + 1 >= CHAIN_MAX;

  const kids = data ? (dir === 'up' ? data.backlinks || [] : data.links || []) : null;

  const toggle = async () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (data || busy) return;
    setBusy(true);
    setErr('');
    try { setData(await api.note(id)); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="chain-node">
      <div className="chain-row">
        {maxed
          ? <span className="chain-toggle" title="最多追 5 层" aria-hidden="true">·</span>
          : (
            <button
              className="chain-toggle"
              onClick={toggle}
              title={open ? '收起' : `往${dir === 'up' ? '上' : '下'}追一层`}
              aria-label="追下一层"
            >
              {busy ? <Spinner dark /> : <IconChevron open={open} />}
            </button>
          )}
        <button className="chain-main" onClick={() => onOpen(id)} title={excerpt}>
          <span className="chain-time">{shortTime(createdAt)}</span>
          <span className="chain-text">{excerpt || '（仅图片）'}</span>
        </button>
        {kids?.length > 0 && <span className="chain-count">{kids.length}</span>}
      </div>
      {open && (
        <div className="chain-kids">
          {busy && !kids && <div className="chain-hint">取链路…</div>}
          {err && <div className="chain-hint err">{err}</div>}
          {kids && kids.length === 0 && (
            <div className="chain-hint">{dir === 'up' ? '没有更早的来源了' : '没有再往下延伸'}</div>
          )}
          {kids?.map((k) => (path.includes(k.id)
            ? <div key={k.id} className="chain-hint loop">↺ 绕回上文那篇了</div>
            : <ChainBranch key={k.id} {...k} dir={dir} depth={depth + 1} path={[...path, k.id]} onOpen={onOpen} />))}
        </div>
      )}
    </div>
  );
}

function ChainTree({ root, dir, onOpen }) {
  const kids = dir === 'up' ? root.backlinks || [] : root.links || [];
  return (
    <section className="chain-sec">
      <div className="chain-sec-head">
        <b>{dir === 'up' ? '上游 · 它从哪儿长出来' : '下游 · 它又延伸到哪儿'}</b>
        <span className="small muted">{kids.length ? `${kids.length} 篇` : '暂无'}</span>
      </div>
      {kids.length === 0
        ? <div className="chain-hint">{dir === 'up' ? '还没有别的笔记提到它' : '它还没有指向别的笔记'}</div>
        : (
          <div className="chain-list">
            {kids.map((k) => (
              <ChainBranch key={k.id} {...k} dir={dir} depth={0} path={[root.id, k.id]} onOpen={onOpen} />
            ))}
          </div>
        )}
    </section>
  );
}

/* ---------------- 详情弹窗：只负责读（正文 / 译文 / 链路），所有写操作都在列表卡片上 ---------------- */
export function NoteModal({ note, canEdit, initialView = 'zh', onClose, onLocate, onPatched, onEditRequest }) {
  const [view, setView] = useState(initialView);
  const [style, setStyle] = useState('idiomatic');
  const [translations, setTranslations] = useState(note.translations || {});
  const [translating, setTranslating] = useState(false);
  const [stale, setStale] = useState(false);
  const [font, setFont] = useState(note.fontSize || 'md');
  const toast = useToast();

  const links = note.links || [];
  const backlinks = note.backlinks || [];
  const hasEn = Object.keys(translations).length > 0;

  const goTo = (id) => onLocate?.(id);

  const doTranslate = async () => {
    setTranslating(true);
    try {
      const r = await api.translate(note.id, ['idiomatic', 'literal']);
      setTranslations(r.translations);
      setStale(false);
      setView('en');
      onPatched?.({ ...note, translations: r.translations });
      toast('译文已生成');
    } catch (e) { toast(e.message, 'err'); } finally { setTranslating(false); }
  };

  // 从卡片菜单点「译成英文」进来：还没译文就直接翻，不用再点一次
  useEffect(() => {
    if (initialView !== 'en' || hasEn || !(note.bodyText || '').trim()) return;
    doTranslate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal
      open
      onClose={onClose}
      head={(
        <>
          <span className="small muted mono">{fmtDateTime(note.createdAt)}</span>
          {view === 'chain' && <span className="chip">链路</span>}
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
            {view !== 'chain' && (
              <div className="seg seg-font" title="阅读字号">
                {FONT_SIZES.map((f) => (
                  <button
                    key={f.key}
                    className={font === f.key ? 'on' : ''}
                    onClick={() => setFont(f.key)}
                    style={{ fontSize: Math.max(f.px - 2, 11) }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
            {hasEn && view !== 'chain' && (
              <div className="seg">
                <button className={view === 'zh' ? 'on' : ''} onClick={() => setView('zh')}>中文</button>
                <button className={view === 'en' ? 'on' : ''} onClick={() => setView('en')}>English</button>
              </div>
            )}
            {view !== 'chain' && (
              <button
                className="btn-ghost btn btn-sm"
                onClick={() => setView('chain')}
                title="顺着关联一层层往前往后追"
              >
                链路{links.length + backlinks.length > 0 ? ` ${links.length + backlinks.length}` : ''}
              </button>
            )}
            <button className="btn-ghost btn btn-sm" onClick={onClose}>关闭</button>
          </div>
        </>
      )}
      foot={view === 'chain' ? undefined : (
        <>
          <button className="btn btn-sm" onClick={doTranslate} disabled={translating || !(note.bodyText || '').trim()}>
            {translating ? <><Spinner dark /> 翻译中</> : hasEn ? '重新翻译' : '译成英文'}
          </button>
          {hasEn && view === 'en' && (
            <div className="seg">
              <button className={style === 'idiomatic' ? 'on' : ''} onClick={() => setStyle('idiomatic')}>地道版</button>
              <button className={style === 'literal' ? 'on' : ''} onClick={() => setStyle('literal')}>直译版</button>
            </div>
          )}
          {canEdit && (
            <button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={() => onEditRequest?.(note)}>编辑</button>
          )}
          <button
            className="btn btn-sm btn-primary"
            style={{ marginLeft: canEdit ? 0 : 'auto' }}
            onClick={onClose}
          >
            关闭
          </button>
        </>
      )}
    >
      {view === 'chain' ? (
        <div className="chain-wrap">
          <div className="small muted" style={{ marginBottom: 14 }}>
            点左边箭头继续追一层（最多 5 层）；点任意一行，回到列表里的那篇。
          </div>
          <ChainTree root={{ id: note.id, links, backlinks }} dir="up" onOpen={goTo} />
          <ChainTree root={{ id: note.id, links, backlinks }} dir="down" onOpen={goTo} />
        </div>
      ) : view === 'zh' ? (
        <>
          <SafeHtml className={`note-body fs-${font}`} html={htmlWithTags(note.bodyHtml, note.tags)} />
          {note.images?.length > 0 && (
            <div className="note-imgs" style={{ marginTop: 14 }}>
              {note.images.map((im, i) => im.url ? <img key={i} src={im.url} alt="" /> : null)}
            </div>
          )}
          {(links.length > 0 || backlinks.length > 0) && (
            <div className="modal-links">
              <div className="modal-links-head">
                <span>关联的笔记</span>
              </div>
              {links.length === 0 && <div className="small muted">还没有指向别的笔记。</div>}
              {links.length > 0 && (
                <div className="link-row">
                  {links.map((l) => (
                    <button key={l.id} className="link-chip" onClick={() => goTo(l.id)} title={l.excerpt}>
                      <span className="link-chip-time">{shortTime(l.createdAt)}</span>
                      <span className="link-chip-text">{l.excerpt}</span>
                    </button>
                  ))}
                </div>
              )}
              {backlinks.length > 0 && (
                <>
                  <div className="small muted" style={{ margin: '14px 0 6px' }}>
                    被这 {backlinks.length} 篇提到
                  </div>
                  <div className="link-row">
                    {backlinks.map((l) => (
                      <button key={l.id} className="link-chip" onClick={() => goTo(l.id)} title={l.excerpt}>
                        <span className="link-chip-time">{shortTime(l.createdAt)}</span>
                        <span className="link-chip-text">{l.excerpt}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          {stale && (
            <div className="notice" style={{ marginBottom: 12 }}>
              原文已改动，<strong>这份译文对应的是旧版本</strong>。点「重新翻译」更新。
            </div>
          )}
          <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.85, fontSize: FONT_PX[font] }}>
            {translations[style] || '这个版本还没生成'}
          </div>
        </>
      )}
    </Modal>
  );
}

/* ---------------- 未分类批量加标签 ---------------- */
function BatchTagDialog({ open, count, tags, onClose, onSubmit }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) { setQ(''); setBusy(false); }
  }, [open]);

  const clean = q.trim().replace(/^#+/, '');
  const hits = tags
    .filter((t) => !clean || t.path.toLowerCase().includes(clean.toLowerCase()))
    .slice(0, 8);
  const exact = tags.some((t) => t.path === clean);

  const submit = async () => {
    if (!clean || busy) return;
    setBusy(true);
    try { await onSubmit(clean); } finally { setBusy(false); }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      head={<span>给 {count} 条未分类笔记加标签</span>}
      foot={(
        <>
          <button type="button" className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={submit} disabled={!clean || busy}>
            {busy ? <><Spinner /> 加标签</> : '加标签'}
          </button>
        </>
      )}
    >
      <input
        className="input"
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
        placeholder="#标签，输入新的也可以"
      />
      <div className="batch-sugg">
        {hits.map((t) => (
          <button
            type="button"
            key={t.path}
            className={`chip chip-tag ${clean === t.path ? 'on' : ''}`}
            onClick={() => setQ(t.path)}
          >
            #{t.path}<span className="cnt">{t.branch_count}</span>
          </button>
        ))}
      </div>
      <div className="small muted batch-hint">
        {clean ? (exact ? `加到已有标签 #${clean}` : `会新建标签 #${clean}`) : '输入或选择一个标签'}
      </div>
    </Modal>
  );
}

/* ---------------- 页面 ---------------- */
export default function Stream() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const tag = params.get('tag') || '';
  const untagged = params.get('untagged') === '1';
  const [items, setItems] = useState([]);
  const [week, setWeek] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);
  const [active, setActive] = useState(null);   // 正在看的笔记（详情/链路/译文）
  const [activeView, setActiveView] = useState('zh'); // 打开时停在正文还是链路
  const [editingId, setEditingId] = useState(null);   // 正在就地编辑的笔记
  const [deleting, setDeleting] = useState(null); // 待确认删除的笔记
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [tagsFlat, setTagsFlat] = useState([]);
  const [savedId, setSavedId] = useState(null);
  const [flashId, setFlashId] = useState(null);   // 从链路/关联跳过来的那篇，在列表里闪一下
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [batchOpen, setBatchOpen] = useState(false);
  const sentinel = useRef(null);
  const toast = useToast();
  const { refresh, boot, tagsVersion, bumpTags } = useApp();
  const trashDays = boot?.trashDays || 30;

  /** 从搜索/回顾点过来时带 ?note=id：直接打开那篇的详情（不一定在当前筛选里） */
  const noteParam = params.get('note') || '';
  useEffect(() => {
    if (!noteParam) return undefined;
    let alive = true;
    api.note(noteParam)
      .then((n) => { if (alive) { setActive(n); setActiveView('zh'); } })
      .catch((e) => { if (alive) toast(e.message, 'err'); });
    return () => { alive = false; };
  }, [noteParam]);

  const clearNoteParam = () => {
    if (!params.get('note')) return;
    const next = new URLSearchParams(params);
    next.delete('note');
    setParams(next, { replace: true });
  };

  const closeActive = () => {
    setActive(null);
    clearNoteParam();
  };

  const load = useCallback(async (reset) => {
    if (!reset && (!cursor || done)) return; // 防止首屏 observer 立刻触发导致重复拉第一页
    setLoading(true);
    try {
      const r = await api.notes({ tag, untagged: untagged ? 1 : '', cursor: reset ? '' : cursor, limit: 30 });
      setItems((prev) => (reset ? r.items : [...prev, ...r.items]));
      setCursor(r.nextCursor);
      setDone(!r.nextCursor);
    } finally { setLoading(false); }
  }, [tag, untagged, cursor, done]);

  useEffect(() => {
    api.homeWeek().then(setWeek).catch(() => {});
  }, []);

  useEffect(() => {
    setItems([]); setCursor(null); setDone(false);
    setSelectMode(false); setSelected(new Set()); setBatchOpen(false);
    load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tag, untagged]);

  // 标签增删后输入框的补全列表跟着刷新；不要跟筛选条件绑在一起，否则会重置列表
  useEffect(() => {
    api.tags().then((d) => setTagsFlat(d.flat)).catch(() => {});
  }, [tagsVersion]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => {
      if (es[0].isIntersecting && !loading && !done) load(false);
    }, { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [load, loading, done]);

  // 进编辑态把那张卡滚进视野（重排后高度会变，等一帧再滚）
  useEffect(() => {
    if (!editingId) return undefined;
    const t = setTimeout(() => {
      document.querySelector('.note-edit')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 80);
    return () => clearTimeout(t);
  }, [editingId]);

  const onCreated = (note) => {
    setItems((l) => [note, ...l]);
    setSavedId(note.id);
    setTimeout(() => setSavedId(null), 1200);
    api.homeWeek().then(setWeek).catch(() => {});
    refresh();
    api.tags().then((d) => setTagsFlat(d.flat)).catch(() => {});
  };

  /** 顺着关联（或链路里的一行）跳过去：列表里已经有的就滚过去并闪一下，没有的才在弹窗里读它 */
  const openNoteById = async (id) => {
    if (items.some((x) => x.id === id)) {
      setActive(null);
      clearNoteParam();
      setFlashId(id);
      window.setTimeout(() => {
        document.querySelector(`[data-note-id="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 80);
      window.setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 1900);
      return;
    }
    try {
      setActive(await api.note(id));
      setActiveView('zh');
    } catch (e) { toast(e.message, 'err'); }
  };

  const confirmDelete = async () => {
    if (!deleting || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await api.deleteNote(deleting.id);
      setItems((l) => l.filter((x) => x.id !== deleting.id));
      if (active?.id === deleting.id) setActive(null);
      setDeleting(null);
      toast(`已移入回收站，${trashDays} 天内可恢复`);
      refresh();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setDeletingBusy(false);
    }
  };

  const toggleSelect = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const selectAll = () => setSelected(new Set(items.map((n) => n.id)));

  const cancelSelect = () => {
    setSelectMode(false);
    setSelected(new Set());
    setBatchOpen(false);
  };

  const applyBatchTag = async (tag) => {
    const ids = [...selected];
    if (!ids.length) return;
    try {
      const r = await api.batchTags({ ids, add: [tag] });
      toast(`已给 ${r.notes} 条笔记加上 #${tag}`);
      setItems((l) => l.filter((n) => !selected.has(n.id)));
      setSelected(new Set());
      setSelectMode(false);
      setBatchOpen(false);
      refresh();
      bumpTags();
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  return (
    <div className={`page page-home ${selectMode ? 'batch-on' : ''}`}>
      {!tag && !untagged && (
        <section className="home-hero" aria-label="今天">
          <div className="hh-copy">
            <div className="hh-kicker"><i aria-hidden="true" /> {TODAY_LABEL} · 已记 {boot?.counts?.notes ?? 0} 条</div>
            <h1 className="hh-title">把想法，<br /><span className="hh-mark">摊在桌面上</span>。</h1>
            <p className="hh-sub">随手丢下一句。标签、关联和洞察，等它自己长出来再说。</p>
          </div>
          <div className="hh-sticker" aria-hidden="true">
            <b>{boot?.counts?.notes ?? 0}</b>
            <span>NOTES</span>
          </div>
        </section>
      )}

      {(tag || untagged) && <h1 className="sr-only">{untagged ? '未分类笔记' : `#${tag}`}</h1>}

      {(tag || untagged) && (
        <div className="stream-filter">
          <span className="stream-filter-k">正在看</span>
          <span className="stream-filter-tag">{untagged ? '未分类' : `#${tag}`}</span>
          <span className="stream-filter-count">{items.length} 条</span>
          <button type="button" className="stream-filter-clear" onClick={() => nav('/')}>回到全部</button>
        </div>
      )}

      <div className="composer-dock">
        <Composer onCreated={onCreated} tagsFlat={tagsFlat} />
      </div>

      {!tag && !untagged && <WeeklyCard data={week} />}

      {untagged && items.length > 0 && (
        <div className="batch-toolbar">
          <span className="small muted">
            {selectMode ? '勾选要加标签的笔记' : '未分类的笔记可以批量整理'}
          </span>
          {!selectMode && (
            <button type="button" className="btn btn-sm" onClick={() => setSelectMode(true)}>批量整理</button>
          )}
        </div>
      )}

      {!untagged && !tag && items.length === 0 && !loading && (
        <div className="empty">
          <h3>桌面还是空的</h3>
          写下第一句，或者先去 <a href="/import" className="ghost-link">把旧 flomo 搬进来</a>。
        </div>
      )}

      {untagged && !loading && items.length === 0 && (
        <div className="empty">
          <h3>抽屉合上了</h3>
          没有未分类的笔记，都整理好了。
        </div>
      )}

      {/* 不按天分组：每条卡片自己带「年月日 时分」，长列表往下滑也不会丢日期 */}
      <div className="note-wall">
      {items.map((n) => (
        <NoteCard
          key={n.id}
          note={n}
          tagsFlat={tagsFlat}
          editing={editingId === n.id}
          flash={flashId === n.id}
          selectable={selectMode}
          selected={selected.has(n.id)}
          onSelect={toggleSelect}
          onEdit={(x) => setEditingId(x.id)}
          onCancelEdit={() => setEditingId(null)}
          onSaved={(x) => {
            setItems((l) => l.map((it) => (it.id === x.id ? x : it)));
            setEditingId(null);
            api.tags().then((d) => setTagsFlat(d.flat)).catch(() => {});
            refresh();
          }}
          onDelete={setDeleting}
          onOpen={openNoteById}
          onChain={(x) => { setActiveView('chain'); setActive(x); }}
          onTranslate={(x) => { setActiveView('en'); setActive(x); }}
        />
      ))}
      </div>

      <div ref={sentinel} style={{ height: 1 }} />
      {loading && <div className="empty" style={{ padding: 24 }}><Spinner dark /></div>}
      {done && items.length > 0 && <div className="empty" style={{ padding: 26 }}>就这些，桌子见底了。</div>}

      {active && (
        <NoteModal
          key={active.id}
          note={active}
          canEdit={items.some((x) => x.id === active.id)}
          initialView={activeView}
          onClose={closeActive}
          onLocate={openNoteById}
          onPatched={(n) => {
            setActive(n);
            setItems((l) => l.map((x) => (x.id === n.id ? n : x)));
          }}
          onEditRequest={(n) => {
            setActive(null);
            // 能进弹窗的笔记一定在列表里（列表外的只在弹窗里读，不给编辑入口）
            setEditingId(n.id);
          }}
        />
      )}

      {selectMode && (
        <div className="batch-bar">
          <div className="batch-inner">
            <span className="batch-count">已选 <b>{selected.size}</b> 条</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={selectAll}>全选</button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setSelected(new Set())}
              disabled={!selected.size}
            >
              清空
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setBatchOpen(true)}
              disabled={!selected.size}
            >
              加标签
            </button>
            <button type="button" className="btn btn-sm" onClick={cancelSelect}>取消</button>
          </div>
        </div>
      )}

      <BatchTagDialog
        open={batchOpen}
        count={selected.size}
        tags={tagsFlat}
        onClose={() => setBatchOpen(false)}
        onSubmit={applyBatchTag}
      />

      <ConfirmDialog
        open={!!deleting}
        title="确认删除吗？"
        desc={(
          <>
            删除后 <b>{trashDays} 天</b>内在回收站可恢复，过期才会彻底清掉。
            {deleting?.bodyText ? (
              <div className="confirm-quote">{(deleting.bodyText || '').slice(0, 60)}{(deleting.bodyText || '').length > 60 ? '…' : ''}</div>
            ) : null}
          </>
        )}
        confirmText="删除"
        busy={deletingBusy}
        onCancel={() => { if (!deletingBusy) setDeleting(null); }}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
