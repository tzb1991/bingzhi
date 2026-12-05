import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useToast } from '../ui.jsx';

const STATUS_LABEL = { open: '检验中', confirmed: '已确认', refuted: '已推翻', archived: '已归档' };

function Card({ h, busy, onVerdict }) {
  const [note, setNote] = useState('');
  return (
    <article className={`hyp-card ${h.due ? 'due' : ''}`}>
      <div className="hyp-head">
        <span className="hyp-layer">{h.layer}</span>
        <h3>{h.title}</h3>
        <span className="hyp-conf">置信度 {h.confidence}</span>
        {h.due && <span className="hyp-flag">该复检了</span>}
      </div>
      <p className="hyp-statement">{h.statement}</p>
      <div className="hyp-meta">
        <span>{h.checkDue} 复检</span>
        {h.evidence?.length ? <span>{h.evidence.length} 条证据</span> : null}
      </div>
      {h.experimentPlan ? (
        <div className="hyp-row">
          <b>实验</b>
          <span>
            {h.experimentPlan}
            {h.experimentMetric ? ` · 观察：${h.experimentMetric}` : ''}
          </span>
        </div>
      ) : null}
      {h.cost ? <div className="hyp-row"><b>代价</b><span>{h.cost}</span></div> : null}

      {h.status === 'open' ? (
        <div className="hyp-ask">
          <input
            className="input hyp-note"
            placeholder="补一句结果或原因（可不填）"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <button className="btn btn-sm" disabled={busy} onClick={() => onVerdict(h, 'confirmed', note)}>还成立</button>
          <button className="btn btn-sm" disabled={busy} onClick={() => onVerdict(h, 'refuted', note)}>不成立</button>
          <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => onVerdict(h, 'unsure', note)}>说不好</button>
        </div>
      ) : (
        <div className="hyp-verdict">
          <span className={`hyp-status ${h.status}`}>{STATUS_LABEL[h.status]}</span>
          {h.verdictNote ? <span>{h.verdictNote}</span> : null}
          {h.verdictAt ? <span className="hyp-date">{String(h.verdictAt).slice(0, 10)}</span> : null}
        </div>
      )}
    </article>
  );
}

export default function Hypotheses() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const nav = useNavigate();

  const load = () => api.hypotheses().then(setData).catch(() => setData({ items: [], counts: {} }));
  useEffect(() => { load(); }, []);

  const act = async (h, verdict, note) => {
    setBusy(true);
    try {
      await api.recheckHypothesis(h.id, { verdict, note });
      await load();
      toast(
        verdict === 'confirmed' ? '记下了：还成立'
          : verdict === 'refuted' ? '记下了：不成立' : '先放着，14 天后再问',
        'ok',
      );
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <div className="page page-wide"><div className="empty">载入中…</div></div>;

  const due = data.items.filter((h) => h.status === 'open' && h.due);
  const open = data.items.filter((h) => h.status === 'open' && !h.due);
  const done = data.items.filter((h) => h.status === 'confirmed' || h.status === 'refuted');
  const c = data.counts || {};

  return (
    <div className="page page-wide">
      <div className="page-head">
        <div className="page-title">假设库</div>
        <div className="page-desc">
          待复检 {c.due || 0} · 检验中 {c.open || 0} · 已确认 {c.confirmed || 0} · 已推翻 {c.refuted || 0}
        </div>
        <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={() => nav('/observe')}>去诊断</button>
      </div>

      {!data.items.length && (
        <div className="empty">
          还没有假设。去观察台跑一次综合诊断，合格的假设卡会落在这里等复检。
        </div>
      )}

      {due.length > 0 && (
        <section className="hyp-group">
          <h2 className="hyp-title">该复检了 · {due.length}</h2>
          <div className="hyp-list">
            {due.map((h) => <Card key={h.id} h={h} busy={busy} onVerdict={act} />)}
          </div>
        </section>
      )}

      {open.length > 0 && (
        <section className="hyp-group">
          <h2 className="hyp-title">检验中 · {open.length}</h2>
          <div className="hyp-list">
            {open.map((h) => <Card key={h.id} h={h} busy={busy} onVerdict={act} />)}
          </div>
        </section>
      )}

      {done.length > 0 && (
        <section className="hyp-group">
          <h2 className="hyp-title">已有结论 · {done.length}</h2>
          <div className="hyp-list">
            {done.map((h) => <Card key={h.id} h={h} busy={busy} onVerdict={act} />)}
          </div>
        </section>
      )}
    </div>
  );
}
