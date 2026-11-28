import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { api } from '../api.js';
import { Drawer, SafeHtml, useToast, Spinner, InlineMd } from '../ui.jsx';

const VERDICT_LABEL = {
  useful: '说对了，我之前没意识到',
  known: '说对了，但我早知道',
  wrong: '说错了',
};

function CiteChip({ no, cited, onOpen }) {
  const note = cited[no];
  if (!note) return <span className="cite dead" title="原笔记已删除">[{no}]</span>;
  return <button className="cite" onClick={() => onOpen(note)}>[{no}]</button>;
}

function ObsBlock({ o, index, open, onToggle, cited, onOpenNote, onVerdict }) {
  return (
    <div className="obs-block">
      <div className="obs-block-head" onClick={onToggle}>
        <span className="n">观察 {o.seq}</span>
        <span className="t">{o.title}</span>
        {o.angle_key && <span className="chip">{o.angle_key}</span>}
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
        </>
      )}

      <div className="verdict-bar">
        <span className="vlabel">这条对我来说</span>
        {['useful', 'known', 'wrong'].map((v) => (
          <button
            key={v}
            className={`vbtn ${o.verdict === v ? `on-${v}` : ''}`}
            onClick={() => onVerdict(o, v)}
          >
            {VERDICT_LABEL[v]}
          </button>
        ))}
        {o.verdict && (
          <button className="vbtn" onClick={() => onVerdict(o, 'clear')} title="撤销判定">撤销</button>
        )}
        {o.verdict_note && <span className="verdict-note">“{o.verdict_note}”</span>}
      </div>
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

  const load = () => api.report(id).then((r) => { setRep(r); setTitle(r.title); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  const nextUnrated = useMemo(() => rep?.observations.find((o) => !o.verdict), [rep]);

  const doVerdict = async (o, v) => {
    try {
      await api.verdict(o.id, v);
      setRep((r) => ({
        ...r,
        observations: r.observations.map((x) => (x.id === o.id ? { ...x, verdict: v === 'clear' ? null : v } : x)),
      }));
      if (v !== 'clear') toast(v === 'useful' ? '记为真洞察' : v === 'known' ? '记为「早知道」，下次要求更深一层' : '记为「说错了」，同类判断以后不再出现');
    } catch (e) { toast(e.message, 'err'); }
  };

  useEffect(() => {
    if (!rep) return;
    const onKey = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      const map = { '1': 'useful', '2': 'known', '3': 'wrong' };
      if (map[e.key] && nextUnrated) { doVerdict(nextUnrated, map[e.key]); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rep, nextUnrated]);

  if (err) return <div className="page"><div className="notice">{err}</div></div>;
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
          {rep.actualStart && <span>实际覆盖 {rep.actualStart} ~ {rep.actualEnd}</span>}
          <span>·</span>
          <span>{rep.noteCount} 条 / {rep.charCount.toLocaleString()} 字</span>
          <span>·</span>
          <span>第 {rep.round} 次观察，新角度 {rep.newAngles} / 重复 {rep.dupAngles}</span>
          <span>·</span>
          <span>引用 {rep.citationsOk} 个编号 · 原文核对 {rep.quotesOk}/{rep.quotesOk + rep.quotesBad}</span>
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button className="btn btn-sm" onClick={regenerate}>换范围重跑</button>
            <button className="btn btn-sm" onClick={() => window.open(`/api/reports/${id}/markdown`)}>导出 MD</button>
            <button className="btn btn-sm" onClick={() => setRenaming((v) => !v)}>改名</button>
            <button
              className="btn btn-sm btn-danger"
              onClick={async () => {
                if (!confirm('删除这份报告？（笔记不受影响）')) return;
                await api.deleteReport(id); nav('/reports');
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

      {rep.status !== 'done' && (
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
          index={i}
          open={openIdx === i}
          onToggle={() => setOpenIdx(openIdx === i ? -1 : i)}
          cited={cited}
          onOpenNote={setOpenNote}
          onVerdict={doVerdict}
        />
      ))}

      {rep.question && (
        <div className="question-box">
          <div className="lab">一个提问</div>
          <div className="q">{rep.question}</div>
        </div>
      )}

      {rep.observations.length > 0 && (
        <div className="small muted" style={{ marginTop: 14, textAlign: 'center' }}>
          键盘 <span className="kbd">1</span> 没意识到 · <span className="kbd">2</span> 早知道 · <span className="kbd">3</span> 说错了
          {nextUnrated ? `　下一条待判：观察 ${nextUnrated.seq}` : '　全部判完了'}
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
