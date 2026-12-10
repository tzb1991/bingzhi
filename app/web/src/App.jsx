import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Routes, Route, NavLink, useLocation, useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { api } from './api.js';
import { attachInsightRun, insightPhaseText, useInsightRunStatus } from './insight-runs.js';
import { Spinner, ToastHost } from './ui.jsx';
import SideHeat from './components/SideHeat.jsx';
import Stream from './pages/Stream.jsx';
import Search from './pages/Search.jsx';
import Review from './pages/Review.jsx';
import Stats from './pages/Stats.jsx';
import Tags from './pages/Tags.jsx';
import Observe from './pages/Observe.jsx';
import Report from './pages/Report.jsx';
import Reports from './pages/Reports.jsx';
import ImportPage from './pages/ImportPage.jsx';
import Trash from './pages/Trash.jsx';
import Settings from './pages/Settings.jsx';
import Setup from './pages/Setup.jsx';

const AppCtx = createContext({
  boot: null, refresh: () => {}, bootError: null, tagsVersion: 0, bumpTags: () => {},
});
export const useApp = () => useContext(AppCtx);

function TagNode({ node, level, current, onPick }) {
  const kids = node.children || [];
  const [open, setOpen] = useState(level === 0 && kids.length > 0);
  const active = current === node.path;
  return (
    <>
      <div
        className={`tag-row ${active ? 'active' : ''}`}
        style={{ paddingLeft: 10 + level * 12 }}
        onClick={() => onPick(node.path)}
      >
        {kids.length > 0 ? (
          <span
            className={`tag-caret ${open ? 'open' : ''}`}
            title={open ? '收起子标签' : '展开子标签'}
            onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
          >▸</span>
        ) : <span className="tag-caret" />}
        <span className="hash">#</span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{node.name}</span>
        <span className="cnt" title={node.exact_count !== node.branch_count ? `本级 ${node.exact_count} 条 / 含子标签共 ${node.branch_count} 条` : `${node.branch_count} 条`}>
          {node.exact_count !== node.branch_count
            ? <><em>{node.exact_count}</em>/{node.branch_count}</>
            : node.branch_count}
        </span>
      </div>
      {/* 子标签常驻 DOM，靠 grid 0fr → 1fr 做展开/收起，箭头同时转 90° */}
      {kids.length > 0 && (
        <div className={`tag-kids ${open ? 'open' : ''}`}>
          <div className="tag-kids-inner">
            {kids.map((c) => (
              <TagNode key={c.path} node={c} level={level + 1} current={current} onPick={onPick} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/** 头像右边的「更多」：悬停展开，进页面/点外面自动收起。
 *  统计、导入、设置、回收站从菜单里挪到这儿，侧栏只留内容和回顾、洞察两条主线。 */
function SideMore({ onPick }) {
  const { boot } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const loc = useLocation();

  useEffect(() => { setOpen(false); }, [loc.pathname, loc.search]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const items = [
    { to: '/stats', label: '统计' },
    { to: '/import', label: '导入' },
    { to: '/settings', label: '设置' },
    { to: '/trash', label: '回收站', cnt: boot?.counts?.trash || '' },
  ];

  return (
    <div
      className="side-more"
      ref={ref}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className={`side-more-btn ${open ? 'on' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="更多"
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle cx="3.2" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="12.8" cy="8" r="1.3" />
        </svg>
      </button>
      <div className={`side-more-menu ${open ? 'on' : ''}`} role="menu">
        {items.map((it) => (
          <NavLink
            key={it.to}
            to={it.to}
            role="menuitem"
            className={({ isActive }) => `side-more-item ${isActive ? 'active' : ''}`}
            onClick={() => { setOpen(false); onPick?.(); }}
          >
            <span>{it.label}</span>
            {it.cnt ? <span className="cnt">{it.cnt}</span> : null}
          </NavLink>
        ))}
      </div>
    </div>
  );
}

function Sidebar({ open, onClose }) {
  const { boot, tagsVersion } = useApp();
  const nav = useNavigate();
  const loc = useLocation();
  const [params] = useSearchParams();
  const [tree, setTree] = useState([]);
  const scrollRef = useRef(null);
  const innerRef = useRef(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  // 生成状态只看粗粒度变化：正文每个字都进来，侧栏没必要跟着重渲染
  const insight = useInsightRunStatus();
  const insightLive = insight?.status === 'running';
  const insightFresh = !!insight && !insightLive && !insight.seen
    && (insight.status === 'done' || insight.status === 'partial');

  useEffect(() => {
    api.tags().then((d) => setTree(d.tree)).catch(() => {});
  }, [boot?.counts?.notes, boot?.counts?.tags, boot?.counts?.untagged, tagsVersion]);

  /** 记下菜单上下是否还有被挡住的内容，用来显示边缘渐隐 */
  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setEdges((e) => (e.top === top && e.bottom === bottom ? e : { top, bottom }));
  }, []);

  useEffect(() => {
    measure();
    const el = scrollRef.current;
    const inner = innerRef.current;
    if (!el) return;
    // 展开/收起标签、下拉列表长度变化，都会改变可滚范围
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (inner) ro.observe(inner);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, [measure, tree]);

  const currentTag = loc.pathname === '/' ? (params.get('tag') || '') : null;
  const untagged = loc.pathname === '/' && params.get('untagged') === '1';

  const pick = (path) => { nav(`/?tag=${encodeURIComponent(path)}`); };

  // 手机上侧栏是抽屉：点某个入口就该收起来，回去看内容。
  // 只有展开/收起子标签的箭头不算「离开」，不关。
  const onInnerClick = (e) => {
    if (e.target.closest('.tag-caret')) return;
    if (e.target.closest('.side-item') || e.target.closest('.tag-row')) onClose?.();
  };

  return (
    <nav className={`sidebar ${open ? 'open' : ''}`}>
      <div className="brand">
        <img className="brand-mark" src="/icons/icon-192.png?v=2" alt="冰知" />
        <div className="brand-name">冰知</div>
        <SideMore onPick={onClose} />
        <button className="side-close" onClick={onClose} aria-label="收起菜单">✕</button>
      </div>

      <div className="side-wrap">
        <div className="side-scroll" ref={scrollRef} onScroll={measure}>
          <div className="side-inner" ref={innerRef} onClick={onInnerClick}>
            {/* 头像正下方就是这一年：不点也看得见写没写 */}
            <SideHeat onOpen={() => nav('/stats')} refreshKey={boot?.counts?.notes} />

            <NavLink to="/observe" className={({ isActive }) => `side-item ${isActive ? 'active' : ''}`}>
              <span>AI 洞察</span>
              {insightLive && (
                <span className="side-live" title={insightPhaseText(insight.phase) || '正在生成'}>
                  <Spinner /> 生成中
                </span>
              )}
              {insightFresh && <span className="side-live side-live-done" title="刚写好，点开看">写好了</span>}
            </NavLink>
            <div className="side-group">
              <NavLink to="/reports" className={({ isActive }) => `side-item side-sub ${isActive ? 'active' : ''}`}>
                <span>历史洞察</span>
                <span className="cnt">{boot?.counts?.reports ?? ''}</span>
              </NavLink>
            </div>

            <NavLink to="/review" className={({ isActive }) => `side-item ${isActive ? 'active' : ''}`}>
              <span>回顾</span>
            </NavLink>

            {/* 笔记是这一组的总名，下面是它自己的页签；标签可以无限往下分，
                所以标签那一行只留一个管理图标，把版面还给树本身 */}
            <div className="side-label side-label-main">
              笔记
              <NavLink to="/search" className="side-icon-link" title="搜索（⌘K）" aria-label="搜索">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="10.6" cy="10.6" r="6.4" stroke="currentColor" strokeWidth="2" />
                  <path d="m15.4 15.4 4.4 4.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </NavLink>
            </div>
            <div className="side-group">
              <NavLink to="/" end className={({ isActive }) => `side-item side-sub ${isActive && !params.get('tag') && !untagged ? 'active' : ''}`}>
                <span>全部笔记</span>
                <span className="cnt">{boot?.counts?.notes ?? ''}</span>
              </NavLink>
              {/* 用函数式 className：NavLink 默认会给匹配的链接补一个 active 类，
                  而它只按路径匹配，「未分类」的路径也是 /，会在「全部笔记」时被一起点亮 */}
              <NavLink to="/?untagged=1" className={() => `side-item side-sub ${untagged ? 'active' : ''}`}>
                <span>未分类</span>
                <span className="cnt">{boot?.counts?.untagged ?? ''}</span>
              </NavLink>

              <div className="side-label side-label-in">
                标签
                <NavLink to="/tags" className="side-icon-link" title="管理标签：改名、删除" aria-label="管理标签">
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M3 13l.7-3 7.4-7.4a1.1 1.1 0 0 1 1.6 0l1.7 1.7a1.1 1.1 0 0 1 0 1.6L6.9 13.3 3.9 14z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                    <path d="M9.6 3.6 12.4 6.4" stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                </NavLink>
              </div>
              {tree.map((n) => (
                <TagNode key={n.path} node={n} level={0} current={currentTag} onPick={pick} />
              ))}
              {!tree.length && <div className="tag-row" style={{ color: 'var(--ink-3)', cursor: 'default' }}>还没有标签</div>}
            </div>
          </div>
        </div>
        <div className={`side-fade side-fade-top ${edges.top ? 'on' : ''}`} />
        <div className={`side-fade side-fade-bottom ${edges.bottom ? 'on' : ''}`} />
      </div>

      <div className="side-foot">
        记下来，才算发生过。<br />
        <b>{boot?.counts?.notes ?? 0}</b> 条正在桌上。
      </div>
    </nav>
  );
}

function Gate({ children }) {
  const { boot, bootError, refresh } = useApp();
  if (bootError && !boot) {
    return (
      <div className="boot-error">
        <h2>连不上冰知</h2>
        <p>{bootError}</p>
        <div className="boot-acts">
          <button className="btn btn-primary" onClick={refresh}>重试</button>
        </div>
        <p className="boot-hint">还是不行就看日志：app/data/logs/ 下今天的文件。</p>
      </div>
    );
  }
  if (!boot) return <div className="empty">载入中…</div>;
  // 笔记、搜索、回顾、统计都不需要 Key；Key 只影响观察器。
  // 所以这里不再强制跳 /setup，没配 Key 也能直接开始记。
  return children;
}

export default function App() {
  const [boot, setBoot] = useState(null);
  const [bootError, setBootError] = useState(null);
  const [navOpen, setNavOpen] = useState(false);
  const [tagsVersion, setTagsVersion] = useState(0);
  const triesRef = useRef(0);
  const loc = useLocation();
  const nav = useNavigate();

  // 标签增删后让侧栏/输入框重新取一次；笔记数不一定变，不能只靠 boot.counts.notes
  const bumpTags = useCallback(() => setTagsVersion((v) => v + 1), []);

  // 换页就收起抽屉，避免返回时侧栏还压在内容上
  useEffect(() => { setNavOpen(false); }, [loc.pathname, loc.search]);

  // 任何页面都能 ⌘K / Ctrl+K 回到搜索；已经在搜索页就聚焦输入框
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey) || String(e.key).toLowerCase() !== 'k') return;
      e.preventDefault();
      if (loc.pathname === '/search') document.querySelector('.search-input')?.focus();
      else nav('/search');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav, loc.pathname]);

  const refresh = useCallback(async () => {
    setBootError(null);
    triesRef.current = 0;
    try {
      setBoot(await api.bootstrap());
    } catch (e) {
      setBootError(e.message);
    }
  }, []);

  // 首屏：服务可能正在重启（守护进程拉起要一两秒），自动重试几次，
  // 别让人第一次看到的就是「连不上」。
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const d = await api.bootstrap();
        if (alive) { setBoot(d); setBootError(null); }
      } catch (e) {
        if (!alive) return;
        triesRef.current += 1;
        if (triesRef.current < 4) setTimeout(tick, 1200);
        else setBootError(e.message);
      }
    };
    tick();
    return () => { alive = false; };
  }, []);

  // 刷新页面后如果还有洞察在生成，先把流接回来：侧栏能显示进度，
  // 之后点进观察台也是同一份，不用重新跑。
  useEffect(() => {
    if (boot) attachInsightRun();
  }, [boot]);

  return (
    <ToastHost>
      <AppCtx.Provider value={{ boot, refresh, bootError, tagsVersion, bumpTags }}>
        <div className="app">
          {/* 只在窄屏出现的顶栏。桌面布局靠左侧固定侧栏，没有这一条 */}
          <header className="mobile-bar">
            <button className="mbar-btn" onClick={() => setNavOpen(true)} aria-label="打开菜单">
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M3 5.5h14M3 10h14M3 14.5h14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              </svg>
            </button>
            <div className="mbar-title">冰知</div>
            <button className="mbar-btn mbar-search" onClick={() => nav('/search')} aria-label="搜索">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="10.8" cy="10.8" r="6.4" stroke="currentColor" strokeWidth="1.8" />
                <path d="m15.6 15.6 4.2 4.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
          </header>
          {navOpen && <div className="nav-mask" onClick={() => setNavOpen(false)} />}
          <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
          <div className="main">
            <Routes>
              <Route path="/setup" element={<Setup />} />
              <Route path="/" element={<Gate><Stream /></Gate>} />
              <Route path="/search" element={<Gate><Search /></Gate>} />
              <Route path="/tags" element={<Gate><Tags /></Gate>} />
              <Route path="/review" element={<Gate><Review /></Gate>} />
              <Route path="/stats" element={<Gate><Stats /></Gate>} />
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
