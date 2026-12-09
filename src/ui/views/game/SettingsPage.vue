<template>
  <div class="settings-page">
    <PageTabs v-model="tab" :tabs="tabs" label="设置分组">
      <span class="auto-note"><Check :size="13" />改动即时生效，自动保存</span>
    </PageTabs>

    <div class="s-body">
      <!-- 显示 -->
      <div v-if="tab === 'display'" class="cards">
        <section class="card">
          <h4 class="c-name">界面模式</h4>
          <p class="c-desc">简洁：纯白纸面、无背景图；日常：青瓷纸面 + 宣传图背景 + 正文分色；黑夜：夜山底，同样带背景图</p>
          <div class="theme-picks" role="radiogroup" aria-label="界面模式">
            <button
              v-for="o in THEMES"
              :key="o.value"
              type="button"
              role="radio"
              class="theme-pick"
              :class="[o.value, { active: s.theme.value === o.value }]"
              :aria-checked="s.theme.value === o.value"
              @click="s.setTheme(o.value)"
            >
              <span class="swatch" aria-hidden="true"><i></i><i></i><i></i></span>
              <span class="tp-name"><component :is="o.icon" :size="14" />{{ o.label }}</span>
            </button>
          </div>
        </section>

        <section class="card">
          <h4 class="c-name">界面缩放</h4>
          <p class="c-desc">按钮、菜单、面板和文字一起放大缩小；只想调正文请到「显示 → 正文字号」</p>
          <div class="range">
            <RangeSlider v-model="set.uiScale" :min="80" :max="130" :step="5" aria-label="界面缩放" @dragstart="beginUIScaleGesture" @commit="endUIScaleGesture(set.uiScale)" />
            <output>{{ set.uiScale }}%</output>
          </div>
        </section>

        <section class="card">
          <div class="c-row">
            <div>
              <h4 class="c-name">快速动画</h4>
              <p class="c-desc">缩短界面动画和过渡时间</p>
            </div>
            <label class="gm-switch"><input v-model="set.fastAnimations" type="checkbox" aria-label="快速动画" /><span></span></label>
          </div>
        </section>
      </div>

      <!-- 账号 -->
      <div v-else-if="tab === 'account'" class="cards">
        <!-- 未登录：注册 / 登录 -->
        <section v-if="!acct.isLoggedIn.value" class="card">
          <h4 class="c-name">登录 / 注册</h4>
          <p class="c-desc">账号可用中文（至少 2 个汉字）或英文字母与数字（至少 6 位），最长 18 位；密码 6–18 位，只能用英文字母和数字。没有账号时点「注册」会直接创建并登录。</p>
          <form class="inline acct-form" @submit.prevent="onLogin">
            <input
              v-model="acctInput"
              class="gm-field grow"
              maxlength="18"
              autocomplete="username"
              placeholder="账号"
              aria-label="账号"
            />
            <input
              v-model="pwdInput"
              class="gm-field grow"
              type="password"
              maxlength="18"
              autocomplete="current-password"
              placeholder="密码"
              aria-label="密码"
            />
            <button type="submit" class="cc-btn small primary" :disabled="acctBusy">
              <LogIn :size="14" /><span>{{ acctBusy ? '处理中…' : '登录' }}</span>
            </button>
            <button type="button" class="cc-btn small" :disabled="acctBusy" @click="onRegister">
              <UserPlus :size="14" /><span>注册</span>
            </button>
          </form>
          <p v-if="acctError" class="acct-error">{{ acctError }}</p>
          <p class="c-desc">账号用于区分「是不是同一个人上传的内容」与云端存档；密码只以加盐散列形式保存，服务器不存明文。</p>
        </section>

        <!-- 已登录 -->
        <template v-else>
          <section class="card">
            <div class="c-row">
              <div>
                <h4 class="c-name">当前账号</h4>
                <p class="c-desc">已登录：<b class="acct-name">{{ acct.account.value }}</b></p>
                <p class="c-desc">怀疑账号在别的设备上没退干净、或者令牌可能泄露时，点「退出所有设备」，所有设备都会掉线，再用密码重新登录。</p>
              </div>
              <div class="acct-btns">
                <button type="button" class="cc-btn small" :disabled="acctBusy" @click="onLogoutAll">
                  <LogOut :size="14" /><span>退出所有设备</span>
                </button>
                <button type="button" class="cc-btn small danger" @click="onLogout">退出登录</button>
              </div>
            </div>
          </section>

          <section class="card">
            <div class="c-row">
              <div>
                <h4 class="c-name">云端存档同步</h4>
                <p class="c-desc">开启后，可在「存档」页把角色存档上传到云端；换设备时登录同一账号即可拉回</p>
              </div>
              <label class="gm-switch">
                <input type="checkbox" :checked="acct.cloudSync.value" aria-label="云端存档同步" @change="onToggleCloudSync" />
                <span></span>
              </label>
            </div>
          </section>

          <section class="card">
            <div class="c-row">
              <div>
                <h4 class="c-name">参加创意共享</h4>
                <p class="c-desc">
                  同意后，你创建或修改的自定义世界、出身、词条、伙伴会<strong>自动</strong>上传到开发者服务器，用于改善游戏内容；
                  上传内容<strong>不包括</strong> API 密钥、账号配置与存档进度。随时可在此关闭，关闭后不再上传新内容
                </p>
              </div>
              <label class="gm-switch">
                <input type="checkbox" :checked="share.consent.value === 'agreed'" aria-label="参加创意共享" @change="onToggleShare" />
                <span></span>
              </label>
            </div>
          </section>
        </template>
      </div>

      <!-- 显示（续）：阅读偏好并入显示页 -->
      <div v-if="tab === 'display'" class="reading">
        <div class="cards">
          <section class="card wide">
            <h4 class="c-name">字体</h4>
            <p class="c-desc">作用于正文与界面；网络字体首次使用需加载片刻，失败时自动改用系统字体</p>
            <div class="fonts" role="radiogroup" aria-label="字体">
              <button
                v-for="f in FONT_OPTIONS"
                :key="f.key"
                type="button"
                role="radio"
                class="font-card"
                :class="{ active: set.fontFamily === f.key }"
                :aria-checked="set.fontFamily === f.key"
                @click="set.fontFamily = f.key"
              >
                <span class="font-sample" :style="{ fontFamily: f.stack }">山河道途</span>
                <span class="font-name">{{ f.label }}</span>
                <span class="font-desc">{{ f.desc }}</span>
                <span v-if="set.fontFamily === f.key" class="font-check"><Check :size="12" /></span>
              </button>
            </div>
          </section>

          <section class="card">
            <h4 class="c-name">正文字号</h4>
            <p class="c-desc">只影响中间的故事正文</p>
            <div class="range">
              <RangeSlider v-model="set.narrativeSize" :min="NARRATIVE_SIZE_MIN" :max="NARRATIVE_SIZE_MAX" :step="1" aria-label="正文字号" />
              <output>{{ set.narrativeSize }}px</output>
            </div>
          </section>

          <section class="card">
            <h4 class="c-name">正文行距</h4>
            <p class="c-desc">行与行之间的留白</p>
            <div class="gm-seg" role="radiogroup" aria-label="正文行距">
              <button v-for="o in LEADINGS" :key="o.value" type="button" role="radio" :aria-checked="set.narrativeLeading === o.value" :class="{ active: set.narrativeLeading === o.value }" @click="set.narrativeLeading = o.value">{{ o.label }}</button>
            </div>
          </section>

          <section class="card">
            <h4 class="c-name">正文栏宽</h4>
            <p class="c-desc">一行放多少字；窄栏眼睛回扫距离短，长回合更耐读</p>
            <div class="gm-seg" role="radiogroup" aria-label="正文栏宽">
              <button v-for="o in WIDTHS" :key="o.value" type="button" role="radio" :aria-checked="set.narrativeWidth === o.value" :class="{ active: set.narrativeWidth === o.value }" @click="set.narrativeWidth = o.value">{{ o.label }}</button>
            </div>
          </section>

          <section class="card">
            <h4 class="c-name">对话引号</h4>
            <p class="c-desc">人物说出口的话用哪种引号。选定一种就全篇只用这一种，不会再一半「」一半 “”；引号里再套引语用同族的内层引号</p>
            <div class="gm-seg" role="radiogroup" aria-label="对话引号">
              <button v-for="o in QUOTES" :key="o.value" type="button" role="radio" :aria-checked="set.dialogueQuote === o.value" :class="{ active: set.dialogueQuote === o.value }" @click="set.dialogueQuote = o.value">{{ o.label }}</button>
            </div>
          </section>

          <section class="card">
            <h4 class="c-name">对话显示</h4>
            <p class="c-desc">人物说出口的话在正文里怎么标出来。只用颜色时只差一个字色；渲染框会给每一句话单独画一个框——夹在叙述中间的也会被拆出来，框底下挂说话人。简洁模式始终只用颜色</p>
            <div class="gm-seg" role="radiogroup" aria-label="对话显示">
              <button v-for="o in DISPLAYS" :key="o.value" type="button" role="radio" :aria-checked="set.dialogueDisplay === o.value" :class="{ active: set.dialogueDisplay === o.value }" @click="set.dialogueDisplay = o.value">{{ o.label }}</button>
            </div>
          </section>

        </div>

        <figure class="preview" aria-label="正文预览">
          <figcaption class="gm-label">正文预览</figcaption>
          <p class="p-env">【晨光初起，山间雾气自褐色岩缝间升起。】</p>
          <p>竹庐之内，{{ s.playerName.value || '千夜' }}盘膝而坐，双手结出引气印，四周游离的火行灵气向他手边聚拢。</p>
          <!-- 渲染框模式下，夹在叙述里的对白也会被拆出来单独成框 —— 预览按同样的拆法演一遍，不演成行内小框 -->
          <template v-if="boxOn">
            <p>秦岚站在门边，语速极快。</p>
            <div class="p-dia-box"><span class="p-dia">{{ quoteSample }}</span><span class="p-dia-speaker">秦岚</span></div>
            <div class="p-dia-box"><span class="p-dia">{{ quoteSample }}</span><span class="p-dia-speaker">秦岚</span></div>
            <p><span class="p-psy">此地已非善地。</span></p>
          </template>
          <p v-else>秦岚站在门边，语速极快：<span class="p-dia">{{ quoteSample }}</span><span class="p-psy">此地已非善地。</span></p>
          <p>檐下风铃轻响，远处传来几声鹤唳，山道尽头隐约可见火光。</p>
        </figure>
      </div>

      <!-- 账号（续）：游戏偏好并入账号页 -->
      <div v-if="tab === 'account'" class="cards">
        <section v-if="s.playerName.value" class="card">
          <h4 class="c-name">道号</h4>
          <p class="c-desc">修改当前角色的名字，保存后写入当前存档</p>
          <form class="inline" @submit.prevent="rename">
            <input v-model="newName" class="gm-field grow" :placeholder="s.playerName.value" aria-label="新道号" />
            <button type="submit" class="cc-btn small" :disabled="!newName.trim() || newName.trim() === s.playerName.value"><Save :size="14" /><span>确认</span></button>
          </form>
        </section>

        <section class="card">
          <div class="c-row">
            <div>
              <h4 class="c-name">行动选项</h4>
              <p class="c-desc">每回合由 AI 给出可选的行动建议</p>
            </div>
            <label class="gm-switch"><input v-model="ui.enableActionOptions" type="checkbox" aria-label="行动选项" /><span></span></label>
          </div>
          <textarea
            v-if="ui.enableActionOptions"
            v-model="ui.actionOptionsPrompt"
            class="gm-field area"
            rows="3"
            placeholder="自定义行动选项的风格（可选，留空用默认）。例如：多给修炼和探索类选项，少给战斗选项"
            aria-label="自定义行动选项提示词"
          ></textarea>
        </section>

        <section class="card">
          <div class="c-row">
            <div>
              <h4 class="c-name">境界分层地图</h4>
              <p class="c-desc">按角色境界分别记录世界地图，旧存档开启后自动迁移</p>
            </div>
            <label class="gm-switch"><input v-model="set.realmLayeredMap" type="checkbox" aria-label="境界分层地图" /><span></span></label>
          </div>
        </section>

        <section class="card">
          <h4 class="c-name">存档保护强度</h4>
          <p class="c-desc">控制 AI 指令的保护和拒绝力度；越低越自由，但更容易产生坏存档</p>
          <div class="gm-seg" role="radiogroup" aria-label="存档保护强度">
            <button type="button" role="radio" :aria-checked="ui.commandProtectionMode === 'strict'" :class="{ active: ui.commandProtectionMode === 'strict' }" @click="ui.commandProtectionMode = 'strict'">严格（推荐）</button>
            <button type="button" role="radio" :aria-checked="ui.commandProtectionMode === 'skeleton'" :class="{ active: ui.commandProtectionMode === 'skeleton' }" @click="ui.commandProtectionMode = 'skeleton'">仅骨干</button>
          </div>
        </section>

        <section class="card">
          <h4 class="c-name">正文篇幅</h4>
          <p class="c-desc">每回合正文写多长。填了会优先于预设自带的字数要求；两个框都留空就不额外限制，由预设决定</p>
          <div class="inline length-row">
            <label class="length-field">
              <span>下限</span>
              <input
                v-model.number="set.narrativeLength.min"
                class="gm-field"
                type="number"
                min="0"
                :max="NARRATIVE_LENGTH_LIMIT"
                placeholder="如 1200"
                aria-label="正文最少字数"
                @change="commitLength"
              />
              <span class="unit">字</span>
            </label>
            <label class="length-field">
              <span>上限</span>
              <input
                v-model.number="set.narrativeLength.max"
                class="gm-field"
                type="number"
                min="0"
                :max="NARRATIVE_LENGTH_LIMIT"
                placeholder="如 2000"
                aria-label="正文最多字数"
                @change="commitLength"
              />
              <span class="unit">字</span>
            </label>
          </div>
          <p class="c-desc length-note">留空为不限；两个都填且填反了会自动对调。上限最大 {{ NARRATIVE_LENGTH_LIMIT }}</p>
        </section>

        <section class="card">
          <div class="c-row">
            <div>
              <h4 class="c-name">物品审计</h4>
              <p class="c-desc">每回合拿正文跟数据变化对一遍：正文写了「收下」「换上」，而那个人的行囊与装备栏一点没动，就算缺口</p>
            </div>
            <label class="gm-switch"><input v-model="set.itemAudit" type="checkbox" aria-label="物品审计" /><span></span></label>
          </div>
          <div v-if="set.itemAudit" class="c-row sub">
            <span>
              自动补录
              <small>发现缺口直接补一件标记为「正文补录」的物品；关掉只写日志，不改存档</small>
            </span>
            <label class="gm-switch"><input v-model="set.itemAuditAutoRepair" type="checkbox" aria-label="自动补录" /><span></span></label>
          </div>
        </section>
      </div>

      <!-- 酒馆兼容 -->
      <div v-else-if="tab === 'tavern'" class="cards">
        <TavernCompatPanel />
      </div>

      <!-- 剧情数据库 -->
      <div v-else-if="tab === 'database'" class="cards">
        <DatabasePanel />
      </div>

      <!-- 提示词链路 -->
      <div v-else-if="tab === 'chains'" class="cards">
        <PromptChainPanel />
      </div>

      <!-- 一致性与锚点 -->
      <div v-else-if="tab === 'review'" class="cards">
        <ReviewPanel />
      </div>

      <!-- 酒馆兼容（续）：脚本库并入酒馆兼容页 -->
      <div v-if="tab === 'tavern'" class="cards">
        <ScriptLibraryPanel />
      </div>

      <!-- 高级 -->
      <div v-else-if="tab === 'advanced'" class="cards">
        <section class="card">
          <div class="c-row">
            <div>
              <h4 class="c-name">开局伪装界面</h4>
              <p class="c-desc">开启后启动时先显示伪装登录页，通过后才能进入；下次启动生效。默认关闭</p>
            </div>
            <label class="gm-switch"><input v-model="set.disguiseEnabled" type="checkbox" aria-label="开局伪装界面" /><span></span></label>
          </div>
        </section>

        <section class="card">
          <h4 class="c-name">提示词管理</h4>
          <p class="c-desc">查看和修改发给 AI 的各段提示词</p>
          <button type="button" class="cc-btn small" @click="router.push('/game/prompts')"><FileText :size="14" /><span>打开提示词管理</span></button>
        </section>

        <section class="card">
          <h4 class="c-name">正则替换规则 <SealBadge v-if="s.enabledRuleCount.value" tone="gold">{{ s.enabledRuleCount.value }} 条启用</SealBadge></h4>
          <p class="c-desc">对 AI 输出做替换：正则或纯文本，用于格式修正、屏蔽词替换等</p>
          <button type="button" class="cc-btn small" @click="rulesOpen = true"><Replace :size="14" /><span>编辑规则</span></button>
        </section>

        <section class="card">
          <div class="c-row">
            <div>
              <h4 class="c-name">调试模式</h4>
              <p class="c-desc">启用开发者调试信息和详细日志</p>
            </div>
            <label class="gm-switch"><input v-model="set.debugMode" type="checkbox" aria-label="调试模式" /><span></span></label>
          </div>
          <template v-if="set.debugMode">
            <div class="c-row sub">
              <span>控制台调试<small>在浏览器控制台显示详细调试信息</small></span>
              <label class="gm-switch"><input v-model="set.consoleDebug" type="checkbox" aria-label="控制台调试" /><span></span></label>
            </div>
            <div class="c-row sub">
              <span>性能监控<small>监控组件性能和加载时间</small></span>
              <label class="gm-switch"><input v-model="set.performanceMonitor" type="checkbox" aria-label="性能监控" /><span></span></label>
            </div>
          </template>
        </section>

        <section class="card">
          <h4 class="c-name">设置备份</h4>
          <p class="c-desc">把全部设置导出为文件，或从文件导入</p>
          <div class="inline">
            <button type="button" class="cc-btn small" @click="s.exportSettings"><Download :size="14" /><span>导出</span></button>
            <button type="button" class="cc-btn small" @click="s.importSettings"><Upload :size="14" /><span>导入</span></button>
          </div>
        </section>

        <section class="card">
          <h4 class="c-name">清理缓存</h4>
          <p class="c-desc">清除临时数据和缓存，不影响存档</p>
          <button type="button" class="cc-btn small danger" @click="s.clearCache"><Trash2 :size="14" /><span>清理缓存</span></button>
        </section>
      </div>
    </div>

    <TextReplaceRulesModal :open="rulesOpen" :rules="set.replaceRules" @close="rulesOpen = false" @save="s.saveRules" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Check, Download, FileText,  Moon, Mountain, Replace, RotateCcw, Save, ScrollText, Sun, Trash2, Upload, LogIn, LogOut, UserPlus } from 'lucide-vue-next';
