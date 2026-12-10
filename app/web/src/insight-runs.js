/**
 * 洞察生成不跟着页面走：EventSource 和已经收到的正文放在模块作用域里，
 * 切菜单只是少了一个看的人，生成和流式输出照旧。回观察台订阅同一份状态就接上了；
 * 刷新页面则先用 /api/observe/runs 找回还在跑的那一次，再从 snapshot 继续。
 */
import { useEffect, useState } from 'react';
import { api, streamObserver, streamRun } from './api.js';

let state = null;
let closeStream = null;
let attaching = null;
let retries = 0;

const listeners = new Set(); // 正文也订阅：观察台
const statusListeners = new Set(); // 只看状态：侧栏，不必每个字都重渲染

function emit({ text = true } = {}) {
  for (const fn of listeners) fn(state);
  if (text) for (const fn of statusListeners) fn(state);
}

function set(patch, opts) {
  state = { ...state, ...patch };
  emit(opts);
}

export const getInsightRun = () => state;

export function subscribeInsightRun(fn) {
  listeners.add(fn);
  fn(state);
  return () => { listeners.delete(fn); };
}

export function subscribeInsightStatus(fn) {
  statusListeners.add(fn);
  fn(state);
  return () => { statusListeners.delete(fn); };
}

export function useInsightRun() {
  const [s, setS] = useState(state);
  useEffect(() => subscribeInsightRun(setS), []);
  return s;
}

export function useInsightRunStatus() {
  const [s, setS] = useState(state);
  useEffect(() => subscribeInsightStatus(setS), []);
  return s;
}

export function insightPhaseText(phase) {
  if (!phase) return '';
  if (phase.phase === 'prescan') return `正在数一遍触发源（${phase.batch}/${phase.total}）`;
  if (phase.phase === 'batch') return `正在读第 ${phase.batch}/${phase.total} 批`;
  if (phase.phase === 'reconnect') return '连接断了，正在接回来';
  return '';
}

function handlers() {
  return {
    snapshot: (m) => {
      set({
        runId: m.runId || state.runId,
        reportId: m.reportId || state.reportId,
        observer: m.observer || state.observer,
        windowLabel: m.windowLabel || state.windowLabel,
        buffer: typeof m.buffer === 'string' ? m.buffer : state.buffer,
        phase: m.phase ?? state.phase,
        status: m.status || state.status,
        text: m.text || state.text,
        error: m.error || '',
        finishedAt: m.finishedAt || state.finishedAt,
      });
    },
    meta: (m) => {
      set({
        runId: m.runId || state.runId,
        reportId: m.reportId || state.reportId,
        observer: m.observer || state.observer,
        windowLabel: m.window?.label || state.windowLabel,
      });
    },
    progress: (m) => set({ phase: { phase: m.phase, batch: m.batch, total: m.total } }),
    delta: (m) => set({ buffer: (state?.buffer || '') + (m.text || '') }, { text: false }),
    done: (m) => {
      closeStream = null;
      set({
        status: m.status || 'done',
        reportId: m.reportId || state.reportId,
        text: m.text || state.text,
        error: m.message || '',
        phase: null,
        finishedAt: Date.now(),
      });
    },
    error: (m) => {
      closeStream = null;
      set({
        status: m.status || 'error',
        text: m.text || state.text,
        error: m.message || '这次没跑成',
        phase: null,
        finishedAt: Date.now(),
      });
    },
    streamError: () => reconnect(),
  };
}

function attachTo(run) {
  closeStream?.();
  closeStream = null;
  state = {
    runId: run.runId,
    reportId: run.reportId || '',
    status: run.status || 'running',
    observer: run.observer || null,
    windowLabel: run.windowLabel || '',
    phase: run.phase || null,
    buffer: run.buffer || '',
    text: run.text || '',
    error: run.error || '',
    startedAt: run.startedAt || Date.now(),
    finishedAt: run.finishedAt || 0,
    seen: false,
  };
  emit();
  if (state.status === 'running') closeStream = streamRun(run.runId, handlers());
}

/** 开始一次新的生成；已经在跑时不动它，返回 false */
export function startInsightRun({ observer, windowSpec, tags = [], untagged = false }) {
  if (!observer || state?.status === 'running') return false;
  closeStream?.();
  closeStream = null;
  retries = 0;
  state = {
    runId: '',
    reportId: '',
    status: 'running',
    observer: { id: observer.id, name: observer.name, category: observer.category },
    windowLabel: '',
    phase: null,
    buffer: '',
    text: '',
    error: '',
    startedAt: Date.now(),
    finishedAt: 0,
    seen: false,
  };
  emit();
  closeStream = streamObserver(observer.id, { window: windowSpec, tags, untagged }, handlers());
  return true;
}

/** 进观察台/启动应用时接上还在跑的那一次。没有就什么都不做。 */
export function attachInsightRun() {
  if (state?.status === 'running') return Promise.resolve(false);
  if (attaching) return attaching;
  attaching = (async () => {
    try {
      const { items } = await api.activeRuns();
      if (state?.status === 'running' || !items?.length) return false;
      attachTo(items[0]);
      return true;
    } catch {
      return false;
    } finally {
      attaching = null;
    }
  })();
  return attaching;
}

/** 用户已经看过结果，侧栏不用再留「写好了」 */
export function markInsightRunSeen() {
  if (!state || state.seen) return;
  set({ seen: true });
}

/* ---------------- 连接断了：能接就接，接不上再收尾 ---------------- */

function reconnect() {
  if (!state || state.status !== 'running') return;
  closeStream = null;
  if (retries >= 2) {
    set({
      status: 'error',
      error: '连接中断，这次生成可能没跑完。可以到历史洞察看看，或重新跑一次。',
      phase: null,
    });
    return;
  }
  retries += 1;
  const token = state.startedAt; // 期间换了新任务就不要再接旧的
  set({ phase: { phase: 'reconnect' } });
  setTimeout(() => resumeAfterDrop(token), 800 * retries);
}

async function resumeAfterDrop(token) {
  if (!state || state.status !== 'running' || state.startedAt !== token) return;

  let hit = null;
  try {
    if (state.runId || state.reportId) {
      const { items } = await api.activeRuns();
      if (state.runId) hit = items.find((r) => r.runId === state.runId) || null;
      else if (items.length === 1) hit = items[0];
    }
  } catch { /* 网络还没好，下面按「找不到」收尾 */ }

  if (hit) { attachTo(hit); return; }

  // 断开时服务端其实已经写完了：把落库的结果补回界面
  if (state.reportId) {
    try {
      const rep = await api.report(state.reportId);
      if (rep && rep.status !== 'running') {
        set({
          status: rep.status,
          text: rep.text || '',
          error: rep.error || '',
          phase: null,
          reportId: rep.id,
          finishedAt: Date.now(),
        });
        return;
      }
    } catch { /* 落回重试/报错 */ }
  }

  if (retries < 2) reconnect();
  else {
    set({
      status: 'error',
      error: '连接中断，这次生成可能没跑完。可以到历史洞察看看，或重新跑一次。',
      phase: null,
    });
  }
}
