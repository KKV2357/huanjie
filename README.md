# 幻界 · huanjie

本地单人修仙叙事引擎。前端是 Vue3 界面与游戏系统，后端壳是 Electron 便携版，
酒馆（SillyTavern）那套「世界书 / 预设 / 正则」的数据格式与触发语义在这里被**原生重写**，
不跑酒馆的代码，也不加载酒馆的网页界面。

- 目录：`D:\huanjie`
- 运行形态：免安装目录 + 单个 exe，本地 `app://` 协议加载页面，单实例、单窗口、无控制台、无浏览器
- 数据：全部放在 exe 同级的 `data\` 目录（存档、日志、缓存都在里面）
- 定位：完全本地的单人项目，不外发、不联网鉴权、不做授权校验

> 沿革：界面与游戏系统沿用上游开源项目（作者 千夜，CC BY-NC-SA 4.0），本项目只做本地化改造。
> 现已更名「幻界」，并移除了云端修行（账号、云存档、多端同步）、公益额度与三千大道等
> 远端与旧玩法模块，详见 `CHANGELOG.md`。许可口径见 `LICENSE` 与 `NOTICE`。

---

## 〇、代码结构

本版做过一次整体重构，`src/` 按职责分为六层，依赖只允许单向：

```
ui  →  app  →  platform  →  engine  →  shared / schema
```

| 层 | 放什么 |
| --- | --- |
| `src/engine/` | 纯逻辑，零 UI 依赖，可在 Node 里直接跑（AI 通道、提示词、解析、结算、领域规则、记忆） |
| `src/platform/` | 平台适配（HTTP 通道三级降级、原生桥、存档存储） |
| `src/app/` | Pinia store、路由、组合式函数 |
| `src/ui/` | views / components / styles / i18n / assets |
| `src/shared/` | 共享常量与工具 |
| `src/schema/` | 数据契约类型 |

跨目录一律用 `@/` 绝对别名。越界依赖会被 ESLint 直接拦下。
完整说明（映射表、指令内核、新写入链路、遗留项）见 **`docs/重构说明.md`**。

```bash
npm run type-check   # tsc --noEmit
npm run lint:check   # 含架构边界规则
npm run test:all     # 45 项回归
npm run test:kernel  # 指令内核 46 项断言（纯 Node）
```

---

## 一、API 与功能分配（唯一工作模式）

酒馆的做法是「一个模型跑完全流程」。本项目的每次调用都必须落到下面某个功能槽位之一，
没有「检测到酒馆就把所有任务交给同一个模型」的分支。

入口：**对局内「API 管理」**，页签分四个：

| 页签 | 作用 |
| --- | --- |
| 统一分配 | 全部 API 一览（渠道类型 / 上下文 / 是否支持 JSON / 已分配给哪些功能），按能力画像给出首选 + 备选 + 理由，点「采纳」才写入配置 |
| 我的 API | 增删改每一份 API 配置（对话 / Embedding / 生图） |
| 功能分配 | 每个功能点单独绑定一份 API，并决定该功能是否启用 |
| 决策模型 | Jev（TypeSafe 的 System One）配置：检索门控、输出质检、NSFW 判定这类结构化问答 |

| 功能槽位 | 负责 | 渠道要求 |
| --- | --- | --- |
| `main` | 正文与行动选项（不拆步时连同指令一起出） | 对话 |
| `instruction_generation` | 分步生成第 2 步：游戏指令 JSON | 对话 |
| `instruction_fallback` | 指令生成失败后的抢救性重问 | 对话 |
| `memory_summary` | 记忆总结 | 对话 |
| `text_optimization` | 文本润色（默认关闭） | 对话 |
| `event_generation` | 世界事件 | 对话 |
| `sect_generation` | 宗门内容 | 对话 |
| `location_lookup` | 位置判定 | 对话 |
| `embedding` | 叙事语义检索（默认关闭） | Embedding |
| `image` | 剧情配图（默认关闭） | 图片接口 |

每个槽位绑定的是「哪一份 API 配置」，配置本身在「我的 API」里维护，互不影响。

取消酒馆模式的做法：`src/utils/tavern.ts` 的 `isTavernEnv()` 恒返回 `false`，
历史上 160 多处「是不是酒馆环境」的判断统一走本地多模型分支。这个函数保留只是为了兼容旧调用点。

---

## 二、酒馆数据兼容

### 世界书

条目按酒馆的完整字段存储，导入不再丢字段：

`key` / `keysecondary` / `selective` / `selectiveLogic` / `constant` / `position` / `depth` / `role` /
`order` / `probability` / `useProbability` / `group` / `groupOverride` / `groupWeight` / `useGroupScoring` /
`scanDepth` / `caseSensitive` / `matchWholeWords` / `sticky` / `cooldown` / `delay` /
`excludeRecursion` / `preventRecursion` / `delayUntilRecursion` / `ignoreBudget` / `characterFilter` /
`matchCharacterDescription` 等匹配开关 / `vectorized` / `triggers` / `automationId` / `outletName`

导入支持：酒馆导出的 `entries` 对象、条目数组、角色卡内嵌 `character_book`、旧版 huanjie 数据（自动迁移）。
导出写回酒馆可再导入的结构。

### 预设

导入时保留原始 JSON，运行期按 `prompt_order`（`character_id = 100000`）逐条执行：

- 条目顺序、启用状态以 `prompt_order` 为准（不是数组顺序）
- `marker` 条目由本项目内容填充：角色描述 / 角色性格 / 玩家设定 / 剧情背景 / 世界书前后
- `injection_position = 0` 的条目转成「按 `injection_depth` 插入对话」的注入
- `temperature` / `top_p` / `max_tokens` 等采样参数单独抽出（可在诊断面板查看）
- 预设内嵌正则 `extensions.regex_scripts` 导入时自动并入正则池并生效
- 没有原始 JSON 的旧预设，退回「条目合并成附加指令」的旧路径

### 正则

与酒馆正则扩展同格式：`findRegex` / `replaceString` / `trimStrings` / `placement` /
`markdownOnly` / `promptOnly` / `runOnEdit` / `substituteRegex` / `minDepth` / `maxDepth`。

作用位置数值与酒馆一致：`1` 用户输入、`2` AI 输出、`3` 斜杠命令、`5` 世界书、`6` 思维链。
替换语法支持 `/pattern/flags`、`{{match}}`、`$1`、`$<name>`，捕获内容先过 `trimStrings`。

入口：**设置 → 酒馆兼容**。

### 角色卡

支持 `.png`（tEXt `chara`）、`.json`（v1/v2/v3）、`.charx`（zip 内 `card.json`）。
导入时把卡内嵌世界书建成一本新书并激活，内嵌正则并入脚本池。
卡面本身不作为开局模板——本项目的开局是自建角色流程。

---

## 三、关于「酒馆助手」：不保留

酒馆助手（JS-Slash-Runner / TavernHelper 一类）是跑在酒馆页面里的扩展，
依赖 DOM 注入、jQuery 事件、`postMessage` 与宿主对话，还要求酒馆提供角色卡、聊天文件、斜杠命令等运行时。
本项目界面是 Vue、状态在本地存档里，没有这些挂载点，装上去只会静默失效。

它真正有用的能力已用原生方式实现：酒馆宏与变量、正则脚本、全字段世界书、预设条目与顺序、回合推进。
需要脚本化时用这些原生能力，不要期待 STscript 兼容层。

---

## 四、开发与构建

```bash
npm ci
npm run serve        # 开发（webpack-dev-server，仅开发时用）
npm run type-check   # tsc --noEmit，当前为 0 错误
npm run test:compat  # 酒馆兼容引擎冒烟测试（1687 项断言）
npm run build        # 产出 dist/
npm run dist         # 打包 Windows 免安装版到 release/
```

产物：`release\win-unpacked\start.exe`。整个目录可直接拷走运行，数据在 `data\`。

## 五、目录

```
electron/            主进程：app:// 协议、单实例、单窗口、日志、保存对话框、Jev 代理
src/services/tavern/ 酒馆兼容层
  types.ts             酒馆数据结构（严格对齐官方字段）
  worldInfoEngine.ts   世界书触发引擎（纯函数 + 显式状态）
  regexEngine.ts       正则脚本引擎 + 脚本池