import { useGameSettings } from '@/app/composables/useGameSettings';
import { usePageActions } from '@/app/composables/usePageActions';
import { useCloudAccount } from '@/app/composables/useCloudAccount';
import { useCreativeShare } from '@/app/composables/useCreativeShare';
import { toast } from '@/shared/utils/toast';
import { confirmDialog } from '@/app/composables/useDialog';
import { useTheme, type ThemePreference } from '@/app/composables/useTheme';
import { useUIStore } from '@/app/stores/uiStore';
import TavernCompatPanel from '@/ui/components/dashboard/TavernCompatPanel.vue';
import DatabasePanel from '@/ui/components/dashboard/DatabasePanel.vue';
import PromptChainPanel from '@/ui/components/dashboard/PromptChainPanel.vue';
import ReviewPanel from '@/ui/components/dashboard/ReviewPanel.vue';
import ScriptLibraryPanel from '@/ui/components/dashboard/ScriptLibraryPanel.vue';
import { FONT_OPTIONS, NARRATIVE_SIZE_MIN, NARRATIVE_SIZE_MAX, beginUIScaleGesture, endUIScaleGesture, type NarrativeLeading,  type NarrativeWidth } from '@/engine/prompt/readingPrefs';
import RangeSlider from '@/ui/components/common/RangeSlider.vue';
import { wrapDialogue, type DialogueQuoteStyle } from '@/engine/parse/dialogueQuotes';
import type { DialogueDisplay } from '@/engine/prompt/dialogueDisplayPref';
import { NARRATIVE_LENGTH_LIMIT, normalizeNarrativeLength, setNarrativeLength } from '@/engine/prompt/narrativeLength';
import PageTabs from '@/ui/components/game/PageTabs.vue';
import SealBadge from '@/ui/components/game/SealBadge.vue';
import TextReplaceRulesModal from '@/ui/components/common/TextReplaceRulesModal.vue';

