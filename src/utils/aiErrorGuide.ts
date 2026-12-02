/**
 * [B7] AI 请求失败的分级说明。
 *
 * 以前所有失败都汇成一句「AI处理失败: xxx」：401、余额不足、超时、模型把 JSON 写歪
 * 在界面上长得一模一样，玩家只能猜。这里按「错在哪一层」分类，每类给一句人话 +
 * 两三条能直接动手的处理建议，并给出最合适的下一步动作（重试 / 去改 API / 换模型）。
 *
 * 纯函数，不依赖 store 与 Vue，方便单测与复用。
 */

export type AiErrorLevel =
  | 'auth'
  | 'permission'
  | 'endpoint'
  | 'balance'
  | 'quota'
  | 'context'
  | 'network'
  | 'timeout'
  | 'format'
  | 'blocked'
  | 'empty'
  | 'unknown';

/** 弹窗右侧主按钮要触发的动作 */
export type AiErrorAction = 'retry' | 'api' | 'model' | 'none';

export interface AiErrorGuide {
  level: AiErrorLevel;
  /** 弹窗标题，带错误层级，例如「鉴权失败 · 401」 */
  title: string;
  /** 一行摘要，给 toast 用 */
  short: string;
  /** 完整说明 + 处理建议，给弹窗用（多行） */
  body: string;
  action: AiErrorAction;
  actionLabel: string;
}

interface Rule {
  level: AiErrorLevel;
  test: RegExp;
  title: string;
  short: string;
  body: string;
  action: AiErrorAction;
  actionLabel: string;
}

/**
 * 顺序即优先级：
 * 余额不足要先于限流判断（两者都可能是 429）；上下文超限要先于一般 400；
 * 超时要先于网络（ETIMEDOUT 两类都能匹配）。
 */
