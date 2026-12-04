/**
 * 写作草稿：浏览器本地的兜底保存。
 *
 * 只解决一件事——输入框里的字还没提交，页面就关了 / 浏览器崩了，
 * 下次进到同一个输入框还能把它捞回来。真正落库仍是「记下 / 保存」那一步。
 *
 * 存 localStorage：一台机器、一份文本，体积小；正文、字号、已上传图片的
 * token、还没保存的关联 id 一起存。过 7 天自动作废；读的时候任何异常都
 * 当没有草稿——草稿是兜底，不能反过来挡住写字。
 */

const PREFIX = 'bingzhi:draft:';
const NEW_KEY = `${PREFIX}new`;
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const keyOf = (noteId) => (noteId == null ? NEW_KEY : `${PREFIX}note:${noteId}`);

const store = () => {
  try { return globalThis.localStorage || null; } catch { return null; }
};

const normImages = (list) => (Array.isArray(list) ? list : [])
  .filter((x) => x && x.token && x.url)
  .map((x) => ({ token: String(x.token), url: String(x.url) }));

const normLinks = (list) => (Array.isArray(list) ? list : [])
  .filter((x) => x && x.id != null)
  .map((x) => ({ id: x.id, createdAt: x.createdAt || '', excerpt: String(x.excerpt || '') }));

/** 读草稿；不存在的、过期的、坏掉的都返回 null（顺带把坏掉的那条清掉） */
export function readDraft(noteId) {
  const s = store();
  if (!s) return null;
  const key = keyOf(noteId);
  let raw;
  try { raw = s.getItem(key); } catch { return null; }
  if (!raw) return null;

  let d;
  try { d = JSON.parse(raw); } catch { clearDraft(noteId); return null; }
  if (!d || typeof d !== 'object') { clearDraft(noteId); return null; }

  const at = Number(d.at) || 0;
  // 时间戳缺失、来自未来（改过系统时间）或超过 7 天，都不认
  if (!at || at > Date.now() + 60_000 || Date.now() - at > DRAFT_TTL_MS) { clearDraft(noteId); return null; }

  const text = typeof d.text === 'string' ? d.text : '';
  const images = normImages(d.images);
  const links = normLinks(d.links);
  if (!text.trim() && !images.length && !links.length) return null;
  return {
    text,
    images,
    links,
    at,
    fontSize: d.fontSize === 'sm' || d.fontSize === 'lg' ? d.fontSize : 'md',
  };
}

/** 写草稿；配额满或被禁用时返回 false，调用方不需要弹错——正文还在输入框里 */
export function writeDraft(noteId, { text, images, links, fontSize } = {}) {
  const s = store();
  if (!s) return false;
  const data = {
    v: 1,
    text: String(text || ''),
    images: normImages(images),
    links: normLinks(links),
    fontSize: fontSize || 'md',
    at: Date.now(),
  };
  try { s.setItem(keyOf(noteId), JSON.stringify(data)); return true; } catch { return false; }
}

export function clearDraft(noteId) {
  const s = store();
  if (!s) return;
  try { s.removeItem(keyOf(noteId)); } catch { /* 清不掉也不该影响写字 */ }
}
