import { globalIgnores } from 'eslint/config'
import { defineConfigWithVueTs, vueTsConfigs } from '@vue/eslint-config-typescript'
import pluginVue from 'eslint-plugin-vue'
import skipFormatting from '@vue/eslint-config-prettier/skip-formatting'

// To allow more languages other than `ts` in `.vue` files, uncomment the following lines:
// import { configureVueProject } from '@vue/eslint-config-typescript'
// configureVueProject({ scriptLangs: ['ts', 'tsx'] })
// More info at https://github.com/vuejs/eslint-config-typescript/#advanced-setup

export default defineConfigWithVueTs(
  {
    name: 'app/files-to-lint',
    files: ['**/*.{ts,mts,tsx,vue}'],
  },

  globalIgnores([
    '**/dist/**',
    '**/dist-ssr/**',
    '**/coverage/**',
    'android/**',
    'release/**',
    'docs/backup/**',
    '_shots/**',
    // 本地排查用的临时脚本与备份，不属于产品代码
    '.preview/**',
    '.backup/**',
    // [D-1] 各类 .tmp-* 运行期临时目录（导出测试、编译验证等）里都是生成的中间产物，
    // 以前没排除，lint:check 的 6 个 error 全落在这里，真问题反而被淹没
    '.tmp-*/**',
  ]),

  pluginVue.configs['flat/essential'],
  vueTsConfigs.recommended,

  {
    rules: {
      // 以下划线开头的标识符表示「刻意保留但当前不用」（如解构排除字段、对外接口的占位参数），
      // 与全仓既有写法一致；ignoreRestSiblings 负责放过 `const { x, ...rest } = obj` 的排除式解构。
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    // Ignore build configuration files
    ignores: ['webpack.config.js', 'vite.config.ts', 'vitest.config.ts'],
  },
  {
    // Electron 主进程/预加载脚本与 scripts/ 下的 Node 脚本使用 CJS，require 为合法写法
    files: ['electron/**/*.cjs', 'electron/**/*.mjs', 'scripts/**/*.cjs'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },

  // ── 架构边界 ────────────────────────────────────────────────
  // 分层只有在「越界会报错」的时候才真的存在，否则几个月就退化回大泥球。
  // 这几条不是为了好看：engine 一旦 import 了 store，就没法单独测试，
  // 也没法在没有 Vue 的环境里跑（指令内核的回归测试全靠这一点）。
  {
    name: 'architecture/engine-no-ui',
    files: ['src/engine/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'vue',
              // 引擎层允许「响应式原语」：ref / computed / readonly / watch 在裸 Node 里也能跑，
              // 现有回归脚本正是这么用它们的。真正要禁的是组件与渲染 API ——
              // 一旦引擎里出现 defineComponent / h / onMounted，它就再也没法脱离 Vue 单独测了。
              importNames: [
                'defineComponent',
                'defineAsyncComponent',
                'createApp',
                'createSSRApp',
                'h',
                'mergeProps',
                'cloneVNode',
                'resolveComponent',
                'resolveDirective',
                'withDirectives',
                'onMounted',
                'onUnmounted',
                'onBeforeMount',
                'onBeforeUnmount',
                'onActivated',
                'onDeactivated',
                'onUpdated',
                'onErrorCaptured',
                'provide',
                'inject',
                'nextTick',
                'useSlots',
                'useAttrs',
              ],
              message: '引擎层不得依赖 Vue 组件/渲染 API（响应式原语 ref/computed 例外）',
            },
            { name: 'pinia', message: '引擎层不得依赖 Pinia' },
            { name: 'vue-router', message: '引擎层不得依赖路由' },
          ],
          patterns: [{ group: ['@/ui/*'], message: '引擎层不得依赖界面组件' }],
        },
      ],
    },
  },
  {
    name: 'architecture/engine-store-debt',
    // 存量债：引擎层还有三十多处直接读 store。先用另一条规则降级为警告，
    // 避免和上面的 error 配置互相覆盖（同名规则后者胜）。新代码不应再增加。
    files: ['src/engine/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'warn',
        {
          patterns: [
            {
              group: ['@/app/stores/*'],
              message: '引擎层直接读 store 属于历史债：新代码请由调用方把数据传进来',
            },
          ],
        },
      ],
    },
  },
  {
    name: 'architecture/kernel-is-pure',
    // 指令内核是唯一要求「零外部依赖」的部分：它的回归测试在裸 Node 里跑，
    // 编译产物只能有相对引用。一旦这里出现了 @/ 别名，测试立刻挂。
    files: ['src/engine/kernel/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/*'],
              message: '内核层不得使用别名引用；需要外部能力请走 ports 注入',
            },
          ],
        },
      ],
    },
  },
  {
    name: 'architecture/schema-is-data-only',
    files: ['src/schema/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'vue', message: '数据契约层只描述结构，不依赖框架' }],
          patterns: [{ group: ['@/ui/*'], message: '数据契约层不得依赖界面组件' }],
        },
      ],
    },
  },
  skipFormatting,
)