defineOptions({ name: 'SettingsPage' });

const THEMES: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: '简洁模式', icon: Sun },
  { value: 'xianxia', label: '日常模式', icon: Mountain },
  { value: 'dark', label: '黑夜模式', icon: Moon },
  { value: 'archive', label: '档案模式', icon: ScrollText },
];
const LEADINGS: { value: NarrativeLeading; label: string }[] = [
  { value: 'tight', label: '紧凑' },
  { value: 'normal', label: '适中' },
  { value: 'loose', label: '宽松' },
];
// [B1] 正文栏宽：一行放多少字
const WIDTHS: { value: NarrativeWidth; label: string }[] = [
  { value: 'narrow', label: '窄' },
  { value: 'normal', label: '标准' },
  { value: 'wide', label: '宽' },
  { value: 'full', label: '通栏' },
];
// 对话引号：只给两种，选了哪种全篇就用哪种
const QUOTES: { value: DialogueQuoteStyle; label: string }[] = [
  { value: 'corner', label: '「」' },
  { value: 'double', label: '“”' },
];
// 对话显示：跟随主题（简洁模式纯色、其余画框）/ 只用颜色 / 渲染框
const DISPLAYS: { value: DialogueDisplay; label: string }[] = [
  { value: 'auto', label: '跟随主题' },
  { value: 'color', label: '只用颜色' },
  { value: 'box', label: '渲染框' },
];

