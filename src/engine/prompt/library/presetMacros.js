/**
 * 酒馆宏引擎
 *
 * [本地改造] 为什么需要这个文件：
 * 之前导入酒馆预设靠「剥壳」——把 {{setvar::x::正文}} 的外层拿掉只留正文。
 * 这对「用变量包裹一段规则」的写法有效，但对真正把变量当状态用的预设就失效了：
 *
 *   {{setvar::怒气::{{getvar::怒气}}+1}}
 *   {{if {{getvar::怒气}}>=5}}他终于拍案而起{{/if}}
 *
 * 剥壳之后这两行变成废文本，模型看到的是算术表达式和不闭合的 if。
 * 有了这个引擎，变量有真实状态、条件能求值、随机能真随机，
 * 导入一份陌生预设时就不必再逐条人工看有没有宏、宏是什么意思。
 *
 * 设计取舍：
 * 1. 变量状态不按预设隔离 —— 酒馆里 setvar 的作用域本来就是整段聊天，
 *    玩家一次只用一个预设，按预设隔离反而会让「重置变量」的初始化条目失效。
 * 2. setvar 默认输出空（跟酒馆一致），但正文超过 SETVAR_INLINE_THRESHOLD 时
 *    同时输出正文 —— 因为大量预设拿 setvar 当「给内容打标签的容器」，
 *    真按酒馆语义丢空会把整段规则吃掉。
 * 3. 未知宏原样保留，不猜语义。
 */
/** 超过这个长度就认为 setvar 是在包裹正文，而不是存一个开关值 */
const SETVAR_INLINE_THRESHOLD = 12;
/** 取变量，缺失返回空串 */
function readVar(ctx, name) {
    const key = String(name || '').trim();
    if (!key)
        return '';
    return ctx.vars?.[key] ?? '';
}
/** 写变量 */
function writeVar(ctx, name, value, touched) {
    const key = String(name || '').trim();
    if (!key)
        return;
    // ctx.vars 正常由 renderWithPersistedVars 注入；这里兜一层，
    // 免得调用方传了不完整的上下文时整轮渲染直接抛错、把正文一起赔掉。
    if (!ctx.vars)
        ctx.vars = {};
    ctx.vars[key] = value;
    touched.add(key);
}
/** 解析数值，非数字当成 0 */
function toNum(v) {
    const n = Number(String(v).trim());
    return Number.isFinite(n) ? n : 0;
}
/** 处理 1d20 / 2d6+3 这类骰子 */
function rollDice(expr, rng) {
    const m = String(expr).trim().match(/^(\d*)d(\d+)([+-]\d+)?$/i);
    if (!m)
        return expr;
    const times = Math.max(1, Math.min(100, Number(m[1] || 1)));
    const sides = Math.max(2, Math.min(1000, Number(m[2])));
    const bonus = m[3] ? Number(m[3]) : 0;
    let total = 0;
    for (let i = 0; i < times; i++)
        total += 1 + Math.floor(rng() * sides);
    return String(total + bonus);
}
/** 从逗号分隔列表里随机取一个 */
function pickOne(list, rng) {
    const items = String(list)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    if (!items.length)
        return '';
    return items[Math.floor(rng() * items.length)] ?? items[0];
}
/**
 * 求值一个条件表达式。
 * 支持：>= <= > < == != 以及裸变量（非空非 0 为真）。
 * 不支持 && || 嵌套括号 —— 遇到就返回 true，宁可保留内容也不要误删。
 */
