<template>
  <div class="share-page">
    <!-- ============ 同意门：未加入时只显示这段文案与是/否 ============ -->
    <div v-if="share.consent.value === 'none'" class="gate">
      <div class="gate-card">
        <h2 class="gate-title">创意共享</h2>
        <p class="gate-text">
          加入创意共享即表示你同意：当你创建或修改自定义世界、出身、词条等内容时，这些内容会<strong>自动</strong>上传到开发者的服务器，用于改善游戏内容。上传内容<strong>不包括</strong>
          API 密钥、账号配置与存档进度。你可以在本页随时退出计划；退出后不再上传新内容
        </p>
        <div class="gate-actions">
          <button type="button" class="btn btn-yes" @click="onAgree">是</button>
          <button type="button" class="btn btn-no" @click="onDecline">否</button>
        </div>
        <p class="gate-note">加入前需先登录账号（账号即身份标识，方便区分是谁上传的）。</p>
      </div>
    </div>

    <!-- ============ 主视图：已加入 ============ -->
    <div v-else class="main">
      <header class="main-head">
        <div class="status-block">
          <span class="status-dot"></span>
          <div>
            <h2 class="status-title">已加入创意共享</h2>
            <p class="status-desc">
              {{ acct.isLoggedIn.value ? `账号 ${acct.account.value} · ` : '' }}当你创建或修改自定义世界、出身、词条、伙伴时，会自动在后台上传。
            </p>
          </div>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-danger" @click="onLeave">退出计划</button>
        </div>
      </header>

      <section class="info-card">
        <h3 class="card-title">上传范围</h3>
        <ul class="info-list">
          <li>自定义世界（你在「自定义世界」表单创建的内容）</li>
          <li>自定义出身 / 身份（你在出身页自建的条目）</li>
          <li>自定义词条（AI 生成并收进词条库的条目）</li>
          <li>自定义伙伴（你选择「自定义伙伴」并填写的姓名、身份、修为与背景）</li>
        </ul>
        <p class="info-note">不包括 API 密钥、账号配置与存档进度；上传前按白名单逐字段挑拣，其余内容不可能被带出。</p>
      </section>

      <section class="info-card">
        <div class="card-title-row">
          <h3 class="card-title">共享内容库（经管理员审核）</h3>
          <button type="button" class="btn btn-ghost" :disabled="loadingLib" @click="loadLibrary">
            {{ loadingLib ? '加载中…' : '刷新' }}
          </button>
        </div>
        <p v-if="libError" class="lib-error">{{ libError }}</p>
        <p v-else-if="!libItems.length" class="empty-hint">
          {{ libLoaded ? '暂无已入库的共享内容，等管理员审核后这里就能看到。' : '点击「刷新」拉取其他玩家分享、且经管理员审核的内容。' }}
        </p>
        <template v-else>
          <ul class="lib-list">
            <li v-for="it in libItems" :key="it.id" class="lib-row">
              <span class="lib-tag">{{ typeLabel(it.type) }}</span>
              <span class="lib-meta">{{ it.account ? `@${it.account} ` : '' }}{{ it.nickname || '匿名' }} · {{ fmtSize(it.size) }} · {{ fmtTime(it.id) }}</span>
              <div class="lib-ops">
                <button v-if="it.type !== 'companion'" type="button" class="btn btn-yes btn-sm" :disabled="importingId === it.id" @click="onImport(it)">
                  {{ importingId === it.id ? '导入中…' : '导入' }}
                </button>
                <button type="button" class="btn btn-ghost btn-sm" @click="onDownload(it)">下载</button>
              </div>
            </li>
          </ul>
          <p class="info-note">导入的世界 / 出身 / 词条会进入你本地的自建库，与你自己创建的内容同等使用；自定义伙伴为开局文案，仅供下载参考。</p>
        </template>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from '@/ui/i18n';
import { toast } from '@/shared/utils/toast';
import { confirmDialog } from '@/app/composables/useDialog';
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore';
import { useCloudAccount } from '@/app/composables/useCloudAccount';
import {
  useCreativeShare,
  triggerShareSync,
  fetchShareList,
  fetchShareItem,
  type ShareListItem,
  type ShareType,
} from '@/app/composables/useCreativeShare';
import { registerAiTrait, listCustomIdentities, findTraitByName, type TraitTierKey } from '@/shared/data/creationExtras';
import { normalizeWorldGenre, type ContentGenre } from '@/shared/data/worldGenres';
import type { World } from '@/schema';

const { t } = useI18n();
const router = useRouter();
const share = useCreativeShare();
const acct = useCloudAccount();
const creationStore = useCharacterCreationStore();

onMounted(() => {
  // 已同意用户：每进入本页收集一次（内部 hash 去重，内容没变不重复上传）
  if (share.consent.value === 'agreed') {
    triggerShareSync();
    void loadLibrary();
  }
});

