# 借鉴 MoRanJiangHu：提示词链路、变量审查、生图锚点

日期：2026-12-02
参考项目：`https://github.com/ypq123456789/MoRanJiangHu`（墨色江湖：无尽武林，MIT）

三件事按「先能看见、再能修、最后不跑偏」的顺序落地。核心原则只有一条：
**能由代码确定的，不让模型猜；必须让模型看的，产出也要过代码的闸。**

---

## 一、提示词链路分层（①）

### 原先的问题

提示词本身已经可编辑（键 + 分类 + IndexedDB 覆盖），但「哪段话在第几位、为什么在这一位」
只存在于调用点的代码里。分类（coreRequest / writing / provider）是给人看的标签，不是装配契约。

### 做了什么

1. `src/services/prompts/layers.ts` —— 引入「层」的概念，层顺序即下发顺序：

   | 层 | 负责什么 | 预设覆盖时 |
   | --- | --- | --- |
   | contract 程序契约 | 输出封装、指令类型、存档结构 | 保留（且本地契约下沉到代码层） |
   | rules 世界与业务规则 | 境界、NPC、战斗、经济、宗门 | 保留 |
   | style 文风与人设 | 文风、主角性格、防全知、人称 | **整层让位** |
   | method 方法与思维链 | 判定落实、战斗推演 | 让位 |
   | format 文本格式 | 【】/〔〕标记、对话引号 | 保留（机械格式，落库后处理同口径） |
   | world 世界资料 | 境界属性、品质、声望 | 保留 |
   | preset 外部预设 | ST 导入的文风与行为规则 | 高优先级 |
   | compat 模型兼容 | 压在最末防漂移 | 保留 |

2. `src/utils/prompts/promptAssembler.ts` —— `assembleSystemPrompt` 拆成
   `buildSystemPromptSections()` + `joinLayeredSections()`。段落顺序、文本、分隔符（`\n\n---\n\n`）
   与改造前**逐字一致**，只是多了结构：每段带 `id / layer / note`，被跳过的段落带 `reason`。

3. `src/services/prompts/chains/index.ts` —— 链路注册表：10 条链路，每条声明「用哪些键、在第几层」。
   - `turn`（主流程）走真实装配；
   - `step1 / step2 / 开局 / 记忆总结 / 事件 / 润色` 标 `previewOnly`，清单只用于查看，
     实际拼装仍在原调用点 —— **不复制一份会漂移的逻辑**；
   - `variableReview` / `imageAnchor` 是新链路，真实使用（见下）。
   - `validateChainRegistry()` 自检：清单里写了不存在的键会直接报出来。

4. 界面：设置 → **提示词链路**。看主流程按层分组的实际内容、每层字数、按普通回合估算的 token，
   以及「本次没有下发」的段落和原因。

### 为什么值得

调提示词时最常见的问题是「我以为它在请求里」。现在缺了哪段、为什么缺、缺了多大一段，一眼能看见。

---

## 二、回合后变量一致性审查（②）

### 原先的问题

AI 写了「解下腰间玉佩递过去」，装备槽没动、背包也没加。玩家要么自己发现，要么永远不知道。
既有的「物品审计」在正文层猜得失，看不到「状态自己打自己」的矛盾。

### 做了什么

- `src/services/variableReview.ts`（纯逻辑，零依赖、可在 node 里测）—— 确定性检查：
  1. 槽里的物品 ID 在背包里不存在（悬空引用，**错误**）
  2. 同一件物品占两个槽（重复占用，**错误**）
  3. 物品与槽位不兼容（头冠放左手，**警告**）
  4. 背包「已装备」标记与槽位脱节（**警告/提示**）
  5. 数量为负 / 非数字 / 为 0 却标着已装备（**警告/提示**，不代改）
  6. 旧版 6 个匿名槽还有残留（**提示**）
  主力能力全部复用 `constants/equipmentSlots.ts` 的原子函数（`canPlaceAt` / `candidateSlotsFor` /
  `slotOfItem` / `slotItemIdOf`），没有另写一套槽位规则。

- 指令闸 `validateReviewCommands()`：只许 `set`；只许动 **装备槽** 与 **背包.已装备**；
  槽位值只能是 `null` 或背包里真实存在且放得进这个槽的物品；落位前目标槽必须空；
  同组不许重复改同一字段；整组跑完不许出现同一物品占两槽。**模型给的指令也走这道闸。**

- `src/services/variableReviewAI.ts` —— 模型那一半，走新链路提示词 `variableReview`
  （三段式：取证 → 判定 → 指令），只报「正文有原句」的问题，最多 6 条；
  校验不过的条目降级为「需人工确认」，不带可执行命令。

