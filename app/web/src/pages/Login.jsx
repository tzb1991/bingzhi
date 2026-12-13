import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

/**
 * 登录页。独立一屏，没有侧栏、不取 bootstrap。
 *
 * 「已经登录过就别再输一遍」用裸 fetch 判断，不走 api.js —— 那个文件在
 * 401 时会整页跳 /login，在登录页上会自己跳自己。
 */
export default function Login() {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/bootstrap', { headers: { Accept: 'application/json' } })
      .then((r) => { if (alive && r.ok) window.location.replace('/'); })
      .catch(() => { /* 服务没起来，就让用户看到登录框 */ });
    return () => { alive = false; };
  }, []);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const submit = async (e) => {
    e.preventDefault();
    const value = pw.trim();
    if (!value || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await api.login(value);
      window.location.replace('/');
    } catch (e2) {
      setErr(e2.message);
      setPw('');
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-kicker">BINGZHI</div>
        <h1 className="login-title">冰知</h1>
        <p className="login-sub">输入访问密码。这台设备 30 天内不用再输。</p>
        <input
          ref={inputRef}
          className="login-input"
          type="password"
          value={pw}
          autoComplete="current-password"
          placeholder="访问密码"
          disabled={busy}
          onChange={(e) => { setPw(e.target.value); setErr(null); }}
        />
        {err && <div className="login-err">{err}</div>}
        <button className="btn btn-primary login-btn" type="submit" disabled={busy || !pw.trim()}>
          {busy ? '正在验证…' : '进入'}
        </button>
        <p className="login-hint">
          忘了密码：在运行冰知的电脑上执行 <code>node server/set-password.js</code>
        </p>
      </form>
    </div>
  );
}
