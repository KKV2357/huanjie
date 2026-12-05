/**
 * 正文前缀剥离（2026-12-04）。
 *
 * 叙事历史每条正文常以一段或多段方头前缀开头：
 *   【1000年2月3日 09:05 · 木曾山居】【环境：雨夜】正文……
 *   【仙道1000年2月3日 09:05】正文……（旧档）
 * 界面渲染时一直只剥一层，导出小说更是完全不剥，成品里就留着「【仙道…】」。
 *
 * 这里统一成一条规则：开头连续的 `【…】` 全剥掉，残留的「仙道 / 仙历」纪年字样也去掉。
 * 只动开头，正文中间的【】是内容（如【环境】转场提示），不碰。
 */

/** 开头的方头前缀（可连续多段，段间允许空白） */
const LEADING_PREFIX_RE = /^(?:【[^】]{0,120}】\s*)+/;

/** 纪年前缀残留（旧档「仙道19年…」「仙历19年…」） */
const ERA_PREFIX_RE = /^(?:仙道|仙历)\s*/;

/** 剥掉正文开头的前缀；没有前缀时原样（去首尾空白） */
export function stripNarrativePrefix(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : '';
  return text
    .replace(LEADING_PREFIX_RE, '')
    .replace(ERA_PREFIX_RE, '')
    .trim();
}

/** 只剥一层（历史区与当前正文做文本比对时的口径，保持旧行为） */
export function stripOneNarrativePrefix(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : '';
  return text.replace(/^【[^】]{0,120}】\s*/, '').trim();
}