const RULES: Rule[] = [
  {
    level: 'balance',
    test: /insufficient[_\s-]?balance|insufficient[_\s-]?quota|exceeded your current quota|余额不足|额度已用尽|欠费|arrears|billing|402/i,
    title: '额度不足 · 账户余额',
    short: '账户额度不足，本次请求被上游拒绝',
    body:
      '上游明确返回了「额度 / 余额不足」。这不是模型写错，重试同一个 Key 也不会变好。\n\n' +
      '怎么处理：\n' +
      '1. 去「API 管理」确认当前主 API 用的是哪个 Key，到对应平台充值或换一个有额度的 Key。\n' +
      '2. 如果主 API 是共享/试用 Key，把它换成自己的 Key 再试。\n' +
      '3. 充值到账后回来点下面的「重新生成本回合」即可，本回合不会丢。',
    action: 'api',
    actionLabel: '去 API 管理',
  },
  {
    level: 'quota',
    test: /429|rate[_\s-]?limit|too many requests|请求过于频繁|限流|tpm|rpm/i,
    title: '被限流 · 429',
    short: '请求太频繁，被上游限流了',
    body:
      '上游返回 429：短时间内请求过多，或该 Key 的每分钟额度被打满。\n\n' +
      '怎么处理：\n' +
      '1. 等 30~60 秒再点「重新生成本回合」，一般就能过。\n' +
      '2. 连续出现说明额度确实不够：到「设置 → 游戏」关掉分步生成，一回合只发一次请求，压力减半。\n' +
      '3. 或到「API 管理」给主 API 加一个备用渠道。',
    action: 'retry',
    actionLabel: '重新生成本回合',
  },
  {
    level: 'auth',
    test: /401|invalid[_\s-]?api[_\s-]?key|incorrect api key|no api key|unauthorized|authentication|鉴权|未授权|key 无效|key无效/i,
    title: '鉴权失败 · 401',
    short: 'API Key 无效或没有带上',
    body:
      '上游返回 401：这次请求的 Key 是空的、写错了，或者已经失效。\n\n' +
      '怎么处理：\n' +
      '1. 打开「API 管理 → 主 API」，检查 Key 是否为空、是否多复制了空格或引号。\n' +
      '2. 确认 Key 与 API 地址是同一家的（把 OpenAI 的 Key 填到别家地址上会一直 401）。\n' +
      '3. 改完点「保存」后回来重试本回合。',
    action: 'api',
    actionLabel: '去 API 管理',
  },
  {
    level: 'permission',
    test: /403|forbidden|permission[_\s-]?denied|not allowed|无权|权限不足/i,
    title: '无访问权限 · 403',
    short: 'Key 无权使用这个模型',
    body:
      '上游返回 403：Key 本身有效，但不允许调用这个模型（或该渠道没给这个模型开权限）。\n\n' +
      '怎么处理：\n' +
      '1. 到「API 管理」把模型换成该 Key 支持的型号（例如同系列的轻量版先验证通路）。\n' +
      '2. 确认这个模型不需要单独申请开通。\n' +
      '3. 换好后重试本回合。',
    action: 'model',
    actionLabel: '去换模型',
  },
  {
    level: 'endpoint',
    test: /404|model[_\s-]?not[_\s-]?found|does not exist|no such model|not found/i,
    title: '地址或模型不存在 · 404',
    short: 'API 地址或模型名对不上',
    body:
      '上游返回 404：请求打到的地址上没有这个接口，或者模型名拼错了。\n\n' +
      '怎么处理：\n' +
      '1. 检查「API 管理」里的地址：多数渠道需要以 /v1 结尾，多一层或少一层都会 404。\n' +
      '2. 检查模型名大小写与连字符（例如 deepseek-chat 不是 deepseek_chat）。\n' +
      '3. 改完重试本回合。',
    action: 'api',
    actionLabel: '去 API 管理',
  },
  {
    level: 'context',
    test: /context[_\s-]?length|maximum context|context window|too many tokens|reduce the length|token limit|上下文.{0,4}(超|上限)|超出.{0,6}长度/i,
    title: '上下文超限 · 请求过长',
    short: '这一回合的提示词超过了模型能吃的长度',
    body:
      '上游拒绝是因为请求本身太长，不是格式错误。\n\n' +
      '怎么处理：\n' +
      '1. 打开「设置 → 游戏」，把短期记忆条数调小，或关闭分步生成再试。\n' +
      '2. 若刚导入了一份很大的预设/世界书，先在对应面板停用一部分条目。\n' +
      '3. 换一个上下文更大的模型（同渠道的长上下文版本）。',
    action: 'model',
    actionLabel: '去换模型',
  },
  {
    level: 'timeout',
    test: /timeout|timed out|etimedout|abort|超时/i,
    title: '请求超时',
    short: '上游太久没有返回',
    body:
      '请求发出去了，但等不到结果就超时了。常见于长回合、模型排队、或网络抖动。\n\n' +
      '怎么处理：\n' +
      '1. 直接点「重新生成本回合」，多数情况下第二次就通了。\n' +
      '2. 经常超时：到「API 管理」把该模型的「最大输出」调小一档，或换更快的型号。\n' +
      '3. 关掉分步生成也能缩短单次等待。',
    action: 'retry',
    actionLabel: '重新生成本回合',
  },
  {
    level: 'network',
    // failed to fetch 是 Chromium 侧网络失败最典型的文案，字序和 fetch failed 相反，
    // 单靠 /fetch failed/ 匹配不到，会一路掉到「未归类」去。
    test: /econnrefused|enotfound|econnreset|fetch failed|failed to fetch|network|socket hang up|无法连接|连不上|网络/i,
    title: '连接失败 · 网络',
    short: '连不上 API 服务器',
    body:
      '请求根本没到达上游：域名解析失败、连接被拒，或被本地网络/代理拦住。\n\n' +
      '怎么处理：\n' +
      '1. 确认本机能正常上网，代理软件是否在运行、是否需要给桌面端配代理。\n' +
      '2. 到「API 管理」核对地址是否写错（例如把 https 写成 http、域名多了路径）。\n' +
      '3. 换一个网络环境或渠道后重试。',
    action: 'api',
    actionLabel: '去 API 管理',
  },
  {
    level: 'blocked',
    // 「内容审核 / 静默拦截」也要认：中转站把审核拦截伪装成 HTTP 200 + 空正文时，
    // 错误文案里根本不会出现 content_filter 这种字段名，只会是我们自己拼的那句话。
    test: /content[_\s-]?filter|safety|moderation|policy|内容政策|内容审核|安全策略|静默拦截|拒绝|refus/i,
    title: '被上游内容策略拦下',
    short: '模型已拒绝该请求',
    body:
      '上游的安全策略判定这次请求不合规，直接给了拒绝或空内容。常见表现是：正常情节能写，一到露骨段落就立刻返回空正文，而且不报错。\n\n' +
      '怎么处理：\n' +
      '1. 打开「API 管理 → API 池」，在「正文」那张卡片下面找到「自动 NSFW 切换」，把「NSFW 通道」指向一条审核宽松的 API（实测同项目下 DeepSeek 系能写，Gemini 系会被拦）。开启后只有本回合判为露骨情节、且正文 API1 报错或返回空正文时，才会在重试中改用那条，收尾再切回来。\n' +
      '2. 暂时不想开自动切换：到「API 管理」把正文模型直接换成宽松的那条。\n' +
      '3. 只想保留当前模型：把这一回合的动作写含蓄些再重试。',
    action: 'retry',
    actionLabel: '重新生成本回合',
  },
  {
    // 必须排在 format 之前：空响应的历史文案是「AI响应为空或格式错误」，
    // 里面含「格式」二字，会被下面那条 /格式|json|parse/ 先吃掉，
    // 于是弹窗跟你说「模型没按 JSON 结构输出，去降温度、开强制 JSON、开分步生成」——
    // 全是对空正文无效的动作。这里先按「上游根本没吐字」归类。
    //
    // 但要排在 blocked 之后：如果错误里带 SAFETY / content_filter，
    // 那是被审核拦截，该走上面那条，不能算单纯的空回复。
    level: 'empty',
    test: /为空|空正文|空内容|没有任何内容|没拿到内容|返回空|响应为空|empty (response|content)/i,
    title: '模型没有返回正文',
    short: '请求通了，但上游一个字都没吐',
    body:
      'HTTP 200，请求格式也没问题，但上游返回的正文是空字符串。这不是「格式漂移」——模型压根没写东西，所以调温度、开强制 JSON、开分步生成都不会有用。\n\n' +
      '怎么处理：\n' +
      '1. 先点「重新生成本回合」，中转站偶发抖动时第二次通常就通了。\n' +
      '2. 反复出现：到「API 管理」把「最大输出」调大一档，并检查模型名里的思考档位（如 -low / -thinking）是否把预算吃在思考上。\n' +
      '3. 再不行就换一个渠道验证通路；同一家的免费/低价中转最容易在长提示词时空回。',
    action: 'retry',
    actionLabel: '重新生成本回合',
  },
  {
    level: 'format',
    test: /格式|格式错误|json|parse|unexpected token|validation|结构|schema/i,
    title: '回复格式漂移',
    short: '模型没有按约定的 JSON 结构回复',
    body:
      '请求成功，模型也确实写了正文，但没按约定结构输出，重试两次仍未纠正，属于「格式漂移」，常见于温度偏高、模型规模较小、或提示词被大量自定义内容稀释的情形。\n\n' +
      '怎么处理：\n' +
      '1. 先点「重新生成本回合」，同一句话多半能过。\n' +
      '2. 反复出现：到「API 管理」把温度降到 0.6 以下，并确认该模型的「强制 JSON 输出」是开着的。\n' +
      '3. 仍不行就换一个遵循指令更强的模型；或打开「设置 → 游戏 → 分步生成」，把正文与指令拆开生成，格式压力小很多。',
    action: 'retry',
    actionLabel: '重新生成本回合',
  },
];

