import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/* ---------- toast ---------- */
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }) {
  const [list, setList] = useState([]);
  const push = useCallback((msg, kind = 'ok') => {
    const id = Math.random().toString(36).slice(2);
    setList((l) => [...l, { id, msg, kind }]);
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), kind === 'err' ? 4200 : 2400);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {list.map((t) => <div key={t.id} className={`toast ${t.kind === 'err' ? 'err' : ''}`}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- 富文本（只放行白名单标签） ---------- */
const ALLOWED = /^(p|strong|b|em|i|ul|ol|li|br|a|code|blockquote|span)$/i;

export function SafeHtml({ html, className }) {
  const clean = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, (tag) => {
      const name = (tag.match(/^<\/?([a-z0-9]+)/i) || [])[1] || '';
      if (!ALLOWED.test(name)) return '';
      if (name === 'a') {
        const href = (tag.match(/href=["']([^"']*)["']/i) || [])[1] || '';
        return `<a href="${href.replace(/"/g, '&quot;')}" target="_blank" rel="noreferrer">`.replace(/^<a/, tag.startsWith('</') ? '</a' : '<a');
      }
      // span 只放行行内标签片（正文开头的 #标签），class 之外的属性一律丢掉
      if (name === 'span') {
        if (tag.startsWith('</')) return '</span>';
        const cls = (tag.match(/class=["']([^"']*)["']/i) || [])[1] || '';
        return /^(body-tag|tk-tag)$/.test(cls) ? `<span class="${cls}">` : '<span>';
      }
      return tag;
    });
  return <div className={className} dangerouslySetInnerHTML={{ __html: clean }} />;
}

/* ---------- 兜底：界面渲染出错不变成白屏 ---------- *
 * React 的默认行为是整棵树卸载、页面全白，用户只能以为「崩了」。
 * 这里把它接住，给出「数据没丢 + 刷新」的出口。
 */
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { err: null };
  }

  static getDerivedStateFromError(err) {
    return { err };
  }

  componentDidCatch(err, info) {
    console.error('[ui] 渲染出错', err, info?.componentStack);
  }

  render() {
    if (!this.state.err) return this.props.children;
    const msg = String(this.state.err?.message || this.state.err);
    return (
      <div className="crash">
        <div className="crash-inner">
          <h2>界面出了点问题</h2>
          <p>笔记都在库里，没有丢。刷新一下通常就好了。</p>
          <pre>{msg}</pre>
          <div className="crash-acts">
            <button className="btn btn-primary" onClick={() => window.location.reload()}>刷新页面</button>
            <button className="btn" onClick={() => this.setState({ err: null })}>回到界面</button>
          </div>
        </div>
      </div>
    );
  }
}

/* ---------- spinner ---------- */
export const Spinner = ({ dark }) => <span className={`spin ${dark ? 'dark' : ''}`} />;

/* ---------- 抽屉 ---------- */
export function Drawer({ open, onClose, head, children, foot, width = 480 }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <>
      <div className="drawer-mask" onClick={onClose} />
      <aside className="drawer" style={{ width }}>
        <div className="drawer-head">{head}</div>
        <div className="drawer-body">{children}</div>
        {foot && <div className="drawer-foot">{foot}</div>}
      </aside>
    </>
  );
}

/* ---------- 居中弹窗 ---------- */
export function Modal({ open, onClose, head, children, foot, size = 'md', layerClass = '' }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className={`modal-layer ${layerClass}`}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
    >
      <div className={`modal modal-${size}`} role="dialog" aria-modal="true">
        {head && <div className="modal-head">{head}</div>}
        <div className="modal-body">{children}</div>
        {foot && <div className="modal-foot">{foot}</div>}
      </div>
    </div>
  );
}

