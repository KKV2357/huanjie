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
  skipFormatting,
)
