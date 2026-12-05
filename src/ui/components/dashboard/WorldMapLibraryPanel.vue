<!--
  世界地图库（开局后用）

  地图属于「进游戏之后才关心」的东西：开始界面只留导入预设/世界书，
  地图库挪到游戏内的世界地图页，作为「地图库」栏出现。

  能力：导入 JSON 入库、多张共存、下拉切换、预览缩放平移、点地点看详情、
        应用到当前存档、删除。
-->
<template>
  <div class="wml">
    <div class="wml-actions">
      <button type="button" class="cc-btn small" @click="pickMap">
        <Upload :size="14" /><span>导入地图 JSON</span>
      </button>
      <button type="button" class="cc-btn small primary" :disabled="!activeMap" @click="applyMapToSave">
        <Download :size="14" /><span>应用到存档</span>
      </button>
      <button
        type="button"
        class="cc-btn small danger"
        :disabled="!activeMap || (activeMap && isBuiltinMap(activeMap.id))"
        @click="removeActiveMap"
      >
        <Trash2 :size="14" /><span>删除</span>
      </button>
    </div>

    <p v-if="mapMsg" class="wml-msg" :class="{ bad: mapBad }">{{ mapMsg }}</p>

    <div v-if="maps.length" class="wml-section">
      <select v-model="activeMapId" class="wml-select" aria-label="选择世界地图">
        <option v-for="m in maps" :key="m.id" :value="m.id">{{ m.name }}</option>
      </select>
      <p v-if="activeMap" class="wml-meta">
        <span v-if="isBuiltinMap(activeMap.id)" class="wml-builtin">内置</span>
        {{ activeMap.info?.世界名称 || activeMap.name }} ·
        {{ activeMap.info?.大陆信息?.length || 0 }} 大陆 ·
        {{ activeMap.info?.区域信息?.length || 0 }} 区域 ·
        {{ activeMap.info?.势力信息?.length || 0 }} 势力 ·
        {{ activeMap.info?.地点信息?.length || 0 }} 地点<template v-if="(activeMap.info?.地形信息?.length || 0) > 0"> ·
        {{ activeMap.info?.地形信息?.length }} 地形</template><template v-if="(activeMap.info?.道路信息?.length || 0) > 0"> ·
        {{ activeMap.info?.道路信息?.length }} 道路</template>
      </p>
      <p v-if="notAppliedHint" class="wml-msg bad">{{ notAppliedHint }}</p>

      <div v-if="hasPreview" class="wml-preview">
        <!-- 预览与创角第 2 步共用 src/components/map/WorldMapPreview.vue：
             地形 / 大陆 / 区域 / 道路 / 地点五层，加上缩放平移，只有一份实现。 -->
        <WorldMapPreview :info="activeMap?.info" pickable @pick-location="onPoiClick" />

        <div v-if="selectedPoi" class="wml-detail">
          <div class="wml-detail-head">
            <b>{{ selectedPoi.name }}</b>
            <button type="button" class="wml-detail-close" @click="selectedPoi = null">×</button>
          </div>
          <p class="wml-detail-line">类型：{{ selectedPoi.type }} · 所属：{{ selectedPoi.region || '—' }}</p>
          <p class="wml-detail-desc">{{ selectedPoi.desc || '（暂无介绍）' }}</p>
          <p class="wml-detail-line">坐标：({{ Math.round(selectedPoi.x) }}, {{ Math.round(selectedPoi.y) }})</p>
        </div>
      </div>
      <p v-else class="wml-desc">这张地图没有坐标数据，无法渲染预览（可正常应用到存档）。</p>
    </div>
    <p v-else class="wml-desc">
      地图库还是空的。导入一份世界地图 JSON：支持坐标画布格式
      <code>main_regions / points_of_interest</code>，也支持本作的
      <code>世界名称 / 大陆信息 / 势力信息 / 地点信息</code> 结构。
    </p>

    <input ref="mapInput" type="file" accept=".json,application/json" hidden @change="onMapFile" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Upload, Download, Trash2 } from 'lucide-vue-next';
import { toast } from '@/shared/utils/toast';
import { normalizeWorldInfo } from '@/engine/rules/world/worldMapImport';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { listMaps, addMap, deleteMap, isBuiltinMap, type StoredWorldMap } from '@/engine/rules/world/worldMapLibrary';
import WorldMapPreview from '@/ui/components/map/WorldMapPreview.vue';

