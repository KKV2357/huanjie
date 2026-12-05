/**
 * 脚本兼容性预检
 *
 * 导入一个酒馆脚本时，先静态扫一遍它调了哪些 API，再对照 apiCatalog 算个分。
 * 目的是把「装上去才发现不工作」变成「导入时就告诉你哪里不工作」。
 *
 * 这是静态扫描，不做语法分析，所以宁可误报也不要漏报：
 * 误报只是让分数偏低，漏报会让用户以为能用。
 */
import { API_BY_NAME, SUPPORT_WEIGHT, API_CATALOG } from '@/platform/native/apiCatalog';
/** 明确会让脚本失效的写法 */
const BLOCKER_PATTERNS = [
    // SillyTavern.getContext、window.parent.SillyTavern、fetch 改写都已不再是阻塞项：
    // 沙箱与宿主同源（allow-same-origin），父窗口上也镜像了 SillyTavern / TavernHelper，
    // 引擎型插件（破限 / 审查绕过）靠的就是这几条。把它们判成阻塞等于把主力插件挡在门外。
    { re: /\btriggerSlash\s*\(/, why: '调用斜杠命令：项目没有斜杠命令系统' },
    { re: /jQuery|\$\(\s*['"`]#|\$\(\s*['"`]\.mes/, why: '用 jQuery 操作酒馆 DOM：项目没有 jQuery' },
];
/**
 * 不致命、但会落空一截的写法。
 * 这类代码不会让脚本崩，只是它想找的酒馆节点（#chat / .mes / #send_form）本项目没有，
 * 于是相关界面增强静默失效 —— 核心逻辑（改写请求、处理流）一般仍然照常工作。
 */
const WARN_PATTERNS = [
    {
        re: /#chat\b|#send_form\b|#sheld\b|#qr--bar\b|\.mes\b/,
        why: '按酒馆界面节点（#chat / .mes / #send_form）定位元素：本项目没有这些节点，相关界面增强会落空',
    },
    {
        re: /document\s*\.\s*querySelector\s*\(\s*['"`]\.mes/,
        why: '选择酒馆消息气泡：本项目消息不是 .mes 结构，选中结果为空',
    },
];
/** 检测脚本是否真的调用了某个 API 名 */
function usesApi(code, name) {
    if (name === 'SillyTavern.getContext')
        return /SillyTavern\s*\.\s*getContext/.test(code);
    if (name === 'window.parent / window.top')
        return /window\s*\.\s*(parent|top)\b/.test(code);
    if (name === 'document.querySelector（酒馆 DOM）') {
        return /document\s*\.\s*querySelector/.test(code);
    }
    if (name === 'fetch 拦截酒馆端点') {
        return /\/api\/backends\/chat-completions\/generate/.test(code);
    }
    if (name === '$') {
        return /(?<![$\w])\$\s*\(/.test(code);
    }
    if (name === 'tavern_events') {
        return /\btavern_events\b/.test(code);
    }
    if (name === 'iframe_events') {
        return /\biframe_events\b/.test(code);
    }
    if (name === 'toastr') {
        return /\btoastr\s*\./.test(code);
    }
    // 常见两种写法：TavernHelper.xxx(...) / 解构后直接 xxx(...)
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const dotted = new RegExp(`\\.\\s*${escaped}\\s*\\(`);
    const bare = new RegExp(`(?<![.\\w])${escaped}\\s*\\(`);
    const referenced = new RegExp(`(?<![.\\w])${escaped}(?![\\w])`);
    // 方法名本身够特别时（带大写驼峰），仅引用也算使用
    const distinctive = /[A-Z]/.test(name) && name.length > 6;
    return dotted.test(code) || bare.test(code) || (distinctive && referenced.test(code));
}
export function checkScriptCompat(code) {
    const ok = [];
    const partial = [];
    const stub = [];
    const missing = [];
    for (const spec of API_CATALOG) {
        // 界面类的通配项单独处理，避免和具体方法名混淆
        if (!usesApi(code, spec.name))
            continue;
        switch (spec.support) {
            case 'full':
                ok.push(spec.name);
                break;
            case 'partial':
                partial.push(spec.name);
                break;
            case 'stub':
                stub.push(spec.name);
                break;
            case 'missing':
                missing.push(spec.name);
                break;
        }
    }
    const blockers = [];
    for (const { re, why } of BLOCKER_PATTERNS) {
        if (re.test(code))
            blockers.push(why);
    }
    const warnings = [];
    for (const { re, why } of WARN_PATTERNS) {
        if (re.test(code))
            warnings.push(why);
    }
    // 有硬阻塞时不再重复提示「不致命」的项，免得结论看着更糟
    if (blockers.length)
        warnings.length = 0;
    // 打分：只按「被调用到的 API」加权，没用到的 API 不该拉低分数
    const touched = [...ok, ...partial, ...stub, ...missing];
    let score = 100;
    if (touched.length) {
        const total = touched.reduce((sum, name) => {
            const spec = API_BY_NAME[name];
            return sum + (spec ? SUPPORT_WEIGHT[spec.support] : 0);
        }, 0);
        score = Math.round((total / touched.length) * 100);
    }
    // 有硬阻塞项就封顶，因为那不是「部分可用」而是「关键路径断了」
    if (blockers.length)
        score = Math.min(score, 40);
    if (missing.length && !blockers.length)
        score = Math.min(score, 75);
    // 界面类写法只影响局部功能，最多扣到 85，避免把能正常改写请求的插件打成「勉强可用」
    if (warnings.length && !blockers.length)
        score = Math.min(score, 85);
    return {
        score,
        ok,
        partial,
        stub,
        missing,
        blockers: [...new Set(blockers)],
        warnings: [...new Set(warnings)],
        verdict: buildVerdict(score, ok.length, partial.length, stub.length, missing.length, blockers.length, warnings.length),
    };
}
function buildVerdict(score, okN, partialN, stubN, missingN, blockerN, warnN) {
    if (!okN && !partialN && !stubN && !missingN) {
        return '没检测到任何酒馆 API 调用。可能是纯本地逻辑脚本，也可能不是酒馆脚本。';
    }
    if (blockerN) {
        return `预计不可用：命中 ${blockerN} 项硬阻塞（大多是操作酒馆界面的写法）。装上不会崩，但核心功能大概率不工作。`;
    }
    if (missingN) {
        return `部分可用：有 ${missingN} 项 API 本项目不提供，脚本应该会走 fallback 分支。`;
    }
    if (score >= 90) {
        return warnN
            ? `预计可用：核心能力（请求改写 / 上下文 / 事件）都支持；有 ${warnN} 处界面类写法会落空，不影响主流程。`
            : '预计可用：只依赖本项目已完整实现的能力。';
    }
    if (score >= 70)
        return '大概率可用：存在若干语义差异（主要集中于消息写入与界面类接口），核心逻辑应可正常运行。';
    return '勉强可用：依赖较多仅部分实现的能力，建议导入后先查看日志，再决定是否启用。';
}
