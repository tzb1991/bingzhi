import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { SafeHtml, useToast } from '../ui.jsx';
import { useApp } from '../App.jsx';

export default function Trash() {
  const [items, setItems] = useState([]);
  const [days, setDays] = useState(30);
  const toast = useToast();
  const { refresh } = useApp();

  const load = () => api.trash().then((d) => setItems(d.items));
  useEffect(() => { load(); api.bootstrap().then((b) => setDays(b.trashDays)); }, []);

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-title">回收站</div>
        <div className="page-desc">删除的笔记留 {days} 天，到期自动清理</div>
      </div>

      {items.length === 0 && <div className="empty">回收站是空的</div>}

      {items.map((n) => (
        <div key={n.id} className="card" style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', marginBottom: 6 }}>
            <span className="small muted mono">{n.deletedAt?.slice(0, 16)} 删除</span>
            <span className="chip chip-warn">{n.daysLeft} 天后彻底删除</span>
            <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
              <button
                className="btn btn-sm"
                onClick={async () => { await api.restore(n.id); toast('已恢复'); load(); refresh(); }}
              >恢复</button>
              <button
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (!confirm('彻底删除后无法恢复，确定？')) return;
                  await api.purge(n.id); toast('已彻底删除'); load(); refresh();
                }}
              >彻底删除</button>
            </span>
          </div>
          <SafeHtml className="note-body" html={n.bodyHtml} style={{ opacity: 0.75 }} />
          {!n.bodyText && <div className="small muted">（仅图片）</div>}
        </div>
      ))}
    </div>
  );
}
