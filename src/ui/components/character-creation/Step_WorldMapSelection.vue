<template>
  <div class="ce-container map-step">
    <!-- 工具条 -->
    <div class="ce-tabs">
      <span class="ce-hint">{{ $t('开局必先定界：从地图库选一张山河图，此后本档的大陆、势力、地点都以它为底本') }}</span>
      <span class="ce-toolbar-spacer"></span>
      <button type="button" class="cc-btn small" @click="pickFile">
        <Upload :size="14" /><span>{{ $t('导入地图 JSON') }}</span>
      </button>
      <button v-if="selectedMap && !isBuiltinMap(selectedMap.id)" type="button" class="cc-btn small" @click="removeSelected">
        <Trash2 :size="14" /><span>{{ $t('删除此图') }}</span>
      </button>
    </div>

    <p v-if="msg" class="map-msg" :class="{ bad }">{{ msg }}</p>

    <!-- 地图库为空：不给下一步（父组件同样拦着） -->
    <div v-if="!maps.length" class="map-empty">
      <MapIcon :size="30" />
      <p class="map-empty-title">{{ $t('地图库还是空的') }}</p>
      <p class="ce-hint">
        {{ $t('请先导入一份世界地图 JSON：支持坐标画布格式（main_regions / sub_regions / points_of_interest），也支持本作原生的「世界名称 / 大陆信息 / 势力信息 / 地点信息」结构。导入后该图会留在库里，之后每次开局都能直接选。') }}
      </p>
      <button type="button" class="cc-btn primary" @click="pickFile">
        <Upload :size="14" /><span>{{ $t('导入地图 JSON') }}</span>
      </button>
    </div>

    <div v-else class="map-body">
      <!-- 左：地图卡片列表 -->
      <div class="ce-scroll map-list">
        <button
          v-for="m in maps"
          :key="m.id"
          type="button"
          class="map-card"
          :class="{ selected: m.id === store.selectedWorldMapId }"
          @click="pick(m.id)"
        >
          <span class="map-card-head">
            <span class="map-card-name">{{ m.name }}</span>
            <span v-if="isBuiltinMap(m.id)" class="map-card-builtin">{{ $t('内置') }}</span>
            <span v-if="m.id === store.selectedWorldMapId" class="map-card-check"><Check :size="14" :stroke-width="3" /></span>
          </span>
          <span class="map-card-meta">
            <span>{{ countOf(m, '大陆信息') }} {{ $t('大陆') }}</span>
            <span>{{ countOf(m, '区域信息') }} {{ $t('区域') }}</span>
            <span v-if="countOf(m, '势力信息')">{{ countOf(m, '势力信息') }} {{ $t('势力') }}</span>
            <span>{{ countOf(m, '地点信息') }} {{ $t('地点') }}</span>
          </span>
          <span class="map-card-sub">{{ m.source || $t('导入') }} · {{ fmtDate(m.addedAt) }}</span>
        </button>
      </div>

      <!-- 右：预览 + 出生点 -->
      <div class="map-detail">
        <template v-if="selectedMap">
          <div class="map-detail-head">
            <b>{{ selectedMap.name }}</b>
            <span class="ce-hint">{{ selectedMap.info?.世界纪元 || $t('纪元未载') }}</span>
            <span class="ce-toolbar-spacer"></span>
            <span class="map-zoom-readout">{{ Math.round(zoomPct * 100) }}%</span>
          </div>

          <!-- 地图预览：与游戏内「地图库」共用 src/components/map/WorldMapPreview.vue。
               这里只管外层定位的浮层（出生点标记 / 缩放按钮 / 操作提示），
               地形、大陆、区域、道路、地点五层全部由共享组件画。 -->
          <div v-if="hasPreview" class="map-preview">
            <WorldMapPreview
              ref="previewRef"
              :info="selectedMap.info"
              :highlight-regions="birthRegionNames"
              :highlight-locations="birthLocationNames"
              :show-controls="false"
              pickable
              @view-change="zoomPct = $event"
              @pick-region="onPickRegion"
              @pick-location="onPickPoi"
              @pick-miss="onPickMiss"
            >
              <!-- 出生点标记：按屏幕坐标定位，缩放时自身大小不变、文字始终清晰 -->
              <template #overlay="{ toScreen }">
                <div v-if="birthMarker" class="map-pin" :style="pinStyle(toScreen)">
                  <span class="map-pin-ring"></span>
                  <span class="map-pin-dot"></span>
                  <span class="map-pin-label">{{ birthName }}</span>
                </div>
              </template>
            </WorldMapPreview>

            <!-- 缩放工具 -->
            <div class="map-tools" @pointerdown.stop @wheel.stop>
              <button type="button" :title="$t('放大')" @click.stop="previewRef?.zoomBy(1.45)"><Plus :size="14" /></button>
              <button type="button" :title="$t('缩小')" @click.stop="previewRef?.zoomBy(1 / 1.45)"><Minus :size="14" /></button>
              <button type="button" :title="$t('复位')" @click.stop="previewRef?.resetView()"><Maximize2 :size="14" /></button>
            </div>
            <div class="map-hintbar">{{ $t('滚轮缩放 · 拖拽平移 · 点击大陆或地点直接选址') }}</div>
          </div>
          <p v-else class="ce-hint">
            {{ $t('这张图没有坐标边界，无法绘图预览（大陆 / 势力 / 地点数据仍会照常导入存档），出生点仍可在下方按名称选择。') }}
          </p>

          <!-- 出生点选择 -->
          <div class="birth-panel">
            <div class="birth-head">
              <span class="birth-title">{{ $t('出生点') }}</span>
              <span v-if="store.selectedBirthPlace" class="birth-current">
                <MapPin :size="12" />{{ birthLabel }}
              </span>
              <span v-else class="ce-hint">{{ $t('尚未选址：开局将从这张图的任意处落脚') }}</span>
              <span class="ce-toolbar-spacer"></span>
              <button v-if="store.selectedBirthPlace" type="button" class="cc-btn small" @click="clearBirth">
                <X :size="13" /><span>{{ $t('清除') }}</span>
              </button>
            </div>

            <div class="birth-tabs">
              <button
                v-for="t in birthTabs"
                :key="t.key"
                type="button"
                class="birth-tab"
                :class="{ active: birthTab === t.key }"
                @click="birthTab = t.key"
              >
                {{ $t(t.label) }}<span class="birth-tab-n">{{ t.count }}</span>
              </button>
              <input
                v-if="birthTabItems.length > 8"
                v-model="birthQuery"
                class="cc-input birth-search"
                type="search"
                :placeholder="$t('筛选')"
              />
            </div>

            <div class="birth-list">
              <button
                v-for="item in visibleBirthItems"
                :key="item.kind + ':' + item.name"
                type="button"
                class="birth-chip"
                :class="{ selected: isPicked(item) }"
                @click="pickItem(item)"
              >
                <span class="birth-chip-name">{{ item.name }}</span>
                <span v-if="item.meta" class="birth-chip-meta">{{ item.meta }}</span>
              </button>
              <span v-if="!visibleBirthItems.length" class="ce-hint">
                {{ birthTabItems.length ? $t('没有匹配的条目') : $t('这张图没有这一类数据') }}
              </span>
            </div>
          </div>

          <p v-if="selectedMap.info?.世界背景" class="map-bg">{{ truncate(selectedMap.info.世界背景, 220) }}</p>
        </template>

        <div v-else class="map-detail-empty">
          <p class="ce-hint">{{ $t('还没选图。点左侧任意一张地图即可选中，选出后本档就以此图为山河底本。') }}</p>
        </div>
      </div>
    </div>

    <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onFile" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Check, Map as MapIcon, MapPin, Maximize2, Minus, Plus, Trash2, Upload, X } from 'lucide-vue-next'
