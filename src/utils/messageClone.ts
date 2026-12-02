/**
 * 叙事消息的「廉价深拷贝」
 *
 * 背景：叙事历史是存档里唯一随时间线性膨胀的部分（玩到几百回合就是几十万字），
 * 而 `toSaveData()` 与回合快照都会把它复制一份。原来用 `JSON.parse(JSON.stringify(...))`，
 * 等于每回合把几十万字的正文序列化再解析好几遍 —— 这是长时间游玩后卡顿的主要来源之一。
 *
 * 关键观察：`content` 是 `string`，字符串不可变，共享引用**绝对不会**串味。
 * 所以这里只复制会变的结构（stateChanges / metadata / actionOptions …），正文一律共享。
 *
 * 安全性：遍历除 content 外的所有对象字段，因此以后给消息加字段也不需要改这里，
 * 不会因为忘记复制新字段而导致「改了快照、实时状态跟着变」这类隐蔽 bug。
 */

type AnyMessage = Record<string, unknown>;

/**
 * 复制一条消息：正文字符串共享，其余对象字段深拷贝。
 *
 * @param msg 任意带 content 的消息对象（GameMessage 或酒馆 Message）
 */
export function cloneMessageCheap<T extends AnyMessage>(msg: T): T {
  const out: AnyMessage = { ...msg };
  for (const [key, value] of Object.entries(out)) {
    if (key === 'content') continue;
    if (value === null || typeof value !== 'object') continue;
    try {
      out[key] = JSON.parse(JSON.stringify(value));
    } catch {
      // 含循环引用或不可序列化内容时保留原引用：宁可共享，也不要抛错打断存档
    }
  }
  return out as T;
}

/** 复制整段叙事历史（逐条浅结构 + 正文共享） */
export function cloneMessagesCheap<T extends AnyMessage>(messages: T[]): T[] {
  return messages.map((m) => cloneMessageCheap(m));
}
