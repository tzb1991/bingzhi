import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useToast } from '../ui.jsx';

const OPTIONS = [
  { key: 'insight', label: '说中了，我之前没想到' },
  { key: 'known', label: '说对了，但我早知道' },
  { key: 'wrong', label: '说得不对' },
];

/**
 * 判定回路：一篇洞察读完之后，给一个不费劲的三选一。
 *
 * 判定不是评分，是给下一次生成的指令：
 *   insight → 这个角度可以继续深挖
 *   known   → 正确但没信息量，下次别再写同类
 *   wrong   → 不成立，下次别再说
 */
export default function VerdictBox({ reportId, verdict: initial, note: initialNote }) {
  const [verdict, setVerdict] = useState(initial || '');
  const [note, setNote] = useState(initialNote || '');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  // 观察台刚跑完只拿到 reportId，判定状态要再取一次；
  // 报告页已经把 verdict 传进来了，不用多请求
  useEffect(() => {
    if (!reportId || initial !== undefined) return undefined;
    let alive = true;
    api.report(reportId)
      .then((r) => { if (alive) { setVerdict(r.verdict || ''); setNote(r.verdictNote || ''); } })
      .catch(() => {});
    return () => { alive = false; };
  }, [reportId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!reportId) return null;

  const send = async (v, n) => {
    setSaving(true);
    try {
      await api.setVerdict(reportId, { verdict: v, note: n });
    } catch (e) {
      toast(e.message, 'err');
      setSaving(false);
      return;
    }
    setSaving(false);
  };

  const pick = (key) => {
    if (saving) return;
    setVerdict(key);
    setOpen(false);
    send(key, note);
  };

  return (
    <section className={`verdict ${verdict ? 'is-judged' : ''}`} aria-label="对这份洞察的判定">
      <div className="verdict-head">
        <div className="verdict-title">这段话，说中你了吗？</div>
        <div className="verdict-sub">
          点一下就行。你的答案会写进下一次生成：说对过的往深挖，说错过的不会再写。
        </div>
      </div>
      <div className="verdict-opts">
        {OPTIONS.map((o) => (
          <button
            key={o.key}
            type="button"
            className={`verdict-opt ${verdict === o.key ? 'is-on' : ''}`}
            disabled={saving}
            onClick={() => pick(o.key)}
          >{o.label}</button>
        ))}
      </div>
      {verdict && (
        <div className="verdict-after">
          {open ? (
            <>
              <input
                className="input verdict-input"
                value={note}
                placeholder="哪一句戳到你了，或者哪里不对？（可选）"
                onChange={(e) => setNote(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={saving}
                onClick={() => { setOpen(false); send(verdict, note); }}
              >保存</button>
            </>
          ) : (
            <>
              <span className="verdict-note-text">
                {note ? `你说的：${note}` : '补一句会更有用。'}
              </span>
              <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
                {note ? '改一句' : '补一句'}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
