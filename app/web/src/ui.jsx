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