src/services/worldBookService.ts  世界书存储、多本管理、导入导出、注入编排
src/services/prompts/
  stPresetImport.ts    预设条目解析（含宏外壳拆解）
  presetPipeline.ts    预设原生管线（顺序 / marker / 注入 / 采样）
  stPresetLibrary.ts   预设库与运行时接入
src/stores/apiManagementStore.ts  API 配置、功能分配与启用开关
src/services/apiAdvisor.ts        API 能力画像与功能分配建议
src/services/gameDatabase.ts      剧情数据库（表化 / 回合快照 / 变化集）
src/services/promptGuard.ts       出站请求防护（序列规整 / 占位符 / 回包清理）
src/services/promptGuardWordbreak.ts 破词装甲引擎（打断 / 还原 / 流式还原器）
src/services/guardTables.ts       破词词表（外审红线词 + 常驻词 + 语境词）
src/services/streamGuard.ts       流式抗截断（空闲超时 / 字节上限 / 心跳）
src/services/autoNsfwSwitch.ts    正文双通道自动切换（Jev 判定 + 迟滞回落）
src/services/scriptHost/          酒馆脚本宿主（沙箱 + API 垫片 + 兼容性预检）
src/views/game/
  ApiPage.vue          对局内「API 管理」：统一分配 / 我的 API / 功能分配 / 决策模型