defineOptions({ name: 'WorldMapLibraryPanel' });

const gs = useGameStateStore();

const mapInput = ref<HTMLInputElement>();
const mapMsg = ref('');
const mapBad = ref(false);
const maps = ref<StoredWorldMap[]>([]);
const activeMapId = ref('');
const selectedPoi = ref<{ name: string; type: string; region: string; desc: string; x: number; y: number } | null>(null);

const activeMap = computed(() => maps.value.find((m) => m.id === activeMapId.value) || null);

/**
 * 「导入了但没生效」的常驻提示。
 *
 * 2026-11-24 用户反馈 roads 不生效，第一层原因就是只把地图导进了库、
 * 没点「应用到存档」—— 存档里还是旧地图，地图页看到的当然不是新图。
 * 导入成功时的那句提示会随下一次操作被覆盖，靠它提醒不住，所以单独做成常驻比对。
 */
const notAppliedHint = computed(() => {
  const map = activeMap.value;
  if (!map) return '';
  const applied = String((gs.worldInfo as any)?.世界名称 || (gs.worldInfo as any)?.name || '');
  const mine = String(map.info?.世界名称 || map.name || '');
  if (!applied || !mine) return '';
  if (applied === mine) return '';
  return `当前存档用的是《${applied}》，这张《${mine}》还没生效 —— 点「应用到存档」才会切换。`;
});

const refreshMaps = () => {
  maps.value = listMaps();
  if (!maps.value.some((m) => m.id === activeMapId.value)) {
    activeMapId.value = maps.value[0]?.id || '';
  }
  selectedPoi.value = null;
};

// 换一张图就把详情卡收起来：上一个图的地点名字在下一张图里没有意义
watch(activeMapId, () => {
  selectedPoi.value = null;
});

const pickMap = () => mapInput.value?.click();

const removeActiveMap = () => {
  if (!activeMap.value) return;
  const name = activeMap.value.name;
  if (isBuiltinMap(activeMap.value.id)) {
    toast.error(`《${name}》是内置地图，不能删除`);
    return;
  }
  if (!deleteMap(activeMap.value.id)) {
    toast.error(`删除失败：《${name}》不存在或受保护`);
    return;
  }
  refreshMaps();
  toast.success(`已删除地图「${name}」`);
};

/** 把选中地图应用到当前存档（沿用 worldInfo 管线，分层地图同步写当前境界） */
const applyMapToSave = async () => {
  if (!activeMap.value) return;
  try {
    const info = activeMap.value.info;
    const realmEnabled = !!(gs.userSettings as any)?.境界分层地图;
    if (realmEnabled) {
      const collection = ((gs.realmMapCollection as any) || {}) as Record<string, unknown>;
      const realmRaw =
        (gs.attributes as any)?.境界?.名称 ?? (gs.attributes as any)?.境界 ?? Object.keys(collection)[0] ?? '练气期';
      const key = typeof realmRaw === 'string' && realmRaw.trim() ? realmRaw.trim() : '练气期';
      gs.realmMapCollection = { ...collection, [key]: info };
    }
    gs.updateState('worldInfo', info);
    if (!gs.isGameLoaded) {
      toast.warning('当前没有载入存档：地图已写入内存，请进入游戏后手动保存，否则不会落盘');
      return;
    }
    try {
      await gs.saveGame();
    } catch (err) {
      toast.error('地图已写入内存，但存档失败：' + (err instanceof Error ? err.message : '未知错误') + '，请在游戏内手动保存');
      return;
    }
    toast.success(`已把《${info?.世界名称 || activeMap.value.name}》应用到当前存档`);
  } catch (err) {
    toast.error('应用失败：' + (err instanceof Error ? err.message : '未知错误'));
  }
};

// ---------- 预览 ----------
// 五层图形（地形 / 大陆 / 区域 / 道路 / 地点）与缩放平移全部由共享组件渲染，
// 与创角第 2 步「勘定山河」是同一份实现。这里只判断「有没有可画的坐标」，
// 以及把点中的地点翻成详情卡内容。
const hasPreview = computed(() => {
  const info: any = activeMap.value?.info;
  if (!info) return false;
  const regions = (info.大陆信息 || []).filter((c: any) => Array.isArray(c?.大洲边界) && c.大洲边界.length >= 3);
  if (regions.length) return true;
  const pois = (info.地点信息 || []).filter((l: any) => Number.isFinite(Number(l?.coordinates?.x)));
  return pois.length > 0;
});