const UNKNOWN: Omit<Rule, 'test' | 'level'> = {
  title: '请求失败',
  short: 'AI 没有正常返回',
  body:
    '上游返回了未归类的错误。原始信息见下：\n\n{RAW}\n\n' +
    '怎么处理：\n' +
    '1. 先点「重新生成本回合」试一次。\n' +
    '2. 反复失败就把上面的原始信息对照「API 管理」里的地址、Key、模型名核对一遍。\n' +
    '3. 若是刚改过提示词或预设，先临时停用看是否恢复。',
  action: 'retry',
  actionLabel: '重新生成本回合',
};

const clip = (raw: string) => (raw.length > 400 ? `${raw.slice(0, 400)}…` : raw);

/** 把原始报错翻成分级说明 */
export function explainAiError(raw: unknown): AiErrorGuide {
  const msg = String(raw ?? '').trim();
  if (!msg) {
    return {
      level: 'unknown',
      title: UNKNOWN.title,
      short: 'AI 没有返回任何内容',
      body:
        '请求结束了但没有任何内容回来。常见原因：模型只返回了思考字段、返回被中转渠道吞掉、或输出预算被思考吃满。\n\n' +
        '怎么处理：\n' +
        '1. 点「重新生成本回合」。\n' +
        '2. 反复空回复：到「API 管理」关掉流式，或把最大输出调大。\n' +
        '3. 换一个模型验证通路。',
      action: 'retry',
      actionLabel: '重新生成本回合',
    };
  }
  const hit = RULES.find((rule) => rule.test.test(msg));
  if (hit) {
    return {
      level: hit.level,
      title: hit.title,
      short: hit.short,
      body: hit.body,
      action: hit.action,
      actionLabel: hit.actionLabel,
    };
  }
  return {
    level: 'unknown',
    title: UNKNOWN.title,
    short: clip(msg),
    body: UNKNOWN.body.replace('{RAW}', clip(msg)),
    action: UNKNOWN.action,
    actionLabel: UNKNOWN.actionLabel,
  };
}