- `src/services/variableReviewApply.ts` —— 落地：先校验、再应用到副本、只写回
  `equipment / inventory / relationships` 三块，最后落盘。**整组不通过就一条都不改。**

- 回合末自动跑一次确定性检查（`AIBidirectionalSystem` 里物品审计之后）：零 API、只上报与留档
  （localStorage `huanjie_variable_review_last`），不改档。

- 界面：设置 → **一致性与锚点** → 问题清单，按严重度排序，勾选可一键修的条目 → 应用。
  模型复核按钮要先在 API 管理里启用「变量审查（回合后）」。

### 为什么值得

「一键修复」最容易做成「一键改坏」。这里的顺序是反的：**先证明能改，再让人点**。

---

## 三、生图锚点与一致性约束（⑤）

### 原先的问题

肖像变量里的体型、发型是规则抽取，够用但只认规整字段；抽不出来的角色就退回通用描述。
而且锚点不落库：每次出图现算，档案一改，同一角色跟着换脸。

### 做了什么

- `src/types/game.d.ts` —— 新增 `ImageAnchorRecord`，主角与 NPC 都带 `图像锚点?`：
  `{ 版本, 锚点句, 字段, 来源: '规则' | 'AI', 抽取于, 指纹 }`。
- `src/utils/imageAnchorRecord.ts`（纯逻辑）—— 字段摊平、锚点句拼接、档案指纹、存取兼容
  （老写法纯字符串也能读）、`resolveAnchorForPrompt()`：**存档锚点优先，没有才现算规则版**。
- `src/utils/prompts/definitions/imageAnchorRules.ts` —— 新链路提示词 `imageAnchorExtract`：
  只留不随剧情变的 11 个字段，明确剔除伤势、妆容、当场情绪、临时衣物，按 CoT 顺序产出。
- `src/services/imageAnchorService.ts` —— 模型抽取 + 落库。规则抽到的真实字段优先于模型概括，
  模型只补规则抽不到的空位（随身器物等）。
- `src/services/portraitService.ts` —— `buildPortraitVars` 改成用 `resolveAnchorForPrompt`，
  出图一律用存档里固化的那份。

### 一致性约束（这是重点）

- 档案指纹（`fingerprintOf`）对上 → 直接用，不重抽、不花钱、不改脸。
- 档案改了但锚点没重抽 → 标「已过期」，**出图仍用旧锚点**，要不要换脸由玩家点。
- 自动抽取默认关闭（API 槽位 `image_anchor` 默认关）：规则版零成本可用，模型版需要显式开启。

---

## 四、新增的 API 槽位

`APIUsageType` 增加两个，默认**关闭**（省钱）：

| 槽位 | 名称 | 落在哪 |
| --- | --- | --- |
| `variable_review` | 变量审查（回合后） | 模型复核按钮 |
| `image_anchor` | 生图锚点抽取 | 「模型重抽」按钮 |

同步改了四处，缺一处会在 `loadFromStorage` 时被当作脏数据过滤掉：
`APIUsageType` 联合类型、`DEFAULT_API_ASSIGNMENTS`、`DEFAULT_FUNCTION_MODES`、`DEFAULT_FUNCTION_ENABLED`；
另加 `FUNCTION_NAMES` / `FUNCTION_DESCS` / `AUX_FUNCTIONS` / `FUNCTION_NEEDS`。

---

## 五、质量闸门

| 检查 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 0 错 |
| `npx vue-tsc --noEmit` | 0 错 |
| `npm run prompt:check` | 73/73 |
| `npm run test:*`（32 个，含新增 `test:review`） | 全绿 |
| `npm run lint:check` | 0 error（warning 1999，基线 1948，新增来自本轮 any 用法） |
| `npm run build` | 成功 |

新增测试 `scripts/test-variable-review.mjs`（58 条断言）：四种确定性矛盾的识别、
指令闸该拦的拦住（改属性 / 往满槽塞 / 放不存在的物品 / 只落位不腾空 / 重复改同一字段）、
应用后物品数量与描述一字未动、报告→计划→应用→复扫闭环、锚点指纹变化与过期判定。

---

## 六、没做的部分（有意留白）

- 没照搬 MoRanJiangHu 的云同步 / OAuth / Cloudflare Worker / CNB 那一套：与「完全本地」的定位冲突。
- step1 / step2 / 开局 / 记忆总结四条链路**没有**改造成注册表拼装：它们分散在 5000 行的
  `AIBidirectionalSystem` 里，硬拆的收益远小于回归风险。现在它们只是「有清单可查」。
- 变量审查没有自动修复存档：模型复核也不会直接落库，一律要人点。
- 规划树 / 章节门禁（借鉴点③）与小说分解导入（④）本轮没做。
