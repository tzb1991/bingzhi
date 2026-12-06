/**
 * 假设库：把诊断产出的「假设卡」变成有状态的条目，并在到期时要求作者复检。
 *
 * 这是整套东西和一次性报告的分水岭：
 * - 诊断产生假设（open，带复检日期）
 * - 到期后作者回答「还成立 / 不成立 / 说不好」
 * - 成立进 confirmed、不成立进 refuted、「说不好」延长 14 天再问
 *
 * 只存状态与判定，不做自动推断：假设是不是成立，只有作者能回答。
 */

import { randomUUID } from 'node:crypto';
import db from './db.js';

const p2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const today = () => ymd(new Date());
const afterDays = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return ymd(d);
};
const norm = (s) => String(s || '')
  .replace(/\s+/g, '')
  .replace(/[，。、；：！？…—\-·,.;:!?"'“”‘’()（）\[\]【】<>《》/\\|*#`~]/g, '');

/** 最长公共子序列：中文短句里，同一条假设换个说法后公共片段通常 ≥0.9 */
function lcs(a, b) {
  const m = a.length;
  const n = b.length;
  let prev = new Array(n + 1).fill(0);
  for (let i = 1; i <= m; i += 1) {
    const cur = new Array(n + 1).fill(0);
    for (let j = 1; j <= n; j += 1) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    prev = cur;
  }
  return prev[n];
}

const same = (a, b) => {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  return lcs(x, y) / Math.min(x.length, y.length) >= 0.75;
};

const out = (r) => ({
  id: r.id,
  diagnosisId: r.diagnosis_id,
  title: r.title,
  layer: r.layer,
  statement: r.statement,
  cost: r.cost,
  counter: r.counter,
  confidence: r.confidence,
  falsify: r.falsify,
  experimentPlan: r.experiment_plan,
  experimentMetric: r.experiment_metric,
  checkAfterDays: r.check_after_days,
  checkDue: r.check_due,
  blindspot: r.blindspot,
  evidence: r.evidence ? JSON.parse(r.evidence) : [],
  status: r.status,
  verdict: r.verdict,
  verdictNote: r.verdict_note,
  verdictAt: r.verdict_at,
  createdAt: r.created_at,
});

/** 诊断跑完：把合格的卡落成假设；同一句话已经有了就不再重复 */
export function createFromDiagnosis(diagnosisId, cards = []) {
  // 同一模式换个说法是常态：按最长公共子序列去重，0.75 以上视为同一条
  const existing = db.prepare("SELECT statement FROM hypotheses WHERE status IN ('open','confirmed')").all().map((r) => r.statement);
  const stmt = db.prepare(`INSERT INTO hypotheses
    (id, diagnosis_id, title, layer, statement, cost, counter, confidence, falsify,
     experiment_plan, experiment_metric, check_after_days, check_due, blindspot, evidence,
     status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`);
  const now = new Date().toISOString();
  const created = [];

  for (const c of cards.slice(0, 3)) {
    if (!c || !c.statement) continue;
    if (!norm(c.statement) || existing.some((prev) => same(prev, c.statement))) continue;
    const days = Math.min(30, Math.max(7, Number(c.experiment?.checkAfterDays) || 14));
    const id = randomUUID();
    stmt.run(
      id, diagnosisId, c.title || c.statement.slice(0, 12), c.layer || '行为', c.statement,
      c.cost || '', c.counter || '', c.confidence || '低', c.falsify || '',
      c.experiment?.plan || '', c.experiment?.metric || '', days, afterDays(days),
      c.blindspot || '', JSON.stringify(c.evidence || []), now, now,
    );
    existing.push(c.statement);
    created.push(id);
  }
  return created;
}

/** 全部假设 + 计数；到期的排前面 */
export function listHypotheses() {
  const t = today();
  const items = db.prepare("SELECT * FROM hypotheses WHERE status <> 'archived'").all().map((r) => ({
    ...out(r),
    due: r.status === 'open' && r.check_due <= t,
  }));

  const rank = (h) => (h.status !== 'open' ? 2 : (h.due ? 0 : 1));
  items.sort((a, b) => rank(a) - rank(b)
    || (a.status === 'open' ? String(a.checkDue).localeCompare(String(b.checkDue)) : String(b.verdictAt || '').localeCompare(String(a.verdictAt || '')))
    || String(b.createdAt).localeCompare(String(a.createdAt)));

  const counts = {
    open: 0, due: 0, confirmed: 0, refuted: 0,
    archived: db.prepare("SELECT COUNT(*) c FROM hypotheses WHERE status='archived'").get().c,
  };
  for (const h of items) {
    counts[h.status] = (counts[h.status] || 0) + 1;
    if (h.due) counts.due += 1;
  }
  return { items, counts };
}

/** 复检：confirmed / refuted / unsure（unsure 保留 open，14 天后再问） */
export function recheckHypothesis(id, verdict, note = '') {
  const row = db.prepare('SELECT * FROM hypotheses WHERE id=?').get(id);
  if (!row) { const e = new Error('假设不存在'); e.status = 404; throw e; }
  if (!['confirmed', 'refuted', 'unsure'].includes(verdict)) {
    throw new Error('判定只能是 confirmed / refuted / unsure');
  }
  const now = new Date().toISOString();
  if (verdict === 'unsure') {
    db.prepare(`UPDATE hypotheses SET status='open', verdict='unsure', verdict_note=?, verdict_at=?,
      check_due=?, updated_at=? WHERE id=?`).run(String(note || ''), now, afterDays(14), now, id);
  } else {
    db.prepare(`UPDATE hypotheses SET status=?, verdict=?, verdict_note=?, verdict_at=?, updated_at=? WHERE id=?`)
      .run(verdict, verdict, String(note || ''), now, now, id);
  }
  return out(db.prepare('SELECT * FROM hypotheses WHERE id=?').get(id));
}

/** 从一条观察（报告里的结论）收进假设库：没有代价/实验字段，先按最少信息落库 */
export function createFromObservation(o) {
  if (!o || !o.conclusion) return null;
  if (existingLike(o.conclusion)) return null;
  const now = new Date().toISOString();
  const id = randomUUID();
  const days = 14;
  db.prepare(`INSERT INTO hypotheses
    (id, diagnosis_id, title, layer, statement, cost, counter, confidence, falsify,
     experiment_plan, experiment_metric, check_after_days, check_due, blindspot, evidence,
     status, created_at, updated_at)
    VALUES (?, NULL, ?, '行为', ?, '', ?, '低', '', '', '', ?, ?, '', '[]', 'open', ?, ?)`)
    .run(id, o.title || o.conclusion.slice(0, 12), o.conclusion, o.counter_note || '', days, afterDays(days), now, now);
  return id;
}

function existingLike(statement) {
  return db.prepare("SELECT statement FROM hypotheses WHERE status IN ('open','confirmed')").all()
    .some((r) => same(r.statement, statement));
}

/** 记下「不像我」：进黑名单，之后诊断与同类观察都不再提 */
export function addRejection(statement, note = '') {
  const text = String(statement || '').trim();
  if (!text) return null;
  const id = randomUUID();
  db.prepare('INSERT INTO rejected_claims (id, statement, note, created_at) VALUES (?,?,?,?)')
    .run(id, text.slice(0, 300), String(note || '').slice(0, 300), new Date().toISOString());
  return id;
}

export function rejectedClaims(limit = 8) {
  return db.prepare('SELECT statement FROM rejected_claims ORDER BY created_at DESC LIMIT ?').all(limit).map((r) => r.statement);
}

export function archiveHypothesis(id) {
  const row = db.prepare('SELECT * FROM hypotheses WHERE id=?').get(id);
  if (!row) { const e = new Error('假设不存在'); e.status = 404; throw e; }
  const now = new Date().toISOString();
  db.prepare("UPDATE hypotheses SET status='archived', updated_at=? WHERE id=?").run(now, id);
  return out(db.prepare('SELECT * FROM hypotheses WHERE id=?').get(id));
}

/** 给诊断 prompt 用：还在检验的假设，避免重复造轮子 */
export function openHypotheses(limit = 6) {
  return db.prepare(`SELECT * FROM hypotheses WHERE status='open'
    ORDER BY check_due ASC, created_at ASC LIMIT ?`).all(limit).map((r) => ({
    title: r.title,
    layer: r.layer,
    statement: r.statement,
    checkDue: r.check_due,
  }));
}