import { toast } from '@/shared/utils/toast'
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore'
import { addMap, deleteMap, isBuiltinMap, listMaps, type StoredWorldMap } from '@/engine/rules/world/worldMapLibrary'
import { normalizeWorldInfo } from '@/engine/rules/world/worldMapImport'
import { loadWorldBook } from '@/engine/rules/world/worldBookService'
import { looksLikeFactionName, normalizeFactionName } from '@/engine/rules/sect/factionIdentity'
import WorldMapPreview from '@/ui/components/map/WorldMapPreview.vue'
import type { BirthPlaceSelection } from '@/schema'

const store = useCharacterCreationStore()

const maps = ref<StoredWorldMap[]>([])
const msg = ref('')
const bad = ref(false)
const fileInput = ref<HTMLInputElement>()

const selectedMap = computed(() => maps.value.find((m) => m.id === store.selectedWorldMapId) || null)

function refresh() {
  maps.value = listMaps()
  // 库里被删干净 / 上次选中的图已被删掉时，清掉悬空选择，避免带着一个不存在的 id 往下走
  if (store.selectedWorldMapId && !maps.value.some((m) => m.id === store.selectedWorldMapId)) {
    store.selectWorldMap('')
  }
}

onMounted(refresh)

function pick(id: string) {
  store.selectWorldMap(id)
  msg.value = ''
  bad.value = false
}

