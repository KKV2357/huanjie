<template>
  <div class="sect-profile">
    <header class="sp-head">
      <span class="gm-disc lg">{{ (sect.名称 || '宗').charAt(0) }}</span>
      <div class="sp-id">
        <h2 class="gm-detail-name">{{ sect.名称 }}</h2>
        <p class="sp-sub">
          <span>{{ sect.类型 || '宗门' }}</span>
          <span v-if="sect.等级">· {{ sect.等级 }}</span>
          <span v-if="sect.所在大洲">· {{ sect.所在大洲 }}</span>
        </p>
        <div class="sp-badges">
          <SealBadge v-if="current" tone="seal">我的宗门</SealBadge>
          <SealBadge v-if="sect.与玩家关系" :tone="relationTone">{{ relationText }}</SealBadge>
          <SealBadge v-if="sect.可否加入 === false" tone="muted">不收弟子</SealBadge>
        </div>
      </div>
    </header>

    <div class="sp-stats">
      <div v-if="memberTotal" class="stat"><span>成员</span><b>{{ memberTotal.toLocaleString('zh-CN') }}</b></div>
      <div v-if="leadership?.综合战力" class="stat"><span>综合战力</span><b>{{ leadership.综合战力 }}</b></div>
      <div v-if="sect.声望值 !== undefined" class="stat"><span>玩家声望</span><b>{{ reputationValue }}</b></div>
      <div v-if="leadership?.最强修为" class="stat"><span>最强修为</span><b class="realm">{{ leadership.最强修为 }}</b></div>
    </div>

    <p v-if="sect.描述" class="gm-prose sp-desc">{{ sect.描述 }}</p>

    <section class="gm-section">
      <h4 class="gm-label">宗主 / 掌门</h4>
      <dl class="gm-kv">
        <dt>宗主</dt><dd :class="{ unknown: masterUnknown }">{{ leadership?.宗主 || '未知' }}<small v-if="leadership?.宗主修为"> · {{ leadership.宗主修为 }}</small></dd>
        <template v-if="leadership?.副宗主"><dt>副宗主</dt><dd>{{ leadership.副宗主 }}</dd></template>
        <template v-if="leadership?.太上长老"><dt>太上长老</dt><dd>{{ leadership.太上长老 }}<small v-if="leadership.太上长老修为"> · {{ leadership.太上长老修为 }}</small></dd></template>
        <template v-if="leadership?.圣女"><dt>圣女</dt><dd>{{ leadership.圣女 }}</dd></template>
        <template v-if="leadership?.圣子"><dt>圣子</dt><dd>{{ leadership.圣子 }}</dd></template>
        <template v-if="leadership?.长老数量"><dt>长老</dt><dd>{{ leadership.长老数量 }} 位</dd></template>
        <template v-if="!leadership"><dt>其余信息</dt><dd class="unknown">剧情尚未透露，随剧情自动补全</dd></template>
      </dl>
    </section>

<section v-if="roster.length" class="gm-section">
      <h4 class="gm-label">人员名册</h4>
      <ul class="roster">
        <li v-for="(m, i) in roster" :key="i" class="roster-row">
          <b :class="{ unknown: m.姓名 === '未知' }">{{ m.姓名 }}</b>
          <span class="roster-pos">{{ m.职位 }}</span>
          <small :class="{ unknown: m.修为 === '未知' }">{{ m.修为 }}</small>
        </li>
      </ul>
    </section>


    <section v-if="specialties.length" class="gm-section">
      <h4 class="gm-label">特色</h4>
      <div class="chips"><span v-for="s in specialties" :key="s" class="gm-chip gold">{{ s }}</span></div>
    </section>

    

    

    <section v-if="positionCounts.length" class="gm-section">
      <h4 class="gm-label">成员构成</h4>
      <div class="bars">
        <div v-for="p in positionCounts" :key="p.name" class="bar">
          <span>{{ p.name }}</span>
          <span class="bar-track"><span :style="{ width: p.percent + '%' }"></span></span>
          <b>{{ p.count }}</b>
        </div>
      </div>
    </section>

    <section v-if="territory.length || sect.势力范围详情?.影响范围" class="gm-section">
      <h4 class="gm-label">势力范围</h4>
      <p v-if="sect.势力范围详情?.影响范围" class="gm-prose">{{ sect.势力范围详情.影响范围 }}<template v-if="sect.势力范围详情?.战略价值"> · 战略价值 {{ sect.势力范围详情.战略价值 }}/10</template></p>
      <div v-if="territory.length" class="chips"><span v-for="t in territory" :key="t" class="gm-chip">{{ t }}</span></div>
    </section>

    <section v-if="resources" class="gm-section">
      <h4 class="gm-label">主要资源</h4>
      <p class="gm-prose">{{ resources }}</p>
    </section>

    <section v-if="!current && (sect.加入条件?.length || sect.加入好处?.length)" class="gm-section">
      <h4 class="gm-label">入门</h4>
      <div class="join">
        <div v-if="sect.加入条件?.length">
          <b>条件</b>
          <ul><li v-for="c in sect.加入条件" :key="c">{{ c }}</li></ul>
        </div>
        <div v-if="sect.加入好处?.length">
          <b>好处</b>
          <ul><li v-for="c in sect.加入好处" :key="c">{{ c }}</li></ul>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { WorldFaction } from '@/schema/game';
import SealBadge from '@/ui/components/game/SealBadge.vue';

