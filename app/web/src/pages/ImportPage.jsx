import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useToast, Spinner } from '../ui.jsx';
import { useApp } from '../App.jsx';

export default function ImportPage() {
  const [dir, setDir] = useState('');
  const [cands, setCands] = useState([]);
  const [scan, setScan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [batches, setBatches] = useState([]);
  const [result, setResult] = useState(null);
  const toast = useToast();
  const nav = useNavigate();
  const { refresh } = useApp();

  const loadBatches = () => api.batches().then((d) => setBatches(d.items)).catch(() => {});

  useEffect(() => {
    fetch('/api/import/suggest').then((r) => r.json()).then((d) => {
      setCands(d.candidates || []);
      if (d.candidates?.length === 1) setDir(d.candidates[0].dir);
    }).catch(() => {});
    loadBatches();
  }, []);

  const doScan = async () => {
    if (!dir.trim()) { toast('先填导出包目录', 'err'); return; }
    setBusy(true); setScan(null); setResult(null);
    try {
      setScan(await api.scanImport(dir.trim()));
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };

  const doCommit = async () => {
    setBusy(true);
    try {
      const r = await api.commitImport(dir.trim());
      setResult(r);
      setScan(null);
      toast(`导入了 ${r.imported} 条`);
      refresh();
      loadBatches();
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-title">导入 flomo 导出包</div>
        <div className="page-desc">解析在本地完成，一条都不会上传</div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <label className="form-label">导出包目录（解压后的文件夹，里面有 .html 和 file/）</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            className="input"
            placeholder="/Users/…/flomo@你的名字-20261127"
            value={dir}
            onChange={(e) => setDir(e.target.value)}
          />
          <button className="btn" onClick={doScan} disabled={busy}>解析预览</button>
        </div>
        {cands.length > 0 && (
          <div style={{ marginTop: 10, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className="small muted">找到这些可能的位置：</span>
            {cands.map((c) => (
              <span key={c.dir} className="chip" style={{ cursor: 'pointer' }} onClick={() => setDir(c.dir)}>
                {c.dir.split('/').slice(-1)[0]}
              </span>
            ))}
          </div>
        )}
        <div className="form-hint">
          从 flomo 网页版「设置 → 导出」下载的 zip 解压即可。重复导入是安全的：已存在的笔记会被跳过，不会覆盖你后来的修改。
        </div>
      </div>

      {busy && !scan && <div className="card"><Spinner dark /> 正在解析…</div>}

      {scan && (
        <>
          <div className="card" style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', marginBottom: 12 }}>
              <Stat n={scan.stats.parsed} label="解析成功" />
              <Stat n={scan.stats.failed} label="解析失败" tone={scan.stats.failed ? 'warn' : ''} />
              <Stat n={scan.alreadyExists} label="已存在（将跳过）" />
              <Stat n={scan.willImport} label="本次将导入" />
              <Stat n={scan.stats.untagged} label="无标签" />
              <Stat n={scan.stats.imageRefs} label="图片" />
              <Stat n={scan.stats.totalChars.toLocaleString()} label="字数" />
            </div>
            <div className="small muted">
              时间跨度 {scan.stats.dateRange[0]?.slice(0, 10)} ~ {scan.stats.dateRange[1]?.slice(0, 10)}
              　最长 {scan.stats.charMax} 字　中位 {scan.stats.charMedian} 字
            </div>
          </div>

          <div className="card" style={{ marginBottom: 14 }}>
            <div className="form-label">标签树预览</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {scan.tagTree.map((t) => (
                <span key={t.path} className="chip chip-tag">
                  #{t.path} <span style={{ opacity: 0.65 }}>{t.exact}/{t.branch}</span>
                </span>
              ))}
            </div>
          </div>

          <div className="card" style={{ marginBottom: 14 }}>
            <div className="form-label">最近 20 条预览</div>
            {scan.preview.map((n, i) => (
              <div key={i} style={{ borderTop: i ? '1px solid var(--line-2)' : 0, padding: '9px 0' }}>
                <div className="small muted mono">{n.createdAt}</div>
                <div style={{ fontSize: 13.5, whiteSpace: 'pre-wrap' }}>{n.bodyText || '（仅图片）'}</div>
                <div style={{ marginTop: 4 }}>
                  {n.tags.map((t) => <span key={t} className="chip chip-tag">#{t}</span>)}
                  {n.images > 0 && <span className="chip">{n.images} 张图</span>}
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn btn-accent" onClick={doCommit} disabled={busy || scan.willImport === 0}>
              {busy ? <Spinner /> : `确认导入 ${scan.willImport} 条`}
            </button>
            <button className="btn" onClick={() => setScan(null)}>取消</button>
          </div>
        </>
      )}

      {result && (
        <div className="notice notice-info" style={{ marginTop: 16 }}>
          <strong>导入完成：</strong>新增 {result.imported} 条，跳过 {result.skipped} 条。
          <button className="ghost-link" style={{ marginLeft: 10 }} onClick={() => nav('/')}>去看笔记</button>
        </div>
      )}

      <div style={{ marginTop: 30 }}>
        <div className="page-desc" style={{ marginBottom: 10 }}>导入批次</div>
        {batches.length === 0 && <div className="small muted">还没有导入记录</div>}
        {batches.map((b) => (
          <div key={b.id} className="card" style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13.5 }}>{b.source}</div>
              <div className="small muted">
                {b.created_at.slice(0, 16)} · 新增 {b.stats.imported} 条 · 跳过 {b.stats.skipped ?? 0} 条
                {b.rolled_back ? ' · 已回滚' : ''}
              </div>
            </div>
            {!b.rolled_back && (
              <button
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (!confirm('撤回这批导入？本批次导入的笔记会被删除，之前就存在的笔记不受影响。')) return;
                  const r = await api.rollback(b.id);
                  toast(`已撤回 ${r.removed} 条`);
                  refresh(); loadBatches();
                }}
              >撤回这批</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Stat({ n, label, tone }) {
  return (
    <div>
      <div style={{ fontSize: 20, fontWeight: 650, color: tone === 'warn' ? 'var(--warn)' : 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>{n}</div>
      <div className="small muted">{label}</div>
    </div>
  );
}