const pickFile = () => fileInput.value?.click()

async function onFile(evt: Event) {
  const input = evt.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  msg.value = '正在导入…'
  bad.value = false
  try {
    const text = await file.text()
    const info = normalizeWorldInfo(JSON.parse(text))
    if (!info) {
      bad.value = true
      msg.value = '没识别到地图数据：至少需要 大陆信息 / 势力信息 / 地点信息 其中一项'
      return
    }
    // 地图一律以 JSON 文件名命名（不再取文件里的「世界名称」），
    // 同时把 世界名称 一并改写成文件名，保证地图库、预览、开局存档三处叫法一致
    const fileName = file.name.replace(/\.json$/i, '').trim() || '未命名地图'
    ;(info as any).世界名称 = fileName
    const saved = addMap(fileName, info)
    refresh()
    store.selectWorldMap(saved.id)
    msg.value = `已入库《${saved.name}》：${info.大陆信息?.length || 0} 大陆 · ${info.区域信息?.length || 0} 区域 · ${info.势力信息?.length || 0} 势力 · ${info.地点信息?.length || 0} 地点`
    toast.success(msg.value)
  } catch (err) {
    bad.value = true
    msg.value = '导入失败：' + (err instanceof Error ? err.message : '文件格式不合法')
    toast.error(msg.value)
  } finally {
    input.value = ''
  }
}

function removeSelected() {
  const m = selectedMap.value
  if (!m) return
  if (isBuiltinMap(m.id)) {
    toast.error(`《${m.name}》是内置地图，不能删除`)
    return
  }
  if (!window.confirm(`删除地图《${m.name}》？地图库里的这份数据会被移除，已在游戏中应用的存档不受影响。`)) return
  if (!deleteMap(m.id)) {
    toast.error(`删除失败：《${m.name}》已被保护或不存在`)
    return
  }
  refresh()
  toast.success(`已删除地图「${m.name}」`)
}

// ---------- 几何查表 ----------
// 地形 / 大陆 / 区域 / 道路 / 地点这五层现在统一由 WorldMapPreview 渲染，
// 本页只留「按名字查坐标」这一层数据整形：出生点标记、势力质心、聚焦视野都要用。
interface Pt { x: number; y: number }

function centerOf(raw: unknown): Pt | null {
  const pts = (Array.isArray(raw) ? raw : [])
    .map((p: any) => ({ x: Number(p?.x), y: Number(p?.y) }))
    .filter((p: Pt) => Number.isFinite(p.x) && Number.isFinite(p.y))
  if (pts.length < 3) return null
  return {
    x: Math.round(pts.reduce((s, p) => s + p.x, 0) / pts.length),
    y: Math.round(pts.reduce((s, p) => s + p.y, 0) / pts.length),
  }
}

