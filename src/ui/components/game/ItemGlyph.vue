<!--
  物品简图。

  图是那套线描插画的 png，本身只有白线与透明底，这里拿它当遮罩：
  元素底色取 currentColor，传了 quality 就按品级色，于是同一张图在八个品级下是八种颜色。
  哪个槽出哪张在 constants/itemGlyphImages 里定；装备看部位，丹药 / 符篆看类型。
-->
<template>
  <span class="glyph" :style="style" :title="label" />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { glyphImageOf } from '@/shared/constants/itemGlyphImages';
import { qualityTone } from '@/engine/prompt/qualityTone';

const props = withDefaults(defineProps<{
  /** 装备槽位键；给了就能取到对应部位的图 */
  at?: string;
  /** 物品名，只用于分辨「枪」与剑 */
  name?: string;
  /** 物品类型，丹药 / 符篆 靠它取图 */
  type?: string;
  size?: number;
  /** 物品品级，给了就按品级色画；空着跟随父级颜色 */
  quality?: unknown;
}>(), { at: '', name: '', type: '', size: 24 });

const src = computed(() => glyphImageOf(props.at, props.name, props.type));
const label = computed(() => (props.name ? `${props.name}` : ''));

const style = computed(() => {
  if (!src.value) return { width: `${props.size}px`, height: `${props.size}px` };
  const tone = props.quality == null ? 'currentColor' : qualityTone(props.quality);
  return {
    width: `${props.size}px`,
    height: `${props.size}px`,
    backgroundColor: tone,
    maskImage: `url(${src.value})`,
    WebkitMaskImage: `url(${src.value})`,
    maskSize: 'contain',
    WebkitMaskSize: 'contain',
    maskRepeat: 'no-repeat',
    WebkitMaskRepeat: 'no-repeat',
    maskPosition: 'center',
    WebkitMaskPosition: 'center',
  };
});
</script>

<style scoped>
.glyph {
  display: block;
  flex-shrink: 0;
}
</style>
