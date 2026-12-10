import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { fmtDateTime, Spinner, useToast, PageHero } from '../ui.jsx';
import { rangeStart } from '../dates.js';
import { NoteModal } from './Stream.jsx';

const RANGES = [
  { key: 'all', label: '全部' },
  { key: '7', label: '近 7 天' },
  { key: '30', label: '近 30 天' },
  { key: '90', label: '近 90 天' },
  { key: 'year', label: '今年' },
];

const SearchIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
    <circle cx="10.8" cy="10.8" r="6.4" />
    <path d="m15.6 15.6 4.2 4.2" />
  </svg>
);

/** 把命中词包成 <mark>，不拼 innerHTML：用户输入里的尖括号不会被当成标签 */
function Highlight({ text, term }) {
  const s = String(text || '');
  const t = String(term || '');
  if (!t) return s;
  const lower = s.toLowerCase();
  const needle = t.toLowerCase();
  const out = [];
  let from = 0;
  let at = 0;
  while ((at = lower.indexOf(needle, from)) >= 0) {
    if (at > from) out.push(s.slice(from, at));
    out.push(<mark key={at}>{s.slice(at, at + t.length)}</mark>);
    from = at + t.length;
  }
  if (from < s.length) out.push(s.slice(from));
  return out;
}

/** 命中处前后各留一点上下文；没命中（比如只命中标签）就从开头截 */
function snippetOf(text, term) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '（仅图片）';
  const len = 190;
  if (!term) return flat.length > len ? `${flat.slice(0, len)}…` : flat;
  const at = flat.toLowerCase().indexOf(String(term).toLowerCase());
  if (at < 0) return flat.length > len ? `${flat.slice(0, len)}…` : flat;
  const start = Math.max(0, at - 56);
  const end = Math.min(flat.length, start + len);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

function SearchHit({ note, term, onOpen }) {
  const tags = note.tags || [];
  return (
    <article
      className="search-hit"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(note)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(note); }
      }}
    >
      <div className="search-hit-head">
        <span className="note-time">{fmtDateTime(note.createdAt)}</span>
        {tags.map((t) => (
          <span key={t} className="chip chip-tag">
            #<Highlight text={t} term={term} />
          </span>
        ))}
        {note.images?.length > 0 && <span className="chip">图 {note.images.length}</span>}
      </div>
      <p className="search-snippet">
        <Highlight text={snippetOf(note.bodyText, term)} term={term} />
      </p>
      {note.links?.length > 0 && <span className="small muted">关联 {note.links.length} 篇</span>}
    </article>
  );
}