const router = useRouter();
const route = useRoute();
const ui = useUIStore();
const s = useGameSettings();
const set = s.settings;

const TAB_KEYS = ['display', 'account', 'advanced', 'tavern', 'database', 'chains', 'review'] as const;
type TabKey = (typeof TAB_KEYS)[number];
/** 老链接里的页签并入了新页签，跳过来时落到合并后的位置，不要白屏 */
const LEGACY_TAB: Record<string, TabKey> = {
  reading: 'display',
  game: 'account',
  scripts: 'tavern',
};
/** 支持外部跳转带 ?tab=account（存档页云同步、创意共享登录引导） */
const initialTab = (): TabKey => {
  const q = route.query.tab;
  if (typeof q !== 'string') return 'display';
  if ((TAB_KEYS as readonly string[]).includes(q)) return q as TabKey;
  return LEGACY_TAB[q] || 'display';
};

const tab = ref<TabKey>(initialTab());
const tabs = computed(() => [
  { key: 'display', label: '显示' },
  { key: 'account', label: '账号' },
  { key: 'advanced', label: '高级', count: s.enabledRuleCount.value || null },
  { key: 'tavern', label: '酒馆兼容' },
  { key: 'database', label: '剧情数据库' },
  { key: 'chains', label: '提示词链路' },
  { key: 'review', label: '一致性与锚点' },
]);

