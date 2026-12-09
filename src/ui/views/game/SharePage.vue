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
            <h2 class="status-title">创意共享</h2>
            <p class="status-desc">
              {{ acct.isLoggedIn.value ? `账号 ${acct.account.value} · ` : '' }}你创建的自定义世界、出身、词条、伙伴会在后台上传，其他人审核通过后即可取用。
            </p>
          </div>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-danger btn-sm" @click="onLeave">退出计划</button>
        </div>
      </header>

      <!-- 主 tab：社区浏览 / 我的作品 -->
      <nav class="scope-tabs">
        <button type="button" class="scope-tab" :class="{ on: scope === 'community' }" @click="setScope('community')">
          社区浏览<span class="tab-num">{{ communityCount }}</span>
        </button>
        <button type="button" class="scope-tab" :class="{ on: scope === 'mine' }" @click="setScope('mine')">
          我的作品<span class="tab-num">{{ mineCount }}</span>
        </button>
      </nav>

      <!-- 分类胶囊（带计数） -->
      <div class="cat-row">
        <button type="button" class="cat-chip" :class="{ on: activeType === 'all' }" @click="activeType = 'all'">
          全部<b>{{ countOf('all') }}</b>
        </button>
        <button
          v-for="tp in LIB_TYPES"
          :key="tp"
          type="button"
          class="cat-chip"
          :class="{ on: activeType === tp }"
          @click="activeType = tp"
        >
          {{ TYPE_NAMES[tp] }}<b>{{ countOf(tp) }}</b>
        </button>
      </div>

      <!-- 搜索 + 排序 + 刷新 -->
      <div class="tool-row">
        <div class="search-box">
          <span class="search-ico">⌕</span>
          <input v-model="query" class="search-input" type="text" placeholder="搜索标题、作者、标签" />
          <button v-if="query" type="button" class="search-clear" @click="query = ''">×</button>
        </div>
        <div class="sort-group">
          <button type="button" class="sort-btn" :class="{ on: sort === 'new' }" @click="sort = 'new'">最新</button>
          <button type="button" class="sort-btn" :class="{ on: sort === 'old' }" @click="sort = 'old'">最早</button>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" :disabled="loadingLib" @click="loadLibrary">
          {{ loadingLib ? '加载中…' : '刷新' }}
        </button>
      </div>

      <p class="howto">
        选分类 → 点「预览」看内容 → 「导入」进本地自建库。一条内容一张卡；列表只显示经管理员审核通过的公开内容，自定义伙伴是开局文案，只能下载参考。
      </p>

      <p v-if="libError" class="lib-error">{{ libError }}</p>
      <p v-else-if="loadingLib && !libItems.length" class="empty-hint">正在拉取共享内容…</p>
      <p v-else-if="!libItems.length" class="empty-hint">
        {{ libLoaded ? '暂无已入库的共享内容，等管理员审核后这里就能看到。' : '点击「刷新」拉取其他玩家分享、且经管理员审核的内容。' }}
      </p>
      <p v-else-if="!visibleItems.length" class="empty-hint">
        {{ scope === 'mine' ? '你还没有作品通过审核；上传后等管理员批准就会出现在这里。' : '这个分类下没有匹配的内容，换个分类或清空搜索看看。' }}
      </p>

      <!-- 卡片网格：一条内容一张卡 -->
      <div v-else class="card-grid">
        <article v-for="it in visibleItems" :key="it.key" class="share-card">
          <div class="card-top">
            <span class="type-badge" :class="`tb-${it.type}`">{{ typeLabel(it.type) }}</span>
            <span class="card-size">{{ it.entry && it.total > 1 ? `${it.index + 1}/${it.total} · ` : '' }}{{ fmtSize(it.size) }}</span>
          </div>
          <h3 class="card-name" :title="it.summary.title">{{ it.summary.title }}</h3>
          <p class="card-sub">
            {{ it.account ? `@${it.account}` : '@匿名' }}{{ it.nickname ? ` · ${it.nickname}` : '' }} · {{ fmtTime(it.id) }}
          </p>
          <p class="card-desc">{{ it.summary.summary || (isPending(it.id) ? '正在读取内容…' : '点击预览查看内容') }}</p>
          <div v-if="it.summary.tags.length" class="tag-row">
            <span v-for="tg in it.summary.tags" :key="tg" class="tag">{{ tg }}</span>
          </div>
          <div class="card-foot">
            <button type="button" class="btn btn-ghost btn-sm" @click="openPreview(it)">预览</button>
            <button
              v-if="it.type !== 'companion'"
              type="button"
              class="btn btn-yes btn-sm"
              :disabled="importingId === it.key || !it.entry"
              @click="onImport(it)"
            >
              {{ importingId === it.key ? '导入中…' : '导入' }}
            </button>
            <button v-else type="button" class="btn btn-yes btn-sm" @click="onDownload(it.pkg)">下载</button>
          </div>
        </article>
      </div>

      <details class="scope-note">
        <summary>上传范围与隐私说明</summary>
        <ul class="info-list">
          <li>自定义世界（你在「自定义世界」表单创建的内容）</li>
          <li>自定义出身 / 身份（你在出身页自建的条目）</li>
          <li>自定义词条（AI 生成并收进词条库的条目）</li>
          <li>自定义伙伴（你选择「自定义伙伴」并填写的姓名、身份、修为与背景）</li>
        </ul>
        <p class="info-note">不包括 API 密钥、账号配置与存档进度；上传前按白名单逐字段挑拣，其余内容不可能被带出。</p>
      </details>
    </div>

    <!-- ============ 预览弹窗（只看这一条） ============ -->
    <div v-if="previewCard" class="pv-mask" @click.self="closePreview">
      <div class="pv-panel">
        <header class="pv-head">
          <div class="pv-head-main">
            <span class="type-badge" :class="`tb-${previewCard.type}`">{{ typeLabel(previewCard.type) }}</span>
            <h3 class="pv-title">{{ previewSummary.title }}</h3>
            <p class="card-sub">
              {{ previewCard.account ? `@${previewCard.account}` : '@匿名' }}{{ previewCard.nickname ? ` · ${previewCard.nickname}` : '' }} ·
              {{ fmtSize(previewCard.size) }} · {{ fmtTime(previewCard.id) }}
              <template v-if="previewCard.total > 1"> · 来自 {{ previewCard.total }} 条的作品，第 {{ previewCard.index + 1 }} 条</template>
            </p>
          </div>
          <button type="button" class="pv-x" @click="closePreview">×</button>
        </header>

        <div class="pv-body">
          <p v-if="previewLoading" class="empty-hint">正在读取内容…</p>
          <p v-else-if="previewError" class="lib-error">{{ previewError }}</p>
          <template v-else>
            <section v-for="(row, i) in previewRowsData" :key="`${row.name}-${i}`" class="pv-item">
              <h4 class="pv-item-name">{{ row.name }}</h4>
              <dl class="pv-dl">
                <template v-for="line in row.lines" :key="line.label">
                  <dt>{{ line.label }}</dt>
                  <dd>{{ line.value }}</dd>
                </template>
              </dl>
              <p v-if="!row.lines.length" class="info-note">这条内容只带了名字，没有更多描述。</p>
            </section>
            <p v-if="!previewRowsData.length" class="empty-hint">内容为空或格式不识别。</p>
          </template>
        </div>

        <footer class="pv-foot">
          <button type="button" class="btn btn-ghost" @click="closePreview">关闭</button>
          <button
            v-if="previewCard.type !== 'companion'"
            type="button"
            class="btn btn-yes"
            :disabled="!previewCard.entry || importingId === previewCard.key"
            @click="onImport(previewCard)"
          >
            {{ importingId === previewCard.key ? '导入中…' : '导入到本地' }}
          </button>
          <button v-else type="button" class="btn btn-yes" @click="onDownload(previewCard.pkg)">下载 JSON</button>
        </footer>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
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
  summarizeShare,
  summarizeEntry,
  previewRows,
  type ShareItemData,
  type ShareListItem,
  type ShareSummary,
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

