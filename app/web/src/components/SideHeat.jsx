import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { buildHeat, levelOf } from '../heat.js';

/** 侧栏放得下多少周：7 行 × 18 列在 236px 宽的侧栏里刚好一屏 */
const WEEKS = 18;

/** 侧栏顶部的统计块：三个数字（笔记 / 标签 / 天）+ 近 126 天的热力图，点开进完整统计页。
 *  数字和格子都来自统计页同一个接口，格子只取最后 18 周。
 *  原先那行「热敏统计」标题已经去掉——数字自己会说话，不再需要一个总名。 */
export default function SideHeat({ onOpen, refreshKey = 0 }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    let alive = true;
    api.stats().then((d) => { if (alive) setData(d); }).catch(() => {});
    return () => { alive = false; };
  }, [refreshKey]);

  const weeks = useMemo(
    () => (data ? buildHeat(data.byDay, data.today).weeks.slice(-WEEKS) : null),
    [data],
  );

  // 三项按「写得多少」的价值排序：先是记下多少条，再是分出多少个标签，最后是写了多少天
  const stats = [
    { key: 'notes', label: '笔记', value: data?.counts?.notes },
    { key: 'tags', label: '标签', value: data?.counts?.tags },
    { key: 'days', label: '天', value: data?.activeDays },
  ];

  const num = (v) => (v == null ? '–' : v);
  const spoken = stats.map((s) => `${s.label} ${num(s.value)}`).join('，');

  return (
    <button
      type="button"
      className="side-heat"
      onClick={onOpen}
      title="点开看完整统计"
      aria-label={`${spoken}，点开看完整统计`}
    >
      <span className="side-stats">
        {stats.map((s) => (
          <span className="side-stat" key={s.key}>
            <b>{num(s.value)}</b>
            <span>{s.label}</span>
          </span>
        ))}
      </span>
      <span className="side-heat-grid">
        {weeks
          ? weeks.map((week, wi) => week.map((cell, di) => (
            cell
              ? (
                <span
                  key={`${wi}-${di}`}
                  className={`heat-cell lv-${levelOf(cell.c)}`}
                  title={`${cell.d} · ${cell.c} 条`}
                />
              )
              : <span key={`${wi}-${di}`} className="heat-cell blank" />
          )))
          : Array.from({ length: WEEKS * 7 }, (_, i) => (
            <span key={`s${i}`} className="heat-cell blank" />
          ))}
      </span>
    </button>
  );
}
