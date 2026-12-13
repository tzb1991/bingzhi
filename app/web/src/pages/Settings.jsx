import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useToast, Spinner, PageHero } from '../ui.jsx';
import { useApp } from '../App.jsx';

export default function Settings() {
  const [s, setS] = useState(null);
  const [key, setKey] = useState('');
  const [model, setModel] = useState('deepseek-chat');
  const [pwInput, setPwInput] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [showPwForm, setShowPwForm] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState(null);
  const toast = useToast();
  const { refresh } = useApp();

  useEffect(() => {
    api.settings().then((d) => { setS(d); setModel(d.model); });
  }, []);

  const save = async (patch) => {
    await api.saveSettings(patch);
    toast('已保存');
    const d = await api.settings();
    setS(d);
    refresh();
  };

  const savePassword = async () => {
    const v = pwInput.trim();
    if (v.length < 6) { toast('密码至少 6 位'); return; }
    setPwBusy(true);
    try {
      await api.setPassword(v);
      setPwInput('');
      setShowPwForm(false);
      toast('访问密码已设置');
      setS(await api.settings());
    } catch (e) { toast(e.message); } finally { setPwBusy(false); }
  };

  const disablePassword = async () => {
    if (!window.confirm('关掉密码后，只有运行冰知的这台电脑能打开。确定吗？')) return;
    setPwBusy(true);
    try {
      await api.clearPassword();
      toast('已关闭访问密码');
      setS(await api.settings());
    } catch (e) { toast(e.message); } finally { setPwBusy(false); }
  };

  const logout = async () => {
    try { await api.logout(); } catch { /* 已经失效也无所谓 */ }
    window.location.replace('/login');
  };

  if (!s) return <div className="page empty">载入中…</div>;

  return (
    <div className="page">
      <PageHero
        kicker="SETTINGS · 调一调"
        title="设置"
        desc="Key、模型、访问和数据都在这张桌子上。改动即时生效，不用重启。"
        doodle="asterisk"
      />

      <div className="section-label"><b>01</b><span>API KEY · DEEPSEEK</span></div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="settings-row">
          <input
            className="input"
            type="password"
            placeholder={s.hasKey ? `已保存：${s.keyMasked}（留空则不修改）` : 'sk-...'}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <button className="btn" onClick={() => save({ apiKey: key })} disabled={!key.trim()}>保存</button>
          <button
            className="btn"
            disabled={testing}
            onClick={async () => {
              setTesting(true); setTest(null);
              try { setTest(await api.testKey(key.trim() || undefined)); }
              catch (e) { setTest({ ok: false, message: e.message }); }
              finally { setTesting(false); }
            }}
          >{testing ? <Spinner dark /> : '测试连通'}</button>
        </div>
        {test && (
          <div className={`notice ${test.ok ? 'notice-info' : ''}`} style={{ marginTop: 10, marginBottom: 0 }}>
            {test.ok ? '✓ ' : '✗ '}{test.message}
            {test.balance != null && `　余额 ${test.balance} ${test.currency || ''}`}
          </div>
        )}
        <div className="form-hint">
          Key 只存在这台机器的本地数据库里，不会下发到浏览器，也不会外发。分析时才会用到。
        </div>
      </div>

      <div className="section-label" style={{ marginTop: 22 }}><b>02</b><span>模型</span></div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="seg">
          {['deepseek-chat', 'deepseek-reasoner'].map((m) => (
            <button key={m} className={model === m ? 'on' : ''} onClick={() => { setModel(m); save({ model: m }); }}>{m}</button>
          ))}
        </div>
        <div className="form-hint">
          chat 更快更省；reasoner 想得更深但慢，适合结论要求高的观察器。
        </div>
      </div>

      <div className="section-label" style={{ marginTop: 22 }}><b>03</b><span>访问</span></div>
      <div className="card" style={{ marginBottom: 16 }}>
        {s.hasPassword ? (
          <>
            <div className="settings-row" style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <b style={{ fontSize: 13.5 }}>已开启访问密码</b>
                <div className="form-hint" style={{ margin: '4px 0 0' }}>
                  手机和别的电脑在任意网络下打开，都会先要求输入密码；这台设备 30 天内不用再输。
                </div>
              </div>
              <button className="btn" onClick={() => setShowPwForm((v) => !v)}>修改密码</button>
              <button className="btn" onClick={disablePassword} disabled={pwBusy}>关闭密码</button>
              <button className="btn" onClick={logout}>退出登录</button>
            </div>
            {showPwForm && (
              <div className="settings-row" style={{ marginTop: 12 }}>
                <input
                  className="input"
                  type="password"
                  placeholder="新密码（至少 6 位）"
                  value={pwInput}
                  autoComplete="new-password"
                  onChange={(e) => setPwInput(e.target.value)}
                />
                <button className="btn btn-primary" onClick={savePassword} disabled={pwBusy || !pwInput.trim()}>保存</button>
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ marginBottom: 10 }}>
              <b style={{ fontSize: 13.5 }}>还没设访问密码</b>
              <div className="form-hint" style={{ margin: '4px 0 0' }}>
                没设密码时只有这台电脑能打开。设一个密码，手机和别的电脑就能连了——这是手机访问的前提。
              </div>
            </div>
            <div className="settings-row">
              <input
                className="input"
                type="password"
                placeholder="访问密码（至少 6 位）"
                value={pwInput}
                autoComplete="new-password"
                onChange={(e) => setPwInput(e.target.value)}
              />
              <button className="btn btn-primary" onClick={savePassword} disabled={pwBusy || !pwInput.trim()}>设置密码</button>
            </div>
          </>
        )}
        {s.lanUrls?.length > 0 && (
          <div className="lan-urls">
            <div className="lan-urls-label">
              {s.hasPassword ? '同一 WiFi 下可以直接打开：' : '同一 WiFi 下的地址（设了密码才能用）：'}
            </div>
            {s.lanUrls.map((u) => (
              <div key={u} className="lan-url">{u}</div>
            ))}
            <div className="form-hint" style={{ margin: '8px 0 0' }}>
              不在同一个 WiFi：电脑和手机各装一次 Tailscale 并登录同一账号，用它给的地址打开。
            </div>
          </div>
        )}
      </div>

      <div className="section-label" style={{ marginTop: 22 }}><b>04</b><span>数据</span></div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', marginBottom: 12 }}>
          <Stat n={s.counts.notes} label="笔记" />
          <Stat n={s.counts.chars.toLocaleString()} label="字数" />
          <Stat n={s.counts.tags} label="标签" />
          <Stat n={s.counts.images} label="图片" />
          <Stat n={s.counts.reports} label="报告" />
          <Stat n={s.counts.trash} label="回收站" />
        </div>
        <div className="settings-row">
          <button className="btn" onClick={() => window.open('/api/export/json')}>导出全库 JSON</button>
          <button className="btn" onClick={() => window.open('/api/export/markdown')}>导出全量 Markdown</button>
        </div>
        <div className="form-hint">
          导出文件包含笔记、标签、报告、译文。数据库和图片都在 app/data/ 目录下，拷走即备份。
        </div>
      </div>

      <div className="section-label" style={{ marginTop: 22 }}><b>05</b><span>关于</span></div>
      <div className="card">
        <div className="small muted" style={{ lineHeight: 1.9 }}>
          冰知 v1 · 个人卡片笔记 + 洞察观察器<br />
          记录像 flomo 一样轻，回看有结论、每条结论可点回原文。<br />
          观察器配置在 app/observers/，加一份 json 就多一个视角，不用改代码。
        </div>
      </div>
    </div>
  );
}

function Stat({ n, label }) {
  return (
    <div>
      <div style={{ fontSize: 18, fontWeight: 650, fontVariantNumeric: 'tabular-nums' }}>{n}</div>
      <div className="small muted">{label}</div>
    </div>
  );
}
