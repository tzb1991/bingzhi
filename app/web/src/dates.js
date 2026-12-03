/** 本地日期的小工具。统计页和搜索页共用，别用 toISOString（UTC 会差一天）。 */

export const pad2 = (n) => String(n).padStart(2, '0');

export const ymd = (d = new Date()) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

export const parseYmd = (s) => {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

export const todayStr = () => ymd(new Date());

/** 搜索页的时间范围 → 起始日期（'all' 返回 null） */
export const rangeStart = (key) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (key === '7') return ymd(addDays(today, -6));
  if (key === '30') return ymd(addDays(today, -29));
  if (key === '90') return ymd(addDays(today, -89));
  if (key === 'year') return `${today.getFullYear()}-01-01`;
  return null;
};

export const monthLabel = (m) => `${Number(String(m).slice(5, 7))}月`;
