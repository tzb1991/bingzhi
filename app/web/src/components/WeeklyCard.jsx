import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';

const HIDE_KEY = 'bingzhi.weekly.hide';

/**
 * 首页「本周」卡：把分析和回顾变成一次点击。
 * 有到期假设时第一优先回答；没有时给 30 秒回顾和一次诊断。
 */
export default function WeeklyCard({ data }) {
  const nav = useNavigate();
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; }
  });

  if (!data || (!data.notes && !data.dueCount)) return null;

  const toggle = (v) => {
    setHidden(v);
    try { localStorage.setItem(HIDE_KEY, v ? '1' : '0'); } catch { /* 本地存储不可用就只在本次生效 */ }
  };

  if (hidden) {
    return (
      <button type="button" className="wk-strip" onClick={() => toggle(false)}>
        本周 · {data.notes} 条{data.dueCount ? ` · ${data.dueCount} 条假设到期` : ''} · 展开
      </button>
    );
  }

  const missing = (data.missingDomains || []).slice(0, 3);
  const primary = data.dueCount
    ? { label: `回答到期假设 · ${data.dueCount}`, to: '/hypotheses' }
    : { label: '30 秒回顾', to: '/review?mode=quick' };

  return (
    <section className="wk">
      <div className="wk-head">
        <span className="wk-kicker">本周 · {String(data.weekStart).slice(5)}–{String(data.weekEnd).slice(5)}</span>
        <button type="button" className="wk-hide" onClick={() => toggle(true)}>收起</button>
      </div>
      <div className="wk-line">
        <span><b>{data.notes}</b> 条记录</span>
        <span className="wk-sep">·</span>
        {data.dueCount
          ? <span className="wk-due"><b>{data.dueCount}</b> 条假设到期</span>
          : <span className="wk-muted">没有到期假设</span>}
        {missing.length > 0 && (
          <>
            <span className="wk-sep">·</span>
            <span className="wk-muted">{missing.join(' / ')} 没写</span>
          </>
        )}
      </div>
      <div className="wk-acts">
        <button type="button" className="btn btn-sm btn-primary" onClick={() => nav(primary.to)}>{primary.label}</button>
        <button type="button" className="btn btn-sm" onClick={() => nav('/observe')}>跑一次诊断</button>
      </div>
    </section>
  );
}
