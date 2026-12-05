/**
 * 酒馆助手 API 清单 · 单一事实源
 *
 * 这份表被三处共用，所以只许在这里定义：
 *   1. 沙箱垫片（shimSource）—— 决定往 iframe 里塞哪些方法
 *   2. 兼容性预检（compatCheck）—— 判断某个脚本能不能跑
 *   3. 脚本库面板 —— 展示「支持 / 部分 / 空实现 / 不支持」
 *
 * 支持等级的判定标准（很重要，别随手升级）：
 *   full    —— 语义与酒馆一致，脚本不需要改
 *   partial —— 能调通，但语义有差异（比如「写消息」在本项目里是写叙事历史）
 *   stub    —— 空实现，不报错也不做事（主要用于 UI 类，屏蔽掉比抛错更友好）
 *   missing —— 直接抛错，让脚本自己走 fallback
 */
export const API_CATALOG = [
    // ─────────── 读取 ───────────
    {
        name: 'getChatMessages',
        support: 'partial',
        group: '读取',
        note: '读叙事历史。范围写法（0 / -1 / "0-3" / {start,end}）都支持；字段名按酒馆 Message 输出（mes/role/send_date/message_id）。',
    },
    {
        name: 'getLastMessageId',
        support: 'full',
        group: '读取',
        note: '返回叙事历史最后一条的 message_id。',
    },
    {
        name: 'getChatMessage',
        support: 'full',
        group: '读取',
        note: '按 message_id 取单条。',
    },
    {
        name: 'getCharacter',
        support: 'partial',
        group: '读取',
        note: '返回当前主角档案，字段做了酒馆 Character 形态的近似映射（name/description/personality）。',
    },
    {
        name: 'getCharacterNames',
        support: 'partial',
        group: '读取',
        note: '返回主角与已知 NPC 的名字列表。',
    },
    {
        name: 'getWorldbookNames',
        support: 'full',
        group: '读取',
        note: '返回已导入的世界书名称。',
    },
    {
        name: 'getLorebookEntries',
        support: 'partial',
        group: '读取',
        note: '按世界书名返回条目，字段名按酒馆 lorebook entry 输出。',
    },
    {
        name: 'getPresetNames',
        support: 'full',
        group: '读取',
        note: '返回已导入的预设名。',
    },
    // ─────────── 写入 ───────────
    {
        name: 'setChatMessages',
        support: 'partial',
        group: '写入',
        note: '改叙事历史里的内容/类型。受保护：不允许凭空新增楼层，只改已存在的。',
    },
    {
        name: 'createChatMessages',
        support: 'partial',
        group: '写入',
        note: '追加一条叙事。只允许追加到末尾，且必须带内容，防止脚本把历史刷爆。',
    },
    {
        name: 'deleteChatMessages',
        support: 'partial',
        group: '写入',
        note: '删除叙事条目。最多一次删 20 条，且不能删最后一条（那是当前回合）。',
    },
    {
        name: 'setLorebookEntries',
        support: 'partial',
        group: '写入',
        note: '批量改世界书条目内容（按 uid 匹配），不新增条目。',
    },
    // ─────────── 变量 ───────────
    {
        name: 'getVariables',
        support: 'partial',
        group: '变量',
        note: 'global / chat 作用域映射到项目的宏变量表（与 {{getvar::}} 共用一份）。character 作用域返回空对象。',
    },
    {
        name: 'setVariables',
        support: 'full',
        group: '变量',
        note: '整体覆盖某个作用域的变量表。',
    },
    {
        name: 'replaceVariables',
        support: 'full',
        group: '变量',
        note: '合并写入（浅合并），不覆盖未提到的键。',
    },
    {
        name: 'insertOrAssignVariables',
        support: 'full',
        group: '变量',
        note: '同上，酒馆新版本别名。',
    },
    {
        name: 'updateVariablesWith',
        support: 'partial',
        group: '变量',
        note: '支持传入函数做增量更新（函数在沙箱里执行，只把结果回传宿主）。',
    },
    {
        name: 'deleteVariable',
        support: 'full',
        group: '变量',
        note: '删除单个变量。',
    },
    // ─────────── 宏 ───────────
    {
        name: 'substitudeMacros',
        support: 'full',
        group: '宏',
        note: '走项目的宏引擎（{{user}} / {{char}} / {{getvar}} / {{time}} 等），与提示词渲染同一套实现。',
    },
    {
        name: 'formatAsTavernRegexedString',
        support: 'partial',
        group: '宏',
        note: '套用正则脚本（placement 按参数选），与项目的正则引擎共用规则池。',
    },
    // ─────────── 事件 ───────────
    {
        name: 'eventOn',
        support: 'full',
        group: '事件',
        note: '订阅宿主事件。项目回合的开始/结束/生成前后都会广播，事件名沿用酒馆的 tavern_events 常量。',
    },
    {
        name: 'eventOnce',
        support: 'full',
        group: '事件',
        note: '只触发一次。',
    },
    {
        name: 'eventOff',
        support: 'full',
        group: '事件',
        note: '取消订阅。',
    },
    {
        name: 'eventEmit',
        support: 'partial',
        group: '事件',
        note: '脚本之间互相广播自定义事件（沙箱内可见，不会外泄到宿主）。',
    },
    {
        name: 'tavern_events',
        support: 'partial',
        group: '事件',
        note: '提供常用事件名常量；项目实际会广播的是 MESSAGE_SENT / MESSAGE_RECEIVED / GENERATION_STARTED / GENERATION_ENDED / CHAT_CHANGED。',
    },
    // ─────────── 工具 ───────────
    {
        name: 'toastr',
        support: 'full',
        group: '工具',
        note: '映射到项目的 toast（info/success/warning/error 四个方法）。',
    },
    {
        name: 'getTavernHelperVersion',
        support: 'stub',
        group: '工具',
        note: '返回固定版本号，让做版本判断的脚本走「老版本」分支。',
    },
    {
        name: 'generate',
        support: 'partial',
        group: '工具',
        note: '借用项目的 AI 服务发一次请求（走 text_optimization 通道），返回文本。',
    },
    {
        name: 'generateRaw',
        support: 'partial',
        group: '工具',
        note: '同上，不带任何上下文。',
    },
    // ─────────── 界面（本项目没有对应 DOM） ───────────
    {
        name: 'setButton',
        support: 'stub',
        group: '界面',
        note: '项目的消息气泡没有可插入按钮的 DOM，空实现。脚本不会崩，但按钮不会出现。',
    },
    {
        name: 'getButton',
        support: 'stub',
        group: '界面',
        note: '返回空数组。',
    },
    {
        name: 'triggerSlash',
        support: 'missing',
        group: '界面',
        note: '没有斜杠命令系统。调用抛错，让脚本走 fallback。',
    },
    {
        name: 'SillyTavern.getContext',
        support: 'full',
        group: '读取',
        note: '返回宿主推送的上下文镜像（chat / characters / name1 / name2 / chatMetadata / extensionSettings / preset / getRequestHeaders）。eventSource 与 TavernHelper.eventOn 是同一个总线。同步返回，无需 await。',
    },
    {
        name: 'iframe_events',
        support: 'stub',
        group: '界面',
        note: '空对象，屏蔽酒馆 iframe 事件。',
    },
    {
        name: '$',
        support: 'missing',
        group: '界面',
        note: '项目不引 jQuery。依赖 $ 操作界面的脚本无法运行。',
    },
    {
        name: 'document.querySelector（酒馆 DOM）',
        support: 'partial',
        group: '界面',
        note: '沙箱与宿主同源，脚本能读写宿主 DOM（也就能挂自己的悬浮球/设置面板）。但本项目没有 #chat / #send_form / .mes 这些酒馆节点，按它们定位的界面增强会落空，脚本一般会走自己的兜底分支。',
    },
    {
        name: 'window.parent / window.top',
        support: 'full',
        group: '界面',
        note: '同源可达。父窗口上镜像了 SillyTavern / TavernHelper / tavern_events / toastr，脚本往 window.top 挂全局、读父窗口配置都能成功（4A 这类引擎型插件初始化就依赖这一条）。',
    },
    // ─────────── 请求改写（引擎型插件的命门） ───────────
    {
        name: 'fetch 拦截酒馆端点',
        support: 'full',
        group: '工具',
        note: 'patch window.fetch 改写 /api/backends/chat-completions/generate 的请求体或回包，是本项目的头等支持路径。改写后的请求经宿主桥接到真实上游厂商，回包按 SSE 原样分片回灌，流式与非流式都能拦。其它 URL 的 fetch 不支持（沙箱不发真网络请求）。',
    },
];
/** name → spec 快查 */
export const API_BY_NAME = Object.fromEntries(API_CATALOG.map((spec) => [spec.name, spec]));
/** 会被计入兼容分的权重：missing 扣得最狠，stub 基本不扣（大多只是 UI） */
export const SUPPORT_WEIGHT = {
    full: 1,
    partial: 0.75,
    stub: 0.6,
    missing: 0,
};
/** 沙箱里要暴露的方法名（与 apiCatalog 对应，垫片据此生成） */
export const RPC_METHODS = [
    'getChatMessages',
    'getLastMessageId',
    'getChatMessage',
    'setChatMessages',
    'createChatMessages',
    'deleteChatMessages',
    'getVariables',
    'setVariables',
    'replaceVariables',
    'insertOrAssignVariables',
    'updateVariablesWith',
    'deleteVariable',
    'substitudeMacros',
    'formatAsTavernRegexedString',
    'getCharacter',
    'getCharacterNames',
    'getWorldbookNames',
    'getLorebookEntries',
    'setLorebookEntries',
    'getPresetNames',
    'generate',
    'generateRaw',
    'getTavernHelperVersion',
];