function evalCondition(expr, ctx) {
    const text = String(expr || '').replace(/\{\{getvar::([^}]+)\}\}/g, (_m, name) => readVar(ctx, name)).trim();
    if (!text)
        return true;
    const cmp = text.match(/^(.+?)\s*(>=|<=|==|!=|>|<)\s*(.+)$/);
    if (cmp) {
        const left = cmp[1].trim();
        const op = cmp[2];
        const right = cmp[3].trim();
        const ln = Number(left);
        const rn = Number(right);
        const numeric = Number.isFinite(ln) && Number.isFinite(rn);
        switch (op) {
            case '>=':
                return numeric ? ln >= rn : left >= right;
            case '<=':
                return numeric ? ln <= rn : left <= right;
            case '>':
                return numeric ? ln > rn : left > right;
            case '<':
                return numeric ? ln < rn : left < right;
            case '==':
                return numeric ? ln === rn : left === right;
            case '!=':
                return numeric ? ln !== rn : left !== right;
            default:
                return true;
        }
    }
    // 裸变量：非空、非 0、非 false 视为真
    if (/^(0|false|no|off|)$/i.test(text))
        return false;
    return true;
}
/** 处理 {{if}} ... {{else}} ... {{/if}}，由内向外逐层消解 */
function resolveConditionals(text, ctx) {
    let out = text;
    // 先把条件表达式里嵌套的 {{getvar::x}} 展开。
    // 不展开的话，下面的 [^}]* 会被内层的 }} 截断，把 ">=5}}暴怒" 当成正文输出。
    for (let i = 0; i < 6; i++) {
        const before = out;
        out = out.replace(/\{\{if([^{}]*?)\{\{getvar::([^{}]+)\}\}([^{}]*?)\}\}/gi, (_m, head, name, tail) => {
            return `{{if${head}${readVar(ctx, name)}${tail}}}`;
        });
        if (out === before)
            break;
    }
    // 最多 12 层，防止畸形嵌套死循环
    for (let depth = 0; depth < 12; depth++) {
        const re = /\{\{if(?:::|::)?([^}]*)\}\}([\s\S]*?)\{\{\/if\}\}/i;
        const m = out.match(re);
        if (!m)
            break;
        const cond = m[1];
        const body = m[2];
        const elseSplit = body.split(/\{\{else\}\}/i);
        const chosen = evalCondition(cond, ctx) ? elseSplit[0] : elseSplit[1] ?? '';
        out = out.replace(m[0], chosen);
    }
    return out;
}
/**
 * 收集一段文本里所有会被读回来的变量名（{{getvar::x}} / {{getglobalvar::x}}）。
 *
 * [本地改造] 用来判断某个 {{setvar::x::正文}} 该不该把正文也输出：
 * 只要后面有人 getvar 它，值就会在读取处出现，定义处再吐一遍就是重复。
 */
export function collectConsumedVars(text) {
    const out = new Set();
    const re = /\{\{\s*get(?:global)?var\s*::\s*([^}]*?)\s*\}\}/gi;
    let m;
    while ((m = re.exec(String(text || ''))) !== null) {
        const name = String(m[1] || '').trim();
        if (name)
            out.add(name);
    }
    return out;
}
/**
 * 渲染一段含酒馆宏的文本。
 * 会做多轮迭代，以便处理 {{setvar::x::{{getvar::y}}}} 这类嵌套。
 */