type LibItem = ShareListItem & { type: ShareType };

/** 一张卡 = 一条内容。一次上传可能带好几个世界 / 词条，玩家端不该挤成一张卡 */
interface EntryCard {
  key: string;
  pkg: LibItem;
  index: number;
  total: number;
  /** null = 详情还没拉回来，先用包级摘要占位 */
  entry: Record<string, unknown> | null;
  type: ShareType;
  account: string;
  nickname: string;
  size: number;
  id: string;
  summary: ShareSummary;
}

const libItems = ref<LibItem[]>([]);
const libLoaded = ref(false);
const libError = ref('');
const loadingLib = ref(false);
/** 正在导入的卡片 key（包 id#下标） */
const importingId = ref('');

/** 社区浏览 / 我的作品（我的 = 上传账号与当前登录账号一致） */
const scope = ref<'community' | 'mine'>('community');
/** 分类筛选：全部或某一类型 */
const activeType = ref<'all' | ShareType>('all');
const query = ref('');
const sort = ref<'new' | 'old'>('new');

/** 卡片摘要缓存：列表接口只有 id/作者/大小，标题与简介从详情里推一次就记住 */
const summaries = ref<Record<string, ShareSummary>>({});
/** 详情缓存：拆条、预览都靠它，拉过一次不再请求 */
const details = ref<Record<string, ShareItemData>>({});
const pendingIds = ref<Record<string, true>>({});