// ---------------- 账号面板 ----------------
const acct = useCloudAccount();
const share = useCreativeShare();
const acctInput = ref('');
const pwdInput = ref('');
const acctBusy = ref(false);
const acctError = ref('');

async function onLogin() {
  if (acctBusy.value) return;
  acctBusy.value = true;
  acctError.value = '';
  try {
    const r = await acct.login(acctInput.value, pwdInput.value);
    if (!r.ok) {
      acctError.value = r.error || '登录失败';
      return;
    }
    pwdInput.value = '';
    toast.success(`已登录：${r.account}`);
  } finally {
    acctBusy.value = false;
  }
}

async function onRegister() {
  if (acctBusy.value) return;
  acctBusy.value = true;
  acctError.value = '';
  try {
    const r = await acct.register(acctInput.value, pwdInput.value);
    if (!r.ok) {
      acctError.value = r.error || '注册失败';
      return;
    }
    pwdInput.value = '';
    toast.success(`账号已创建并登录：${r.account}`);
  } finally {
    acctBusy.value = false;
  }
}

async function onLogout() {
  const ok = await confirmDialog({
    title: '退出登录',
    message: '退出后云端同步与创意共享会上传停止，本机存档不受影响。确定退出？',
    confirmText: '退出',
    danger: true,
  });
  if (!ok) return;
  await acct.logout();
  toast.info('已退出登录');
}

