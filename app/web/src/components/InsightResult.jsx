import React, { useMemo } from 'react';

/** 模型输出 → 段落：空行分段，段内换行当续行 */
export function toParagraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);
}

/**
 * 一份洞察的正文。观察台当场跑出来的、历史洞察里翻出来的、单份报告页，
 * 都用这一个组件，保证"结果是同一段自然语言"这件事只有一处实现。
 */
export default function InsightResult({
  text, observer, windowLabel, createdAt, streaming = false, className = '',
}) {
  const paras = useMemo(() => toParagraphs(text), [text]);
  const meta = [windowLabel, createdAt ? String(createdAt).slice(0, 16) : ''].filter(Boolean).join(' · ');

  return (
    <article className={`insight-result ${streaming ? 'is-streaming' : ''} ${className}`.trim()}>
      {(observer || meta) && (
        <div className="insight-result-head">
          {observer && <span className="insight-result-name">{observer}</span>}
          {meta && <span className="insight-result-meta">{meta}</span>}
        </div>
      )}
      <div className="insight-prose">
        {paras.length > 0
          ? paras.map((p, i) => <p key={i} className={i === 0 ? 'lead' : ''}>{p}</p>)
          : <p className="insight-empty">{streaming ? '正在写…' : '没有内容'}</p>}
      </div>
    </article>
  );
}