/** 预览哪一张卡（存 key，详情回来后自动换成拆好的那一条） */
const previewKey = ref<string | null>(null);
const previewLoading = ref(false);
const previewError = ref('');

const typeLabel = (type: ShareType) => TYPE_NAMES[type] ?? type;
const fmtSize = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);
const fmtTime = (id: string) => {
  const ms = parseInt(id.split('-')[0] ?? '', 10);
  if (!ms) return id;
  const d = new Date(ms);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** 摘要缺省值：详情还没回来时卡片先站住位，不闪空白 */
const EMPTY_SUMMARY: ShareSummary = { title: '读取中…', summary: '', count: 0, tags: [] };
const isPending = (id: string) => pendingIds.value[id] === true;

const myAccount = computed(() => (acct.account.value ?? '').trim().toLowerCase());
const matchesMine = (pkg: LibItem) => !!myAccount.value && (pkg.account ?? '').trim().toLowerCase() === myAccount.value;

/** 把每个包摊成条目卡：一条内容一张卡 */
const entryCards = computed<EntryCard[]>(() => {
  const out: EntryCard[] = [];
  for (const pkg of libItems.value) {
    const detail = details.value[pkg.id];
    const rows = detail && Array.isArray(detail.data) ? (detail.data as Array<Record<string, unknown>>) : null;
    if (!rows || !rows.length) {
      out.push({
        key: pkg.id,
        pkg,
        index: 0,
        total: 0,
        entry: null,
        type: pkg.type,
        account: pkg.account,
        nickname: pkg.nickname,
        size: pkg.size,
        id: pkg.id,
        summary: summaries.value[pkg.id] ?? EMPTY_SUMMARY,
      });
      continue;
    }
    rows.forEach((entry, i) => {
      out.push({
        key: `${pkg.id}#${i}`,
        pkg,
        index: i,
        total: rows.length,
        entry,
        type: pkg.type,
        account: pkg.account,
        nickname: pkg.nickname,
        size: pkg.size,
        id: pkg.id,
        summary: summarizeEntry(pkg.type, entry),
      });
    });
  }
  return out;
});

const scopeCards = computed<EntryCard[]>(() =>
  scope.value === 'mine' ? entryCards.value.filter((c) => matchesMine(c.pkg)) : entryCards.value,
);
const communityCount = computed(() => entryCards.value.length);
const mineCount = computed(() => entryCards.value.filter((c) => matchesMine(c.pkg)).length);

function countOf(type: 'all' | ShareType): number {
  if (type === 'all') return scopeCards.value.length;
  return scopeCards.value.filter((c) => c.type === type).length;
}

const visibleItems = computed<EntryCard[]>(() => {
  const kw = query.value.trim().toLowerCase();
  let list = scopeCards.value;
  if (activeType.value !== 'all') list = list.filter((c) => c.type === activeType.value);
  if (kw) {
    list = list.filter((c) => {
      const s = c.summary;
      const hay = [c.nickname, c.account, typeLabel(c.type), s.title, s.summary, ...s.tags]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(kw);
    });
  }
  return [...list].sort((a, b) => (sort.value === 'new' ? b.id.localeCompare(a.id) : a.id.localeCompare(b.id)));
});

const previewCard = computed<EntryCard | null>(
  () => entryCards.value.find((c) => c.key === previewKey.value) ?? null,
);
const previewSummary = computed<ShareSummary>(() => previewCard.value?.summary ?? EMPTY_SUMMARY);
const previewRowsData = computed(() => {
  const c = previewCard.value;
  if (!c || !c.entry) return [];
  return previewRows(c.type, [c.entry]);
});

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
    void hydrateSummaries();
  } catch (e) {
    libError.value = '共享库拉取失败：需要能连上 huanjie-share.huanjie.workers.dev 的网络（VPN）';
    console.warn('[创意共享] 共享库拉取失败:', e);
  } finally {
    loadingLib.value = false;
  }
}