export default function Search() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const urlQ = params.get('q') || '';
  const tag = params.get('tag') || '';
  const range = RANGES.some((r) => r.key === params.get('range')) ? params.get('range') : 'all';

  const [q, setQ] = useState(urlQ);
  const [debouncedQ, setDebouncedQ] = useState(urlQ);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [tags, setTags] = useState([]);
  const [active, setActive] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => { api.tags().then((d) => setTags(d.flat)).catch(() => {}); }, []);

  // 打字防抖；Enter 会直接提交，不等这 250ms
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  // 浏览器前进/后退、或从别处带参数进来时，输入框跟着 URL 走
  useEffect(() => {
    setQ(urlQ);
    setDebouncedQ(urlQ);
  }, [urlQ]);

  // 搜索词进 URL：刷新/分享/后退都能复原同一次搜索
  useEffect(() => {
    if (debouncedQ === (params.get('q') || '')) return;
    const next = new URLSearchParams(params);
    if (debouncedQ) next.set('q', debouncedQ); else next.delete('q');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ]);

  const from = useMemo(() => rangeStart(range), [range]);
  const hasFilter = !!debouncedQ || !!tag || range !== 'all';

  useEffect(() => {
    if (!hasFilter) {
      setItems([]); setTotal(0); setErr(''); setLoading(false);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setErr('');
    api.notes({ q: debouncedQ, tag, from, limit: 100 })
      .then((r) => {
        if (!alive) return;
        setItems(r.items || []);
        setTotal(r.total ?? (r.items || []).length);
      })
      .catch((e) => {
        if (!alive) return;
        setItems([]); setTotal(0); setErr(e.message);
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [debouncedQ, tag, from, hasFilter]);

  const update = (key, value) => {
    const next = new URLSearchParams(params);
    const typed = q.trim();
    if (typed) next.set('q', typed); else next.delete('q');
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  const clearAll = () => {
    setQ('');
    setDebouncedQ('');
    setParams(new URLSearchParams(), { replace: true });
    inputRef.current?.focus();
  };

  /** 链路里点另一篇：就地换详情，不离开搜索结果 */
  const openChain = async (id) => {
    try { setActive(await api.note(id)); } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <div className="page">
      <PageHero
        kicker="SEARCH · 找一句话"
        title="搜索"
        desc={hasFilter
          ? (loading ? '正在翻……' : `在正文和标签里找到 ${total} 条`)
          : '正文和标签一起搜。想不起来原话，就搜个更短的词。'}
        doodle="arrow"
      />

      <div className="search-bar">
        <span className="search-ico"><SearchIcon /></span>
        <input
          ref={inputRef}
          className="search-input"
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); setDebouncedQ(q.trim()); }
            if (e.key === 'Escape') { setQ(''); setDebouncedQ(''); inputRef.current?.blur(); }
          }}
          placeholder="搜正文、标签…"
          spellCheck={false}
        />
        {q && (
          <button
            type="button"
            className="search-clear"
            aria-label="清空搜索词"
            onClick={() => { setQ(''); setDebouncedQ(''); inputRef.current?.focus(); }}
          >
            ×
          </button>
        )}
      </div>

      <div className="search-filters">
        <select
          className="input search-select"
          value={tag}
          onChange={(e) => update('tag', e.target.value)}
          aria-label="按标签筛选"
        >
          <option value="">全部标签</option>
          {tags.map((t) => (
            <option key={t.path} value={t.path}>#{t.path}（{t.branch_count}）</option>
          ))}
        </select>

        <div className="seg search-range">
          {RANGES.map((r) => (
            <button
              key={r.key}
              className={range === r.key ? 'on' : ''}
              onClick={() => update('range', r.key === 'all' ? '' : r.key)}
            >
              {r.label}
            </button>
          ))}
        </div>

        {(tag || range !== 'all') && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={clearAll}>重置</button>
        )}
      </div>

      {err && <div className="notice"><strong>搜索失败：</strong>{err}</div>}

      {loading && <div className="empty" style={{ padding: 32 }}><Spinner dark /></div>}

      {!loading && !hasFilter && (
        <div className="search-empty">
          <p>输入关键词，或从一个标签开始。</p>
          <div className="search-sugg">
            {tags.slice(0, 10).map((t) => (
              <button
                type="button"
                key={t.path}
                className="chip chip-tag"
                onClick={() => update('tag', t.path)}
              >
                #{t.path}
              </button>
            ))}
          </div>
          <p className="small muted">⌘K 随时回到这里；正文和标签会一起搜。</p>
        </div>
      )}

      {!loading && hasFilter && !err && items.length === 0 && (
        <div className="empty">
          <h3>没有找到</h3>
          试试更短的关键词，或去掉标签、放宽时间范围。
        </div>
      )}

      {!loading && items.length > 0 && (
        <>
          <div className="search-list">
            {items.map((n) => <SearchHit key={n.id} note={n} term={debouncedQ} onOpen={setActive} />)}
          </div>
          {total > items.length && (
            <div className="small muted" style={{ padding: '12px 2px' }}>
              共 {total} 条，先显示前 {items.length} 条。把关键词写具体一点能收窄。
            </div>
          )}
        </>
      )}

      {active && (
        <NoteModal
          key={active.id}
          note={active}
          canEdit={false}
          onClose={() => setActive(null)}
          onLocate={openChain}
        />
      )}
    </div>
  );
}
