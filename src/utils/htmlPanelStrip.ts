/**
 * 整页 HTML 面板的剥离（酒馆「楼层前端」那类东西）。
 *
 * 为什么会漏到正文：酒馆剧本常要求模型在每楼末尾吐一整页 HTML（自带 <style>、<script>、
 * 甚至用 `getChatMessages` 读本楼原文），由酒馆助手的渲染器把它变成一个可折叠面板。
 * 本作正文是纯文本，导入剧本时这类「界面型正则」已经被跳过（见 services/tavern/regexEngine
 * 的 isUiPanelRegex），可模型仍然照剧本要求把它写出来 —— 于是整页源码原样糊在正文里。
 *
 * 这里只认「整页文档」这一种，不做通用 HTML 过滤：
 *   · 带 ``` 围栏、且围栏里是 <!doctype>/<html> 完整文档；
 *   · 没有围栏、直接从 <!doctype html> 写到 </html> 的整页文档。
 * 长度门槛 400 字符，避免把正文里顺口提到的 `<html>` 当面板切掉。
 */

/** 围栏块：```html ... ```（语言标记可省；模型常忘收口，结尾的 ``` 可缺失）
 *  收口判定要求 ``` 后面不是语言标记 —— 否则会把后面那个「```html」的开头当成收口。 */
const FENCE_BLOCK = /```[ \t]*[A-Za-z]*[ \t]*\r?\n([\s\S]*?)(?:```(?![A-Za-z0-9_+-])|$)/g;
/** 没有围栏的整页文档 */
const BARE_DOC = /<!\s*doctype[^>]*>[\s\S]*?<\/html\s*>/gi;
/** 没有 doctype、但也从 <html> 到 </html> 的整页文档 */
const BARE_ROOT = /<html(?:\s[^>]*)?>[\s\S]*?<\/html\s*>/gi;

/** 这段内容是不是一整页 HTML（而不是正文里出现的某个标签） */
function isFullPageHtml(inner: string): boolean {
  if (inner.length < 400) return false;
  return /<!\s*doctype|<html[\s>]/i.test(inner);
}

/** 有没有整页 HTML 面板（只判断，不改写） */
export function containsHtmlSurfacePanel(text: string): boolean {
  if (!text || text.length < 400) return false;
  const src = String(text);
  for (const m of src.matchAll(FENCE_BLOCK)) {
    if (isFullPageHtml(m[1] || '')) return true;
  }
  return BARE_DOC.test(src) || BARE_ROOT.test(src);
}

/**
 * 收拾围栏的残骸。
 *
 * 逐行看：只认「整行就是 ``` 或 ```lang」的行，两两配对。
 *   · 落单的那条（面板被摘走后剩下的空壳）删掉；
 *   · 配对但中间什么都没有的（空代码块）也删掉；
 *   · 真的有内容的代码块原样保留 —— 正文里贴一小段 HTML 样例是玩家的自由。
 */
function dropDanglingFences(text: string): string {
  if (!text.includes('```')) return text;
  const lines = text.split('\n');
  const fenceAt: number[] = [];
  lines.forEach((line, i) => {
    if (/^\s*```[ \t]*[A-Za-z0-9_+-]*[ \t\r]*$/.test(line)) fenceAt.push(i);
  });
  if (!fenceAt.length) return text;

  const drop = new Set<number>();
  for (let k = 0; k < fenceAt.length; k += 2) {
    const open = fenceAt[k];
    const close = fenceAt[k + 1];
    if (close === undefined) {
      drop.add(open);
      continue;
    }
    const body = lines.slice(open + 1, close).join('').trim();
    if (!body) {
      drop.add(open);
      drop.add(close);
    }
  }
  if (!drop.size) return text;
  return lines.filter((_, i) => !drop.has(i)).join('\n');
}

/**
 * 把整页 HTML 面板从正文里摘掉。
 * 摘完剩下的空白会被压一压，不留一屏空行。
 */
export function stripHtmlSurfacePanels(text: string): string {
  if (!text) return '';

  let out = String(text);

  // 整页文档才摘（400 字门槛在 isFullPageHtml 里）；下面收尾的两条对短文本也生效
  if (out.length >= 400) {
    // 1) 围栏块整块丢（连 ``` 一起），只丢「整页文档」那种
    out = out.replace(FENCE_BLOCK, (whole, inner: string) => (isFullPageHtml(inner || '') ? '' : whole));

    // 2) 裸文档
    out = out.replace(BARE_DOC, '');
    out = out.replace(BARE_ROOT, '');
  }

  // 3) 摘完剩下的悬空围栏：模型常忘了收口，最后一个面板后面没有 ```，
  //    面板被摘掉后这行就成了正文里孤零零的「```html」。
  out = dropDanglingFences(out);

  // 4) HTML 注释是剧本的机器标记（如 <!--wave-clock:…-->），不会是叙事
  out = out.replace(/<!--[\s\S]*?-->/g, '');

  if (out === text) return text;

  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]+$/, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
