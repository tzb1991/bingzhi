/** 热力图的公共算法：统计页（整年）与侧栏（近 N 周）用同一套口径 */
import { addDays, parseYmd, todayStr, ymd } from './dates.js';

export const levelOf = (c) => (c === 0 ? 0 : c === 1 ? 1 : c <= 3 ? 2 : c <= 6 ? 3 : 4);

/** 最近 365 天铺成 7 行 × N 列；第一列从周日开始，和 GitHub 的习惯一致 */
export function buildHeat(byDay, today) {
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
