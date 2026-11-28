#!/usr/bin/env node
/**
 * 用当前的解析规则，把历史报告的模型原始输出重新解析成结构化观察条目。
 * 解析器改过之后跑一次即可，不花钱（不调模型）。
 *   node server/reparse.js          处理全部报告
 *   node server/reparse.js <reportId>
 */
import db, { now } from './db.js';
import { parseObservations, validateCitations } from './text.js';

const target = process.argv[2];
const reports = target
  ? db.prepare('SELECT id FROM reports WHERE id=?').all(target)
  : db.prepare("SELECT id FROM reports WHERE raw_output IS NOT NULL AND raw_output<>''").all();

let total = 0;
for (const r of reports) {
  const body = db.prepare('SELECT n.body_text FROM report_notes rn JOIN notes n ON n.id=rn.note_id WHERE rn.report_id=? ORDER BY rn.no').all(r.id).map((x) => x.body_text);
  const row = db.prepare('SELECT raw_output FROM reports WHERE id=?').get(r.id);
  const obs = parseObservations(row.raw_output || '');
  const cite = validateCitations(row.raw_output || '', body);

  db.prepare('DELETE FROM observations WHERE report_id=?').run(r.id);
  const ins = db.prepare(`INSERT INTO observations
    (id,report_id,observer_id,seq,title,angle_key,conclusion,evidence,counter,counter_note,selfcheck,created_at)
    SELECT ?,?,observer_id,?,?,?,?,?,?,?,?,? FROM reports WHERE id=?`);
  for (const o of obs) {
    ins.run(crypto.randomUUID(), r.id, o.seq, o.title, o.angle || '', o.conclusion,
      JSON.stringify(o.evidence), JSON.stringify(o.counter), o.counterNote, o.selfcheck, now(), r.id);
  }
  db.prepare('UPDATE reports SET citations_ok=?,citations_bad=?,quotes_ok=?,quotes_bad=? WHERE id=?')
    .run(cite.okNos.length, cite.badNos.length, cite.quotesOk, cite.quotesBad, r.id);
  console.log(`${r.id} → ${obs.length} 条观察，引用 ${cite.quotesOk}/${cite.quotesTotal}`);
  total += obs.length;
}
console.log(`共处理 ${reports.length} 份报告 / ${total} 条观察`);
