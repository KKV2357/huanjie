/**
 * 本地 / 内网 API 适配回归
 *
 * 锁四件事：
 *   1. Android NSC 明确放行明文 HTTP，且 manifest 真的引用了它；
 *   2. 补丁脚本幂等，重复执行不会把 manifest 写坏；
 *   3. 本地地址识别覆盖常见私网段与 IPv4-mapped IPv6；
 *   4. cleartext 报错有中文提示，且编辑器会提前告知玩家。
 *
 * 注意：android/ 被 .gitignore 排除，是 npx cap add android 生成的。
 * 所以配置由 scripts/patch-android-local-network.mjs 负责重建，测试同时验脚本本身。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { compileFiles, resolveTmp } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

let pass = 0
const fails = []
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1
    console.log(`  ok   ${name}`)
  } else {
    fails.push(name + (detail ? ` — ${detail}` : ''))
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

console.log('\n[1] Android 网络安全配置')
const manifestRel = 'android/app/src/main/AndroidManifest.xml'
const nscRel = 'android/app/src/main/res/xml/network_security_config.xml'
const hasAndroid = fs.existsSync(path.join(root, manifestRel))

if (hasAndroid) {
  const manifest = read(manifestRel)
  const nsc = read(nscRel)
  check('NSC 文件存在', true)
  check('base-config 放行明文', /<base-config\s+cleartextTrafficPermitted="true"/.test(nsc))
  check('信任系统证书', /<certificates src="system"\s*\/>/.test(nsc))
  check('信任用户证书（自签本地 HTTPS）', /<certificates src="user"\s*\/>/.test(nsc))
  check('manifest 引用 NSC', /android:networkSecurityConfig="@xml\/network_security_config"/.test(manifest))
  check('低版本仍保留 usesCleartextTraffic', /android:usesCleartextTraffic="true"/.test(manifest))
  check('引用在 application 标签内', /<application\b[^>]*networkSecurityConfig[\s\S]{0,400}?>/.test(manifest))

  // 幂等：连跑两次，manifest 内容不发生变化
  const before = manifest
  const run1 = spawnSync(process.execPath, ['scripts/patch-android-local-network.mjs'], { cwd: root, encoding: 'utf8' })
  const run2 = spawnSync(process.execPath, ['scripts/patch-android-local-network.mjs'], { cwd: root, encoding: 'utf8' })
  check('补丁脚本两次都成功', run1.status === 0 && run2.status === 0, `${run1.status}/${run2.status}`)
  check('补丁脚本幂等（manifest 不变）', read(manifestRel) === before)
  check('第二次提示无需改动', /无需改动/.test(run2.stdout || ''), run2.stdout)
} else {
  console.log('  --   未生成 Android 工程，跳过 manifest 断言（只验脚本）')
}

const patchScript = read('scripts/patch-android-local-network.mjs')
check('补丁脚本会写 NSC', /network_security_config\.xml/.test(patchScript))
check('已有别的 NSC 时拒绝覆盖', /与本补丁冲突/.test(patchScript))
const pkg = JSON.parse(read('package.json'))
check('登记 npm run mobile:patch-network', pkg.scripts['mobile:patch-network'] === 'node scripts/patch-android-local-network.mjs')
check('登记 test:localapi', pkg.scripts['test:localapi'] === 'node scripts/test-local-api.mjs')

console.log('\n[2] 本地地址识别（真编译执行）')
const outDir = path.join(root, '.tmp-localapi')
compileFiles({
  outDir,
  files: ['src/shared/utils/localAddress.ts'],
  module: 'esnext',
})
const m = await import(pathToFileURL(resolveTmp(outDir, 'localAddress.js')).href + `?v=${Date.now()}`)
const { isLocalHttpApiUrl, isCleartextError, LOCAL_HTTP_HINT } = m

const localUrls = [
  'http://192.168.2.13:8080/v1',
  'http://10.0.0.5:8000/v1',
  'http://127.0.0.1:11434/v1',
  'http://localhost:8080/v1',
  'http://172.16.0.9:9000/v1',
  'http://172.31.255.255:9000/v1',
  'http://169.254.1.2:8080/v1',
  'http://nas.local:8080/v1',
  'http://[::1]:8080/v1',
  'http://[::ffff:192.168.1.9]:8080/v1',
]
for (const url of localUrls) check(`识别本地地址 ${url}`, isLocalHttpApiUrl(url) === true)

const remoteUrls = [
  'https://192.168.2.13:8080/v1', // HTTPS 不归明文策略管
  'https://api.openai.com/v1',
  'http://api.openai.com/v1',
  'http://172.32.0.1:9000/v1', // 172.32 不是私网
  'http://8.8.8.8:8080/v1',
  '',
  'not a url',
]
for (const url of remoteUrls) check(`不误判 ${url || '(空串)'}`, isLocalHttpApiUrl(url) === false)

console.log('\n[3] 报错提示')
check('识别 Java 层 cleartext 报错', isCleartextError('Cleartext HTTP traffic to 192.168.2.13 not permitted') === true)
check('识别 Chromium 错误码', isCleartextError('net::ERR_CLEARTEXT_NOT_PERMITTED') === true)
check('识别 OkHttp 文案', isCleartextError('CLEARTEXT communication to host not permitted by network security policy') === true)
check('普通网络错误不误伤', isCleartextError('请求超时，请检查网络连接') === false)
check('401 不误伤', isCleartextError('HTTP 401') === false)
check('提示给出升级方向', /新版 App/.test(LOCAL_HTTP_HINT))
check('提示给出 HTTPS 方案', /HTTPS/.test(LOCAL_HTTP_HINT))

const aiService = read('src/engine/ai/aiService.ts')
check('aiService 引入 cleartext 判定', /isCleartextError/.test(aiService) && /LOCAL_HTTP_HINT/.test(aiService))
check('模型列表请求失败时补提示', /msg = withCleartextHint\(msg\)/.test(aiService))
check('ModelFetchError 也补提示', /new ModelFetchError\(withCleartextHint\(error\.message\), error\.status\)/.test(aiService))

console.log('\n[4] 编辑器提前提示')
const editor = read('src/ui/components/dashboard/ApiEditorModal.vue')
check('引入本地地址判定', /isLocalHttpApiUrl/.test(editor))
check('地址框下有本地地址提示', /v-if="isLocalHttpUrl"/.test(editor))
check('提示里说明同网段要求', /同一个网络/.test(editor))
check('提示里说明旧版本会被拦', /Cleartext HTTP traffic not permitted/.test(editor))

const total = pass + fails.length
console.log(`\n本地 API 适配：${pass}/${total} 通过`)
if (fails.length) {
  console.log('失败项：')
  for (const f of fails) console.log(`  - ${f}`)
  process.exit(1)
}
