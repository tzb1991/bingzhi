import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { SafeHtml, Spinner, fmtDateTime, useToast } from '../ui.jsx';
import { htmlWithTags } from '../textmarks.js';
import { NoteModal } from './Stream.jsx';

const excerptOf = (body, len = 92) => {
  const flat = String(body || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '（仅图片）';
  return flat.length > len ? `${flat.slice(0, len)}…` : flat;
};

/** 回顾卡片：整张可点开详情；正文太长时先折起来，避免一条占满一屏 */
function ReviewCard({ note, onOpen }) {
  const [expanded, setExpanded] = useState(false);
  const long = (note.charCount || 0) > 320;
  const html = useMemo(() => htmlWithTags(note.bodyHtml, note.tags), [note.id, note.bodyHtml, note.tags]);
  const images = (note.images || []).filter((im) => im.url);

  return (
    <article
      className={`review-card ${long && !expanded ? 'clamp' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(note)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(note); }
      }}
    >
      <div className="review-meta">
        <span className="note-time">{fmtDateTime(note.createdAt)}</span>
        {!note.bodyText && (note.tags || []).map((t) => <span key={t} className="chip chip-tag">#{t}</span>)}
      </div>

      {note.bodyText
        ? <div className="review-body"><SafeHtml className="note-body" html={html} /></div>
        : <div className="review-body muted">（仅图片）</div>}

      {long && (
        <button
          type="button"
          className="note-expand"
          onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v); }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {expanded ? '收起' : '展开全文'}
        </button>
      )}

      {images.length > 0 && (
        <div className="review-imgs">
          {images.map((im, i) => <img key={i} src={im.url} alt="" loading="lazy" />)}
        </div>
      )}
    </article>
  );
}

/** 本周一页：本周写了多少 + 最近一份洞察里的 3 条结论、1 个反例、1 个提问。
 *  不重新跑模型，只把已有的洞察接进每天的回顾里。 */
function WeeklyCard({
  data, open, onToggle, onOpenReport, onOpenNote, onOpenTag, onObserve, onSave, savingId,
}) {
  const rep = data.latestReport;
  const counterObs = rep?.observations?.find((o) => o.counter?.length || o.counterNote);
  const counter = counterObs?.counter?.[0];
  const counterText = counter
    ? `[${counter.no}] 「${counter.quote}」${counter.why ? ` → ${counter.why}` : ''}`
    : counterObs?.counterNote;

  return (
    <section className="weekly">
      <div className="weekly-head">
        <div>
          <div className="weekly-kicker">本周一页</div>
          <div className="small muted">{data.weekStart} ~ {data.weekEnd}</div>
        </div>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onToggle}>
          {open ? '收起' : '展开'}
        </button>
      </div>

      <div className="weekly-line">
        <span><b>{data.stats.c}</b> 条</span>
        <span className="sep">·</span>
        <span><b>{(data.stats.chars || 0).toLocaleString()}</b> 字</span>
        <span className="sep">·</span>
        <span><b>{data.stats.days}</b> 天有记录</span>
        {data.topTags.map((t) => (
          <button type="button" key={t.p} className="weekly-tag" onClick={() => onOpenTag(t.p)}>#{t.p}</button>
        ))}
      </div>

      {open && (
        rep ? (
          <>
            <div className="weekly-report">
              <span className="small muted">最近一份洞察</span>
              <span className="weekly-report-name">{rep.title}</span>
              <span className="chip">{rep.windowLabel}</span>
              {!rep.isThisWeek && <span className="chip chip-warn">上一份</span>}
              <button type="button" className="weekly-link" onClick={() => onOpenReport(rep.id)}>看完整报告</button>
            </div>

            <div className="weekly-obs-list">
              {rep.observations.map((o) => (
                <div className="weekly-obs" key={o.id}>
                  <div className="weekly-obs-top">
                    <span className="weekly-obs-title">{o.title}</span>
                    <span className="small muted">{o.evidenceCount} 条证据</span>
                    {o.savedNoteId
                      ? <button type="button" className="weekly-link" onClick={() => onOpenNote(o.savedNoteId)}>已存笔记</button>
                      : (
                        <button type="button" className="weekly-save" onClick={() => onSave(o)} disabled={savingId === o.id}>
                          {savingId === o.id ? '存…' : '存成笔记'}
                        </button>
                      )}
                  </div>
                  <div className="weekly-obs-conclusion">{o.conclusion || '（这条没有结论句）'}</div>
                </div>
              ))}
              {!rep.observations.length && <div className="small muted">这份报告没有结构化观察，去完整报告里看原文。</div>}
            </div>

            {counterText && (
              <div className="weekly-counter">
                <span className="weekly-label">反例</span>
                <span>{counterText}</span>
              </div>
            )}

            {rep.question && (
              <div className="weekly-question">
                <span className="weekly-label">一个提问</span>
                <span>{rep.question}</span>
              </div>
            )}
          </>
        ) : (
          <div className="weekly-empty">
            本周还没有洞察。<button type="button" className="weekly-link" onClick={onObserve}>去 AI 洞察跑一次</button>，回来这里就是一页。
          </div>
        )
      )}

      {data.savedInsights?.length > 0 && (
        <div className="weekly-saved">
          <span className="small muted">本周存下的洞察</span>
          {data.savedInsights.map((n) => (
            <button type="button" key={n.id} className="chip chip-tag" onClick={() => onOpenNote(n.id)}>
              {n.createdAt.slice(5, 10)} · {excerptOf(n.bodyText, 18)}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function QuickCard({ week, note, onAnswer, onOpenNote, busy }) {
  if (!week) return <div className="empty" style={{ padding: 28 }}><Spinner dark /></div>;
  const due = week.due;
  return (
    <section className="quick">
      <div className="quick-kicker">30 秒回顾</div>
      {due ? (
        <div className="quick-block">
          <div className="quick-label">一条到期假设 · {due.check_due}</div>
          <p className="quick-statement">{due.title}</p>
          <div className="quick-acts">
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onAnswer(due.id, 'confirmed')}>还成立</button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onAnswer(due.id, 'refuted')}>不成立</button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => onAnswer(due.id, 'unsure')}>说不好</button>
          </div>
        </div>
      ) : (
        <div className="quick-block">
          <div className="quick-label">没有到期的假设</div>
          <p className="quick-muted">去观察台跑一次诊断，才会有值得跟的假设。</p>
        </div>
      )}
      {week.missingDomains?.length > 0 && (
        <div className="quick-block">
          <div className="quick-label">这周没写</div>
          <p className="quick-muted">{week.missingDomains.join(' / ')}——没写不等于没有，只是这周这条线索缺席。</p>
        </div>
      )}
      {note && (
        <div className="quick-block">
          <div className="quick-label">翻到一条旧笔记</div>
          <ReviewCard note={note} onOpen={onOpenNote} />
        </div>
      )}
    </section>
  );
}

export default function Review() {
  const nav = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tag = params.get('tag') || '';
  const seed = params.get('seed') || '';
  const mode = params.get('mode') || 'quick';

  const [data, setData] = useState(null);
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [active, setActive] = useState(null);
  const [weekly, setWeekly] = useState(null);
  const [weeklyOpen, setWeeklyOpen] = useState(true);
  const [savingId, setSavingId] = useState(null);
  const [week, setWeek] = useState(null);
  const [answerBusy, setAnswerBusy] = useState(false);

  useEffect(() => { api.tags().then((d) => setTags(d.flat)).catch(() => {}); }, []);
  useEffect(() => {
    let alive = true;
    api.weekly().then((r) => { if (alive) setWeekly(r); }).catch(() => {});
    api.homeWeek().then((r) => { if (alive) setWeek(r); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const answerHypothesis = async (id, verdict) => {
    setAnswerBusy(true);
    try {
      await api.recheckHypothesis(id, { verdict });
      setWeek(await api.homeWeek());
      toast(verdict === 'confirmed' ? '记下了：还成立' : verdict === 'refuted' ? '记下了：不成立' : '先放着，14 天后再问', 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setAnswerBusy(false);
    }
  };

  const setMode = (m) => {
    const next = new URLSearchParams(params);
    next.set('mode', m);
    setParams(next, { replace: true });
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErr('');
    api.review({ tag, seed, count: 5 })
      .then((r) => { if (alive) setData(r); })
      .catch((e) => { if (alive) { setData(null); setErr(e.message); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [tag, seed]);

  const changeTag = (value) => {
    const next = new URLSearchParams(params);
    if (value) next.set('tag', value); else next.delete('tag');
    next.delete('seed'); // 换标签回到这个标签的「今日回顾」
    setParams(next, { replace: true });
  };

  const refresh = () => {
    const next = new URLSearchParams(params);
    next.set('seed', String(Date.now()));
    setParams(next, { replace: true });
  };

  const backToday = () => {
    const next = new URLSearchParams(params);
    next.delete('seed');
    setParams(next, { replace: true });
  };

  /** 链路里点另一篇：就地换详情，保持当前这组回顾不被打断 */
  const openChain = async (id) => {
    try { setActive(await api.note(id)); } catch (e) { toast(e.message, 'err'); }
  };

  const saveWeeklyInsight = async (o) => {
    setSavingId(o.id);
    try {
      const r = await api.saveObservationNote(o.id);
      setWeekly((w) => {
        if (!w?.latestReport) return w;
        const already = (w.savedInsights || []).some((n) => n.id === r.note.id);
        return {
          ...w,
          latestReport: {
            ...w.latestReport,
            observations: w.latestReport.observations.map((x) => (
              x.id === o.id ? { ...x, savedNoteId: r.note.id } : x
            )),
          },
          savedInsights: already ? w.savedInsights : [r.note, ...(w.savedInsights || [])].slice(0, 5),
        };
      });
      toast(r.existed ? '这条洞察之前已经存过笔记' : '已存成笔记，引用的原文已关联');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setSavingId(null);
    }
  };

  const daily = data?.daily || [];
  const onThisDay = data?.onThisDay || [];

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">回顾</h1>
        <span className="page-desc">
          {data ? `从 ${data.candidateCount} 条里翻 ${daily.length} 条` : '随机翻几条旧笔记'}
        </span>
      </div>

      <div className="seg review-tabs">
        <button className={mode === 'quick' ? 'on' : ''} onClick={() => setMode('quick')}>30 秒</button>
        <button className={mode === 'week' ? 'on' : ''} onClick={() => setMode('week')}>3 分钟</button>
        <button className={mode === 'flip' ? 'on' : ''} onClick={() => setMode('flip')}>随便翻翻</button>
      </div>

      {mode === 'quick' && (
        <QuickCard
          week={week}
          note={daily[0] || null}
          onAnswer={answerHypothesis}
          onOpenNote={setActive}
          busy={answerBusy}
        />
      )}

      {mode === 'week' && weekly && (
        <WeeklyCard
          data={weekly}
          open={weeklyOpen}
          onToggle={() => setWeeklyOpen((v) => !v)}
          onOpenReport={(rid) => nav(`/reports/${rid}`)}
          onOpenNote={openChain}
          onOpenTag={(t) => nav(`/?tag=${encodeURIComponent(t)}`)}
          onObserve={() => nav('/observe?window=week')}
          onSave={saveWeeklyInsight}
          savingId={savingId}
        />
      )}

      {mode === 'flip' && <div className="review-bar">
        <select
          className="input review-select"
          value={tag}
          onChange={(e) => changeTag(e.target.value)}
          aria-label="按标签回顾"
        >
          <option value="">全部标签</option>
          {tags.map((t) => <option key={t.path} value={t.path}>#{t.path}（{t.branch_count}）</option>)}
        </select>

        <span className="small muted review-kind">{seed ? '随机一批' : '今日回顾'}</span>
        {seed && <button type="button" className="btn btn-sm btn-ghost" onClick={backToday}>回到今日</button>}

        <button type="button" className="btn btn-sm btn-primary" onClick={refresh} disabled={loading}>
          {loading ? <><Spinner /> 翻找中</> : '换一批'}
        </button>
      </div>}

      {mode === 'flip' && err && <div className="notice"><strong>没翻出来：</strong>{err}</div>}

      {mode === 'flip' && loading && !data && <div className="empty" style={{ padding: 32 }}><Spinner dark /></div>}

      {mode === 'flip' && !loading && !err && daily.length === 0 && (
        <div className="empty">
          <h3>{tag ? '这个标签下还没有笔记' : '还没有可以回顾的笔记'}</h3>
          {tag
            ? <button type="button" className="ghost-link" onClick={() => changeTag('')}>看全部标签</button>
            : <><button type="button" className="ghost-link" onClick={() => nav('/')}>去记一条</button>，明天再回来看看。</>}
        </div>
      )}

      {mode === 'flip' && daily.length > 0 && (
        <div className="review-list">
          {daily.map((n) => <ReviewCard key={n.id} note={n} onOpen={setActive} />)}
        </div>
      )}

      {mode === 'flip' && onThisDay.length > 0 && (
        <section className="onthis">
          <div className="onthis-head">
            <h2>往年今日</h2>
            <span className="small muted">{onThisDay.length} 条</span>
          </div>
          <div className="onthis-list">
            {onThisDay.map((n) => (
              <button type="button" key={n.id} className="onthis-row" onClick={() => setActive(n)}>
                <span className="onthis-date">{n.createdAt.slice(0, 10)}</span>
                <span className="onthis-text">{excerptOf(n.bodyText)}</span>
                <span className="onthis-tags">{(n.tags || []).map((t) => `#${t}`).join(' ')}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="review-foot small muted">
        回顾只读；点任意一条打开原文，编辑、删除都还在笔记流里。
      </div>

      {active && (
        <NoteModal
          key={active.id}
          note={active}
          canEdit={false}
          onClose={() => setActive(null)}
          onLocate={openChain}
        />
      )}
    </div>
  );
}