async function onLogoutAll() {
  const ok = await confirmDialog({
    title: '退出所有设备',
    message: '这个账号在所有设备上的登录都会失效，每台设备（包括当前这台）都要用密码重新登录。继续？',
    confirmText: '全部退出',
    danger: true,
  });
  if (!ok) return;
  await acct.logoutAll();
  toast.success('已退出所有设备');
}

function onToggleCloudSync(e: Event) {
  const on = (e.target as HTMLInputElement).checked;
  acct.setCloudSync(on);
  toast.success(on ? '已开启云端同步，可到「存档」页上传' : '已关闭云端同步');
}

function onToggleShare(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.checked) {
    share.agree();
    toast.success('已加入创意共享');
  } else {
    share.leave();
    input.checked = false;
    toast.info('已退出创意共享，不再上传新内容');
  }
}

const newName = ref('');
const rename = async () => {
  if (await s.renamePlayer(newName.value)) newName.value = '';
};

/** 预览里那句对白跟着设置走，切换就能看出差别 */
const quoteSample = computed(() => wrapDialogue('师弟，黑砂岭的人至多半个时辰便会搜上岭来。', set.dialogueQuote));

/** 预览用：当前该不该画框（和正文渲染同一套判定，不然预览就成了照骗） */
const { resolvedTheme } = useTheme();
const boxOn = computed(() => {
  // 先判显式选择，auto 才回退主题（与 FormattedText.dialogueFrames 保持一致）
  const mode = set.dialogueDisplay;
  if (mode === 'box') return true;
  if (mode === 'color') return false;
  return resolvedTheme.value !== 'light';
});