/** 按 4 路并发补摘要：条目多也不至于一瞬间打满服务端 */
async function hydrateSummaries() {
  const queue = libItems.value.filter((it) => !summaries.value[it.id] && !pendingIds.value[it.id]);
  const workers = 4;
  let cursor = 0;
  const run = async () => {
    while (cursor < queue.length) {
      const it = queue[cursor++];
      pendingIds.value = { ...pendingIds.value, [it.id]: true };
      try {
        const data = await fetchShareItem(it.id);
        details.value = { ...details.value, [it.id]: data };
        summaries.value = { ...summaries.value, [it.id]: summarizeShare(it.type, data.data) };
      } catch (e) {
        console.warn('[创意共享] 摘要读取失败:', it.id, e);
      } finally {
        const next = { ...pendingIds.value };
        delete next[it.id];
        pendingIds.value = next;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(workers, queue.length) }, run));
}

function setScope(next: 'community' | 'mine') {
  scope.value = next;
  activeType.value = 'all';
}

async function openPreview(card: EntryCard) {
  previewKey.value = card.key;
  previewError.value = '';
  if (card.entry) return; // 详情已缓存，直接看
  previewLoading.value = true;
  try {
    const data = await fetchShareItem(card.id);
    details.value = { ...details.value, [card.id]: data };
    summaries.value = { ...summaries.value, [card.id]: summarizeShare(card.type, data.data) };
  } catch (e) {
    previewError.value = '内容读取失败：可能已下架，或网络连不上共享服务。';
    console.warn('[创意共享] 预览失败:', e);
  } finally {
    previewLoading.value = false;
  }
}

function closePreview() {
  previewKey.value = null;
  previewError.value = '';
  previewLoading.value = false;
}

async function onDownload(it: LibItem) {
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

/** 导入这一条（不是整包）：共享库里同名条目自动跳过 */
async function onImport(card: EntryCard) {
  if (!card.entry) return;
  importingId.value = card.key;
  try {
    await importEntries(card.pkg, [card.entry]);
  } finally {
    importingId.value = '';
  }
}

/** 把共享内容导入本地自建库；返回导入条数（同名自动跳过） */
async function importEntries(it: LibItem, rows: Array<Record<string, unknown>>) {
  try {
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

/* ---------- 上传范围列表 ---------- */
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

/* ---------- 主 tab ---------- */
.scope-tabs {
  display: flex;
  gap: 0.2rem;
  margin-bottom: 0.9rem;
  border-bottom: 1px solid rgba(var(--cc-gold-rgb), 0.16);
}

.scope-tab {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.5rem 1.1rem;
  margin-bottom: -1px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--cc-text-2);
  font-size: 14px;
  letter-spacing: 0.1em;
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease;
}

.scope-tab:hover {
  color: var(--cc-text);
}

.scope-tab.on {
  color: var(--cc-gold);
  border-bottom-color: var(--cc-gold);
}

.tab-num {
  font-size: 11px;
  color: var(--cc-text-3);
  letter-spacing: 0;
}

.scope-tab.on .tab-num {
  color: color-mix(in srgb, var(--cc-gold) 70%, var(--cc-text-3));
}

/* ---------- 分类胶囊 ---------- */
.cat-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-bottom: 0.7rem;
}

.cat-chip {
  display: inline-flex;
  align-items: baseline;
  gap: 0.35rem;
  padding: 0.28rem 0.75rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.22);
  border-radius: 999px;
  background: transparent;
  color: var(--cc-text-2);
  font-size: 13px;
  cursor: pointer;
  transition: background 0.18s ease, color 0.18s ease, border-color 0.18s ease;
}

