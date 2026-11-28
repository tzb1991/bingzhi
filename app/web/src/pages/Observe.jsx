import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, streamObserver } from '../api.js';
import { useToast, Spinner } from '../ui.jsx';

const WINDOWS = [
  { spec: 'week', label: '本周' },
  { spec: '7d', label: '近 7 天' },
  { spec: 'month', label: '本月' },
  { spec: '90d', label: '近 90 天' },
  { spec: 'all', label: '全部时间' },
];

export default function Observe() {
  const nav = useNavigate();
  const toast = useToast();
  const [observers, setObservers] = useState([]);
  const [flatTags, setFlatTags] = useState([]);
  const [obsId, setObsId] = useState('');
  const [win, setWin] = useState('90d');
  const [custom, setCustom] = useState({ a: '', b: '' });
  const [tags, setTags] = useState([]);
  const [untagged, setUntagged] = useState(false);
  const [est, setEst] = useState(null);
  const [running, setRunning] = useState(false);
  const [buf, setBuf] = useState('');
  const [err, setErr] = useState(null);

  useEffect(() => {
    Promise.all([api.observers(), api.tags()]).then(([o, t]) => {
      setObservers(o.items);
      setFlatTags(t.flat);
      if (o.items[0]) setObsId(o.items[0].id);
    });
  }, []);

  const windowSpec = win === 'custom'
    ? (custom.a && custom.b ? `custom:${custom.a}:${custom.b}` : '')
    : win;

  const refreshEst = useCallback(async () => {
    if (!obsId || !windowSpec) return;
    try {
      const r = await api.estimate(obsId, { window: windowSpec, tags, untagged });
      setEst(r);
    } catch (e) { setEst(null); }
  }, [obsId, windowSpec, tags, untagged]);

  useEffect(() => { setEst(null); refreshEst(); }, [refreshEst]);

  const obs = useMemo(() => observers.find((o) => o.id === obsId), [observers, obsId]);

  const pickObs = (id) => {
    setObsId(id);
    setTags([]);
    setUntagged(false);
  };

  const run = () => {
    if (!est || est.belowMin || est.overLimit) return;
    setRunning(true); setBuf(''); setErr(null);
    let reportId = null;
    streamObserver(obsId, { window: windowSpec, tags, untagged }, {
      meta: (m) => { reportId = m.reportId; },
      delta: (m) => setBuf((b) => b + m.text),
      done: (m) => {
        setRunning(false);
        nav(`/reports/${m.reportId}`);
      },
      error: (m) => {
        setRunning(false);
        setErr(m.message);
        if (reportId) toast('报告未完成，已保留部分内容', 'err');
      },
    });
  };

  return (
    <div className="page page-wide">
      <div className="page-head">
        <div className="page-title">观察台</div>
        <div className="page-desc">选一个视角，读一段时间里的全部笔记</div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12, marginBottom: 22 }}>
        {observers.map((o) => (
          <div
            key={o.id}
            className={`obs-card ${o.id === obsId ? 'on' : ''}`}
            onClick={() => pickObs(o.id)}
          >
            <span className="obs-cat">{o.category}</span>
            <div className="obs-name">{o.name}</div>
            <div className="obs-line">{o.oneLiner}</div>
            {o.dataHint && <div className="small muted" style={{ marginTop: 8 }}>{o.dataHint}</div>}
          </div>
        ))}
        {!observers.length && <div className="empty">还没有可用的观察器</div>}
      </div>

      {obs && (
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="field-row">
            <span className="field-label">时间范围</span>
            <div className="seg">
              {WINDOWS.map((w) => (
                <button key={w.spec} className={win === w.spec ? 'on' : ''} onClick={() => setWin(w.spec)}>{w.label}</button>
              ))}
              <button className={win === 'custom' ? 'on' : ''} onClick={() => setWin('custom')}>自定义</button>
            </div>
            {win === 'custom' && (
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <input className="input" type="date" style={{ width: 150 }} value={custom.a} onChange={(e) => setCustom({ ...custom, a: e.target.value })} />
                <span className="muted">~</span>
                <input className="input" type="date" style={{ width: 150 }} value={custom.b} onChange={(e) => setCustom({ ...custom, b: e.target.value })} />
              </span>
            )}
          </div>

          <div className="field-row" style={{ alignItems: 'flex-start' }}>
            <span className="field-label" style={{ paddingTop: 3 }}>聚焦标签</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flex: 1 }}>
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
                    onClick={() => {
                      setUntagged(false);
                      setTags((l) => (on ? l.filter((x) => x !== t.path) : [...l, t.path]));
                    }}
                  >#{t.path} <span style={{ opacity: 0.6 }}>{t.branch_count}</span></span>
                );
              })}
              <span className="small muted" style={{ alignSelf: 'center' }}>不选=全部</span>
            </div>
          </div>

          {est && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--line-2)' }}>
                <div className="est">
                  <b>{est.noteCount}</b> 条 · 约 <b>{est.chars.toLocaleString()}</b> 字 · 约 <b>{est.estTokens.toLocaleString()}</b> token
                </div>
                <div className="small muted" style={{ marginLeft: 'auto' }}>
                  实际覆盖 {est.actualStart || '—'} ~ {est.actualEnd || '—'}
                </div>
                <button
                  className="btn btn-accent"
                  onClick={run}
                  disabled={running || est.belowMin || est.overLimit}
                >
                  {running ? <><Spinner /> 生成中</> : '开始生成'}
                </button>
              </div>

              {est.belowMin && (
                <div className="notice" style={{ marginTop: 12, marginBottom: 0 }}>
                  <strong>这个范围只有 {est.noteCount} 条，看不出模式。</strong>
                  「{obs.name}」至少需要 {est.minNotes} 条。换一个更大的时间范围，或者去掉标签聚焦。
                </div>
              )}
              {est.overLimit && (
                <div className="notice" style={{ marginTop: 12, marginBottom: 0 }}>
                  <strong>{est.chars.toLocaleString()} 字，超过单次分析上限 8 万字。</strong>
                  缩小时间范围再跑（分批归纳属于下一版能力）。
                </div>
              )}
              {est.sameRuns > 0 && (
                <div className="notice notice-info" style={{ marginTop: 12, marginBottom: 0 }}>
                  这个范围已经跑过 {est.sameRuns} 次。同一批笔记能支撑的角度有限，
                  <strong>换范围或换观察器才有新东西</strong>，重跑同一范围大概率是重复。
                </div>
              )}
              {est.warnings.map((w, i) => (
                <div key={i} className="notice" style={{ marginTop: 10, marginBottom: 0 }}>{w}</div>
              ))}
            </>
          )}
        </div>
      )}

      {err && <div className="notice"><strong>没跑成：</strong>{err}</div>}

      {running && (
        <div>
          <div className="small muted" style={{ marginBottom: 8 }}>正在读笔记并归纳，首字通常 5 秒内出现…</div>
          <div className="streaming blink">{buf || '…'}</div>
        </div>
      )}
    </div>
  );
}
