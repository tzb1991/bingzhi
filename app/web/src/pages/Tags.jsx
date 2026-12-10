import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { Modal, Spinner, useToast, PageHero } from '../ui.jsx';
import { useApp } from '../App.jsx';

const countText = (t) => (t.exact_count !== t.branch_count ? `${t.exact_count} / ${t.branch_count}` : String(t.branch_count));
const lastSeg = (p) => p.slice(p.lastIndexOf('/') + 1);
const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

export default function Tags() {
  const toast = useToast();
  const { refresh, bumpTags } = useApp();
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [del, setDel] = useState(null);
  const [mode, setMode] = useState('move');
  const [target, setTarget] = useState('');
  const [newTag, setNewTag] = useState('');
  const [busy, setBusy] = useState(false);
  // 就地改名：edit = { path, name }
  const [edit, setEdit] = useState(null);
  const renaming = useRef(false);

  const load = async () => {
    try {
      const d = await api.tags();
      setTags(d.flat);
      setErr('');
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const options = useMemo(() => {
    if (!del) return [];
    return tags.filter((t) => t.path !== del.path && !t.path.startsWith(`${del.path}/`));
  }, [tags, del]);

  const openDelete = (t) => {
    const opts = tags.filter((x) => x.path !== t.path && !x.path.startsWith(`${t.path}/`));
    setDel(t);
    setMode(opts.length ? 'move' : 'remove');
    setTarget(opts[0]?.path || '');
    setNewTag('');
  };

  const confirm = async () => {
    if (!del) return;
    if (mode === 'move' && !target) { toast('先选一个目标标签', 'err'); return; }
    if (mode === 'new' && !newTag.trim()) { toast('填一个目标标签', 'err'); return; }
    setBusy(true);
    try {
      const r = await api.deleteTag({
        tag: del.path,
        mode,
        target: mode === 'move' ? target : mode === 'new' ? newTag : '',
      });
      toast(`已处理 ${r.notes} 条笔记`);
      setDel(null);
      await load();
      await refresh();
      bumpTags();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const affected = del?.branch_count || 0;
  const hasChildren = del && del.branch_count !== del.exact_count;

  /** 点名字就地改名：只改最后一段，子标签跟着换前缀 */
  const startRename = (t) => setEdit({ path: t.path, name: lastSeg(t.path) });

  const commitRename = async () => {
    if (!edit || renaming.current) return;
    const next = edit.name.trim();
    if (!next || next === lastSeg(edit.path)) { setEdit(null); return; }
    renaming.current = true;
    const from = edit.path;
    setEdit(null);
    try {
      const r = await api.renameTag({ tag: from, name: next });
      toast(`#${from} 已改名 #${r.tag}，${r.notes} 条笔记跟着换`);
      await load();
      await refresh();
      bumpTags();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      renaming.current = false;
    }
  };

  return (
    <div className="page">
      <PageHero
        kicker="LABELS · 整理抽屉"
        title="标签"
        desc="点标签名就能改；删除时可以把笔记移到别的标签、新建一个，或者只把标签揭下来。"
        doodle="squiggle"
      />

      {err && <div className="notice">{err}</div>}

      {loading ? <div className="empty"><Spinner dark /></div> : (
        tags.length > 0 ? (
          <div className="tag-manage card">
            {tags.map((t) => (
              <div className="tag-manage-row" key={t.path} style={{ paddingLeft: 10 + t.depth * 16 }}>
                <span className="tag-manage-hash">#</span>
                {edit?.path === t.path ? (
                  <>
                    {parentOf(t.path) ? <span className="tag-manage-parent">{parentOf(t.path)}/</span> : null}
                    <input
                      className="input tag-manage-input"
                      autoFocus
                      value={edit.name}
                      spellCheck={false}
                      aria-label={`#${t.path} 的新名字`}
                      onChange={(e) => setEdit({ path: t.path, name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
                        else if (e.key === 'Escape') { e.preventDefault(); setEdit(null); }
                      }}
                      onBlur={commitRename}
                    />
                  </>
                ) : (
                  <button
                    type="button"
                    className="tag-manage-name"
                    title="点一下改名（子标签会一起改）"
                    onClick={() => startRename(t)}
                  >
                    {t.path}
                  </button>
                )}
                <span
                  className="tag-manage-count"
                  title={t.exact_count !== t.branch_count ? `本级 ${t.exact_count} 条 / 含子标签 ${t.branch_count} 条` : `${t.branch_count} 条`}
                >
                  {countText(t)} 条
                </span>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => openDelete(t)}>删除</button>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty">
            <h3>还没有标签</h3>
            在笔记里写 <span className="mono">#标签</span> 就会出现在这里。
          </div>
        )
      )}

      <Modal
        open={!!del}
        onClose={() => { if (!busy) setDel(null); }}
        head={<span>删除 #{del?.path}</span>}
        foot={(
          <>
            <button type="button" className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setDel(null)} disabled={busy}>
              取消
            </button>
            <button type="button" className="btn btn-sm btn-danger" onClick={confirm} disabled={busy}>
              {busy ? <><Spinner dark /> 处理中</> : '删除标签'}
            </button>
          </>
        )}
      >
        {del && (
          <>
            <div className="tag-del-lead">
              这个标签下有 <b>{affected}</b> 条笔记{hasChildren ? '（含子标签）' : ''}。删除后：
            </div>
            {hasChildren && <div className="tag-del-warn">子标签也会一起删除；笔记会按下面选的方式处理。</div>}

            <label className={`tag-del-opt ${mode === 'move' ? 'on' : ''}`}>
              <input
                type="radio"
                name="tag-del-mode"
                checked={mode === 'move'}
                onChange={() => setMode('move')}
                disabled={!options.length}
              />
              <span className="tag-del-main">
                <b>移到已有标签</b>
                {mode === 'move' && (
                  <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
                    {options.map((t) => <option key={t.path} value={t.path}>#{t.path}（{t.branch_count}）</option>)}
                  </select>
                )}
              </span>
            </label>

            <label className={`tag-del-opt ${mode === 'new' ? 'on' : ''}`}>
              <input type="radio" name="tag-del-mode" checked={mode === 'new'} onChange={() => setMode('new')} />
              <span className="tag-del-main">
                <b>新建一个标签</b>
                {mode === 'new' && (
                  <input
                    className="input"
                    autoFocus
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    placeholder="例如 个人成长/新主题"
                  />
                )}
              </span>
            </label>

            <label className={`tag-del-opt ${mode === 'remove' ? 'on' : ''}`}>
              <input type="radio" name="tag-del-mode" checked={mode === 'remove'} onChange={() => setMode('remove')} />
              <span className="tag-del-main">
                <b>只去掉标签</b>
                <em>这些笔记会变成未分类，其他标签保留</em>
              </span>
            </label>
          </>
        )}
      </Modal>
    </div>
  );
}