// ---------------- 共享内容库 ----------------
const TYPE_NAMES: Record<ShareType, string> = {
  worldPack: '自定义世界',
  originSet: '自定义出身',
  entrySet: '自定义词条',
  companion: '自定义伙伴',
};
const LIB_TYPES = Object.keys(TYPE_NAMES) as ShareType[];

const libItems = ref<Array<ShareListItem & { type: ShareType }>>([]);
const libLoaded = ref(false);
const libError = ref('');
const loadingLib = ref(false);
const importingId = ref('');

const typeLabel = (type: ShareType) => TYPE_NAMES[type] ?? type;
const fmtSize = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);
const fmtTime = (id: string) => {
  const ms = parseInt(id.split('-')[0] ?? '', 10);
  if (!ms) return id;
  const d = new Date(ms);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

async function loadLibrary() {
  loadingLib.value = true;
  libError.value = '';
  try {
    const results = await Promise.all(LIB_TYPES.map(async (type) => {
      const items = await fetchShareList(type);
      return items.map((it) => ({ ...it, type }));
    }));
    libItems.value = results.flat().sort((a, b) => b.id.localeCompare(a.id));
    libLoaded.value = true;
  } catch (e) {
    libError.value = '共享库拉取失败：需要能连上 huanjie-share.huanjie.workers.dev 的网络（VPN）';
    console.warn('[创意共享] 共享库拉取失败:', e);
  } finally {
    loadingLib.value = false;
  }
}

async function onDownload(it: ShareListItem & { type: ShareType }) {
  try {
    const item = await fetchShareItem(it.id);
    const blob = new Blob([JSON.stringify(item, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${it.type}-${it.id}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (e) {
    toast.error(t('下载失败：内容可能已下架'));
    console.warn('[创意共享] 下载失败:', e);
  }
}

/** 把共享内容导入本地自建库；返回导入条数（同名自动跳过） */
async function onImport(it: ShareListItem & { type: ShareType }) {
  importingId.value = it.id;
  try {
    const item = await fetchShareItem(it.id);
    const rows = Array.isArray(item.data) ? (item.data as Array<Record<string, unknown>>) : [];
    let imported = 0;

    if (it.type === 'worldPack') {
      const existing = new Set(creationStore.creationData.worlds.map((w) => w.name));
      const worlds: World[] = [];
      rows.forEach((r, i) => {
        const name = String(r.name ?? '').trim();
        if (!name || existing.has(name)) return;
        existing.add(name);
        worlds.push({
          id: Date.now() + i,
          name,
          era: (r.era as string | null) ?? null,
          description: (r.description as string | null) ?? null,
          genre: normalizeWorldGenre(r.genre as string) ?? '修仙',
          source: 'custom',
        });
      });
      for (const w of worlds) creationStore.addWorld(w);
      imported = worlds.length;
    } else if (it.type === 'originSet') {
      const existing = new Set(listCustomIdentities().map((i) => i.name));
      for (const r of rows) {
        const name = String(r.name ?? '').trim();
        if (!name || existing.has(name)) continue;
        existing.add(name);
        creationStore.addCustomIdentity({
          name,
          category: String(r.category ?? '共享'),
          point_adjustment: Number(r.point_adjustment ?? 0),
          description: String(r.description ?? ''),
          genre: (r.genre as ContentGenre) ?? '通用',
        });
        imported++;
      }
    } else if (it.type === 'entrySet') {
      for (const r of rows) {
        const name = String(r.name ?? '').trim();
        if (!name || findTraitByName(name)) continue; // registerAiTrait 也按名去重，这里只为计数
        registerAiTrait({
          name,
          description: String(r.description ?? ''),
          bonusText: Array.isArray(r.bonuses) ? (r.bonuses as string[]) : String(r.bonuses ?? ''),
          genre: (r.genre as ContentGenre) ?? '通用',
          tier: r.tier as TraitTierKey | undefined,
        });
        imported++;
      }
    }

    if (imported > 0) {
      toast.success(t(`已导入 ${imported} 条${TYPE_NAMES[it.type]}，创角 / 出身页即可使用`));
    } else {
      toast.info(t('内容已存在或为空，没有新增'));
    }
  } catch (e) {
    toast.error(t('导入失败：内容可能已下架'));
    console.warn('[创意共享] 导入失败:', e);
  } finally {
    importingId.value = '';
  }
}

function onAgree() {
  // 未登录先引导去设置页登录：账号是身份标识，没账号就无法区分是谁上传的
  if (!acct.isLoggedIn.value) {
    toast.info(t('加入创意共享需要先登录账号，正在前往设置'));
    void router.push({ path: '/game/settings', query: { tab: 'account' } });
    return;
  }
  share.agree();
  toast.success(t('已加入创意共享'));
  void loadLibrary();
}

function onDecline() {
  toast.info(t('未加入创意共享，你可以之后再从左侧栏进入本页'));
}

async function onLeave() {
  const ok = await confirmDialog({
    title: t('退出创意共享'),
    message: t('退出后将清除本机的同意状态，不再上传新内容；下次进入本页会重新询问。确定退出？'),
    confirmText: t('退出'),
    cancelText: t('取消'),
    danger: true,
  });
  if (ok) {
    share.leave();
    toast.info(t('已退出创意共享'));
  }
}
</script>

<style scoped>
.share-page {
  height: 100%;
  overflow-y: auto;
  padding: 1.2rem 1.4rem;
}

/* ---------- 同意门 ---------- */
.gate {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
}

.gate-card {
  max-width: 520px;
  padding: 1.6rem 1.8rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.32);
  border-radius: 10px;
  background: var(--gm-block, rgba(var(--cc-gold-rgb), 0.04));
}

.gate-title {
  margin: 0 0 0.9rem;
  font-size: 18px;
  letter-spacing: 0.2em;
  color: var(--cc-gold);
}

.gate-text {
  margin: 0 0 1.2rem;
  font-size: 14px;
  line-height: 1.9;
  color: var(--cc-text-2);
}

.gate-text strong {
  color: var(--cc-text);
}

.gate-actions {
  display: flex;
  gap: 0.8rem;
}

/* ---------- 按钮 ---------- */
.btn {
  padding: 0.45rem 1.1rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.4);
  border-radius: 6px;
  background: transparent;
  color: var(--cc-text);
  font-size: 14px;
  letter-spacing: 0.12em;
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease, border-color 0.2s ease;
}

.btn:hover {
  background: rgba(var(--cc-gold-rgb), 0.12);
}

.btn-yes {
  background: rgba(var(--cc-gold-rgb), 0.16);
  border-color: var(--cc-gold);
  color: var(--cc-gold);
}

.btn-no {
  border-color: rgba(var(--cc-text-3), 0.4);
  color: var(--cc-text-2);
}

.btn-ghost {
  border-color: rgba(var(--cc-text-3), 0.35);
  color: var(--cc-text-2);
}

.btn-sm {
  padding: 0.25rem 0.7rem;
  font-size: 13px;
}

.btn-danger {
  border-color: rgba(var(--cc-danger-rgb), 0.55);
  color: color-mix(in srgb, var(--cc-danger) 85%, var(--cc-text));
}

.btn-danger:hover {
  background: rgba(var(--cc-danger-rgb), 0.12);
}

/* ---------- 主视图 ---------- */
.main-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 1rem;
}

.status-block {
  display: flex;
  align-items: center;
  gap: 0.7rem;
}

.status-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--cc-gold);
  box-shadow: 0 0 8px rgba(var(--cc-gold-rgb), 0.6);
}