.cat-chip b {
  font-weight: 400;
  font-size: 11.5px;
  color: var(--cc-text-3);
}

.cat-chip:hover {
  border-color: rgba(var(--cc-gold-rgb), 0.45);
  color: var(--cc-text);
}

.cat-chip.on {
  background: rgba(var(--cc-gold-rgb), 0.16);
  border-color: var(--cc-gold);
  color: var(--cc-gold);
}

.cat-chip.on b {
  color: color-mix(in srgb, var(--cc-gold) 75%, var(--cc-text-3));
}

/* ---------- 工具行 ---------- */
.tool-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-bottom: 0.6rem;
}

.search-box {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 180px;
  max-width: 380px;
}

.search-ico {
  position: absolute;
  left: 0.6rem;
  font-size: 13px;
  color: var(--cc-text-3);
  pointer-events: none;
}

.search-input {
  width: 100%;
  padding: 0.34rem 1.7rem 0.34rem 1.8rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.2);
  border-radius: 6px;
  background: var(--gm-block, rgba(var(--cc-gold-rgb), 0.04));
  color: var(--cc-text);
  font-size: 13px;
  font-family: inherit;
  outline: none;
}

.search-input:focus {
  border-color: rgba(var(--cc-gold-rgb), 0.55);
}

.search-input::placeholder {
  color: var(--cc-text-3);
}

.search-clear {
  position: absolute;
  right: 0.4rem;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(var(--cc-text-3), 0.18);
  color: var(--cc-text-2);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.sort-group {
  display: inline-flex;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.2);
  border-radius: 6px;
  overflow: hidden;
}

.sort-btn {
  padding: 0.3rem 0.7rem;
  border: none;
  background: transparent;
  color: var(--cc-text-2);
  font-size: 12.5px;
  cursor: pointer;
}

.sort-btn + .sort-btn {
  border-left: 1px solid rgba(var(--cc-gold-rgb), 0.16);
}

.sort-btn.on {
  background: rgba(var(--cc-gold-rgb), 0.14);
  color: var(--cc-gold);
}

.howto {
  margin: 0 0 0.9rem;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--cc-text-3);
}

/* ---------- 卡片网格 ---------- */
.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(272px, 1fr));
  gap: 0.85rem;
  align-items: stretch;
}

.share-card {
  display: flex;
  flex-direction: column;
  min-height: 178px;
  padding: 0.85rem 0.95rem 0.75rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.18);
  border-radius: 8px;
  background: var(--gm-block, rgba(var(--cc-gold-rgb), 0.03));
  transition: border-color 0.2s ease, background 0.2s ease, transform 0.2s ease;
}

.share-card:hover {
  border-color: rgba(var(--cc-gold-rgb), 0.42);
  background: rgba(var(--cc-gold-rgb), 0.06);
  transform: translateY(-1px);
}

.card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.45rem;
}

.type-badge {
  flex-shrink: 0;
  padding: 1px 8px;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.4);
  border-radius: 4px;
  color: var(--cc-gold);
  font-size: 11.5px;
  letter-spacing: 0.06em;
  background: rgba(var(--cc-gold-rgb), 0.08);
}

.type-badge.tb-originSet {
  color: #61b0b8;
  border-color: rgba(97, 176, 184, 0.45);
  background: rgba(97, 176, 184, 0.1);
}

