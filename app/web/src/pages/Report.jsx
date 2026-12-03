import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Drawer, SafeHtml, InlineMd, useToast } from '../ui.jsx';

function CiteChip({ no, cited, onOpen }) {
  const note = cited[no];
  if (!note) return <span className="cite dead" title="原笔记已删除">[{no}]</span>;
  return <button className="cite" onClick={() => onOpen(note)}>[{no}]</button>;
}

function ObsBlock({ o, open, onToggle, cited, onOpenNote, onSave, onOpenSaved, saving }) {
  return (
    <div className="obs-block">
      <div className="obs-block-head" onClick={onToggle}>
        <span className="n">观察 {o.seq}</span>
        <span className="t">{o.title}</span>
        {o.angle_key && <span className="chip">{o.angle_key}</span>}
        {o.savedNoteId && <span className="chip chip-tag">已存笔记</span>}
        <span className={`caret ${open ? 'open' : ''}`}>▶</span>
      </div>

      {o.conclusion && <div className="conclusion">{o.conclusion}</div>}

      {open && (
        <>
          <div className="obs-sec">
            <div className="obs-sec-label">证据</div>
            {o.evidence.map((e, i) => (
              <div className="ev" key={i}>
                <CiteChip no={e.no} cited={cited} onOpen={onOpenNote} />
                <span>
                  {e.quote && <span>「<InlineMd text={e.quote} />」</span>}
                  {e.why && <span className="why">{e.quote ? ' → ' : ''}<InlineMd text={e.why} /></span>}
                </span>
              </div>
            ))}
          </div>

          <div className="obs-sec">
            <div className="obs-sec-label">反例</div>
            <div className="counter-box">
              {o.counter.length > 0 ? o.counter.map((e, i) => (
                <div className="ev" key={i}>
                  <CiteChip no={e.no} cited={cited} onOpen={onOpenNote} />
                  <span>
                    {e.quote && <span>「<InlineMd text={e.quote} />」</span>}
                    {e.why && <span className="why">{e.quote ? ' → ' : ''}<InlineMd text={e.why} /></span>}
                  </span>
                </div>
              )) : <div className="small muted"><InlineMd text={o.counter_note || '未找到反例'} /></div>}
              {o.counter.length > 0 && o.counter_note && (
                <div className="small muted" style={{ marginTop: 6 }}><InlineMd text={o.counter_note} /></div>
              )}
            </div>
          </div>

          {o.selfcheck && <div className="selfcheck"><InlineMd text={o.selfcheck} /></div>}

          <div className="obs-actions">
            {o.savedNoteId
              ? <button type="button" className="btn btn-sm" onClick={() => onOpenSaved(o.savedNoteId)}>打开已存笔记</button>
              : (
                <button type="button" className="btn btn-sm btn-accent" onClick={() => onSave(o)} disabled={saving}>
                  {saving ? '正在存…' : '存成笔记'}
                </button>
              )}
            <span className="small muted">存下后可在笔记流里搜索、回顾；引用的原文会自动关联</span>
          </div>
        </>
      )}
    </div>
  );
}

