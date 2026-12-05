<template>
  <span class="ce-genre-tag" :style="{ color, borderColor: color }">
    <Globe2 :size="13" />
    <strong>{{ label }}</strong>
    <span>{{ suffix || '本页内容已按此世界观筛选' }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Globe2 } from 'lucide-vue-next';
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore';
import { WORLD_GENRES } from '@/shared/data/worldGenres';

defineProps<{ suffix?: string }>();
const store = useCharacterCreationStore();
const def = computed(() => WORLD_GENRES.find(g => g.key === store.currentWorldGenre));
const label = computed(() => def.value?.label ?? '修仙 · 仙侠');
const color = computed(() => def.value?.color ?? '#6b5aa6');
</script>