/** 大陆名 → 质心：势力没自己的坐标、地点也没坐标时，退回到所在大陆的中心 */
const continentCentroids = computed<Record<string, Pt>>(() => {
  const info: any = selectedMap.value?.info
  const out: Record<string, Pt> = {}
  for (const c of Array.isArray(info?.大陆信息) ? info.大陆信息 : []) {
    const name = String(c?.名称 || '')
    const at = centerOf(c?.大洲边界 ?? c?.continent_bounds)
    if (name && at) out[name] = at
  }
  return out
})

/** 地点名 → 坐标 */
const poiPoints = computed<Record<string, Pt>>(() => {
  const info: any = selectedMap.value?.info
  const out: Record<string, Pt> = {}
  for (const l of Array.isArray(info?.地点信息) ? info.地点信息 : []) {
    const x = Number(l?.coordinates?.x ?? l?.坐标?.x)
    const y = Number(l?.coordinates?.y ?? l?.坐标?.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const name = String(l?.名称 || l?.name || '')
    if (name) out[name] = { x, y }
  }
  return out
})

/** 有坐标可画才给预览：只有名字没有边界的图，画出来是一片空白 */
const hasPreview = computed(
  () => Object.keys(continentCentroids.value).length > 0 || Object.keys(poiPoints.value).length > 0,
)

/** 势力没有自己的坐标，用其辖下地点的质心代替；没有地点则退回所在大陆的质心 */
const factionPoints = computed<Record<string, { x: number; y: number }>>(() => {
  const info: any = selectedMap.value?.info
  const list = Array.isArray(info?.地点信息) ? info.地点信息 : []
  const acc: Record<string, { x: number; y: number; n: number }> = {}
  for (const l of list) {
    const key = String(l?.所属势力 || l?.位置 || '').trim()
    if (!key) continue
    const x = Number(l?.coordinates?.x ?? l?.坐标?.x)
    const y = Number(l?.coordinates?.y ?? l?.坐标?.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const cur = acc[key] || (acc[key] = { x: 0, y: 0, n: 0 })
    cur.x += x
    cur.y += y
    cur.n += 1
  }
  const out: Record<string, { x: number; y: number }> = {}
  for (const [k, v] of Object.entries(acc)) {
    if (v.n > 0) out[k] = { x: Math.round(v.x / v.n), y: Math.round(v.y / v.n) }
  }
  return out
})

function continentPoint(name?: string): Pt | null {
  if (!name) return null
  return continentCentroids.value[name] ?? null
}

function pointOf(kind: BirthPlaceSelection['kind'], name: string): Pt | null {
  if (kind === 'location') return poiPoints.value[name] ?? null
  if (kind === 'faction') {
    if (factionPoints.value[name]) return factionPoints.value[name]
    const info: any = selectedMap.value?.info
    const f = (info?.势力信息 ?? []).find((x: any) => String(x?.名称 || '') === name)
    return continentPoint(f?.所在大洲)
  }
  return continentPoint(name)
}

const birthMarker = computed(() => {
  const p = store.selectedBirthPlace
  if (!p) return null
  if (Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: Number(p.x), y: Number(p.y) }
  return pointOf(p.kind, p.name)
})

const previewRef = ref<InstanceType<typeof WorldMapPreview> | null>(null)
/** 共享组件内部的缩放倍率，靠 view-change 播出来给右上角读数用 */
const zoomPct = ref(1)

/** 出生点标记的像素定位：换算函数由共享组件的 overlay 插槽给出 */
function pinStyle(toScreen: (p: Pt) => Pt) {
  const p = birthMarker.value
  if (!p) return {}
  const s = toScreen(p)
  return { left: `${Math.round(s.x)}px`, top: `${Math.round(s.y)}px` }
}

// ---------- 地图点选 ----------
// 命中检测（就近取点 + 射线法判多边形）已经在 WorldMapPreview 里做完：
// 指针捕获会把 click 重定向到容器，宿主自己挂 SVG 的 @click 在放大后根本收不到。
// 这里只负责把「点了哪个图形」翻译成「出生点选了什么」。
function onPickPoi(poi: Pt & { name: string }) {
  const item = locationItems.value.find((i) => i.name === poi.name)
  if (item) {
    applyBirth(item, { x: poi.x, y: poi.y })
    return
  }
  // 兜底：地图上有这个圆点，但数据里没有同名地点条目
  store.setBirthPlace({ kind: 'location', name: poi.name, x: poi.x, y: poi.y })
  msg.value = ''
  bad.value = false
}

function onPickRegion(name: string, at: Pt) {
  const item = continentItems.value.find((i) => i.name === name)
  if (item) {
    applyBirth(item, at)
    return
  }
  store.setBirthPlace({ kind: 'continent', name, x: at.x, y: at.y })
  msg.value = ''
  bad.value = false
}

function onPickMiss() {
  toast.info('此处不属于任何大陆，换个地方点')
}

// ---------- 出生点 ----------
type BirthKind = BirthPlaceSelection['kind']
const birthTab = ref<BirthKind>('continent')
const birthQuery = ref('')

interface BirthItem {
  kind: BirthKind
  name: string
  meta?: string
  continent?: string
  faction?: string
  type?: string
  description?: string
}

const infoOf = computed<any>(() => selectedMap.value?.info ?? {})

const continentItems = computed<BirthItem[]>(() => {
  const list = Array.isArray(infoOf.value?.大陆信息) ? infoOf.value.大陆信息 : []
  return list.map((c: any) => ({
    kind: 'continent' as const,
    name: String(c?.名称 || ''),
    meta: [c?.主要势力?.length ? `${c.主要势力.length} 势力` : '', c?.修真环境 || ''].filter(Boolean).join(' · '),
    description: String(c?.描述 || ''),
  })).filter((x: BirthItem) => !!x.name)
})

/**
 * 出身势力：地图里的真势力 + 世界书里的势力条目。
 * 地图上的国家/省/州是地理区域，不算势力（它们在「大陆」这一栏里体现）。
 */
const factionItems = computed<BirthItem[]>(() => {
  const list = Array.isArray(infoOf.value?.势力信息) ? infoOf.value.势力信息 : []
  const out: BirthItem[] = list.map((f: any) => ({
    kind: 'faction' as const,
    name: String(f?.名称 || ''),
    meta: [f?.类型, f?.所在大洲, f?.等级].filter(Boolean).join(' · '),
    continent: String(f?.所在大洲 || ''),
    type: String(f?.类型 || ''),
    description: String(f?.描述 || ''),
  })).filter((x: BirthItem) => !!x.name)

  const seen = new Set(out.map((x: BirthItem) => x.name))
  try {
    for (const e of loadWorldBook()?.entries || []) {
      if (!e || e.disable) continue
      const name = normalizeFactionName(String(e.comment || '').trim() || String(e.key?.[0] || '').trim())
      if (!name || seen.has(name) || !looksLikeFactionName(name)) continue
      seen.add(name)
      out.push({
        kind: 'faction',
        name,
        meta: '世界书',
        continent: '',
        type: '势力',
        description: String(e.content || '').replace(/\s+/g, ' ').slice(0, 120),
      })
    }
  } catch {
    // 世界书读不出来不影响地图本身的势力列表
  }
  return out
})

const locationItems = computed<BirthItem[]>(() => {
  const list = Array.isArray(infoOf.value?.地点信息) ? infoOf.value.地点信息 : []
  return list.map((l: any) => ({
    kind: 'location' as const,
    name: String(l?.名称 || l?.name || ''),
    meta: [l?.类型 || l?.type, l?.所属势力 || l?.位置].filter(Boolean).join(' · '),
    faction: String(l?.所属势力 || l?.位置 || ''),
    type: String(l?.类型 || l?.type || ''),
    description: String(l?.描述 || ''),
  })).filter((x: BirthItem) => !!x.name)
})

const birthTabs = computed(() => [
  { key: 'continent' as const, label: '大陆', count: continentItems.value.length },
  { key: 'faction' as const, label: '势力', count: factionItems.value.length },
  { key: 'location' as const, label: '地点', count: locationItems.value.length },
])

const birthTabItems = computed<BirthItem[]>(() => {
  if (birthTab.value === 'faction') return factionItems.value
  if (birthTab.value === 'location') return locationItems.value
  return continentItems.value
})

const visibleBirthItems = computed(() => {
  const q = birthQuery.value.trim()
  if (!q) return birthTabItems.value
  return birthTabItems.value.filter((i) => `${i.name} ${i.meta || ''}`.includes(q))
})

const birthLabel = computed(() => {
  const p = store.selectedBirthPlace
  if (!p) return ''
  const kindLabel = p.kind === 'continent' ? '大陆' : p.kind === 'faction' ? '势力' : '地点'
  return `${kindLabel}：${p.name}`
})

/** 地图标记上只写地名，不写分类，免得压住地图 */
const birthName = computed(() => store.selectedBirthPlace?.name || '')

function isPicked(item: BirthItem) {
  const p = store.selectedBirthPlace
  return !!p && p.kind === item.kind && p.name === item.name
}

/** 共享组件要高亮的是「名字数组」，不是判断函数 */
const birthRegionNames = computed(() => {
  const p = store.selectedBirthPlace
  return p && p.kind === 'continent' ? [p.name] : []
})

const birthLocationNames = computed(() => {
  const p = store.selectedBirthPlace
  return p && p.kind === 'location' ? [p.name] : []
})

/**
 * 落地一个出生点。
 * at 有值时（从地图上点选）直接用这个落点，且不动视野——用户点的位置就在眼皮底下；
 * at 为空时（从下方列表选）用几何质心，并把视野聚焦过去。
 */
function applyBirth(item: BirthItem, at?: Pt) {
  const p = at || pointOf(item.kind, item.name)
  store.setBirthPlace({
    kind: item.kind,
    name: item.name,
    continent: item.continent || (item.kind === 'continent' ? item.name : undefined),
    faction: item.faction || (item.kind === 'faction' ? item.name : undefined),
    type: item.type,
    description: item.description,
    x: p?.x,
    y: p?.y,
  })
  if (!at) {
    // 大陆是整片区域，选中时不动视野；势力/地点是点，聚焦过去才看得清
    const zoom = item.kind === 'location' ? 3.2 : item.kind === 'faction' ? 2.2 : 0
    if (p && zoom > 0) previewRef.value?.focusOn(p, zoom)
  }
  msg.value = ''
  bad.value = false
}

function pickItem(item: BirthItem) {
  applyBirth(item)
}

function clearBirth() {
  store.setBirthPlace(null)
}

// ---------- 其它 ----------
const countOf = (m: StoredWorldMap, key: string) => {
  const list = (m.info as any)?.[key]
  return Array.isArray(list) ? list.length : 0
}

const fmtDate = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

const truncate = (text: string, max: number) => {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  return s.length > max ? s.slice(0, max) + '…' : s
}

// 换图：把视野复位（尺寸测量与 ResizeObserver 都由共享组件自己管）
watch(
  () => selectedMap.value?.id,
  async () => {
    birthQuery.value = ''
    birthTab.value = 'continent'
    await nextTick()
    previewRef.value?.resetView()
  },
  { immediate: true },
)

// 选中出生点后自动切到对应页签，避免「点了地图但列表没跟上」
watch(
  () => store.selectedBirthPlace?.kind,
  (kind) => {
    if (kind) birthTab.value = kind
  },
)
</script>

<style scoped>
.map-step {
  overflow: hidden;
}

.map-msg {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.6;
  color: var(--cc-success);
}

.map-msg.bad {
  color: var(--cc-danger);
}

/* ---------- 空库 ---------- */
.map-empty {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  padding: 1.6rem 1.2rem;
  text-align: center;
  color: var(--cc-text-3);
  border: 1px dashed var(--cc-border);
  border-radius: 8px;
  background: rgba(var(--cc-gold-rgb), 0.04);
}

.map-empty .ce-hint {
  max-width: 46rem;
  line-height: 1.8;
}

.map-empty-title {
  margin: 0;
  font-family: var(--cc-calligraphy);
  font-size: 1.05rem;
  letter-spacing: 0.1em;
  color: var(--cc-text-2);
}

/* ---------- 主体两栏 ---------- */
.map-body {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 0.85rem;
}

.map-list {
  flex: 0 0 30%;
  min-width: 210px;
  gap: 0.5rem;
}

.map-card {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  width: 100%;
  padding: 0.6rem 0.7rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--cc-surface-2);
  color: var(--cc-text-2);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.2s ease, background 0.2s ease, transform 0.15s ease;
}

.map-card:hover {
  border-color: rgba(var(--cc-gold-rgb), 0.55);
}

.map-card.selected {
  border-color: var(--cc-gold);
  background: rgba(var(--cc-gold-rgb), 0.12);
  box-shadow: inset 0 0 0 1px rgba(var(--cc-gold-rgb), 0.35);
}

.map-card-head {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.map-card-name {
  flex: 1;
  min-width: 0;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--cc-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.map-card-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--cc-gold);
  color: var(--ui-on-solid, #fff);
}

.map-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  font-size: 0.74rem;
  color: var(--cc-text-3);
}

.map-card-sub {
  font-size: 0.7rem;
  color: var(--cc-text-3);
  opacity: 0.85;
}

/* 内置图：常驻、不可删，卡片上给一枚小签，别让人以为是导入的 */
.map-card-builtin {
  flex: none;
  padding: 0.02rem 0.28rem;
  border: 1px solid var(--cc-border-strong);
  border-radius: 4px;
  font-size: 0.62rem;
  line-height: 1.5;
  color: var(--cc-text-2);
}

/* ---------- 右侧 ---------- */
.map-detail {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  overflow-y: auto;
  padding-right: 0.15rem;
}

.map-detail-head {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  flex-wrap: wrap;
  font-size: 0.92rem;
  color: var(--cc-text);
}

.map-zoom-readout {
  font-size: 0.72rem;
  font-variant-numeric: tabular-nums;
  color: var(--cc-text-3);
  padding: 0.1rem 0.4rem;
  border: 1px solid var(--cc-border);
  border-radius: 999px;
}

.map-detail-empty {
  margin: auto;
  text-align: center;
  padding: 1rem;
}

/* ---------- 可缩放地图 ---------- */
/* 地图本体交给共享组件（WorldMapPreview）：这里只留外框、浮层定位，
   拖拽/缩放的指针交互与光标样式都在组件内部，页面不再各写一套。 */
.map-preview {
  position: relative;
  /* 预览框吃满这一列剩下的高度：地图是这一步的主角，不该只占 320px 留一片白 */
  height: auto;
  flex: 1 1 auto;
  min-height: 260px;
  display: flex;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  overflow: hidden;
  background: #fafafa;
  user-select: none;
}

.map-preview :deep(.wmp) {
  flex: 1 1 auto;
  min-height: 0;
}

/* ---------- 选中标记（屏幕坐标，不随缩放变形） ---------- */
.map-pin {
  position: absolute;
  width: 0;
  height: 0;
  z-index: 3;
  pointer-events: none;
}

.map-pin-ring {
  position: absolute;
  left: -17px;
  top: -17px;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: rgba(226, 69, 47, 0.28);
  animation: mapPinPulse 1.9s ease-out infinite;
}

.map-pin-dot {
  position: absolute;
  left: -6px;
  top: -6px;
  width: 12px;
  height: 12px;
  box-sizing: border-box;
  border: 2px solid #ffffff;
  border-radius: 50%;
  background: #171717;
  box-shadow: 0 0 0 1px rgba(23, 23, 23, 0.45), 0 2px 6px rgba(0, 0, 0, 0.3);
}

.map-pin-label {
  position: absolute;
  left: 50%;
  top: 13px;
  transform: translateX(-50%);
  max-width: 160px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(23, 23, 23, 0.86);
  color: #fafafa;
  font-size: 11px;
  line-height: 1.5;
  letter-spacing: 0.04em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
}

@keyframes mapPinPulse {
  0% {
    transform: scale(0.5);
    opacity: 0.9;
  }
  70% {
    transform: scale(1.5);
    opacity: 0;
  }
  100% {
    transform: scale(1.5);
    opacity: 0;
  }
}

.map-tools {
  position: absolute;
  right: 0.5rem;
  bottom: 0.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  z-index: 2;
}

.map-tools button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--cc-border-strong);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.94);
  color: var(--cc-text-2);
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.map-tools button:hover {
  background: #fff;
  border-color: var(--cc-text-3);
}

