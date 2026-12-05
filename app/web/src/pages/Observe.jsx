import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, streamObserver, streamDiagnosis } from '../api.js';
import { useToast, Spinner } from '../ui.jsx';
import { useApp } from '../App.jsx';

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

const dxTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function DxCard({ card, index }) {
  return (
    <article className="dx-card">
      <div className="dx-card-head">
        <span className="dx-num">{String(index + 1).padStart(2, '0')}</span>
        <h3>{card.title}</h3>
        <span className="dx-tag">{card.layer}</span>
        <span className="dx-conf">置信度 {card.confidence}</span>
      </div>
      <p className="dx-statement">{card.statement}</p>
      <dl className="dx-rows">
        <div><dt>代价</dt><dd>{card.cost}</dd></div>
        <div><dt>反例</dt><dd>{card.counter}</dd></div>
        <div><dt>证伪</dt><dd>{card.falsify}</dd></div>
        <div><dt>实验</dt><dd>
          {card.experiment.plan}
          {card.experiment.metric ? <span className="dx-metric"> · 观察：{card.experiment.metric}</span> : null}
          <span className="dx-metric"> · {card.experiment.checkAfterDays} 天后复检</span>
        </dd></div>
        {card.blindspot ? <div><dt>盲区</dt><dd>{card.blindspot}</dd></div> : null}
      </dl>
      <div className="dx-ev">
        {card.evidence.map((e) => (
          <div key={`${e.no}-${e.noteId}`} className="dx-ev-row">
            <span className="dx-ev-no">[{e.no}]</span>
            <span className="dx-ev-q">「{e.quote}」</span>
            <span className="dx-ev-d">{e.date}</span>
          </div>
        ))}
      </div>
    </article>
  );
}

const readSaved = () => {
  try { return JSON.parse(localStorage.getItem(RANGE_KEY)) || {}; } catch { return {}; }
};

