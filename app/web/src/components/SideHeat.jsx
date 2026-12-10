import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { buildHeat, levelOf } from '../heat.js';

/** 侧栏放得下多少周：7 行 × 18 列在 236px 宽的侧栏里刚好一屏 */
const WEEKS = 18;

/** 侧栏顶部的「热敏统计」：近 126 天的热力图，点开进完整统计页。
 *  数据跟统计页同一个接口，只是截取最后 18 周，格子和间距都缩小一号。 */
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

  const total = useMemo(
    () => (weeks ? weeks.flat().reduce((s, c) => s + (c?.c || 0), 0) : 0),
    [weeks],
  );

  return (
    <button
      type="button"
      className="side-heat"
      onClick={onOpen}
      title="近 126 天写下的笔记，点开看完整统计"
      aria-label={`热敏统计：近 ${WEEKS * 7} 天 ${total} 条`}
    >
      <span className="side-heat-head">
        <span>热敏统计</span>
        <span className="side-heat-meta">{weeks ? `${total} 条` : ''}</span>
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
