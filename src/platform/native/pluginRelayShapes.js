/**
 * 插件通道 · 请求体转码
 *
 * 为什么需要这一层：
 *   酒馆插件改的是「酒馆补全端点的请求体」—— 也就是 OpenAI 那种 `{ messages: [{role, content}] }`。
 *   而我们项目对 Claude / Gemini 用的是**厂商原生请求体**（`system` + `messages` / `contents` + `parts`），
 *   直接把这坨 JSON 交给插件，插件找不到 `messages[]`，改了个寂寞。
 *
 *   所以插件通道必须是三段：
 *      原生体 ──toSt──▶ 酒馆形状 ──插件改写──▶ 酒馆形状 ──fromSt──▶ 原生体 ──▶ 上游
 *
 * 设计要点：
 *   · fromSt 一律以「原始原生体」为底板，只覆盖插件**确实动过**的字段。
 *     插件不认识 thinking / safetySettings / generationConfig 这些，如果让它整包回写，
 *     这些原生专有配置会在插件手里丢掉（thinking 没了、安全设置回默认，症状很难查）。
 *   · toSt 必须把 system 拆成 system 消息 —— 酒馆里 system 就是 messages 里的一条，
 *     破限类插件靠「找到 system 那条往里加话」工作。
 */
/** 把 content 摊成纯文本：兼容 string / [{type:'text',text}] / [{text}] */
function contentToText(content) {
    if (typeof content === 'string')
        return content;
    if (Array.isArray(content)) {
        return content
            .map((part) => {
            if (typeof part === 'string')
                return part;
            if (part && typeof part === 'object') {
                const p = part;
                if (typeof p.text === 'string')
                    return p.text;
            }
            return '';
        })
            .join('');
    }
    if (content === null || content === undefined)
        return '';
    try {
        return JSON.stringify(content);
    }
    catch {
        return String(content);
    }
}
function readMessages(value) {
    if (!Array.isArray(value))
        return [];
    return value
        .filter((m) => !!m && typeof m === 'object')
        .map((m) => ({
        role: String(m.role ?? 'user'),
        content: m.content,
        ...(typeof m.name === 'string' ? { name: m.name } : {})
    }));
}
/** 整段响应可能不是 JSON（SSE 或错误页），解析不了就交回调用方 */
function tryParse(raw) {
    const text = (raw || '').trim();
    if (!text.startsWith('{'))
        return null;
    try {
        const parsed = JSON.parse(text);
        return parsed && typeof parsed === 'object' ? parsed : null;
    }
    catch {
        return null;
    }
}
/**
 * OpenAI 兼容端点：原生体本来就是酒馆形状，转码近乎恒等。
 * 仍然过一遍 fromSt，是为了让「插件把 messages 删空 / 换成字符串」这类异常早发现。
 */