export default function Report() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [rep, setRep] = useState(null);
  const [err, setErr] = useState(null);
  const [openIdx, setOpenIdx] = useState(0);
  const [openNote, setOpenNote] = useState(null);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState('');
  const [savingId, setSavingId] = useState(null);

  const load = () => api.report(id).then((r) => { setRep(r); setTitle(r.title); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  const saveInsight = async (o) => {
    setSavingId(o.id);
    try {
      const r = await api.saveObservationNote(o.id);
      setRep((prev) => ({
        ...prev,
        observations: prev.observations.map((x) => (x.id === o.id ? { ...x, savedNoteId: r.note.id } : x)),
      }));
      toast(r.existed ? '这条洞察之前已经存过笔记' : '已存成笔记，引用的原文已关联');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setSavingId(null);
    }
  };

  if (err) {
    return (
      <div className="page">
        <div className="notice">{err}</div>
        <div style={{ marginTop: 12 }}>
          <button className="btn" onClick={() => nav('/reports')}>回报告列表</button>
        </div>
      </div>
    );
  }
  if (!rep) return <div className="page empty">载入中…</div>;

  const cited = {};
  for (const [k, v] of Object.entries(rep.citedNotes || {})) cited[Number(k)] = v;

  const regenerate = () => {
    const q = new URLSearchParams({ window: rep.windowSpec });
    if (rep.focusTags.length) q.set('tags', rep.focusTags.join(','));
    nav(`/observe?${q}`);
  };

  return (
    <div className="page">
      <div className="rep-head">
        <h1 className="rep-title">{rep.title}</h1>
        <div className="rep-meta">
          <span className="chip">{rep.windowLabel}</span>
          {rep.focusTags.map((t) => <span key={t} className="chip chip-tag">#{t}</span>)}
          {rep.actualStart && <span>{rep.actualStart} ~ {rep.actualEnd}</span>}
          <span>·</span>
          <span>{rep.noteCount} 条笔记</span>
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button className="btn btn-sm" onClick={regenerate}>换范围重跑</button>
            <button className="btn btn-sm" onClick={() => window.open(`/api/reports/${id}/markdown`)}>导出 MD</button>
            <button className="btn btn-sm" onClick={() => setRenaming((v) => !v)}>改名</button>
            <button
              className="btn btn-sm btn-danger"
              disabled={rep.status === 'running'}
              title={rep.status === 'running' ? '报告还在生成，暂时不能删除' : ''}
              onClick={async () => {
                if (rep.status === 'running') return;
                if (!confirm('删除这份报告？（笔记不受影响）')) return;
                try {
                  await api.deleteReport(id);
                  nav('/reports');
                } catch (e) {
                  toast(e.message, 'err');
                }
              }}
            >删除</button>
          </span>
        </div>
        {renaming && (
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} style={{ maxWidth: 320 }} />
            <button className="btn btn-sm btn-primary" onClick={async () => { await api.renameReport(id, title); setRenaming(false); load(); }}>保存</button>
          </div>
        )}
      </div>

      {rep.status === 'running' && (
        <div className="notice notice-info">
          这份报告还在生成，完成后刷新页面再看；生成中不能删除。
        </div>
      )}
      {rep.status !== 'done' && rep.status !== 'running' && (
        <div className="notice">
          <strong>这份报告没有正常完成（{rep.status}）。</strong>
          {rep.error || ''} 已生成的部分仍可阅读，但不足以下判断，建议重跑。
        </div>
      )}

      {rep.issues?.length > 0 && (
        <div className="notice">
          <strong>结构问题 {rep.issues.length} 处：</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {rep.issues.slice(0, 6).map((i, k) => <li key={k}>{i}</li>)}
          </ul>
        </div>
      )}

      {rep.warnings?.map((w, i) => <div key={i} className="notice"><strong>覆盖期警示：</strong>{w}</div>)}

      {rep.observations.length === 0 && (
        <div className="card" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.85 }}>
          {rep.rawOutput || '没有内容'}
        </div>
      )}

      {rep.observations.map((o, i) => (
        <ObsBlock
          key={o.id}
          o={o}
          open={openIdx === i}
          onToggle={() => setOpenIdx(openIdx === i ? -1 : i)}
          cited={cited}
          onOpenNote={setOpenNote}
          onSave={saveInsight}
          onOpenSaved={(nid) => nav(`/?note=${encodeURIComponent(nid)}`)}
          saving={savingId === o.id}
        />
      ))}

      {rep.question && (
        <div className="question-box">
          <div className="lab">一个提问</div>
          <div className="q">{rep.question}</div>
        </div>
      )}

      <Drawer
        open={!!openNote}
        onClose={() => setOpenNote(null)}
        head={<span className="small muted mono">{openNote?.createdAt.slice(0, 16)}</span>}
      >
        {openNote && (
          <>
            <SafeHtml className="note-body" html={openNote.bodyHtml} />
            {openNote.images?.length > 0 && (
              <div className="note-imgs">{openNote.images.map((im, i) => im.url ? <img key={i} src={im.url} /> : null)}</div>
            )}
            <div className="note-meta">
              {openNote.tags.map((t) => <span key={t} className="chip chip-tag">#{t}</span>)}
            </div>
          </>
        )}
      </Drawer>
    </div>
  );
}
