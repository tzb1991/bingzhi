import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Routes, Route, NavLink, useLocation, useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { api } from './api.js';
import { ToastHost } from './ui.jsx';
import Stream from './pages/Stream.jsx';
import Observe from './pages/Observe.jsx';
import Report from './pages/Report.jsx';
import Reports from './pages/Reports.jsx';
import ImportPage from './pages/ImportPage.jsx';
import Trash from './pages/Trash.jsx';
import Settings from './pages/Settings.jsx';
import Setup from './pages/Setup.jsx';

const AppCtx = createContext({ boot: null, refresh: () => {} });
export const useApp = () => useContext(AppCtx);

function TagNode({ node, level, current, onPick }) {
  const kids = node.children || [];
  const [open, setOpen] = useState(level === 0 && kids.length > 0);
  const active = current === node.path;
  return (
    <>
      <div
        className={`tag-row ${active ? 'active' : ''}`}
        style={{ paddingLeft: 20 + level * 13 }}
        onClick={() => onPick(node.path)}
      >
        {kids.length > 0 ? (
          <span
            className="tag-caret"
            onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
          >{open ? '▾' : '▸'}</span>
        ) : <span className="tag-caret" />}
        <span className="hash">#</span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{node.name}</span>
        <span className="cnt" title={node.exact_count !== node.branch_count ? `本级 ${node.exact_count} 条 / 含子标签共 ${node.branch_count} 条` : `${node.branch_count} 条`}>
          {node.exact_count !== node.branch_count
            ? <><em>{node.exact_count}</em>/{node.branch_count}</>
            : node.branch_count}
        </span>
      </div>
      {open && kids.map((c) => (
        <TagNode key={c.path} node={c} level={level + 1} current={current} onPick={onPick} />
      ))}
    </>
  );
}

function Sidebar() {
  const { boot } = useApp();
  const nav = useNavigate();
  const loc = useLocation();
  const [params] = useSearchParams();
  const [tree, setTree] = useState([]);

  useEffect(() => {
    api.tags().then((d) => setTree(d.tree)).catch(() => {});
  }, [boot?.counts?.notes]);

  const currentTag = loc.pathname === '/' ? (params.get('tag') || '') : null;
  const untagged = loc.pathname === '/' && params.get('untagged') === '1';

  const pick = (path) => { nav(`/?tag=${encodeURIComponent(path)}`); };

  return (
    <nav className="sidebar">
      <div className="brand">
        <div className="brand-mark">冰</div>
        <div className="brand-name">冰知</div>
        <div className="brand-sub">v1</div>
      </div>

      <div className="side-scroll">
        <NavLink to="/" end className={({ isActive }) => `side-item ${isActive && !params.get('tag') && !untagged ? 'active' : ''}`}>
          <span>全部笔记</span>
          <span className="cnt">{boot?.counts?.notes ?? ''}</span>
        </NavLink>
        <NavLink to="/?untagged=1" className={`side-item ${untagged ? 'active' : ''}`}>
          <span style={{ color: '#8ea6bb' }}>未分类</span>
          <span className="cnt">{boot?.counts?.untagged ?? ''}</span>
        </NavLink>

        <div className="side-label">标签</div>
        {tree.map((n) => (
          <TagNode key={n.path} node={n} level={0} current={currentTag} onPick={pick} />
        ))}
        {!tree.length && <div className="tag-row" style={{ color: '#5d7688', cursor: 'default' }}>还没有标签</div>}

        <div className="side-label">分析</div>
        <NavLink to="/observe" className={({ isActive }) => `side-item ${isActive ? 'active' : ''}`}>
          <span>观察台</span>
        </NavLink>
        <NavLink to="/reports" className={({ isActive }) => `side-item ${isActive ? 'active' : ''}`}>
          <span>报告</span>
          <span className="cnt">{boot?.counts?.reports ?? ''}</span>
        </NavLink>

        <div className="side-label">数据</div>
        <NavLink to="/import" className={({ isActive }) => `side-item ${isActive ? 'active' : ''}`}>
          <span>导入</span>
        </NavLink>
        <NavLink to="/trash" className={({ isActive }) => `side-item ${isActive ? 'active' : ''}`}>
          <span>回收站</span>
          <span className="cnt">{boot?.counts?.trash || ''}</span>
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => `side-item ${isActive ? 'active' : ''}`}>
          <span>设置</span>
        </NavLink>
      </div>
    </nav>
  );
}

function Gate({ children }) {
  const { boot } = useApp();
  const loc = useLocation();
  if (!boot) return <div className="empty">载入中…</div>;
  if (!boot.hasKey && loc.pathname !== '/setup') return <Navigate to="/setup" replace />;
  return children;
}

export default function App() {
  const [boot, setBoot] = useState(null);

  const refresh = useCallback(async () => {
    try { setBoot(await api.bootstrap()); } catch (e) { console.error(e); }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <ToastHost>
      <AppCtx.Provider value={{ boot, refresh }}>
        <div className="app">
          <Sidebar />
          <div className="main">
            <Routes>
              <Route path="/setup" element={<Setup />} />
              <Route path="/" element={<Gate><Stream /></Gate>} />
              <Route path="/observe" element={<Gate><Observe /></Gate>} />
              <Route path="/reports" element={<Gate><Reports /></Gate>} />
              <Route path="/reports/:id" element={<Gate><Report /></Gate>} />
              <Route path="/import" element={<Gate><ImportPage /></Gate>} />
              <Route path="/trash" element={<Gate><Trash /></Gate>} />
              <Route path="/settings" element={<Gate><Settings /></Gate>} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </div>
        </div>
      </AppCtx.Provider>
    </ToastHost>
  );
}
