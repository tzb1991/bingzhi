import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useToast, Spinner, PageHero } from '../ui.jsx';
import { useApp } from '../App.jsx';

export default function Settings() {
  const [s, setS] = useState(null);
  const [key, setKey] = useState('');
  const [model, setModel] = useState('deepseek-chat');
  const [lan, setLan] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState(null);
  const toast = useToast();
  const { refresh } = useApp();

  useEffect(() => {
    api.settings().then((d) => { setS(d); setModel(d.model); setLan(d.lanAccess); });
  }, []);

  const save = async (patch) => {
    await api.saveSettings(patch);
    toast('已保存');
    const d = await api.settings();
    setS(d);
    refresh();
  };

  if (!s) return <div className="page empty">载入中…</div>;

  return (
    <div className="page">
      <PageHero
        kicker="SETTINGS · 调一调"
        title="设置"
        desc="Key、模型、手机访问和数据都在这张桌子上。改动即时生效，不用重启。"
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

      <div className="section-label" style={{ marginTop: 22 }}><b>03</b><span>手机访问</span></div>
      <div className="card" style={{ marginBottom: 16 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5 }}>
          <input
            type="checkbox"
            checked={lan}
            onChange={(e) => { setLan(e.target.checked); save({ lanAccess: e.target.checked }); }}
          />
          允许同一 WiFi 下的手机打开
        </label>
        <div className="form-hint">
          打开后立刻生效，不用重启。关掉时只有这台电脑能访问。
        </div>
        {lan && s.lanUrls?.length > 0 && (
          <div className="lan-urls">
            <div className="lan-urls-label">手机浏览器里输入：</div>
            {s.lanUrls.map((u) => (
              <div key={u} className="lan-url">{u}</div>
            ))}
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