const props = defineProps<{ sect: WorldFaction; current?: boolean }>();

const leadership = computed<any>(() => (props.sect as any).领导层 || (props.sect as any).leadership || null);

const masterUnknown = computed(() => !leadership.value?.宗主 || leadership.value.宗主 === '未知');

// [本地增强] 势力人员名册：剧情中自动登记的已知成员（未透露字段显示「未知」）
const roster = computed<any[]>(() => {
  const r = (props.sect as any).人员名册;
  return Array.isArray(r) ? r.filter((m) => m && typeof m.姓名 === 'string') : [];
});

const relationText = computed(() => {
  const r = props.sect.与玩家关系 as unknown;
  return typeof r === 'object' && r && 'name' in r ? String((r as any).name) : String(r || '中立');
});
const relationTone = computed(() => (/敌|仇/.test(relationText.value) ? 'bad' : /友|盟/.test(relationText.value) ? 'good' : 'muted'));

const reputationValue = computed(() => {
  const r = props.sect.声望值 as unknown;
  return typeof r === 'object' && r && 'value' in r ? Number((r as any).value) : Number(r) || 0;
});

const specialties = computed(() => {
  const s: string[] = [];
  if (Array.isArray(props.sect.特色列表)) s.push(...props.sect.特色列表);
  if (Array.isArray(props.sect.特色)) s.push(...props.sect.特色);
  else if (typeof props.sect.特色 === 'string' && props.sect.特色) s.push(props.sect.特色);
  return [...new Set(s.map(String).filter(Boolean))];
});

const count = computed<any>(() => props.sect.成员数量 || {});
const memberTotal = computed(() => Number(count.value.总数 ?? count.value.total ?? 0) || 0);
const positionCounts = computed(() => {
  const by = count.value.按职位 || count.value.byPosition || {};
  const entries = Object.entries(by as Record<string, number>).map(([name, n]) => ({ name, count: Number(n) || 0 })).filter((e) => e.count > 0);
  const max = Math.max(1, ...entries.map((e) => e.count));
  return entries.map((e) => ({ ...e, percent: Math.max(3, Math.round((e.count / max) * 100)) }));
});

const territory = computed(() => {
  const d = props.sect.势力范围详情?.控制区域;
  if (Array.isArray(d) && d.length) return d.map(String);
  const r = props.sect.势力范围;
  return Array.isArray(r) ? r.filter((x) => typeof x === 'string').map(String) : [];
});

const resources = computed(() => {
  const r = (props.sect as any).主要资源 ?? (props.sect as any).resources;
  return Array.isArray(r) ? r.slice(0, 6).join('、') : typeof r === 'string' ? r : '';
});
</script>

<style scoped>
.sect-profile {
  display: flex;
  flex-direction: column;
}

.sp-head {
  display: flex;
  align-items: center;
  gap: 1rem;
}

.sp-id {
  min-width: 0;
}

.sp-sub {
  margin: 0.2rem 0 0;
  font-size: 14px;
  color: var(--cc-text-2);
}

.sp-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-top: 0.45rem;
}

.sp-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 1.5rem;
  margin-top: 1.1rem;
  padding: 0.8rem 0;
  border-top: 1px solid var(--gm-line);
  border-bottom: 1px solid var(--gm-line);
}

.stat {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
}

.stat span {
  font-size: 13px;
  letter-spacing: 0.15em;
  color: var(--cc-text-2);
}

.stat b {
  font-size: 22px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--cc-gold);
}

.stat b.realm {
  font-size: 16px;
}

.sp-desc {
  margin-top: 1rem;
}

.sect-profile .gm-section {
  margin-top: 1.1rem;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.gm-kv small {
  color: var(--cc-text-2);
}

.bars {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.bar {
  display: grid;
  grid-template-columns: 5.5em minmax(0, 1fr) 4em;
  align-items: center;
  gap: 0.6rem;
  font-size: 13px;
  color: var(--cc-text-2);
}

.bar b {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--cc-text);
}

.bar-track {
  position: relative;
  height: 6px;
  border-radius: 3px;
  background: var(--cc-inset);
  overflow: hidden;
}

.bar-track > span {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: inherit;
  background: linear-gradient(90deg, rgba(var(--cc-gold-rgb), 0.4), var(--cc-gold));
}

.join {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
  font-size: 14px;
}

.join b {
  font-size: 13px;
  font-weight: 400;
  letter-spacing: 0.2em;
  color: var(--cc-text-2);
}

.join ul {
  margin: 0.3rem 0 0;
  padding-left: 1.1rem;
  line-height: 1.8;
}

.roster {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.roster-row {
  display: flex;
  align-items: baseline;
  gap: 0.7rem;
  padding: 0.45rem 0.6rem;
  border-radius: 6px;
  background: rgba(128, 128, 128, 0.08);
}

.roster-row + .roster-row {
  margin-top: 2px;
}

.roster-row b {
  min-width: 5.5em;
  font-family: var(--cc-calligraphy);
  font-size: 15px;
  font-weight: 400;
}

.roster-row b.unknown {
  color: var(--cc-text-3);
  font-style: normal;
}

.roster-pos {
  flex: 1;
  font-size: 12.5px;
  color: var(--cc-text-2);
}

.roster-row small {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--cc-gold);
}

.roster-row small.unknown {
  color: var(--cc-text-3);
}


.gm-kv dd.unknown {
  color: var(--cc-text-3);
}

</style>