const rulesOpen = ref(false);

/** 字数两个框失去焦点时收口：夹住 0–6000，写反了自动对调，并立刻推给提示词层 */
const commitLength = () => {
  set.narrativeLength = normalizeNarrativeLength(set.narrativeLength);
  setNarrativeLength(set.narrativeLength);
};

usePageActions([
  { key: 'import', title: '导入', icon: Upload, onClick: s.importSettings },
  { key: 'export', title: '导出', icon: Download, onClick: s.exportSettings },
  { key: 'reset', title: '恢复默认', icon: RotateCcw, onClick: s.reset },
]);
</script>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--cc-text);
}

.auto-note {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  margin-left: auto;
  font-size: 12px;
  color: var(--cc-text-3);
}

.s-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 1rem 0 2rem;
}

/* ---------- 卡片网格 ---------- */
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  align-content: start;
  gap: 1rem;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
  padding: 1rem 1.15rem 1.1rem;
  border: 1px solid var(--gm-line);
  border-radius: 8px;
  background: var(--gm-block);
}

.card.wide {
  grid-column: 1 / -1;
}

.card > .gm-seg,
.card > .range,
.card > .inline,
.card > .cc-btn,
.card > .theme-picks,
.card > .fonts,
.card > .area {
  margin-top: 0.55rem;
}

.card > .cc-btn {
  align-self: flex-start;
}

.card > .gm-seg {
  align-self: flex-start;
}

.c-name {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  letter-spacing: 0.08em;
}

.c-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--cc-text-2);
}

.c-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.c-row > div {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.c-row.sub {
  margin-top: 0.6rem;
  padding: 0.6rem 0 0 0.9rem;
  border-top: 1px dashed var(--gm-line);
  font-size: 14px;
}

.c-row.sub span {
  display: flex;
  flex-direction: column;
}

.c-row.sub small {
  font-size: 12px;
  color: var(--cc-text-3);
}

.inline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

/* 正文篇幅：两个数字框并排 */
.length-row {
  gap: 1rem;
}

.length-field {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 13px;
  color: var(--cc-text-2);
}

.length-field .gm-field {
  width: 92px;
  font-variant-numeric: tabular-nums;
}

.length-field .unit {
  color: var(--cc-text-3);
}

/* ---------- 账号面板 ---------- */
.acct-form {
  margin-top: 0.55rem;
}

.acct-form .gm-field {
  min-width: 140px;
}

.acct-error {
  margin: 0.5rem 0 0;
  font-size: 12.5px;
  color: color-mix(in srgb, var(--cc-danger) 85%, var(--cc-text));
}

.acct-name {
  color: var(--cc-gold);
  letter-spacing: 0.08em;
}

.acct-btns {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  flex: none;
}

.length-note {
  margin-top: 0.45rem;
  font-size: 12px;
  color: var(--cc-text-3);
}

.grow {
  flex: 1;
  min-width: 140px;
}

.area {
  width: 100%;
  resize: vertical;
  font-size: 13px;
  line-height: 1.6;
}

/* ---------- 滑块 ---------- */
.range {
  display: flex;
  align-items: center;
  gap: 0.9rem;
}

.range output {
  flex: none;
  width: 4.2em;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--cc-gold);
}

/* ---------- 主题色卡 ---------- */
.theme-picks {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.6rem;
}

.theme-pick {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.5rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: transparent;
  color: var(--cc-text-2);
  font-family: inherit;
  cursor: pointer;
}

.theme-pick.active {
  border-color: rgba(var(--cc-gold-rgb), 0.75);
  background: rgba(var(--cc-gold-rgb), 0.1);
  color: var(--cc-text);
}

.swatch {
  display: grid;
  grid-template-columns: 1fr 2fr;
  grid-template-rows: 1fr 1fr;
  gap: 3px;
  height: 46px;
  padding: 4px;
  border-radius: 5px;
  background: #111111;
}

.swatch i {
  border-radius: 3px;
  background: #1f1f1f;
}

.swatch i:first-child {
  grid-row: 1 / 3;
  background: #171717;
}

.swatch i:last-child {
  background: #4d4d4d;
  opacity: 0.9;
}

.theme-pick.light .swatch {
  background: #f0f0f0;
}