/**
 * 点中一个地点。
 * 共享组件把原始条目放在 raw 里带出来——组件的职责只是「画 + 命中」，
 * 详情卡要哪些字段是宿主的事。
 */
const onPoiClick = (p: { name: string; x: number; y: number; raw: any }) => {
  const l = p.raw || {};
  selectedPoi.value = {
    name: p.name,
    type: String(l.类型 || l.type || '地点'),
    region: String(l.位置 || ''),
    desc: String(l.描述 || '').slice(0, 400),
    x: p.x,
    y: p.y,
  };
};

const onMapFile = async (evt: Event) => {
  const input = evt.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  mapMsg.value = '正在导入…';
  mapBad.value = false;
  try {
    const text = await file.text();
    const info = normalizeWorldInfo(JSON.parse(text));
    if (!info) {
      mapBad.value = true;
      mapMsg.value = '没识别到世界地图数据：至少需要 大陆信息 / 势力信息 / 地点信息 其中一项';
      return;
    }
    const saved = addMap(info.世界名称 || file.name.replace(/\.json$/i, ''), info);
    refreshMaps();
    activeMapId.value = saved.id;
    mapBad.value = false;
    mapMsg.value = `已入库《${saved.name}》：${info.大陆信息?.length || 0} 大陆 · ${info.区域信息?.length || 0} 区域 · ${info.势力信息?.length || 0} 势力 · ${info.地点信息?.length || 0} 地点${(info as any).地形信息?.length ? ` · ${(info as any).地形信息.length} 地形` : ''}${(info as any).道路信息?.length ? ` · ${(info as any).道路信息.length} 道路` : ''}。点「应用到存档」生效`;
    toast.success(mapMsg.value);
  } catch (err) {
    mapBad.value = true;
    mapMsg.value = err instanceof Error ? err.message : '导入失败';
    toast.error(mapMsg.value);
  } finally {
    input.value = '';
  }
};

onMounted(refreshMaps);
</script>

<style scoped>
.wml {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  min-height: 0;
}

.wml-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.wml-msg {
  margin: 0;
  font-size: 12px;
  color: var(--cc-success, #2f7a68);
  word-break: break-all;
}

.wml-msg.bad {
  color: var(--cc-danger, #b8402f);
}

.wml-section {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  min-height: 0;
}

.wml-select {
  height: 30px;
  padding: 0 0.5rem;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--cc-surface, #fff);
  color: var(--cc-text);
  font-size: 12.5px;
}

.wml-meta {
  margin: 0;
  font-size: 11.5px;
  color: var(--cc-text-3);
}

/* 内置图签：告诉人这张不是自己导入的，所以删除按钮是灰的 */
.wml-builtin {
  display: inline-block;
  margin-right: 4px;
  padding: 0 4px;
  border: 1px solid var(--cc-border-strong);
  border-radius: 4px;
  font-size: 10.5px;
  color: var(--cc-text-2);
}

.wml-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--cc-text-3);
}

.wml-desc code {
  padding: 0.05rem 0.25rem;
  border-radius: 4px;
  background: var(--gm-block, rgba(128, 128, 128, 0.12));
  font-size: 0.92em;
}

.wml-preview {
  position: relative;
  height: 320px;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  overflow: hidden;
  background: #fafafa;
}

/* 共享地图组件铺满预览框（它是 flex 子项，高度由这里定死） */
.wml-preview :deep(.wmp) {
  height: 100%;
  min-height: 0;
}

.wml-detail {
  position: absolute;
  left: 8px;
  bottom: 8px;
  /* 面板本身只有 300 多像素宽，卡片再宽就盖掉半张图 */
  max-width: 210px;
  padding: 0.4rem 0.5rem;
  border: 1px solid var(--cc-border);
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.95);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.1);
}

.wml-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 12.5px;
  color: var(--cc-text);
}

.wml-detail-close {
  padding: 0 0.2rem;
  border: 0;
  background: transparent;
  color: var(--cc-text-3);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}

.wml-detail-line {
  margin: 0.2rem 0 0;
  font-size: 11px;
  color: var(--cc-text-3);
}

.wml-detail-desc {
  margin: 0.25rem 0 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--cc-text-2);
  max-height: 6rem;
  overflow: auto;
}
</style>