.status-title {
  margin: 0;
  font-size: 17px;
  letter-spacing: 0.14em;
  color: var(--cc-text);
}

.status-desc {
  margin: 0.2rem 0 0;
  font-size: 13px;
  color: var(--cc-text-2);
}

.head-actions {
  display: flex;
  gap: 0.6rem;
}

/* ---------- 信息卡 ---------- */
.info-card {
  padding: 1rem 1.2rem;
  margin-bottom: 1rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.18);
  border-radius: 8px;
  background: var(--gm-block, rgba(var(--cc-gold-rgb), 0.03));
}

.card-title {
  margin: 0 0 0.6rem;
  font-size: 14px;
  letter-spacing: 0.16em;
  color: var(--cc-gold);
}

.card-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.card-title-row .card-title {
  margin-bottom: 0;
}

.info-list {
  margin: 0;
  padding-left: 1.2em;
  font-size: 13.5px;
  line-height: 1.9;
  color: var(--cc-text-2);
}

.info-note {
  margin: 0.6rem 0 0;
  font-size: 12.5px;
  color: var(--cc-text-3);
}

/* ---------- 共享内容库 ---------- */
.lib-error {
  margin: 0.4rem 0 0;
  font-size: 13px;
  color: color-mix(in srgb, var(--cc-danger) 85%, var(--cc-text));
}

.lib-list {
  margin: 0.6rem 0 0;
  padding: 0;
  list-style: none;
  max-height: 360px;
  overflow-y: auto;
}

.lib-row {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.4rem 0;
  border-bottom: 1px dashed rgba(var(--cc-gold-rgb), 0.12);
}

.lib-tag {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--cc-gold);
  border: 1px solid rgba(var(--cc-gold-rgb), 0.35);
  border-radius: 4px;
  padding: 1px 8px;
}

.lib-meta {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--cc-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lib-ops {
  display: flex;
  gap: 0.4rem;
  flex-shrink: 0;
}
</style>