export const OPENAI_SHAPE = {
    label: 'openai-compat',
    toSt: (native, model) => ({
        ...native,
        model: native.model || model,
        messages: readMessages(native.messages)
    }),
    fromSt: (st, native, forceStream) => {
        const out = { ...native };
        const messages = readMessages(st.messages);
        if (messages.length)
            out.messages = messages;
        if (typeof st.model === 'string' && st.model)
            out.model = st.model;
        if (typeof st.temperature === 'number')
            out.temperature = st.temperature;
        if (typeof st.max_tokens === 'number')
            out.max_tokens = st.max_tokens;
        if (typeof st.max_completion_tokens === 'number')
            out.max_completion_tokens = st.max_completion_tokens;
        if (forceStream)
            out.stream = true;
        return out;
    },
    delta: (data) => {
        const choices = data.choices;
        const delta = choices?.[0]?.delta;
        const content = delta?.content;
        return typeof content === 'string' ? content : '';
    },
    fullText: (raw) => {
        const json = tryParse(raw);
        if (!json)
            return null;
        const choices = json.choices;
        const message = choices?.[0]?.message;
        const content = message?.content;
        return typeof content === 'string' ? content : '';
    }
};
/** Claude 原生：`system` 是顶层字段，`messages` 只有 user/assistant */
export const CLAUDE_SHAPE = {
    label: 'claude',
    toSt: (native, model) => {
        const messages = [];
        if (typeof native.system === 'string' && native.system) {
            messages.push({ role: 'system', content: native.system });
        }
        messages.push(...readMessages(native.messages));
        return {
            model: native.model || model || '',
            messages,
            stream: true,
            max_tokens: native.max_tokens,
            temperature: native.temperature
        };
    },
    fromSt: (st, native, forceStream) => {
        const out = { ...native };
        const messages = readMessages(st.messages);
        if (messages.length) {
            const systemParts = [];
            const conv = [];
            for (const m of messages) {
                if (m.role === 'system')
                    systemParts.push(contentToText(m.content));
                else
                    conv.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content });
            }
            // 插件把 system 挪走了也要能落回顶层：Claude 不接受 system 角色出现在 messages 里
            if (systemParts.length)
                out.system = systemParts.join('\n\n');
            else if (!messages.some((m) => m.role === 'system'))
                delete out.system;
            out.messages = conv;
        }
        if (typeof st.max_tokens === 'number')
            out.max_tokens = st.max_tokens;
        if (typeof st.temperature === 'number')
            out.temperature = st.temperature;
        if (typeof st.model === 'string' && st.model)
            out.model = st.model;
        if (forceStream)
            out.stream = true;
        return out;
    },
    delta: (data) => {
        if (data.type !== 'content_block_delta')
            return '';
        const delta = data.delta;
        const text = delta?.text;
        return typeof text === 'string' ? text : '';
    },
    fullText: (raw) => {
        const json = tryParse(raw);
        if (!json)
            return null;
        const blocks = json.content;
        if (!Array.isArray(blocks))
            return '';
        return blocks.map((b) => (typeof b.text === 'string' ? b.text : '')).join('');
    }
};
/** Gemini 原生：`contents[].parts[].text`，system 走 `systemInstruction`，模型名在 URL 里 */
export const GEMINI_SHAPE = {
    label: 'gemini',
    toSt: (native, model) => {
        const messages = [];
        const sys = native.systemInstruction;
        const sysText = Array.isArray(sys?.parts) ? sys.parts.map((p) => p.text || '').join('') : '';
        if (sysText)
            messages.push({ role: 'system', content: sysText });
        for (const item of Array.isArray(native.contents) ? native.contents : []) {
            const c = item;
            const text = Array.isArray(c.parts) ? c.parts.map((p) => p.text || '').join('') : '';
            messages.push({ role: c.role === 'model' ? 'assistant' : 'user', content: text });
        }
        return {
            // 模型名只在 URL 里，这里给插件一个可读值（fromSt 不会写回 body）
            model: model || '',
            messages,
            stream: true
        };
    },
    fromSt: (st, native) => {
        const out = { ...native };
        const messages = readMessages(st.messages);
        if (!messages.length) {
            // 没有 messages 就原样发（插件可能压根没动请求）
            delete out.stream;
            return out;
        }
        const systemParts = [];
        const contents = [];
        for (const m of messages) {
            const text = contentToText(m.content);
            if (m.role === 'system')
                systemParts.push(text);
            else
                contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text }] });
        }
        if (systemParts.length)
            out.systemInstruction = { parts: [{ text: systemParts.join('\n\n') }] };
        out.contents = contents;
        // Gemini 对未知字段是硬报错：model 在 URL 里，messages 是酒馆形状，stream 也不认
        delete out.model;
        delete out.messages;
        delete out.stream;
        return out;
    },
    delta: (data) => {
        const candidates = data.candidates;
        const content = candidates?.[0]?.content;
        const parts = content?.parts;
        if (!Array.isArray(parts))
            return '';
        let text = '';
        for (const part of parts) {
            // thought 部分单独走 thinking 标签，这里只取正文
            if (part.thought)
                continue;
            if (typeof part.text === 'string')
                text += part.text;
        }
        return text;
    },
    fullText: (raw) => {
        const json = tryParse(raw);
        if (!json)
            return null;
        const candidates = json.candidates;
        const content = candidates?.[0]?.content;
        const parts = content?.parts;
        if (!Array.isArray(parts))
            return '';
        return parts.map((p) => (p.thought ? '' : typeof p.text === 'string' ? p.text : '')).join('');
    }
};
