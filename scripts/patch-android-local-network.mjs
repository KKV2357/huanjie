/**
 * Android 本地 / 内网 API 兼容补丁（幂等，可重复执行）
 *
 * 背景：
 *   targetSdk 36（Android 16）起 android:usesCleartextTraffic="true" 已被标记为
 *   废弃并在部分机型上不再放行明文 HTTP。玩家填 http://192.168.x.x:port 这类
 *   本地模型服务时，CapacitorHttp 的原生请求会被系统拦下，报
 *   "Cleartext HTTP traffic to 192.168.x.x not permitted"。
 *
 *   规范做法是显式写 Network Security Configuration；API 24+ 以 NSC 为准，
 *   API 23（minSdk）没有 NSC，仍靠 usesCleartextTraffic 兜底，所以两个都留。
 *
 * 为什么不直接改 AndroidManifest 就完事：
 *   android/ 整个目录被 .gitignore 排除，是 npx cap add android 生成出来的。
 *   把补丁写成脚本放进版本库，重装 / 重新生成 Android 工程后跑一次即可恢复，
 *   不会随生成目录一起丢失。
 *
 * 用法：node scripts/patch-android-local-network.mjs
 *   打包 APK 前先跑一次（已登记为 npm run mobile:patch-network）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifestPath = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml')
const nscPath = path.join(root, 'android', 'app', 'src', 'main', 'res', 'xml', 'network_security_config.xml')

const NSC = `<?xml version="1.0" encoding="utf-8"?>
<!--
  本地 / 内网自建 API 适配：允许明文 HTTP。
  用户自己的模型服务常是 http://192.168.x.x:port，没有证书，
  Android 9+ 默认拦截。base-config 放开后，任意局域网地址都能用。
  src="user" 让自签证书的本地 HTTPS 也能连（个人自用包，不上架）。
-->
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" />
        </trust-anchors>
    </base-config>
</network-security-config>
`

// 没跑过 npx cap add android 时静默跳过：Web / Electron 构建不需要这个文件
if (!fs.existsSync(manifestPath)) {
  console.log('[Android 补丁] 未找到 android/app/src/main/AndroidManifest.xml，跳过')
  process.exit(0)
}

fs.mkdirSync(path.dirname(nscPath), { recursive: true })
fs.writeFileSync(nscPath, NSC, 'utf8')

let xml = fs.readFileSync(manifestPath, 'utf8')
const original = xml

const refAttr = 'android:networkSecurityConfig="@xml/network_security_config"'
const existingRef = xml.match(/android:networkSecurityConfig\s*=\s*"([^"]+)"/)
if (existingRef) {
  if (existingRef[1] !== '@xml/network_security_config') {
    throw new Error(
      `[Android 补丁] Manifest 已有 networkSecurityConfig="${existingRef[1]}"，` +
      '与本补丁冲突。请先确认原有配置的用途，不要盲目覆盖。'
    )
  }
} else {
  // 在 <application ...> 开标签里追加属性；[^>]* 保证不会跨到子元素
  xml = xml.replace(/(<application\b[^>]*?)(>)/, `$1\n        ${refAttr}$2`)
}

if (!/android:usesCleartextTraffic\s*=\s*"true"/.test(xml)) {
  // 低版本（API 23）没有 NSC，仍需这个开关
  xml = xml.replace(/(<application\b[^>]*?)(>)/, '$1\n        android:usesCleartextTraffic="true"$2')
}

if (xml !== original) fs.writeFileSync(manifestPath, xml, 'utf8')

const changed = xml !== original
console.log(
  `[Android 补丁] ${changed ? '已更新' : '无需改动'} ` +
  `AndroidManifest.xml；network_security_config.xml 已写入 ${path.relative(root, nscPath)}`
)