.map-hintbar {
  position: absolute;
  left: 0.5rem;
  bottom: 0.5rem;
  z-index: 2;
  padding: 0.15rem 0.5rem;
  border-radius: 999px;
  background: rgba(23, 23, 23, 0.62);
  color: #fafafa;
  font-size: 0.68rem;
  letter-spacing: 0.03em;
  pointer-events: none;
}

/* ---------- 出生点面板 ---------- */
.birth-panel {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  padding: 0.55rem 0.65rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: rgba(var(--cc-gold-rgb), 0.05);
}

.birth-head {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex-wrap: wrap;
}

.birth-title {
  font-size: 0.86rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--cc-text);
}

.birth-current {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.12rem 0.5rem;
  border: 1px solid rgba(23, 23, 23, 0.28);
  border-radius: 999px;
  background: rgba(23, 23, 23, 0.05);
  color: var(--ui-fg, #171717);
  font-size: 0.76rem;
}

.birth-tabs {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.birth-tab {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.22rem 0.6rem;
  border: 1px solid var(--cc-border);
  border-radius: 999px;
  background: var(--cc-surface-2);
  color: var(--cc-text-2);
  font-family: inherit;
  font-size: 0.78rem;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease;
}

.birth-tab:hover {
  border-color: rgba(var(--cc-gold-rgb), 0.55);
}

.birth-tab.active {
  border-color: var(--cc-gold);
  background: rgba(var(--cc-gold-rgb), 0.18);
  color: var(--cc-text);
}

.birth-tab-n {
  font-size: 0.68rem;
  opacity: 0.7;
}

.birth-search {
  margin-left: auto;
  width: 9rem;
  height: 26px;
  padding: 0 0.5rem;
  font-size: 0.76rem;
}

.birth-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  max-height: 132px;
  overflow-y: auto;
  padding-right: 0.15rem;
}

.birth-chip {
  display: inline-flex;
  align-items: baseline;
  gap: 0.35rem;
  max-width: 100%;
  padding: 0.24rem 0.55rem;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--cc-surface);
  color: var(--cc-text-2);
  font-family: inherit;
  font-size: 0.78rem;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.birth-chip:hover {
  border-color: rgba(var(--cc-gold-rgb), 0.6);
}

.birth-chip.selected {
  border-color: var(--cc-gold);
  background: rgba(var(--cc-gold-rgb), 0.16);
  color: var(--cc-text);
}

.birth-chip-name {
  font-weight: 600;
}

.birth-chip-meta {
  font-size: 0.68rem;
  color: var(--cc-text-3);
}

.map-bg {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.8;
  color: var(--cc-text-2);
}

/* ---------- 窄屏：上下堆叠 ---------- */
@media (max-width: 860px) {
  .map-body {
    flex-direction: column;
  }

  .map-list {
    flex: 0 0 auto;
    min-width: 0;
    max-height: 30vh;
  }

  .map-preview {
    height: 260px;
  }
}
</style>
