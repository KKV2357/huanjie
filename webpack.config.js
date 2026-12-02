import webpack from 'webpack'
import path from 'path'
import fs from 'fs'
import TerserPlugin from 'terser-webpack-plugin'
import { VueLoaderPlugin } from 'vue-loader'
import HtmlWebpackPlugin from 'html-webpack-plugin'
import HtmlInlineScriptPlugin from 'html-inline-script-webpack-plugin'
import TavernLiveReloadPlugin from './webpack/TavernLiveReloadPlugin.js'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const packageJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, './package.json'), 'utf8'));

export default (env, argv) => {
  const isProduction = argv.mode === 'production'
  const isWatch = argv.watch === true // 检测是否是 watch 模式
  const isSingleFile = env?.single === true // 检测是否是单文件模式

  return {
    mode: isProduction ? 'production' : 'development',
    entry: './src/main.ts',
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: (isWatch || isSingleFile) ? 'inline.js' : 'HuanJie.js',
      clean: true,
      publicPath: (isProduction || isWatch) ? './' : '/', // dev server 用 /，打包用 ./
    },
    devtool: isProduction ? false : (isWatch ? false : 'eval-source-map'),
    optimization: {
      splitChunks: false, // 完全禁用代码分割
      runtimeChunk: false, // 禁用运行时chunk
      moduleIds: 'deterministic',
      chunkIds: 'deterministic',
      // 强制所有模块打包到主bundle
      concatenateModules: true,
      // [修订 R-6] 生产包裁掉调试日志：仅移除 log/debug/info/trace，
      // 保留 warn/error（用户反馈问题时的排查依据）
      minimizer: isProduction ? [
        new TerserPlugin({
          terserOptions: {
            compress: {
              pure_funcs: ['console.log', 'console.debug', 'console.info', 'console.trace'],
              drop_debugger: true,
            },
            format: {
              comments: false,
            },
          },
          extractComments: false,
        }),
      ] : undefined,
    },
    performance: {
      maxAssetSize: 100000000, // 增加资源大小限制到100MB
      maxEntrypointSize: 100000000, // 增加入口点大小限制
    },
    resolve: {
      extensions: ['.ts', '.js', '.vue', '.json'],
      alias: {
        '@': path.resolve(__dirname, 'src/'),
      },
    },
    externals: [
      ({ context, request }, callback) => {
        if (!context || !request) {
          return callback();
        }

        // 检查是否是本地文件引用
        if (
          request.startsWith('.') ||
          request.startsWith('/') ||
          path.isAbsolute(request)
        ) {
          return callback();
        }

        // [本地化改造] 已移除 jquery / lodash / vue / vue-router，
        // 改为从 npm 正常打包进 bundle，不再依赖 unpkg CDN 全局变量。
        const builtin = {
          toastr: 'toastr',
          yaml: 'YAML',
          zod: 'z',
        };

        if (request in builtin) {
          return callback(null, 'var ' + builtin[request]);
        }

        // 对于不在 builtin 列表中的其他npm包，正常打包，不作为外部依赖处理
        return callback();
      },
    ],
    module: {
      rules: [
        {
          test: /\.vue$/,
          loader: 'vue-loader',
        },
        {
          test: /\.ts$/,
          loader: 'ts-loader',
          options: {
            appendTsSuffixTo: [/\.vue$/],
            transpileOnly: true, // Skip type checking for faster builds
          },
          exclude: /node_modules/,
        },
        {
          test: /\.css$/,
          use: ['style-loader', 'css-loader'],
        },
        {
          test: /\.png$/i,
          type: 'asset/resource',
          generator: {
            filename: 'assets/[name][ext]',
            // [本地化改造] 原为 publicPath: 'https://www.ddct.top/'，改为跟随 output.publicPath('./')，
            // 图标随 dist 一起走本地相对路径，不再从作者站点拉取。
          },
        },
        {
          // 只保留 woff2：现代 Chromium/WebView 全部支持，woff 是纯冗余。
          // 字体分片多，丢掉 woff 能让 dist 少掉约 38MB，APK 体积随之减半。
          test: /\.woff$/i,
          type: 'asset/resource',
          generator: {
            emit: false,
            filename: 'assets/fonts/[name][ext]',
          },
        },
        {
          // [本地化改造] 新增：Font Awesome 等字体的本地打包规则
          test: /\.(woff2?|ttf|eot|otf)$/i,
          type: 'asset/resource',
          generator: {
            filename: 'assets/fonts/[name][ext]',
          },
        },
        {
          // [本地化改造] 新增：SVG 资源本地打包（Font Awesome 引用的 svg 字体）
          test: /\.svg$/i,
          type: 'asset/resource',
          generator: {
            filename: 'assets/svg/[name][ext]',
          },
        },
        {
          // [本地化改造] 新增：背景视频本地打包（原本从 ddct.top 远程拉取）
          test: /\.(mp4|webm|ogg)$/i,
          type: 'asset/resource',
          generator: {
            filename: 'assets/video/[name][ext]',
          },
        },
      ],
    },
    plugins: [
      new VueLoaderPlugin(),
      new webpack.optimize.LimitChunkCountPlugin({
        maxChunks: 1 // 强制只生成一个chunk
      }),
      new webpack.DefinePlugin({
        __VUE_OPTIONS_API__: JSON.stringify(true),
        __VUE_PROD_DEVTOOLS__: JSON.stringify(false),
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: JSON.stringify(false),
        'APP_VERSION': JSON.stringify(packageJson.version),
        // [本地化改造] 原注入 BACKEND_BASE_URL 指向作者后端（默认 https://back.ddct.top）。
        // 线上层已整层移除，代码里再无引用，此注入一并去掉。
      }),
      new HtmlWebpackPlugin({
        template: './index.html',
        inject: 'body',
        hash: isProduction,
        // [修订] 原 templateParameters 指向 unpkg CDN（vue/router 全局脚本），
        // 本地化改造后已改为 npm 打包进 bundle，index.html 也无对应占位符，故移除。
        minify: isProduction ? {
          removeComments: true,
          collapseWhitespace: true,
          removeRedundantAttributes: true,
          useShortDoctype: true,
          removeEmptyAttributes: true,
          removeStyleLinkTypeAttributes: true,
          keepClosingSlash: true,
          minifyJS: false,
          minifyCSS: true,
          minifyURLs: true,
        } : false
      }),
      // watch 或 single 模式下内联 JS 到 HTML
      (isWatch || isSingleFile) ? new HtmlInlineScriptPlugin({
        htmlMatchPattern: [/index\.html$/],
        scriptMatchPattern: [/inline\.js$/],
      }) : null,
      // watch 或 single 模式下删除临时 JS 文件
      (isWatch || isSingleFile) ? {
        apply: (compiler) => {
          compiler.hooks.afterEmit.tap('DeleteInlineJS', (compilation) => {
            const inlineJsPath = path.join(__dirname, 'dist', 'inline.js');
            if (fs.existsSync(inlineJsPath)) {
              fs.unlinkSync(inlineJsPath);
            }
          });
        }
      } : null,
      // !isProduction && !isWatch ? new TavernLiveReloadPlugin({ port: 6620 }) : null,
    ].filter(Boolean),
    devServer: {
      static: {
        directory: path.join(__dirname, 'dist'),
      },
      compress: true,
      port: 8080,
      hot: true,
      // [本地化改造] 原文这里把 /api 代理到作者后端（back.ddct.top）。单机版已无任何 /api 调用，
      // 代理留着只会让开发期的意外请求打到第三方服务器，故整段移除。
      // 允许通过任意host访问
      allowedHosts: 'all',
    },
  }
}
