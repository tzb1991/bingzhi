import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Spinner, PageHero } from '../ui.jsx';
import { addDays, monthLabel, parseYmd, todayStr, ymd } from '../dates.js';

const levelOf = (c) => (c === 0 ? 0 : c === 1 ? 1 : c <= 3 ? 2 : c <= 6 ? 3 : 4);

/** 最近 365 天铺成 7 行 × N 列；第一列从周日开始，和 GitHub 的习惯一致 */
function buildHeat(byDay, today) {
  const map = new Map((byDay || []).map((d) => [d.d, d.c]));
  const end = parseYmd(today || todayStr());
  const start = addDays(end, -364);
  const gridStart = addDays(start, -start.getDay());
  const weeks = [];
  let index = 0;
  for (let d = new Date(gridStart); d <= end; d = addDays(d, 1), index += 1) {
    const week = Math.floor(index / 7);
    const dow = d.getDay();
    if (!weeks[week]) weeks[week] = Array(7).fill(null);
    weeks[week][dow] = { d: ymd(d), c: map.get(ymd(d)) || 0 };
  }
  const labels = [];
  weeks.forEach((week, i) => {
    // 月初那几天不一定落在周日那一格，要在整周里找 01 号，不能只看第一格
    const firstOfMonth = week.find((cell) => cell && cell.d.endsWith('-01'));
    if (firstOfMonth) labels.push({ i, label: `${Number(firstOfMonth.d.slice(5, 7))}月` });
  });
  return { weeks, labels };
}

function HeatCell({ c, title, blank = false }) {
  return (
    <span
      className={`heat-cell ${blank ? 'blank' : `lv-${levelOf(c)}`}`}
      title={title}
    />
  );
}

export default function Stats() {
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    api.stats()
      .then((r) => { if (alive) setData(r); })
      .catch((e) => { if (alive) setErr(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const heat = useMemo(
    () => (data ? buildHeat(data.byDay, data.today) : null),
    [data],
  );

  if (loading) return <div className="empty"><Spinner dark /></div>;
  if (err) return <div className="page"><div className="notice"><strong>统计没读出来：</strong>{err}</div></div>;

  const counts = data?.counts || {};
  const byMonth = data?.byMonth || [];
  const byTag = data?.byTag || [];
  const maxMonth = Math.max(1, ...byMonth.map((m) => m.c));
  const maxTag = Math.max(1, ...byTag.map((t) => t.c), counts.untagged || 0);

  if (!counts.notes) {
    return (
      <div className="page">
        <PageHero kicker="NUMBERS" title="写过的日子" desc="先记几条，这里才有东西可数。" doodle="asterisk" />
        <div className="empty">
          <h3>还没有可以统计的笔记</h3>
          <button type="button" className="ghost-link" onClick={() => nav('/')}>去记一条</button>
        </div>
      </div>
    );
  }

  return (
    <div className="page page-wide">
      <PageHero
        kicker="NUMBERS · 这一年"
        title="写过的日子"
        desc={`${data.firstDay} ~ ${data.lastDay}，一天一天堆出来的。`}
        doodle="asterisk"
      />

      <div className="stat-hero">
        <div className="stat-cell">
          <b>{counts.notes}</b>
          <span>笔记</span>
        </div>
        <div className="stat-cell">
          <b>{(counts.chars || 0).toLocaleString()}</b>
          <span>字</span>
        </div>
        <div className="stat-cell">
          <b>{data.activeDays}</b>
          <span>记录天数</span>
          <em>共 {data.totalDays} 天</em>
        </div>
        <div className="stat-cell">
          <b>{data.currentStreak}</b>
          <span>连续天数</span>
          <em>最长 {data.longestStreak} 天</em>
        </div>
      </div>

      <section className="stat-card">
        <div className="stat-card-head">
          <h2>这一年</h2>
          <span>颜色越深，写得越多</span>
        </div>
        <div className="heat-wrap">
          <div className="heat-clip">
            <div className="heat-scroll">
              <div className="heat-inner">
                <div
                  className="heat-months"
                  style={{ gridTemplateColumns: `repeat(${heat.weeks.length}, 11px)` }}
                >
                  {heat.labels.map((l) => (
                    <span key={l.i} style={{ gridColumn: l.i + 1 }}>{l.label}</span>
                  ))}
                </div>
                <div className="heat-grid">
                  {heat.weeks.map((week, wi) => week.map((cell, di) => (
                    cell
                      ? <HeatCell key={`${wi}-${di}`} c={cell.c} title={`${cell.d} · ${cell.c} 条`} />
                      : <HeatCell key={`${wi}-${di}`} blank />
                  )))}
                </div>
              </div>
            </div>
          </div>
          <div className="heat-legend">
            <span>少</span>
            {[0, 1, 2, 3, 4].map((l) => <i key={l} className={`heat-cell lv-${l}`} />)}
            <span>多</span>
          </div>
          <div className="heat-hint small muted">左右滑动看全年</div>
        </div>
      </section>

      <section className="stat-card">
        <div className="stat-card-head">
          <h2>最近 12 个月</h2>
          <span>每月写了多少条</span>
        </div>
        <div className="bar-chart">
          {byMonth.map((m) => (
            <div className="bar-col" key={m.m} title={`${m.m} · ${m.c} 条`}>
              <span className="bar-num">{m.c || ''}</span>
              <span className="bar-track">
                <span
                  className="bar-fill"
                  style={{ height: `${Math.max(m.c ? 4 : 0, (m.c / maxMonth) * 100)}%` }}
                />
              </span>
              <span className="bar-label">{monthLabel(m.m)}</span>
            </div>
          ))}
        </div>
        <div className="heat-hint small muted">左右滑动看 12 个月</div>
      </section>

      <section className="stat-card">
        <div className="stat-card-head">
          <h2>标签分布</h2>
          <span>点一个去看笔记</span>
        </div>
        <div className="tag-stats">
          {byTag.map((t) => (
            <button
              type="button"
              key={t.p}
              className="tag-stat"
              onClick={() => nav(`/?tag=${encodeURIComponent(t.p)}`)}
            >
              <span className="tag-stat-name">#{t.p}</span>
              <span className="tag-stat-track"><i style={{ width: `${Math.max(2, (t.c / maxTag) * 100)}%` }} /></span>
              <span className="tag-stat-num">{t.c}</span>
            </button>
          ))}
          {counts.untagged > 0 && (
            <button type="button" className="tag-stat" onClick={() => nav('/?untagged=1')}>
              <span className="tag-stat-name">未分类</span>
              <span className="tag-stat-track">
                <i style={{ width: `${Math.max(2, (counts.untagged / maxTag) * 100)}%` }} />
              </span>
              <span className="tag-stat-num">{counts.untagged}</span>
            </button>
          )}
        </div>
      </section>

      <div className="stat-foot small muted">
        图片 {counts.images || 0} · 报告 {counts.reports || 0} · 标签 {counts.tags || 0} · 开始于 {data.firstDay}
      </div>
    </div>
  );
}