/* ---------- 确认弹窗 ---------- */
export function ConfirmDialog({
  open, title = '确认删除', desc, confirmText = '删除', cancelText = '取消',
  danger = true, busy = false, onCancel, onConfirm,
}) {
  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onCancel}
      size="sm"
      layerClass="confirm"
      head={<h3 className="confirm-title">{title}</h3>}
      foot={(
        <>
          <button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={onCancel} disabled={busy}>
            {cancelText}
          </button>
          <button
            className={`btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? <Spinner dark /> : confirmText}
          </button>
        </>
      )}
    >
      <div className="confirm-text">{desc}</div>
    </Modal>
  );
}

/* ---------- 复制到剪贴板 ---------- */
export async function copyToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 落到下面的兜底方案 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

/* ---------- 手绘装饰 ---------- *
 * 自绘线稿：星星、波浪、箭头、圈。只做情绪，不承担信息。
 */
const DOODLES = {
  star: (
    <path
      d="M12 2.6c.7 5.2 2.9 7.4 8.1 8.1-5.2.7-7.4 2.9-8.1 8.1-.7-5.2-2.9-7.4-8.1-8.1 5.2-.7 7.4-2.9 8.1-8.1Z"
      fill="currentColor"
      stroke="none"
    />
  ),
  squiggle: <path d="M2.5 13.2c2.2-4.8 4.4-4.8 6.6 0s4.4 4.8 6.6 0 4.4-4.8 6.6 0" />,
  arrow: (
    <>
      <path d="M3.4 6.2c4.6 1.8 8.6 5.4 10.6 10.2" />
      <path d="M10.2 16.6l3.8-.2.2-3.8" />
    </>
  ),
  loop: <path d="M4.2 15.8c1.6-6.4 6.4-10 12.2-9.6 3.6.2 4.4 4.6 1.2 5.4-3 .7-4.6-3.6-2-5.6 2-1.6 5-1.2 6.4.6" />,
  asterisk: (
    <>
      <path d="M12 3.2v17.6M4.4 7.6l15.2 8.8M19.6 7.6 4.4 16.4" />
    </>
  ),
};

export function Doodle({ kind = 'star', className = '' }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {DOODLES[kind] || DOODLES.star}
    </svg>
  );
}

/* ---------- 页头 ---------- *
 * 每个页面共用：小写英文 kicker + 紧字距大标题 + 一句人话 + 右侧动作。
 * 右上角一颗手绘小星，给页面一个「被随手贴在桌上」的落点。
 */
export function PageHero({ kicker, title, desc, actions, doodle = 'star', className = '' }) {
  return (
    <header className={`page-hero ${className}`.trim()}>
      <div className="page-hero-main">
        {kicker && (
          <div className="page-kicker">
            <span className="page-kicker-dot" aria-hidden="true" />
            {kicker}
          </div>
        )}
        <h1 className="page-hero-title">{title}</h1>
        {desc && <p className="page-hero-desc">{desc}</p>}
      </div>
      {actions && <div className="page-hero-actions">{actions}</div>}
      <Doodle kind={doodle} className="page-hero-doodle" />
    </header>
  );
}

/* ---------- 行内 markdown（只处理粗体与行内代码） ---------- */
export function InlineMd({ text }) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>;
        if (p.startsWith('`') && p.endsWith('`') && p.length > 2) return <code key={i}>{p.slice(1, -1)}</code>;
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}

/* ---------- 时间格式 ---------- */
export function fmtDate(s) {
  if (!s) return '';
  return s.slice(0, 10);
}
export function fmtTime(s) {
  if (!s) return '';
  return s.slice(11, 16);
}

// 卡片上直接给到「年月日 时分」，不再靠日期分隔行区隔
export function fmtDateTime(s) {
  if (!s) return '';
  return `${s.slice(0, 10)} ${s.slice(11, 16)}`;
}
const ymdLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function relDay(day) {
  const today = ymdLocal(new Date());
  const y = ymdLocal(new Date(Date.now() - 864e5));
  if (day === today) return '今天';
  if (day === y) return '昨天';
  return day;
}
