/** 正在跑的洞察任务：生成挂在进程里，不跟着某一次 HTTP 连接生死。
 *
 *  页面切菜单、刷新、关标签页，都只是少了一个看客；runObserver 继续写，
 *  已经写出的正文留在 buffer 里。回来时用 runId 接上：先补一份 snapshot
 *  （含已有正文和当前阶段），再继续推后面的增量。
 */
import { uid } from './db.js';
import { runObserver } from './observers.js';

const KEEP_FINISHED_MS = 5 * 60_000;
const runs = new Map();

const snapshotOf = (run) => ({
  runId: run.id,
  reportId: run.reportId || '',
  observerId: run.observerId,
  observer: run.observer,
  windowLabel: run.windowLabel || '',
  phase: run.phase,
  buffer: run.buffer,
  status: run.status,
  text: run.text || '',
  error: run.error || '',
  startedAt: run.startedAt,
  finishedAt: run.finishedAt || 0,
  meta: run.meta,
});

function broadcast(run, event) {
  for (const sub of [...run.subs]) {
    try { sub(event); } catch { /* 单个看客断开不影响生成本身 */ }
  }
}

function track(run, event) {
  let e = event;
  if (e.type === 'meta') {
    run.reportId = e.reportId || '';
    run.observer = e.observer || run.observer;
    run.windowLabel = e.window?.label || '';
    run.meta = e;
    e = { ...e, runId: run.id };
  } else if (e.type === 'delta') {
    run.buffer += e.text || '';
  } else if (e.type === 'progress') {
    run.phase = { phase: e.phase, batch: e.batch ?? null, total: e.total ?? null };
  }

  if (e.type === 'done' || e.type === 'error') {
    run.status = e.type === 'done' ? (e.status || 'done') : (e.status || 'error');
    run.text = e.text || '';
    run.error = e.message || '';
    run.phase = null;
    run.finishedAt = Date.now();
    // 完成后留几分钟：刚好在这时刷新，还能接上最后一份结果；之后自动清掉
    const t = setTimeout(() => runs.delete(run.id), KEEP_FINISHED_MS);
    t.unref?.();
  }

  broadcast(run, e);
}

/** 开始一次生成。返回 run：HTTP 连接怎么变都不影响它继续跑 */
export function startObserverRun({ observerId, windowSpec, tags = [], untagged = false, incremental = true }) {
  const run = {
    id: uid(),
    observerId,
    observer: null,
    reportId: '',
    windowLabel: '',
    meta: null,
    phase: null,
    buffer: '',
    text: '',
    error: '',
    status: 'running',
    startedAt: Date.now(),
    finishedAt: 0,
    subs: new Set(),
  };
  runs.set(run.id, run);

  (async () => {
    try {
      await runObserver({
        observerId,
        windowSpec,
        tags,
        untagged,
        incremental,
        onEvent: (e) => track(run, e),
      });
      // 兜底：runObserver 正常返回却没发终态时，别让任务永远停在「生成中」
      if (run.status === 'running') {
        track(run, {
          type: run.buffer ? 'done' : 'error',
          reportId: run.reportId,
          status: run.buffer ? 'done' : 'error',
          text: run.buffer,
          message: run.buffer ? '' : '生成没有正常结束',
        });
      }
    } catch (e) {
      if (run.status === 'running') {
        track(run, { type: 'error', message: e.message || String(e), code: e.kind || 'unknown' });
      }
    }
  })();

  return run;
}

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

/** 把一个看客接到 run 上：先发 snapshot，再转发后续事件；连接断了只摘看客 */
export function streamRun(run, res) {
  res.writeHead(200, SSE_HEADERS);
  let closed = false;

  const send = (obj) => {
    if (closed || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };
  const stop = () => {
    run.subs.delete(sub);
    if (closed) return;
    closed = true;
    try { res.end(); } catch { /* 连接已经没了 */ }
  };
  const sub = (event) => {
    send(event);
    if (event.type === 'done' || event.type === 'error') stop();
  };

  // 先登记再发 snapshot：中间没有 await，不会漏掉任何一个增量
  run.subs.add(sub);
  res.on('close', () => { run.subs.delete(sub); });
  res.on('error', () => { run.subs.delete(sub); });

  send({ type: 'snapshot', ...snapshotOf(run) });
  if (run.status !== 'running') stop();
}

export function getRun(id) {
  return runs.get(id) || null;
}

/** 还在生成的任务，最新开始的在前 */
export function listRuns() {
  return [...runs.values()]
    .filter((r) => r.status === 'running')
    .sort((a, b) => b.startedAt - a.startedAt)
    .map(snapshotOf);
}
