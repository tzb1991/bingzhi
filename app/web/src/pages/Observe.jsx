import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, streamObserver } from '../api.js';
import { useToast, Spinner } from '../ui.jsx';
import { useApp } from '../App.jsx';
import InsightResult from '../components/InsightResult.jsx';

const WINDOWS = [
  { spec: 'all', label: '全部笔记' },
  { spec: 'week', label: '本周' },
  { spec: '7d', label: '近 7 天' },
  { spec: 'month', label: '本月' },
  { spec: '90d', label: '近 90 天' },
];

const RANGE_KEY = 'bingzhi.observe.range';

/** 每个类别一个线条图标，和文字一样细，不用彩色插画 */
const ICONS = {
  决策: (
    <>
      <path d="M12 4.5v14.5" /><path d="M8.6 19h6.8" /><path d="M4 8.6h16" />
      <path d="M7.3 8.6 4.2 14a3.1 3.1 0 0 0 6.2 0z" />
      <path d="M16.7 8.6 13.6 14a3.1 3.1 0 0 0 6.2 0z" />
    </>
  ),
  觉察: (
    <>
      <path d="M2.6 12S6.2 6.2 12 6.2 21.4 12 21.4 12 17.8 17.8 12 17.8 2.6 12 2.6 12z" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
  回顾: (
    <>
      <path d="M3.6 12a8.4 8.4 0 1 0 2.7-6.2" /><path d="M3.4 4.4V9h4.6" />
      <path d="M12 8.1v4.3l2.9 1.7" />
    </>
  ),
  灵感: (
    <>
      <path d="M9.3 18.4h5.4" /><path d="M10.3 21h3.4" />
      <path d="M12 3.4a6 6 0 0 0-3.5 10.9v2.3h7v-2.3A6 6 0 0 0 12 3.4z" />
    </>
  ),
};

const iconOf = (cat) => ICONS[cat] || ICONS.觉察;

/** 原生日期框默认只有点右边的小图标才弹日历；点输入框本身也弹。
 *  没有 showPicker 的浏览器保持原样，不报错。 */
const openDatePicker = (e) => {
  try { e.currentTarget.showPicker?.(); } catch { /* 已经打开或不支持，保持原生行为 */ }
};

const readSaved = () => {
  try { return JSON.parse(localStorage.getItem(RANGE_KEY)) || {}; } catch { return {}; }
};

/** AI 洞察：这里只有三件事——选视角、选范围、点分析。结果就是下面那段话。 */
export default function Observe() {
  const toast = useToast();
  const { boot } = useApp();
  const noKey = !boot?.hasKey;
  const [sp] = useSearchParams();
  const [saved] = useState(readSaved);

  // 报告页「换范围重跑」会带 ?window=&tags= 过来，优先于本机记住的范围
  const qWindow = sp.get('window') || '';
  const qTags = (sp.get('tags') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const qCustom = qWindow.startsWith('custom:') ? qWindow.split(':') : null;
  const initialWin = qCustom ? 'custom' : (qWindow || saved.win || 'all');

  const [observers, setObservers] = useState([]);
  const [flatTags, setFlatTags] = useState([]);
  const [win, setWin] = useState(initialWin);
  const [custom, setCustom] = useState({
    a: qCustom ? qCustom[1] : (saved.a || ''),
    b: qCustom ? qCustom[2] : (saved.b || ''),
  });
  const [tags, setTags] = useState(qTags.length ? qTags : (saved.tags || []));
  const [untagged, setUntagged] = useState(!!saved.untagged);
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [running, setRunning] = useState(null);
  const [buf, setBuf] = useState('');
  const [runWindow, setRunWindow] = useState('');
  const [result, setResult] = useState(null);
  const [err, setErr] = useState(null);
  const [phase, setPhase] = useState('');
  const popRef = useRef(null);
  const resultRef = useRef(null);
  const closerRef = useRef(null);

  useEffect(() => {
    Promise.all([api.observers(), api.tags()]).then(([o, t]) => {
      setObservers(o.items);
      setFlatTags(t.flat);
    });
    return () => closerRef.current?.();
  }, []);

  const windowSpec = win === 'custom'
    ? (custom.a && custom.b ? `custom:${custom.a}:${custom.b}` : '')
    : win;

  const tagKey = tags.join(',');

  // 选过的范围记在本机：下次进来还是这个范围，不用每次重选
  useEffect(() => {
    localStorage.setItem(RANGE_KEY, JSON.stringify({ win, a: custom.a, b: custom.b, tags, untagged }));
  }, [win, custom.a, custom.b, tagKey, untagged]);

  useEffect(() => {
    if (!windowSpec) { setScope(null); return undefined; }
    let alive = true;
    api.scope({ window: windowSpec, tags, untagged })
      .then((r) => { if (alive) setScope(r); })
      .catch(() => { if (alive) setScope(null); });
    return () => { alive = false; };
  }, [windowSpec, tagKey, untagged]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!popRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (running || result) {
      const t = setTimeout(() => resultRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [running, result]);

  const focusText = useMemo(() => {
    if (untagged) return '未分类的笔记';
    if (tags.length === 1) return `#${tags[0]}`;
    if (tags.length > 1) return `${tags.length} 个标签`;
    return '全部笔记';
  }, [tags, untagged]);

  const selected = observers.find((o) => o.id === selectedId) || null;

  const start = () => {
    if (!selected || running) return;
    if (noKey) { toast('还没配 DeepSeek Key，去设置里填一个就能跑洞察', 'err'); return; }
    if (!scope || !windowSpec) { toast('还在数这个范围有多少条，稍等一下', 'err'); return; }
    if (!scope.noteCount) {
      toast('这个范围里还没有笔记，换一个范围或先去记一条', 'err');
      setOpen(true);
      return;
    }

    setRunning(selected);
    setBuf('');
    setRunWindow('');
    setResult(null);
    setErr(null);
    setPhase('');

    let label = '';
    closerRef.current = streamObserver(selected.id, { window: windowSpec, tags, untagged }, {
      meta: (m) => { label = m.window?.label || ''; setRunWindow(label); },
      progress: (m) => {
        if (m.phase === 'prescan') setPhase(`正在数一遍触发源（${m.batch}/${m.total}）`);
        else if (m.phase === 'batch') setPhase(`正在读第 ${m.batch}/${m.total} 批`);
        else setPhase('');
      },
      delta: (m) => setBuf((b) => b + m.text),
      done: (m) => {
        closerRef.current = null;
        setRunning(null);
        setPhase('');
        setResult({
          text: m.text || '',
          observerName: selected.name,
          windowLabel: label,
          at: new Date().toISOString(),
        });
      },
      error: (m) => {
        closerRef.current = null;
        setRunning(null);
        setPhase('');
        setErr(m.message || '这次没跑成');
      },
    });
  };

  const toggleTag = (path) => {
    setUntagged(false);
    setTags((l) => (l.includes(path) ? l.filter((x) => x !== path) : [...l, path]));
  };

  const n = scope ? scope.noteCount : null;

  return (
    <div className="page page-wide">
      <div className="obs-hero">
        <div className="obs-kicker">AI 洞察</div>
        <h1 className="obs-title">选一个视角，读<em>这段时间</em></h1>
        <p className="obs-sub">它读完这段时间的全部笔记，写一段有组织的判断。不是聊天，也不是摘要。</p>
      </div>

      <div className="obs-scope">
        <button
          type="button"
          className={`scope-trigger ${open ? 'on' : ''}`}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <span className="scope-trigger-label">范围</span>
          <span className="scope-trigger-value">{focusText}</span>
          <span className="scope-trigger-count">{n == null ? '—' : `${n} 条`}</span>
          <span className="scope-trigger-caret" aria-hidden="true">{open ? '收起' : '修改'}</span>
        </button>

        {running && <span className="obs-running"><Spinner dark /> {phase || '正在读这些笔记'}</span>}

        {open && (
          <div className="scope-pop" ref={popRef}>
            <div className="scope-row">
              <span className="scope-lab">时间</span>
              <div className="seg">
                {WINDOWS.map((w) => (
                  <button key={w.spec} className={win === w.spec ? 'on' : ''} onClick={() => setWin(w.spec)}>{w.label}</button>
                ))}
                <button className={win === 'custom' ? 'on' : ''} onClick={() => setWin('custom')}>自定义</button>
              </div>
            </div>

            {win === 'custom' && (
              <div className="scope-row">
                <span className="scope-lab" />
                <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  <input className="input" type="date" style={{ width: 148 }} value={custom.a} onClick={openDatePicker} onChange={(e) => setCustom({ ...custom, a: e.target.value })} />
                  <span className="muted">~</span>
                  <input className="input" type="date" style={{ width: 148 }} value={custom.b} onClick={openDatePicker} onChange={(e) => setCustom({ ...custom, b: e.target.value })} />
                </span>
              </div>
            )}

            <div className="scope-row" style={{ alignItems: 'flex-start' }}>
              <span className="scope-lab" style={{ paddingTop: 4 }}>标签</span>
              <div className="scope-tags">
                <span
                  className={`chip ${untagged ? 'chip-tag' : ''}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => { setUntagged((v) => !v); setTags([]); }}
                >未分类</span>
                {flatTags.map((t) => {
                  const on = tags.includes(t.path);
                  return (
                    <span
                      key={t.path}
                      className={`chip ${on ? 'chip-tag' : ''}`}
                      style={{ cursor: 'pointer' }}
                      onClick={() => toggleTag(t.path)}
                    >#{t.path}<span style={{ opacity: 0.55, marginLeft: 4 }}>{t.branch_count}</span></span>
                  );
                })}
                <span className="small muted" style={{ alignSelf: 'center' }}>不选就是全部</span>
              </div>
            </div>

            <div className="scope-foot">
              <span className="small muted">
                {scope
                  ? `${scope.actualStart || ''} ~ ${scope.actualEnd || ''} · ${scope.noteCount} 条 · ${scope.days} 天`
                  : '这个范围还没有笔记'}
              </span>
              <button className="btn btn-sm btn-primary" onClick={() => setOpen(false)}>好了</button>
            </div>
          </div>
        )}
      </div>

      {noKey && (
        <div className="notice notice-info">
          还没有配置 DeepSeek Key。记笔记、搜索、回顾、统计都不需要它；想跑洞察，去 <a href="/settings" className="ghost-link">设置</a> 填一个。
        </div>
      )}

      <div className="obs-grid">
        {observers.map((o) => {
          const busy = running?.id === o.id;
          const on = selectedId === o.id;
          return (
            <button
              key={o.id}
              type="button"
              aria-pressed={on}
              className={`obs-card ${on ? 'selected' : ''} ${busy ? 'busy' : ''} ${running && !busy ? 'dim' : ''} ${noKey ? 'dim' : ''}`}
              onClick={() => setSelectedId(o.id)}
              disabled={!!running || noKey}
            >
              <span className="obs-ico" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  {iconOf(o.category)}
                </svg>
              </span>
              <span className="obs-body">
                <span className="obs-cat">{o.category}</span>
                <span className="obs-name">{o.name}</span>
                <span className="obs-line">{o.oneLiner}</span>
                <span className="obs-foot">
                  <em>{on ? '已选' : '选它'}</em>
                </span>
              </span>
              {busy && <span className="obs-busy"><Spinner /></span>}
            </button>
          );
        })}
        {!observers.length && <div className="empty">还没有可用的视角</div>}
      </div>

      <div className="obs-run">
        <button
          type="button"
          className="btn btn-primary obs-run-btn"
          onClick={start}
          disabled={!selected || !!running || noKey || !scope || n === 0}
        >
          {running ? <><Spinner dark /> 正在分析…</> : '开始分析'}
        </button>
        <span className="small muted">
          {selected
            ? `${selected.name} · ${focusText} · ${n == null ? '—' : `${n} 条笔记`}`
            : '先选一个视角'}
          {n === 0 ? ' · 这个范围里还没有笔记' : ''}
        </span>
      </div>

      {err && <div className="notice" style={{ marginTop: 16 }}><strong>没跑成：</strong>{err}</div>}

      {(running || result) && (
        <section className="obs-result" ref={resultRef}>
          <InsightResult
            text={running ? buf : result.text}
            observer={running ? running.name : result.observerName}
            windowLabel={running ? runWindow : result.windowLabel}
            createdAt={running ? '' : result.at}
            streaming={!!running}
          />
          {!running && result && <p className="obs-result-note">已存入历史洞察</p>}
        </section>
      )}
    </div>
  );
}