src/components/dashboard/
  TavernCompatPanel.vue 正则 / 世界书设置 / 预设落位 / 酒馆助手说明
  ApiPoolBoard.vue     API 统一池 + 功能分配 + 建议
  DecisionPanel.vue    Jev 决策模型配置
  AutoNsfwPanel.vue    正文 NSFW 通道切换（挂在正文那一行下面）
  ScriptLibraryPanel.vue 酒馆脚本库（导入 / 启停 / 兼容分 / 日志）
  DatabasePanel.vue    剧情数据库面板
docs/                兼容性报告、导入一致性对照表、破词装甲、脚本宿主、功能清单、运行说明
```

## 六、融合能力清单

| 能力 | 入口 | 说明 |
|---|---|---|
| 流式抗截断 | 设置 → 高级 → 流式抗截断 | 空闲超时（默认 120s）、响应字节上限（默认 16MB）、心跳日志；卡死时给明确原因而不是一直转圈 |
| 消息序列规整 | 设置 → 高级 → 提示词防护 | 合并相邻同角色（部分中转站不接受）、首条补 user 锚点；Claude 通道强制交替 |
| 破词装甲 | 同上 → 破词装甲 | 出站把露骨名词切成 `肉-棒`，绕过网关词汇匹配；入站按分片安全还原，正文里看不到连字符。词表在 `src/services/guardTables.ts`，可自己增删 |
| 占位符脱敏 / 还原 | 同上 → 自定义占位符替换 | 词表由玩家自己填，默认空；发送前换 `⟦M0⟧`，回包原样还原 |
| 回包痕迹清理 | 同上 → 回包清理 | 剥掉漏进正文的注入块、路由标记、零宽字符 |
| 输出预算保底 | 同上 → 输出预算保底 32768 | 4A 原插件的 `max_tokens` 保底；模型上限与上下文余量仍会自动向下夹取 |

## 七、API 与数据库

- **API 统一池**：对局内「API 管理 → 统一分配」。上半部分列出全部 API 及其能力标签（渠道类型 / 上下文 / 是否支持 JSON / 档位 / 已分配给哪些功能），
  下半部分每个功能点都能自由选择任意一个 API，并按能力画像给出**首选 + 备选 + 理由**，支持单项采纳与一键采纳。
  建议只在点「采纳」时写入，不会自动改配置。
- **剧情数据库**：设置 → 剧情数据库。把存档压成 8 张可查询的扁平表（角色 / NPC / 势力 / 物品 / 功法技能 / 地点 / 事件 / 变量），
  按回合记录差量快照（最多 30 份）并计算变化集，供「数据库」槽位的模型查表回答，而不是把整份状态 JSON 塞进提示词。
  不支持 JOIN 与聚合，语义检索仍走 `vectorMemoryService`。
- **酒馆脚本库**：设置 → 脚本库。加载依赖 `TavernHelper` 的酒馆脚本，跑在 `sandbox="allow-scripts"` 的隔离 iframe 里，
  只能通过白名单 API 访问项目数据。导入时静态扫一遍依赖并给出兼容分，把「装上去才发现不工作」变成「导入时就知道」。
  改界面的脚本（DOM / 按钮 / jQuery / 斜杠命令）不可用——项目里没有对应物，这不是没做。详见 `docs/脚本宿主.md`。

### 正文自动 NSFW 切换

入口：对局内「API 管理 → 功能分配」，就在**主流程（正文）那一行下面**；「统一分配」页的正文那张卡里也有同一个面板。

用途：正文 API1 挂审核严的模型（Gemini 之类），API2 挂宽松的模型（DeepSeek / GLM）。每回合生成前用 **Jev** 判一次
「这回合是不是在写露骨情节」，是则本轮正文改用 API2，情节收尾后自动切回 API1。

| 配置项 | 说明 |
|---|---|
| NSFW 通道 API | 从已配置的对话 API 里选，露骨情节发生时正文改用它 |
| 常态 / NSFW 预设 | **两套各自独立**。预设大多按某个模型特化，Gemini 的破限词表喂给 GLM 会互相打架，所以换 API 的同时连预设一起换；不选则跟随激活预设 |
| 判定阈值 | Jev 返回 0~1 概率，达到阈值判为露骨（默认 0.55） |
| 回落回合数 | 连续多少回合判为「无」才切回常态（默认 1，设 2 可避免情节中途喘口气就被切走） |
| 关键词兜底 | Jev 未开启 / 失败时退回本地词表粗判（只认最直白的词，宁可漏判不误判） |

几条行为约定：

- **只覆盖「本轮用谁」**，不改功能分配表，也不改 API 配置本身。关掉开关立刻恢复原样。
- **只管正文（第 1 步）**：分步生成的第 2 步「游戏指令」仍按功能分配走（它只产 JSON，不写露骨内容）。
- **判定失败时保持当前通道**，不切回常态 —— 正在写的露骨段落被中途切到严格模型会直接断戏。
- 预设切换同时作用于 system prompt 落位、深度注入、分步生成的后置注入、采样参数与**预设内嵌正则**，五处取的是同一份预设。

## 八、已知边界

见 `docs/导入一致性对照表.md` 与 `docs/酒馆兼容性报告.md`。四条最需要知道的：

1. **位置落点**：`ANTop/ANBottom` 落到系统提示首尾、`EMTop/EMBottom` 落到世界设定段首尾、`outlet` 按出口名归堆后追加到世界设定段末尾——内容不丢，容器不同。
2. **斜杠命令位置（placement = 3）**：没有命令行系统，这类脚本不执行。
3. **世界书 `vectorized`**：关键词路径完全工作；把世界书接进向量检索尚未接线，向量槽位目前服务的是叙事 RAG。
4. **预设 `forbid_overrides` 与 `system_prompt: true`**：本项目以游戏状态为唯一事实源，不允许预设顶掉主 system。