export function renderStMacros(input, ctx, opts) {
    const rng = ctx.rng || Math.random;
    const touched = new Set();
    const unknown = new Set();
    let strippedSetvars = 0;
    let text = String(input || '');
    if (!text)
        return { text: '', touchedVars: [], unknownMacros: [], strippedSetvars: 0 };
    // [本地改造] 没显式指定就自己算：整段里凡是被 getvar 读过的变量，定义处一律静默。
    // 这样调用方不用改造，「变量定义 → 总装图回填」的预设自动不会重复输出。
    const silentVars = opts?.silentVars ?? collectConsumedVars(text);
    // 条件块先消解，避免 if 里的 setvar 被无差别执行
    text = resolveConditionals(text, ctx);
    for (let round = 0; round < 6; round++) {
        let changed = false;
        const next = text.replace(/\{\{([^{}]*?)\}\}/g, (whole, inner) => {
            const raw = String(inner || '').trim();
            if (!raw)
                return '';
            // 注释
            if (raw.startsWith('//')) {
                changed = true;
                return '';
            }
            const parts = raw.split('::');
            let head = (parts[0] || '').trim().toLowerCase();
            const arg1 = parts[1] ?? '';
            const rest = parts.slice(2).join('::');
            // 兼容单冒号写法：{{roll:1d6}} / {{random:a,b,c}}
            let inlineArg = '';
            const colon = head.indexOf(':');
            if (colon > 0) {
                inlineArg = head.slice(colon + 1).trim();
                head = head.slice(0, colon).trim();
            }
            switch (head) {
                // ---- 变量 ----
                case 'setvar':
                case 'setglobalvar': {
                    const name = arg1.trim();
                    const value = rest;
                    writeVar(ctx, name, value, touched);
                    strippedSetvars++;
                    changed = true;
                    // [本地改造] 被 {{getvar::同名}} 消费的变量，这里只写不输出。
                    // 酒馆本身 setvar 恒返回空，值是靠后文 getvar 回填的；
                    // 旧实现为了让「拿 setvar 当内容容器」的预设能用，长正文会原样吐出，
                    // 于是同一段规则在正文里出现两遍（定义处一遍、总装图一遍）。
                    // 现在只要这个变量后面真有人 getvar，就按酒馆语义静默。
                    if (silentVars?.has(name))
                        return '';
                    // 其余情况仍按老规矩：长正文当作「带标签的内容块」，既存变量也保留正文
                    const keepBody = value.length >= SETVAR_INLINE_THRESHOLD;
                    return keepBody ? value : '';
                }
                case 'addvar':
                case 'incvar': {
                    const name = arg1.trim();
                    const delta = head === 'incvar' ? 1 : toNum(rest || '1');
                    writeVar(ctx, name, String(toNum(readVar(ctx, name)) + delta), touched);
                    changed = true;
                    return '';
                }
                case 'decvar': {
                    const name = arg1.trim();
                    writeVar(ctx, name, String(toNum(readVar(ctx, name)) - 1), touched);
                    changed = true;
                    return '';
                }
                case 'getvar':
                case 'getglobalvar': {
                    changed = true;
                    return readVar(ctx, arg1);
                }
                // ---- 随机 ----
                case 'random':
                case 'pick': {
                    changed = true;
                    // [本地改造] 酒馆的写法是 {{random::a::b::c}}，选项本身就用 :: 分隔。
                    // 旧实现把 parts.slice(2).join('::') 当成一个参数交给 pickOne，
                    // 于是「整串选项」被当成唯一候选原样输出 —— 两个选项时看不出来
                    // （输出恰好等于其中一个），浪潮噪声锚点那种 1350 项的就露馅了：
                    // 14 万字原文渲染成 12 万字，而不是抽出一个字符。
                    const opts = parts.slice(1).map((s) => s.trim()).filter((s) => s !== '');
                    if (opts.length > 1)
                        return String(opts[Math.floor(rng() * opts.length)]);
                    // 单参数写法 {{random:a,b,c}} 仍走 pickOne
                    return pickOne(opts[0] ?? inlineArg, rng);
                }
                case 'roll': {
                    changed = true;
                    return rollDice(rest || arg1 || inlineArg, rng);
                }
                // ---- 内置文本 ----
                case 'user':
                    changed = true;
                    return ctx.userName;
                case 'char':
                    changed = true;
                    return ctx.charName;
                case 'newline':
                    changed = true;
                    return '\n';
                case 'trim':
                case 'noop':
                    changed = true;
                    return '';
                case 'time': {
                    changed = true;
                    const d = new Date();
                    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                }
                case 'date': {
                    changed = true;
                    const d = new Date();
                    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                }
                default:
                    // 不认识的宏原样留着，交给调用方决定要不要提示
                    unknown.add(raw);
                    return whole;
            }
        });
        text = next;
        if (!changed)
            break;
    }
    // 清掉宏处理后留下的空行堆积
    text = text.replace(/\n{3,}/g, '\n\n').trim();
    return {
        text,
        touchedVars: [...touched],
        unknownMacros: [...unknown],
        strippedSetvars,
    };
}
/** 变量持久化：酒馆的 setvar 跨回合保持，这里用 localStorage 承担同样职责 */
const VARS_KEY = 'huanjie_st_macro_vars_v1';
export function loadMacroVars() {
    try {
        const raw = localStorage.getItem(VARS_KEY);
        if (!raw)
            return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    }
    catch {
        return {};
    }
}
export function saveMacroVars(vars) {
    try {
        localStorage.setItem(VARS_KEY, JSON.stringify(vars));
    }
    catch {
        /* 写不进去不影响正文生成 */
    }
}
export function clearMacroVars() {
    try {
        localStorage.removeItem(VARS_KEY);
    }
    catch {
        /* ignore */
    }
}
/** 给外部用的快捷渲染：自动读变量表、渲染后写回 */
export function renderWithPersistedVars(text, names) {
    const vars = loadMacroVars();
    const result = renderStMacros(text, { userName: names.userName, charName: names.charName, vars });
    if (result.touchedVars.length > 0)
        saveMacroVars(vars);
    return result;
}
