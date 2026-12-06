import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useToast, Spinner } from '../ui.jsx';
import { useApp } from '../App.jsx';

export default function Setup() {
  const [step, setStep] = useState(1);
  const [key, setKey] = useState('');
  const [test, setTest] = useState(null);
  const [testing, setTesting] = useState(false);
  const [dir, setDir] = useState('');
  const [scan, setScan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [imported, setImported] = useState(null);
  const toast = useToast();
  const nav = useNavigate();
  const { boot, refresh } = useApp();

  useEffect(() => {
    if (boot?.hasKey && step === 1) setStep(2);
    if (boot?.counts?.notes > 0 && step === 2 && !imported) setStep(3);
  }, [boot, step, imported]);

  useEffect(() => {
    fetch('/api/import/suggest').then((r) => r.json()).then((d) => {
      if (d.candidates?.[0]) setDir(d.candidates[0].dir);
    }).catch(() => {});
  }, []);

  const saveKey = async () => {
    if (!key.trim()) return;
    setTesting(true); setTest(null);
    try {
      const t = await api.testKey(key.trim());
      setTest(t);
      if (t.ok) {
        await api.saveSettings({ apiKey: key.trim() });
        await refresh();
        setStep(2);
      }
    } catch (e) { setTest({ ok: false, message: e.message }); } finally { setTesting(false); }
  };

  const doScan = async () => {
    if (!dir.trim()) return;
    setBusy(true);
    try { setScan(await api.scanImport(dir.trim())); }
    catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };

  const doImport = async () => {
    setBusy(true);
    try {
      const r = await api.commitImport(dir.trim());
      setImported(r);
      setScan(null);
      await refresh();
      setStep(3);
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };

  return (
    <div className="page" style={{ maxWidth: 620, paddingTop: 60 }}>
      <div style={{ marginBottom: 30 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <img className="brand-mark" src="/icons/icon-192.png?v=2" alt="冰知" style={{ width: 30, height: 30, borderRadius: 9 }} />
          <span style={{ fontSize: 22, fontWeight: 650 }}>冰知</span>
        </div>
        <div className="muted">配 Key 只影响洞察，记笔记不用。第三件才是重点：让 AI 读一遍你的笔记。</div>
      </div>

      <Steps current={step} />

      {step === 1 && (
        <div className="card">
          <div className="form-label">第一步 · 填 DeepSeek API Key</div>
          <div className="form-hint" style={{ marginTop: 0, marginBottom: 10 }}>
            在 platform.deepseek.com 的「API keys」里创建，格式 sk- 开头。Key 只存在你本机。
          </div>
          <input
            className="input"
            type="password"
            placeholder="sk-..."
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && saveKey()}
          />
          {test && !test.ok && <div className="notice" style={{ marginTop: 10, marginBottom: 0 }}>{test.message}</div>}
          <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" onClick={saveKey} disabled={testing || !key.trim()}>
              {testing ? <><Spinner /> 测试中</> : '保存并测试'}
            </button>
            <button className="btn btn-ghost" onClick={() => nav('/')}>先不配，直接记笔记</button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="card">
          <div className="form-label">第二步 · 搬进旧笔记（可以跳过）</div>
          <div className="form-hint" style={{ marginTop: 0, marginBottom: 10 }}>
            空库跑分析只会得到空结果。有 flomo 导出包就填目录，没有就跳过。
          </div>
          <input className="input" placeholder="/Users/…/flomo@你的名字-20261127" value={dir} onChange={(e) => setDir(e.target.value)} />

          {!scan && (
            <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
              <button className="btn" onClick={doScan} disabled={busy || !dir.trim()}>解析预览</button>
              <button className="btn btn-ghost" onClick={() => setStep(3)}>跳过，先空着</button>
            </div>
          )}

          {scan && (
            <div style={{ marginTop: 14 }}>
              <div className="small" style={{ marginBottom: 10 }}>
                解析成功 <b>{scan.stats.parsed}</b> 条，失败 {scan.stats.failed} 条，
                已存在 {scan.alreadyExists} 条，本次导入 <b>{scan.willImport}</b> 条。
                其中 {scan.stats.untagged} 条无标签，{scan.stats.imageRefs} 张图。
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-accent" onClick={doImport} disabled={busy || scan.willImport === 0}>
                  {busy ? <Spinner /> : `确认导入 ${scan.willImport} 条`}
                </button>
                <button className="btn btn-ghost" onClick={() => setStep(3)}>跳过</button>
              </div>
            </div>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="card">
          <div className="form-label">第三步 · 跑第一次洞察</div>
          <div className="small muted" style={{ marginBottom: 14 }}>
            AI 洞察不是聊天框。它读一整段时间的全部笔记，写出一段有组织的判断——不是摘要，也不是分点罗列。
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            {(boot?.observers || []).map((o) => (
              <div key={o.id} className="obs-card" onClick={() => nav('/observe')}>
                <span className="obs-cat">{o.category}</span>
                <div className="obs-name">{o.name}</div>
                <div className="obs-line">{o.oneLiner}</div>
              </div>
            ))}
            {!boot?.observers?.length && <div className="small muted">还没有可用的视角</div>}
          </div>
          <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
            <button className="btn btn-primary" onClick={() => nav('/observe')}>去 AI 洞察</button>
            <button className="btn btn-ghost" onClick={() => nav('/')}>先记一条</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Steps({ current }) {
  const items = ['配 Key', '导入旧笔记', '跑第一次洞察'];
  return (
    <div style={{ display: 'flex', gap: 8, marginBottom: 22 }}>
      {items.map((t, i) => {
        const n = i + 1;
        const on = current === n;
        const done = current > n;
        return (
          <div key={t} style={{ display: 'flex', alignItems: 'center', gap: 6, opacity: on || done ? 1 : 0.42 }}>
            <span style={{
              width: 20, height: 20, borderRadius: '50%', display: 'grid', placeItems: 'center',
              fontSize: 11, fontWeight: 700,
              background: done ? 'var(--accent)' : on ? 'var(--navy)' : '#dde6ec',
              color: on || done ? '#fff' : 'var(--ink-3)',
            }}>{done ? '✓' : n}</span>
            <span className="small" style={{ fontWeight: on ? 600 : 400 }}>{t}</span>
            {i < items.length - 1 && <span style={{ width: 18, height: 1, background: 'var(--line)' }} />}
          </div>
        );
      })}
    </div>
  );
}
