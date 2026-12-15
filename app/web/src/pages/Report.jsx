import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useToast } from '../ui.jsx';
import InsightResult from '../components/InsightResult.jsx';
import VerdictBox from '../components/VerdictBox.jsx';

/** 单份洞察：正文和观察台跑出来的那份是同一个东西，只是多了一层工具条 */
export default function Report() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [rep, setRep] = useState(null);
  const [err, setErr] = useState(null);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState('');

  const load = () => api.report(id).then((r) => { setRep(r); setTitle(r.title); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  if (err) {
    return (
      <div className="page">
        <div className="notice">{err}</div>
        <div style={{ marginTop: 12 }}>
          <button className="btn" onClick={() => nav('/reports')}>回历史洞察</button>
        </div>
      </div>
    );
  }
  if (!rep) return <div className="page empty">载入中…</div>;

  const regenerate = () => {
    const q = new URLSearchParams({ window: rep.windowSpec });
    if (rep.focusTags.length) q.set('tags', rep.focusTags.join(','));
    nav(`/observe?${q}`);
  };

  const remove = async () => {
    if (rep.status === 'running') return;
    if (!confirm('删除这份洞察？（笔记不受影响）')) return;
    try {
      await api.deleteReport(id);
      nav('/reports');
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  return (
    <div className="page report-page">
      <header className="report-hero">
        <div className="page-kicker"><span className="page-kicker-dot" aria-hidden="true" />ARCHIVE · 一份洞察</div>
        <h1 className="report-hero-title">{rep.title}</h1>
        <div className="report-hero-meta">
          {rep.windowLabel && <span>{rep.windowLabel}</span>}
          {rep.createdAt && <span>{String(rep.createdAt).slice(0, 16)}</span>}
          {rep.status !== 'done' && <span>{rep.status}</span>}
        </div>
      </header>

      <div className="report-bar">
        <button type="button" className="ghost-link" onClick={() => nav('/reports')}>← 历史洞察</button>
        <div className="report-bar-acts">
          <button type="button" className="btn btn-sm" onClick={regenerate}>换范围重跑</button>
          <button type="button" className="btn btn-sm" onClick={() => window.open(`/api/reports/${id}/markdown`)}>导出 MD</button>
          <button type="button" className="btn btn-sm" onClick={() => setRenaming((v) => !v)}>改名</button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={rep.status === 'running'}
            title={rep.status === 'running' ? '这份洞察还在生成，暂时不能删除' : ''}
            onClick={remove}
          >删除</button>
        </div>
      </div>

      {renaming && (
        <div className="report-rename card">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} style={{ maxWidth: 360 }} />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={async () => { await api.renameReport(id, title); setRenaming(false); load(); }}
          >保存</button>
        </div>
      )}

      {rep.status === 'running' && (
        <div className="notice notice-info">
          这份洞察还在生成，完成后刷新页面再看；生成中不能删除。
        </div>
      )}
      {rep.status !== 'done' && rep.status !== 'running' && (
        <div className="notice">
          <strong>这份洞察没有正常完成（{rep.status}）。</strong>
          {rep.error || ''} 已生成的部分仍可阅读，建议重跑。
        </div>
      )}

      {(rep.warnings?.length > 0 || rep.issues?.length > 0) && (
        <details className="report-notes">
          <summary>
            阅读前须知
            <span>
              {rep.warnings.length ? `${rep.warnings.length} 条覆盖说明` : ''}
              {rep.warnings.length && rep.issues?.length ? ' · ' : ''}
              {rep.issues?.length ? `${rep.issues.length} 条生成问题` : ''}
            </span>
          </summary>
          {(rep.warnings || []).map((w, i) => <p key={`w${i}`}>{w}</p>)}
          {(rep.issues || []).map((x, i) => <p key={`i${i}`}>{x}</p>)}
        </details>
      )}

      <InsightResult text={rep.text} />
      {rep.status === 'done' && (
        <VerdictBox reportId={rep.id} verdict={rep.verdict || ''} note={rep.verdictNote || ''} />
      )}
    </div>
  );
}
