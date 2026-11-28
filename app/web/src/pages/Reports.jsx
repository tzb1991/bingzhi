import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useToast } from '../ui.jsx';

const STATUS_LABEL = {
  done: '', partial: '未完成', failed: '失败', bad_format: '格式异常', running: '生成中',
};

export default function Reports() {
  const [items, setItems] = useState([]);
  const [observer, setObserver] = useState('');
  const [observers, setObservers] = useState([]);
  const [quality, setQuality] = useState(null);
  const nav = useNavigate();
  const toast = useToast();

  useEffect(() => { api.observers().then((d) => setObservers(d.items)); }, []);
  useEffect(() => {
    api.reports({ observer }).then((d) => setItems(d.items));
    api.quality().then(setQuality);
  }, [observer]);

  return (
    <div className="page page-wide">
      <div className="page-head">
        <div className="page-title">报告</div>
        <div className="page-desc">
          {quality && quality.items.length > 0 && (() => {
            const t = quality.items.reduce((a, b) => ({
              useful: a.useful + (b.useful || 0), rated: a.rated + (b.rated || 0),
            }), { useful: 0, rated: 0 });
            return t.rated
              ? `新信息率 ${Math.round((t.useful / t.rated) * 100)}%（${t.useful}/${t.rated} 条已判定）· 累计 ${quality.angles} 个角度`
              : `已积累 ${quality.angles} 个角度，还没有判定，新信息率暂时为空`;
          })()}
        </div>
        <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={() => nav('/observe')}>新观察</button>
      </div>

      <div className="seg" style={{ marginBottom: 18 }}>
        <button className={!observer ? 'on' : ''} onClick={() => setObserver('')}>全部</button>
        {observers.map((o) => (
          <button key={o.id} className={observer === o.id ? 'on' : ''} onClick={() => setObserver(o.id)}>{o.name}</button>
        ))}
      </div>

      {items.length === 0 && (
        <div className="empty">
          <h3>还没有报告</h3>
          去 <Link to="/observe" className="ghost-link">观察台</Link> 跑第一次
        </div>
      )}

      {items.map((r) => (
        <div key={r.id} className="note" style={{ marginBottom: 10 }} onClick={() => nav(`/reports/${r.id}`)}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
            <span style={{ fontWeight: 600, fontSize: 15 }}>{r.title}</span>
            <span className="chip">{r.windowLabel}</span>
            {r.focusTags.map((t) => <span key={t} className="chip chip-tag">#{t}</span>)}
            {STATUS_LABEL[r.status] && <span className="chip chip-warn">{STATUS_LABEL[r.status]}</span>}
            <span className="small muted" style={{ marginLeft: 'auto' }}>{(r.createdAt || '').slice(0, 16)}</span>
          </div>
          <div className="small muted">
            {r.noteCount} 条笔记 · {r.observations.length} 组观察 · 新角度 {r.newAngles}/重复 {r.dupAngles}
            {r.observations.filter((o) => o.verdict === 'useful').length > 0 && ` · 真洞察 ${r.observations.filter((o) => o.verdict === 'useful').length}`}
          </div>
          {r.observations[0]?.conclusion && (
            <div style={{ marginTop: 8, fontSize: 13.5, color: 'var(--ink-2)' }}>
              观察 1：{r.observations[0].conclusion}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
