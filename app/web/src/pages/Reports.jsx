import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import InsightResult from '../components/InsightResult.jsx';
import { PageHero } from '../ui.jsx';

const STATUS_LABEL = {
  partial: '未完成', failed: '失败', bad_format: '格式异常', running: '生成中',
};

const VERDICT_CHIP = {
  insight: '说中了', known: '早就知道', wrong: '说得不对',
};

/** 历史洞察：所有跑过的洞察都在这里，点开就是同一段自然语言。 */
export default function Reports() {
  const [items, setItems] = useState([]);
  const [stats, setStats] = useState(null);
  const [openId, setOpenId] = useState('');
  const nav = useNavigate();

  useEffect(() => {
    api.reports({})
      .then((d) => { setItems(d.items); setStats(d.stats || null); })
      .catch(() => setItems([]));
  }, []);

  const judgedText = stats && stats.judged
    ? `已判定 ${stats.judged} 份，新信息率 ${Math.round((stats.insight / stats.judged) * 100)}%。`
    : '';

  return (
    <div className="page page-wide">
      {/* 历史洞察是从 AI 洞察页进来的，回程也放同一条线上，不用回去找侧栏 */}
      <div className="page-back">
        <Link to="/observe" className="page-back-link">← AI 洞察</Link>
      </div>

      <PageHero
        kicker="ARCHIVE · 写过的判断"
        title="历史洞察"
        desc={items.length ? `${items.length} 份判断，倒着摊在这里。${judgedText}` : '这里会收着 AI 读完你的笔记之后写下的判断。'}
        doodle="star"
      />

      {items.length === 0 && (
        <div className="empty">
          <h3>还没有洞察</h3>
          去 <Link to="/observe" className="ghost-link">AI 洞察</Link> 跑第一次
        </div>
      )}

      {items.map((r) => {
        const open = openId === r.id;
        return (
          <article key={r.id} className={`insight-item ${open ? 'open' : ''}`}>
            <button
              type="button"
              className="insight-item-head"
              onClick={() => setOpenId(open ? '' : r.id)}
              aria-expanded={open}
            >
              <span className="insight-item-title">{r.title}</span>
              <span className="chip">{r.windowLabel}</span>
              {VERDICT_CHIP[r.verdict] && <span className="chip">{VERDICT_CHIP[r.verdict]}</span>}
              {STATUS_LABEL[r.status] && <span className="chip chip-warn">{STATUS_LABEL[r.status]}</span>}
              <span className="insight-item-date">{String(r.createdAt || '').slice(0, 16)}</span>
              <span className="insight-item-caret" aria-hidden="true">›</span>
            </button>

            {open ? (
              <div className="insight-item-body">
                <InsightResult text={r.text} />
                <button
                  type="button"
                  className="ghost-link insight-item-more"
                  onClick={() => nav(`/reports/${r.id}`)}
                >单独打开 →</button>
              </div>
            ) : (
              <p className="insight-item-excerpt">{r.excerpt || '（没有内容）'}</p>
            )}
          </article>
        );
      })}
    </div>
  );
}
