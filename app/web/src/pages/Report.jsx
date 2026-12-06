import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Drawer, SafeHtml, InlineMd, useToast } from '../ui.jsx';

function CiteChip({ no, cited, onOpen }) {
  const note = cited[no];
  if (!note) return <span className="cite dead" title="原笔记已删除">[{no}]</span>;
  return <button type="button" className="cite" onClick={() => onOpen(note)}>[{no}]</button>;
}

function InsightQuote({ e, cited, onOpen, tone = '' }) {
  return (
    <div className={`insight-quote ${tone}`}>
      <CiteChip no={e.no} cited={cited} onOpen={onOpen} />
      <div className="insight-quote-main">
        {e.quote && <p className="q">「<InlineMd text={e.quote} />」</p>}
        {e.why && <p className="why"><InlineMd text={e.why} /></p>}
      </div>
    </div>
  );
}

function InsightBlock({ o, index, cited, onOpenNote, onSave, onOpenSaved, saving }) {
  return (
    <section className="insight-card" id={`insight-${o.id}`}>
      <div className="insight-top">
        <span className="insight-num">观察 {String(index + 1).padStart(2, '0')}</span>
        {o.angle_key && o.angle_key !== o.title && <span className="insight-angle">角度 · {o.angle_key}</span>}
        {o.savedNoteId && <span className="chip chip-tag">已存笔记</span>}
      </div>

      <h2 className="insight-title">{o.title}</h2>
      {o.conclusion && <p className="insight-conclusion">{o.conclusion}</p>}

      <div className="insight-section">
        <div className="insight-label">依据 · {o.evidence.length} 条</div>
        {o.evidence.map((e, i) => (
          <InsightQuote key={i} e={e} cited={cited} onOpen={onOpenNote} />
        ))}
      </div>

      <div className="insight-counter">
        <div className="insight-label">反例 · 什么时候不成立</div>
        {o.counter.length > 0
          ? o.counter.map((e, i) => (
            <InsightQuote key={i} e={e} cited={cited} onOpen={onOpenNote} tone="counter" />
          ))
          : <p className="insight-counter-note"><InlineMd text={o.counter_note || '未找到反例'} /></p>}
        {o.counter.length > 0 && o.counter_note && (
          <p className="insight-counter-note"><InlineMd text={o.counter_note} /></p>
        )}
      </div>

      {o.selfcheck && (
        <div className="insight-selfcheck">
          <span>我怎么核对</span>
          <InlineMd text={o.selfcheck} />
        </div>
      )}

      <div className="insight-actions">
        {o.savedNoteId
          ? <button type="button" className="btn btn-sm" onClick={() => onOpenSaved(o.savedNoteId)}>打开已存笔记</button>
          : (
            <button type="button" className="btn btn-sm btn-accent" onClick={() => onSave(o)} disabled={saving}>
              {saving ? '正在存…' : '存成笔记'}
            </button>
          )}
        <span className="small muted">存下后可在笔记流里搜索、回顾</span>
      </div>
    </section>
  );
}

function BriefCard({ o, lead, busy, onAdopt, onReject, onJump }) {
  const done = o.verdict === 'confirmed' || o.verdict === 'refuted';
  return (
    <article className={`brief-card ${lead ? 'lead' : ''}`}>
      <div className="brief-head">
        <span className="brief-num">{lead ? '这次最值得看的一条' : '另外一条'}</span>
        {o.verdict === 'confirmed' && <span className="chip chip-tag">已进假设库</span>}
        {o.verdict === 'refuted' && <span className="chip chip-warn">已标记不像我</span>}
      </div>
      <p className="brief-conclusion">{o.conclusion || o.title}</p>
      <div className="brief-actions">
        <button type="button" className="btn btn-sm" disabled={busy || done} onClick={() => onAdopt(o)}>像我</button>
        <button type="button" className="btn btn-sm btn-ghost" disabled={busy || done} onClick={() => onReject(o)}>不像我</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => onJump(o)}>看依据</button>
      </div>
    </article>
  );
}