export default function Observe() {
  const nav = useNavigate();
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
  const [latest, setLatest] = useState(null);
  const [win, setWin] = useState(initialWin);
  const [custom, setCustom] = useState({
    a: qCustom ? qCustom[1] : (saved.a || ''),
    b: qCustom ? qCustom[2] : (saved.b || ''),
  });
  const [tags, setTags] = useState(qTags.length ? qTags : (saved.tags || []));
  const [untagged, setUntagged] = useState(!!saved.untagged);
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState(null);
  const [running, setRunning] = useState(null);
  const [progress, setProgress] = useState(null);
  const [buf, setBuf] = useState('');
  const [err, setErr] = useState(null);
  const [dx, setDx] = useState(null);
  const [dxRunning, setDxRunning] = useState(false);
  const [dxStage, setDxStage] = useState('');
  const [dxErr, setDxErr] = useState(null);
  const popRef = useRef(null);
  const liveRef = useRef(null);

  useEffect(() => {
    Promise.all([api.observers(), api.tags()]).then(([o, t]) => {
      setObservers(o.items);
      setFlatTags(t.flat);
    });
    api.weekly().then((d) => setLatest(d.latestReport)).catch(() => {});
    api.diagnosisLatest().then((d) => { if (d) setDx(d); }).catch(() => {});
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

  const focusText = useMemo(() => {
    if (untagged) return '未分类的笔记';
    if (tags.length === 1) return `#${tags[0]}`;
    if (tags.length > 1) return `${tags.length} 个标签`;
    return '全部笔记';
  }, [tags, untagged]);

  const start = (o) => {
    if (running) return;
    if (noKey) { toast('还没配 DeepSeek Key，去设置里填一个就能跑洞察', 'err'); return; }
    if (!scope) { toast('还在数这个范围有多少条，稍等一下', 'err'); return; }
    if (scope.noteCount < o.minNotes) {
      toast(`这个范围只有 ${scope.noteCount} 条，「${o.name}」至少要 ${o.minNotes} 条`, 'err');
      setOpen(true);
      return;
    }
    setRunning(o.id); setBuf(''); setErr(null); setProgress(null);
    streamObserver(o.id, { window: windowSpec, tags, untagged }, {
      meta: (m) => setProgress({ batch: 1, total: m.batches || 1 }),
      progress: (m) => setProgress({ batch: m.batch, total: m.total }),
      delta: (m) => setBuf((b) => b + m.text),
      done: (m) => { setRunning(null); nav(`/reports/${m.reportId}`); },
      error: (m) => { setRunning(null); setErr(m.message); },
    });
    setTimeout(() => liveRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 80);
  };

  const runDiagnosis = () => {
    if (dxRunning || !windowSpec) return;
    setDxRunning(true);
    setDxErr(null);
    setDxStage('正在读信号…');
    streamDiagnosis({ window: windowSpec, tags, untagged }, {
      stage: (m) => setDxStage(m.message || '诊断中…'),
      done: (m) => { setDx(m.diagnosis); setDxRunning(false); setDxStage(''); },
      error: (m) => { setDxErr(m.message || '诊断失败'); setDxRunning(false); setDxStage(''); },
    });
  };

  const toggleTag = (path) => {
    setUntagged(false);
    setTags((l) => (l.includes(path) ? l.filter((x) => x !== path) : [...l, path]));
  };

  return (
    <div className="page page-wide">
      <div className="obs-hero">
        <div className="obs-hero-top">
          <div>
            <div className="obs-kicker">AI 洞察</div>
            <h1 className="obs-title">选择任意视角，开始<em>洞察</em></h1>
            <p className="obs-sub">每个视角读一段时间里的全部笔记，写出带证据和反例的结论；不是聊天，也不是摘要。</p>
          </div>
          <button type="button" className="btn btn-sm obs-history" onClick={() => nav('/reports')}>
            历史洞察 · {boot?.counts?.reports ?? 0}
          </button>
        </div>

        <div className="obs-scope">
          <span><b>{scope ? scope.noteCount : '—'}</b> 条笔记</span>
          <span className="sep">/</span>
          <span><b>{scope ? scope.tagCount : '—'}</b> 标签</span>
          <span className="sep">/</span>
          <span><b>{scope ? scope.days : '—'}</b> 天</span>
          <button className={`scope-edit ${open ? 'on' : ''}`} onClick={() => setOpen((v) => !v)}>
            {open ? '收起' : '修改范围'}
          </button>
          {scope?.actualStart && (
            <span className="obs-span">{scope.actualStart} ~ {scope.actualEnd}</span>
          )}
          {running && <span className="obs-running"><Spinner dark /> 正在归纳</span>}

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
                    <input className="input" type="date" style={{ width: 148 }} value={custom.a} onChange={(e) => setCustom({ ...custom, a: e.target.value })} />
                    <span className="muted">~</span>
                    <input className="input" type="date" style={{ width: 148 }} value={custom.b} onChange={(e) => setCustom({ ...custom, b: e.target.value })} />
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
                  {scope ? `这一份：${focusText} · ${scope.noteCount} 条 · ${scope.days} 天` : '这个范围还没有笔记'}
                </span>
                <button className="btn btn-sm btn-primary" onClick={() => setOpen(false)}>好了</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {noKey && (
        <div className="notice notice-info">
          还没有配置 DeepSeek Key。记笔记、搜索、回顾、统计都不需要它；想跑观察器，去 <a href="/settings" className="ghost-link">设置</a> 填一个。
        </div>
      )}

      <div className="obs-grid">
        {observers.map((o) => {
          const busy = running === o.id;
          const short = scope && scope.noteCount < o.minNotes;
          return (
            <button
              key={o.id}
              className={`obs-card ${busy ? 'busy' : ''} ${running && !busy ? 'dim' : ''} ${noKey ? 'dim' : ''} ${short ? 'short' : ''}`}
              onClick={() => start(o)}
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
                <span className="obs-line">{busy ? '正在读这些笔记，归纳中…' : o.oneLiner}</span>
                <span className="obs-foot">{o.minNotes} 条起 · <em>开始洞察</em> →</span>
              </span>
              {busy && <span className="obs-busy"><Spinner /></span>}
            </button>
          );
        })}
        {!observers.length && <div className="empty">还没有可用的视角</div>}
      </div>

      <section className="dx">
        <div className="dx-head">
          <div>
            <div className="obs-kicker">综合诊断 <span className="dx-beta">实验</span></div>
            <h2>看见模式，也看见盲区</h2>
            <p className="dx-sub">把信号、历史结论和原文放在一起，给 1–3 张可证伪的假设卡：代价、反例、置信度、证伪条件，和一个本周能做的小实验。</p>
          </div>
          <div className="dx-acts">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!!running || dxRunning || noKey || !scope || scope.noteCount < 8}
              onClick={runDiagnosis}
            >
              {dxRunning ? <><Spinner dark /> {dxStage || '诊断中…'}</> : '开始诊断'}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => nav('/hypotheses')}>假设库</button>
          </div>
        </div>

        {dxErr && <div className="notice" style={{ marginTop: 12 }}><strong>没跑成：</strong>{dxErr}</div>}

        {dx && (
          <div className="dx-out">
            <div className="dx-meta">
              {dx.windowLabel} · {dx.noteCount} 条 · {dxTime(dx.createdAt)} 生成
              {dx.hypotheses ? <span> · 新入库 {dx.hypotheses} 条假设</span> : null}
              {dx.issues?.length ? <span className="dx-issues"> · 丢弃 {dx.issues.length} 项不合格内容</span> : null}
            </div>
            <div className="dx-cards">
              {dx.cards.map((c, i) => <DxCard key={`${c.title}-${i}`} card={c} index={i} />)}
            </div>
            {(dx.blindspots?.length > 0 || dx.question) && (
              <div className="dx-foot">
                {dx.blindspots?.length > 0 && (
                  <div className="dx-blind">
                    <b>这份样本没照到的地方</b>
                    <ul>{dx.blindspots.map((b) => <li key={b}>{b}</li>)}</ul>
                  </div>
                )}
                {dx.question && <p className="dx-question">{dx.question}</p>}
              </div>
            )}
          </div>
        )}

        {!dx && !dxRunning && (
          <p className="small muted" style={{ marginTop: 6 }}>
            第一次要十几秒：先读信号，再找模式和盲区。结论会存下来，下次进来直接看到。
          </p>
        )}
      </section>

      {latest?.observations?.length > 0 && (
        <section className="obs-latest">
          <div className="obs-latest-head">
            <div>
              <div className="obs-kicker">最近一份洞察</div>
              <h2>{latest.title}</h2>
              <span className="obs-latest-meta">{latest.windowLabel} · {latest.createdAt.slice(0, 16)}</span>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => nav(`/reports/${latest.id}`)}>
              继续读 →
            </button>
          </div>
          <div className="obs-latest-list">
            {latest.observations.map((o) => (
              <button
                type="button"
                key={o.id}
                className="obs-latest-row"
                onClick={() => nav(`/reports/${latest.id}`)}
              >
                <span className="obs-latest-num">{String(o.seq).padStart(2, '0')}</span>
                <span className="obs-latest-conc">{o.conclusion || o.title}</span>
              </button>
            ))}
          </div>
          {latest.question && <p className="obs-latest-q">{latest.question}</p>}
        </section>
      )}

      {!running && scope && scope.noteCount === 0 && (
        <div className="small muted" style={{ marginTop: 14 }}>
          这个范围里没有笔记。点「修改范围」换成全部笔记，或者去掉标签聚焦。
        </div>
      )}

      {err && <div className="notice" style={{ marginTop: 16 }}><strong>没跑成：</strong>{err}</div>}

      {running && (
        <div className="obs-live" ref={liveRef}>
          <div className="obs-live-head">
            <Spinner dark />
            <span>正在读 {scope?.noteCount ?? ''} 条笔记（{focusText}）
              {progress && progress.total > 1 ? ` · 第 ${progress.batch}/${progress.total} 批` : ''}
              ，边读边写，首段通常十几秒</span>
          </div>
          <div className="streaming blink">{buf || '…'}</div>
        </div>
      )}
    </div>
  );
}
