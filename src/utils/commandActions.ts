/**
 * 指令动作名的容错。
 *
 * 模型见过的指令格式不止一种：酒馆的老写法是 `set / add / push / pull`，
 * JSON Patch（霍格沃茨那套 `<UpdateVariable><JSONPatch>`）用的是 `replace / add / remove`，
 * 还有一些用 `delta` 表示「在现有值上加减」。落到我们这里，`delta` 是个不认识的动词，
 * 整条指令会被校验拒掉 —— 正文写了「气血 +10」，面板上一点没动。
 *
 * 这里只做一件事：把同义动词收敛到本项目已有的五个动作上，语义按最贴近的算：
 *   - `delta / increment / increase / 增量 / 增加` → `add`（数值增减）
 *   - `sub / subtract / decrease / 减 / 扣减`     → `add` 加负值（值不是数字就原样留着，让校验去拒）
 *
 * **不改执行层**：`add` 本来就是「取旧值 + 增量」，所以 delta 落到它身上是等价的，
 * 不是新造一套语义。`replace` / `remove` 这类故意不接 —— 它们的语义与 `set` / `pull`
 * 有细微差别（remove 允许路径不存在），硬映射会把「删一个不存在的键」变成报错。
 */

export interface ActionRewrite {
  from: string;
  to: string;
}

const ADD_ALIASES = new Set(['delta', 'increment', 'increase', '增量', '增加', '累加', '叠加']);
const SUB_ALIASES = new Set(['sub', 'subtract', 'decrease', 'deduct', '减', '扣减', '减少']);

/**
 * 就地把 cmd.action 改成能识别的动作名。
 * 返回 null 表示没动过（动作本来就认识，或者根本不是一条指令）。
 */
export function rewriteCommandAction(cmd: unknown): ActionRewrite | null {
  if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) return null;
  const rec = cmd as { action?: unknown; value?: unknown };
  if (typeof rec.action !== 'string') return null;

  const raw = rec.action.trim();
  const key = raw.toLowerCase();

  if (ADD_ALIASES.has(key)) {
    rec.action = 'add';
    return { from: raw, to: 'add' };
  }

  if (SUB_ALIASES.has(key)) {
    const v = rec.value;
    // 只有数字才取反；写成字符串或对象的一律不动，交给校验拒掉并给出原因。
    // 静默把 `sub` 当 `add` 会让「扣 10」变成「加 10」，比直接报错更糟。
    if (typeof v === 'number' && Number.isFinite(v)) {
      rec.action = 'add';
      rec.value = -Math.abs(v);
      return { from: raw, to: 'add(负值)' };
    }
  }

  return null;
}