export default function Report() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [rep, setRep] = useState(null);
  const [err, setErr] = useState(null);
  const [openNote, setOpenNote] = useState(null);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState('');
  const [savingId, setSavingId] = useState(null);
  const [questionBusy, setQuestionBusy] = useState(false);
  const [busyObs, setBusyObs] = useState(null);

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

  const cited = {};
  for (const [k, v] of Object.entries(rep.citedNotes || {})) cited[Number(k)] = v;

  const markObs = async (o, kind) => {
    setBusyObs(o.id);
    try {
      if (kind === 'adopt') {
        const r = await api.adoptObservation(o.id);
        toast(r.duplicate ? '这条已经在假设库里了' : '已收进假设库，14 天后提醒你复检');
      } else {
        await api.rejectObservation(o.id, '');
        toast('记下了，下次不再提这个角度');
      }
      setRep((prev) => ({
        ...prev,
        observations: prev.observations.map((x) => (
          x.id === o.id ? { ...x, verdict: kind === 'adopt' ? 'confirmed' : 'refuted' } : x
        )),
      }));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusyObs(null);
    }
  };

  const regenerate = () => {
    const q = new URLSearchParams({ window: rep.windowSpec });
    if (rep.focusTags.length) q.set('tags', rep.focusTags.join(','));
    nav(`/observe?${q}`);
  };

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

  const saveQuestion = async () => {
    if (!rep.question || questionBusy) return;
    setQuestionBusy(true);
    try {
      const n = await api.createNote({
        body: `#提问\n\n${rep.question}\n\n来自「${rep.title}」· ${rep.windowLabel}`,
      });
      toast('这个问题已存成笔记');
      nav(`/?note=${encodeURIComponent(n.id)}`);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setQuestionBusy(false);
    }
  };

  const jump = (oid) => {
    document.getElementById(`insight-${oid}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const bodyChars = rep.observations.reduce((sum, o) => (
    sum
    + (o.conclusion || '').length
    + o.evidence.reduce((a, e) => a + (e.quote || '').length + (e.why || '').length, 0)
    + o.counter.reduce((a, e) => a + (e.quote || '').length + (e.why || '').length, 0)
    + (o.counter_note || '').length
    + (o.selfcheck || '').length
  ), 0) + (rep.question || '').length;
  const readMinutes = Math.max(1, Math.round(bodyChars / 450));
  const checked = (rep.quotesOk || 0) + (rep.quotesBad || 0);
  const extraWarnings = (rep.warnings || []).slice(1);

  return (
    <div className="page report-page">
      <div className="report-hero">
        <div className="report-hero-top">
          <span className="report-kicker">洞察报告</span>
          <button type="button" className="report-history" onClick={() => nav('/reports')}>
            历史洞察 <span aria-hidden="true">→</span>
          </button>
        </div>

        <h1 className="report-title">{rep.title}</h1>
        <p className="report-lead">
          读了 {rep.noteCount} 条笔记，找到 {rep.observations.length} 个反复出现的模式。
          {rep.observations.length > 0 ? '每条结论都附了原文出处和反例；点编号能回原文。' : ''}
        </p>

        <div className="report-meta">
          <span className="report-chip">{rep.windowLabel}</span>
          {rep.focusTags.map((t) => <span key={t} className="report-chip">#{t}</span>)}
          {rep.actualStart && <span>{rep.actualStart} ~ {rep.actualEnd}</span>}
          <span>{rep.noteCount} 条笔记</span>
          <span>约 {readMinutes} 分钟</span>
          {rep.round > 1 && <span>第 {rep.round} 次观察</span>}
          {(rep.newAngles > 0 || rep.dupAngles > 0) && (
            <span>新角度 {rep.newAngles} / 重复 {rep.dupAngles}</span>
          )}
        </div>

        <div className="report-actions">
          <button type="button" className="btn btn-sm" onClick={regenerate}>换范围重跑</button>
          <button type="button" className="btn btn-sm" onClick={() => window.open(`/api/reports/${id}/markdown`)}>导出 MD</button>
          <button type="button" className="btn btn-sm" onClick={() => setRenaming((v) => !v)}>改名</button>
          <button
            type="button"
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
          这份报告还在生成，完成后刷新页面再看；生成中不能删除。
        </div>
      )}
      {rep.status !== 'done' && rep.status !== 'running' && (
        <div className="notice">
          <strong>这份报告没有正常完成（{rep.status}）。</strong>
          {rep.error || ''} 已生成的部分仍可阅读，但不足以下判断，建议重跑。
        </div>
      )}

      {rep.warnings?.[0] && (
        <div className="report-warn">
          <strong>覆盖期说明</strong>
          {rep.warnings[0]}
        </div>
      )}

      {(extraWarnings.length > 0 || rep.issues?.length > 0) && (
        <details className="report-notes">
          <summary>
            阅读前须知
            <span>
              {extraWarnings.length ? `${extraWarnings.length} 条补充` : ''}
              {extraWarnings.length && rep.issues?.length ? ' · ' : ''}
              {rep.issues?.length ? `${rep.issues.length} 条结构问题` : ''}
            </span>
          </summary>
          {extraWarnings.map((w, i) => <p key={`w${i}`}><InlineMd text={w} /></p>)}
          {rep.issues?.map((x, i) => <p key={`i${i}`}><InlineMd text={x} /></p>)}
        </details>
      )}

      {rep.observations.length > 0 && (
        <section className="brief">
          <BriefCard
            o={rep.observations[0]}
            lead
            busy={busyObs === rep.observations[0].id}
            onAdopt={(x) => markObs(x, 'adopt')}
            onReject={(x) => markObs(x, 'reject')}
            onJump={(x) => jump(x.id)}
          />
          {rep.observations.length > 1 && (
            <div className="brief-rest">
              {rep.observations.slice(1, 3).map((o) => (
                <BriefCard
                  key={o.id}
                  o={o}
                  busy={busyObs === o.id}
                  onAdopt={(x) => markObs(x, 'adopt')}
                  onReject={(x) => markObs(x, 'reject')}
                  onJump={(x) => jump(x.id)}
                />
              ))}
            </div>
          )}
          {rep.observations.length > 3 && (
            <p className="brief-more">另外 {rep.observations.length - 3} 条在下面完整报告里。</p>
          )}
        </section>
      )}

      {rep.observations.length > 1 && (
        <nav className="report-toc" aria-label="报告内目录">
          <span className="report-toc-label">本报告在看</span>
          {rep.observations.map((o) => (
            <button type="button" key={o.id} onClick={() => jump(o.id)}>
              {o.angle_key || o.title}
            </button>
          ))}
        </nav>
      )}

      {rep.observations.length === 0 ? (
        <div className="card" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.85 }}>
          {rep.rawOutput || '没有内容'}
        </div>
      ) : rep.observations.map((o, i) => (
        <InsightBlock
          key={o.id}
          o={o}
          index={i}
          cited={cited}
          onOpenNote={setOpenNote}
          onSave={saveInsight}
          onOpenSaved={(nid) => nav(`/?note=${encodeURIComponent(nid)}`)}
          saving={savingId === o.id}
        />
      ))}

      {rep.question && (
        <section className="report-question">
          <div className="report-question-label">一个提问</div>
          <p>{rep.question}</p>
          <div className="report-question-actions">
            <button type="button" className="btn btn-sm" onClick={saveQuestion} disabled={questionBusy}>
              {questionBusy ? '正在存…' : '把这个问题记下来'}
            </button>
          </div>
        </section>
      )}

      <div className="report-foot">
        <span>
          基于 {rep.noteCount} 条笔记
          {rep.citationsOk ? ` · 引用 ${rep.citationsOk} 处` : ''}
          {checked > 0 ? ` · 原文核对 ${rep.quotesOk}/${checked}` : ''}
        </span>
        <button type="button" className="ghost-link" onClick={() => nav('/observe')}>再读一个视角 →</button>
      </div>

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
