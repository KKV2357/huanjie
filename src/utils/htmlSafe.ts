/**
 * v-html 的入参护栏。
 *
 * 项目里有三处 `v-html`：toast、详情弹窗、加载文案。它们接收的字符串并不都是代码里写死的：
 * toast 会带 API 返回的错误原文、详情弹窗会带模型产出的说明、加载文案来自插件。
 * 在 Electron 里渲染进程能读 localStorage（API Key 就在那儿）与 IndexedDB（全部存档），
 * 一句 `<img src=x onerror=…>` 就足够把凭据和存档带走 —— 所以这层不能省。
 *
 * 口径：
 *   - 只保留「换行与少量强调标签」（br/b/strong/i/em/code），且**属性一律不保留**；
 *   - 文本一律转义，`\n` 换成 `<br>`（toast 没有 white-space 规则，换行本来是塌掉的）；
 *   - script/style/iframe/object 这类连同内容一起丢掉，不做"保留文字"的仁慈处理；
 *   - 不在浏览器环境（无 DOMParser，例如 node 测试）时退化为纯转义，绝不原样返回。
 */

const DROP_WITH_CONTENT = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'TEMPLATE']);
const KEEP_TAG = new Set(['BR', 'B', 'STRONG', 'I', 'EM', 'CODE']);

export function escapeHtmlText(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 纯文本 → 可安全交给 v-html 的片段（保留换行） */
export function textToHtml(input: unknown): string {
  return escapeHtmlText(input).replace(/\r?\n/g, '<br>');
}

export function sanitizeRichText(input: unknown): string {
  const source = String(input ?? '');
  if (!source) return '';
  // 没有任何标签迹象：直接转义 + 换行，省掉一次解析
  if (!/<[a-zA-Z!/]/.test(source)) return textToHtml(source);

  const Doc = (globalThis as any).DOMParser;
  if (typeof Doc !== 'function') return textToHtml(source);

  const doc = new Doc().parseFromString(source, 'text/html');
  const out: string[] = [];

  const walk = (node: Node): void => {
    if (node.nodeType === 3 /* text */) {
      out.push(escapeHtmlText(node.nodeValue || '').replace(/\r?\n/g, '<br>'));
      return;
    }
    if (node.nodeType !== 1 /* element */) return; // 注释、CDATA 一律不要
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (DROP_WITH_CONTENT.has(tag)) return;

    if (tag === 'BR') {
      out.push('<br>');
      return;
    }
    const keep = KEEP_TAG.has(tag);
    if (keep) out.push(`<${tag.toLowerCase()}>`);
    el.childNodes.forEach(walk);
    if (keep) out.push(`</${tag.toLowerCase()}>`);
  };

  doc.body.childNodes.forEach(walk);
  return out.join('');
}