.theme-pick.light .swatch i {
  background: #ffffff;
}

.theme-pick.light .swatch i:first-child {
  background: #f4f4f4;
}

.theme-pick.light .swatch i:last-child {
  background: #171717;
}

.theme-pick.auto .swatch {
  background: linear-gradient(135deg, #0d1220 50%, #eef0ea 50%);
}

.theme-pick.auto .swatch i {
  background: rgba(128, 128, 128, 0.35);
}

.theme-pick.auto .swatch i:last-child {
  background: #6b6b6b;
}

/* 青瓷：浅青纸面 + 深青绿 + 金，与宣传图同一套色相、更亮的底 */
.theme-pick.xianxia .swatch {
  background: #eef5f3;
}

.theme-pick.xianxia .swatch i {
  background: #d3e5e1;
}

.theme-pick.xianxia .swatch i:first-child {
  background: linear-gradient(180deg, #c6dbd7 0%, #2f7d75 100%);
}

.theme-pick.xianxia .swatch i:last-child {
  background: #8a6a33;
  opacity: 0.95;
}

.tp-name {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  font-size: 13px;
}

/* ---------- 阅读：左设置、右预览 ---------- */
.reading {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(320px, 0.8fr);
  align-items: start;
  gap: 1.25rem;
}

.reading .cards {
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
}

.fonts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 0.6rem;
}

.font-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.2rem;
  padding: 0.8rem 0.9rem 0.7rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--cc-inset);
  color: var(--cc-text);
  text-align: left;
  cursor: pointer;
}

.font-card:hover {
  border-color: rgba(var(--cc-gold-rgb), 0.45);
}

.font-card.active {
  border-color: rgba(var(--cc-gold-rgb), 0.75);
  background: linear-gradient(160deg, rgba(var(--cc-gold-rgb), 0.14), rgba(var(--cc-gold-rgb), 0.03));
}

.font-sample {
  margin-bottom: 0.25rem;
  font-size: 22px;
  line-height: 1.2;
  letter-spacing: 0.08em;
}

.font-name {
  font-size: 13px;
  letter-spacing: 0.1em;
}

.font-desc {
  font-size: 12px;
  color: var(--cc-text-3);
}

.font-check {
  position: absolute;
  top: 8px;
  right: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  background: var(--cc-seal);
  color: var(--cc-seal-text);
}

.preview {
  position: sticky;
  top: 0;
  margin: 0;
  padding: 1rem 1.5rem 0.6rem;
  border: 1px dashed rgba(var(--cc-gold-rgb), 0.35);
  border-radius: 8px;
  background: var(--gm-block);
}

.preview figcaption {
  margin-bottom: 0.8rem;
}

.preview p {
  margin: 0 0 0.7rem;
  font-size: var(--narrative-size, 17px);
  line-height: var(--narrative-leading, 2);
  letter-spacing: 0.04em;
  /* 与正文一致：顶格，不缩首字 */
  text-indent: 0;
  color: var(--cc-text);
}

.preview .p-env {
  color: var(--gm-text-env);
}

.preview .p-dia {
  color: var(--gm-text-dialogue);
  font-weight: 500;
}

/* 渲染框模式：每一句话一个独立的框，夹在叙述里的也会被拆出来单独成框 */
.preview .p-dia-box {
  margin: 0.5em 0;
  padding: 0.42rem 0.9rem 0.36rem;
  border: 1px solid color-mix(in srgb, var(--gm-text-dialogue) 18%, transparent);
  border-left: 3px solid color-mix(in srgb, var(--gm-text-dialogue) 68%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--gm-text-dialogue) 13%, transparent);
}

.preview .p-dia-speaker {
  display: block;
  width: fit-content;
  margin-top: 0.28rem;
  padding: 0.05rem 0.5rem;
  border: 1px solid var(--cc-border);
  border-radius: 4px;
  color: var(--cc-text-3);
  font-size: 0.75rem;
  font-weight: 400;
  letter-spacing: 0.08em;
}

.preview .p-psy {
  color: var(--gm-text-psy);
  font-style: italic;
}

@media (max-width: 1200px) {
  .reading {
    grid-template-columns: minmax(0, 1fr);
  }

  .preview {
    position: static;
    order: -1;
  }
}

@media (max-width: 768px) {
  .auto-note {
    display: none;
  }

  .cards,
  .reading .cards {
    grid-template-columns: minmax(0, 1fr);
  }

  .theme-picks {
    gap: 0.4rem;
  }
}
</style>