.type-badge.tb-entrySet {
  color: #a58bd0;
  border-color: rgba(165, 139, 208, 0.45);
  background: rgba(165, 139, 208, 0.1);
}

.type-badge.tb-companion {
  color: #cf8f9a;
  border-color: rgba(207, 143, 154, 0.45);
  background: rgba(207, 143, 154, 0.1);
}

.card-size {
  font-size: 11.5px;
  color: var(--cc-text-3);
}

.card-name {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: var(--cc-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-sub {
  margin: 0.25rem 0 0;
  font-size: 11.5px;
  color: var(--cc-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-desc {
  flex: 1;
  margin: 0.5rem 0 0;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--cc-text-2);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
  margin-top: 0.5rem;
}

.tag {
  padding: 0 7px;
  border: 1px dashed rgba(var(--cc-gold-rgb), 0.3);
  border-radius: 3px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--cc-text-3);
}

.card-foot {
  display: flex;
  justify-content: flex-end;
  gap: 0.4rem;
  margin-top: 0.75rem;
  padding-top: 0.6rem;
  border-top: 1px dashed rgba(var(--cc-gold-rgb), 0.14);
}

/* ---------- 上传范围（折叠） ---------- */
.scope-note {
  margin-top: 1rem;
  padding: 0.7rem 0.9rem;
  border: 1px dashed rgba(var(--cc-gold-rgb), 0.2);
  border-radius: 8px;
  font-size: 13px;
}

.scope-note summary {
  color: var(--cc-text-2);
  font-size: 12.5px;
  letter-spacing: 0.08em;
  cursor: pointer;
}

.scope-note[open] summary {
  margin-bottom: 0.5rem;
  color: var(--cc-gold);
}

/* ---------- 预览弹窗 ---------- */
.pv-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2rem 1.2rem;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(2px);
}

.pv-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 620px;
  max-height: 84vh;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.35);
  border-radius: 10px;
  background: var(--cc-bg-panel, var(--gm-block, #14120f));
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.5);
}

.pv-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.8rem;
  padding: 0.9rem 1rem 0.7rem;
  border-bottom: 1px solid rgba(var(--cc-gold-rgb), 0.18);
}

.pv-head-main {
  min-width: 0;
}

.pv-title {
  margin: 0.35rem 0 0;
  font-size: 17px;
  letter-spacing: 0.06em;
  color: var(--cc-text);
}

.pv-x {
  flex-shrink: 0;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid rgba(var(--cc-text-3), 0.3);
  border-radius: 50%;
  background: transparent;
  color: var(--cc-text-2);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.pv-x:hover {
  border-color: var(--cc-gold);
  color: var(--cc-gold);
}

.pv-body {
  flex: 1;
  overflow-y: auto;
  padding: 0.8rem 1rem;
}

.pv-item {
  padding: 0.6rem 0;
  border-bottom: 1px dashed rgba(var(--cc-gold-rgb), 0.14);
}

.pv-item:last-child {
  border-bottom: none;
}

.pv-item-name {
  margin: 0 0 0.35rem;
  font-size: 14px;
  font-weight: 500;
  color: var(--cc-gold);
  letter-spacing: 0.06em;
}

.pv-dl {
  display: grid;
  grid-template-columns: 4.2em 1fr;
  gap: 0.2rem 0.6rem;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
}

.pv-dl dt {
  color: var(--cc-text-3);
}

.pv-dl dd {
  margin: 0;
  color: var(--cc-text-2);
  white-space: pre-wrap;
  word-break: break-word;
}

.pv-foot {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  padding: 0.7rem 1rem;
  border-top: 1px solid rgba(var(--cc-gold-rgb), 0.18);
}

.lib-error {
  margin: 0.4rem 0 0;
  font-size: 13px;
  color: color-mix(in srgb, var(--cc-danger) 85%, var(--cc-text));
}

.empty-hint {
  margin: 0.6rem 0;
  font-size: 13px;
  color: var(--cc-text-3);
}
</style>
