# API 配置迁移记录

> 本文只记录**结构与参数**，不记录任何完整密钥。密钥只存在于两个 `api-seed.json` 里。

## 一、配置从哪里来

不是从当前源码目录来的 —— 那只是代码目录，里面的 `data-dev` 当时没写过 API 配置
（leveldb 里只有 `theme` / `fullscreen` 两条）。真正跑过、也真正存了配置的是绿色便携版实例：

```
<便携版目录>\data\session\Local Storage\leveldb\000070.log
```

`start.exe` 是绿色便携版，数据目录就在 exe 同级。localStorage 按 origin 隔离，
这份数据的 key 是 `api_management_config`；换 origin 之后按旧 origin 存放的数据要单独迁移，做法见 `docs/修复记录-2026-12-02.md`。

提取方式：解析 leveldb 的 writeBatch（`000070.log` 是未压缩的 memtable 日志，
`.ldb` 才是 snappy 压缩的 SSTable，所以取 `api_management_config` 只需读 log）。
值的编码是 `0x00 + UTF-16LE`，不是普通 UTF-8 —— 直接 grep 文本会漏。

## 二、现在放在哪

```
data-dev/api-seed.json     开发模式（npm run electron:dev）
```

只有这一份，且**不进包**：打包产物里不含 `api-seed.json`，因此分发包不会带任何密钥。
`.gitignore` 里另外补了一条 `api-seed.json` 兜底，密钥不会进版本库。

早期版本曾在打包后用 `scripts/copy-api-seed.mjs` 把种子复制进
`release/win-unpacked/data/`，等于把明文密钥塞进分发包。该脚本已删除，
`npm run dist` / `npm run dist:portable` 都不再做这一步；要自动填配置，
自己把 `api-seed.json` 放进 exe 同级的 `data/` 目录即可（首启导入逻辑不变）。

## 三、怎么生效

`electron/main.mjs` 提供 IPC `get-api-seed`：读 `<数据目录>/api-seed.json`，验一遍 JSON 再交给渲染进程。

`src/services/apiSeed.ts` 的 `applyApiSeedIfEmpty()` 在 `main.ts` 的
`initializeApp()` 里、**任何 Pinia store 初始化之前**执行：

```ts
await applyApiSeedIfEmpty();   // 只写 localStorage，不发网络请求
```

为什么必须这么早：`apiManagementStore.loadFromStorage()` 在没有任何配置时会
push 一条空 Key 的 `id='default'` 占位项。种子晚一步就赶不上，界面里会先显示空配置。

### 什么时候「不」导入（重要）

判定函数是 `isEffectivelyEmpty()`，比「有没有 Key」更保守：

| 已有内容 | 是否覆盖 | 原因 |
| --- | --- | --- |
| 什么都没有 | 导入 | 新环境 |
| 只有一条 `id='default'` 且没 Key 的占位项 | 导入 | store 自己 push 的空壳，不算用户配置 |
| 有任何一条别的渠道 | **不动** | 用户配过了 |
| 只有内置兜底渠道（本来就没有 Key） | **不动** | 不能因为「没 Key」就当成没配 |
| 存的 JSON 坏了 | 导入 | 反正已经读不出来，让种子兜底 |

六种场景已用编译后的模块单测过，6/6 通过。

### 打包后的行为

`electron-builder` 每次都会整个重建 `release/`，所以包内没有任何 `data/` 目录；
首次双击 exe 时，程序会在 exe 同级新建 `data/`（log、session），配置从零开始。
不想从零配的话，把 `api-seed.json` 放进那个 `data/` 再启动即可。

> 提醒：重建 `release/` 会带走里面的一切数据。打包前把需要的
> `data/` 备份出去。

## 四、搬过来的参数

| 渠道 | 地址 | 模型 | 温度 | 输出上限 |
| --- | --- | --- | --- | --- |
| 默认API（停用） | api.openai.com | gpt-6-astra | 0.7 | 32000 |
| 主 | catiecli.sukaka.top/v1 | pg-抗截断-gemini-3.1-pro-preview | 0.7 | 16000 |
| 副 | api.deepseek.com | deepseek-flash | 0.55 | 24000 |
| 向量 | api.siliconflow.cn | BAAI/bge-m3 | 0.7 | 16000 |
| teamorouter | api.teamorouter.cn/v1 | deepseek-v4-flash | 0.7 | 16000 |

密钥长度分别为 52 / 35 / 51 / 57 字符，全部为原值，未做替换。

### 功能绑定（原样保留，未改动）

```
main                → 副（deepseek-flash）
memory_summary      → 副
instruction_generation → 副
event_generation    → 副
sect_generation     → 副
location_lookup     → 副
embedding           → 向量（bge-m3）
text_optimization   → 默认API（空 Key，但该功能 functionEnabled=false）
image               → 默认API（空 Key，但该功能 functionEnabled=false）
```

两处值得留意：

1. **「主」这条没被任何功能使用** —— `main` 指向的是「副」。原项目就是这样，
   本次照搬未改。如果本意是让正文走 gemini-3.1-pro，需要在「API 管理 → 功能分配」里改绑。
2. `text_optimization` / `image` 绑在空 Key 的「默认API」上，靠 `functionEnabled=false`
   兜着。以后开启这两项功能要先把它们改绑到有 Key 的渠道，否则会直接报 401。

## 五、关于「上下文长度」

这个项目没有独立的「上下文长度」设置项，长度分两层：

- **模型上下文窗口**：代码里按模型判定（`getContextWindow`，deepseek 系列 1,000,000），
  用户不填、也填不了。
- **单次输出上限**：就是每个渠道的 `maxTokens`，上表里那一列。

请求前 `clampMaxTokensForContext()` 会按「窗口 − 已有 prompt 长度 − 安全余量」
自动夹一次，所以 `maxTokens` 填得比窗口大也不会把请求撑爆。真要控制上下文占用，
调的是记忆分层与历史条数（`npcMemoryAutoCompress` / 记忆两级治理那套），不是这里。
