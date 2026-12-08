<template>
  <EmptyState v-if="!allNpcs.length && !playerRow" glyph="缘" title="尚未结识他人" desc="在游戏中与更多人物互动，结下的缘分会记在这里" />

  <div v-else class="npcs-page">
    <div class="gm-toolbar npc-tools">
      <label class="gm-search">
        <Search :size="15" />
        <input v-model="query" class="cc-input" type="search" placeholder="搜索名字" aria-label="搜索名字" />
      </label>
      <div class="gm-seg" role="radiogroup" aria-label="筛选">
        <button
          v-for="f in filters"
          :key="f.key"
          type="button"
          role="radio"
          :aria-checked="filter === f.key"
          :class="{ active: filter === f.key }"
          @click="filter = f.key"
        >
          {{ f.label }}<em>{{ f.count }}</em>
        </button>
      </div>
      <select v-if="relationOptions.length > 1" v-model="relationFilter" class="gm-field" aria-label="按关系筛选">
        <option value="">全部关系</option>
        <option v-for="r in relationOptions" :key="r" :value="r">{{ r }}</option>
      </select>
      <span class="spacer"></span>
      <select v-model="sortKey" class="gm-field" aria-label="排序">
        <option value="favor">按好感</option>
        <option value="realm">按境界</option>
        <option value="name">按名字</option>
      </select>
    </div>

    <div class="npc-layout">
      <ListDetail :open="detailOpen && (playerDetailOpen || !!selected)" :detail-width="560" detail-label="人物详情" @close="detailOpen = false">
        <template #list>
          <div class="npc-groups">
            <!-- 主角：点开是「自己的档案」，别人能看的概况自己也能看 -->
            <section v-if="playerRow" class="npc-group">
              <header class="npc-group-head" @click="toggleGroup('player')">
                <b>主角</b><em>1</em>
                <ChevronDown :size="15" class="fold" :class="{ folded: collapsed.has('player') }" />
              </header>
              <ul v-show="!collapsed.has('player')" class="gm-list npc-list">
                <li>
                  <div class="gm-row npc-row player-row" :class="{ active: playerDetailOpen }">
                    <button type="button" class="npc-row-main" @click="openPlayerDetail">
                      <span class="gm-disc">
                        <img v-if="portraitOf(PLAYER_KEY)" class="disc-img" :src="portraitOf(PLAYER_KEY)" :alt="`${playerRow.name} 的肖像`" />
                        <template v-else>{{ playerRow.name.charAt(0) }}</template>
                      </span>
                      <span class="gm-row-main">
                        <span class="gm-row-title">{{ playerRow.name }} <SealBadge tone="seal">玩家</SealBadge></span>
                        <span class="gm-row-sub">{{ playerRow.realm }} · {{ playerRole }}</span>
                        <span v-if="playerLookBrief" class="gm-row-sub player-look-brief">{{ playerLookBrief }}</span>
                      </span>
                    </button>
                    <button type="button" class="portrait-btn" title="生成 / 更换肖像" aria-label="生成 / 更换肖像" @click="openPlayerPortrait">
                      <ImagePlus :size="16" />
                    </button>
                  </div>
                </li>
              </ul>
            </section>

            <EmptyState
              v-if="!list.length"
              glyph="寻"
              :title="allNpcs.length ? '没有符合条件的人物' : '尚未结识他人'"
              :desc="allNpcs.length ? '' : '在游戏中与更多人物互动，结下的缘分会记在这里'"
              compact
            >
              <button v-if="allNpcs.length" type="button" class="cc-btn small" @click="clearFilters">清除筛选</button>
            </EmptyState>

            <!-- 在场 / 离场 / 已故 -->
            <template v-else>
              <section v-for="g in grouped" :key="g.key" class="npc-group">
              <header class="npc-group-head" @click="toggleGroup(g.key)">
                <b>{{ g.label }}</b><em>{{ g.items.length }}</em>
                <ChevronDown :size="15" class="fold" :class="{ folded: collapsed.has(g.key) }" />
              </header>
              <ul v-show="!collapsed.has(g.key)" class="gm-list npc-list">
                <li v-for="npc in g.items" :key="npc.名字">
                  <div class="gm-row npc-row" :class="{ active: selected?.名字 === npc.名字 }">
                    <button type="button" class="npc-row-main" @click="select(npc.名字)">
                      <span class="gm-disc">
                        <img v-if="portraitOf(npc.名字)" class="disc-img" :src="portraitOf(npc.名字)" :alt="`${npcDisplayName(npc, npc.名字)} 的肖像`" />
                        <template v-else>{{ npcInitial(npc, npc.名字) }}</template>
                      </span>
                      <span class="gm-row-main">
                        <span class="gm-row-title" :class="{ unknown: npcDisplayName(npc, npc.名字) === '未知' }">
                          {{ npcDisplayName(npc, npc.名字) }}
                          <Star v-if="npc.实时关注" :size="12" class="follow-mini" fill="currentColor" />
                        </span>
                        <span class="gm-row-sub">{{ npcRowSub(npc) }}</span>
                      </span>
                      <span class="favor-mini" :title="`好感 ${npc.好感度 ?? 0}（${favorInfo(npc.好感度).label}）`">
                        <b>{{ npc.好感度 ?? 0 }}</b>
                        <span class="favor-track"><span :style="{ width: favorInfo(npc.好感度).percent + '%' }"></span></span>
                      </span>
                    </button>
                    <button
                      type="button"
                      class="portrait-btn"
                      :title="portraitOf(npc.名字) ? '查看 / 更换肖像' : '生成肖像'"
                      :aria-label="portraitOf(npc.名字) ? '查看 / 更换肖像' : '生成肖像'"
                      @click="openPortrait(npc.名字)"
                    >
                      <ImagePlus :size="16" />
                    </button>
                    <button
                      type="button"
                      class="star"
                      :class="{ on: npc.实时关注 }"
                      :title="npc.实时关注 ? '取消实时关注' : '实时关注'"
                      :aria-label="npc.实时关注 ? '取消实时关注' : '实时关注'"
                      :aria-pressed="!!npc.实时关注"
                      :disabled="busy === npc.名字"
                      @click="toggleFollow(npc)"
                    >
                      <Star :size="16" :fill="npc.实时关注 ? 'currentColor' : 'none'" />
                    </button>
                  </div>
                </li>
              </ul>
            </section>
            </template>
          </div>
        </template>

      <template #detail>
        <div v-if="playerDetailOpen" class="npc-detail player-detail">
          <header class="nd-head">
            <span class="gm-disc lg">
              <img v-if="portraitOf(PLAYER_KEY)" class="disc-img" :src="portraitOf(PLAYER_KEY)" :alt="`${playerRow?.name || '主角'} 的肖像`" />
              <template v-else>{{ (playerRow?.name || '我').charAt(0) }}</template>
            </span>
            <div class="nd-id">
              <h2 class="gm-detail-name npc-detail-name">
                {{ playerRow?.name || '主角' }} <SealBadge tone="seal">玩家</SealBadge>
              </h2>
              <p class="nd-sub">{{ playerRow?.realm }} · {{ playerRole }}</p>
            </div>
          </header>

          <div class="nd-body">
            <dl class="gm-kv nd-kv">
              <dt>性别</dt><dd>{{ playerProfile.gender }}</dd>
              <dt>种族</dt><dd>{{ playerProfile.race }}</dd>
              <dt>年龄</dt><dd>{{ playerProfile.age }}</dd>
              <dt>生辰</dt><dd>{{ playerProfile.birthday }}</dd>
              <dt>出身</dt><dd>{{ playerRole }}</dd>
              <dt>灵根</dt><dd>{{ playerProfile.root }}</dd>
              <dt>所在</dt><dd>{{ playerProfile.place }}</dd>
            </dl>

            <section class="gm-section nd-look">
              <header class="nd-look-head">
                <h4 class="gm-label">外貌</h4>
                <button type="button" class="cc-btn small nd-look-edit" @click="editPlayerAppearance">
                  <Pencil :size="14" />
                  <span>修改</span>
                </button>
              </header>
              <p v-if="playerLook" class="gm-prose nd-look-text">{{ playerLook }}</p>
              <p v-else class="gm-muted nd-look-empty">
                还没有写下外貌描写。写几句存进档案，之后正文与肖像都会照着这段来。
              </p>
            </section>
          </div>

          <footer class="gm-detail-foot nd-foot">
            <button type="button" class="cc-btn small" title="修改外貌描写" @click="editPlayerAppearance">
              <Pencil :size="14" /><span>修改外貌</span>
            </button>
            <button type="button" class="cc-btn small" title="生成 / 更换肖像" @click="openPlayerPortrait">
              <ImagePlus :size="14" /><span>肖像</span>
            </button>
          </footer>
        </div>

        <div v-else-if="selected" class="npc-detail">
          <header class="nd-head">
            <span class="gm-disc lg">
              <img v-if="portraitOf(selected.名字)" class="disc-img" :src="portraitOf(selected.名字)" :alt="`${npcDisplayName(selected, selected.名字)} 的肖像`" />
              <template v-else>{{ npcInitial(selected, selected.名字) }}</template>
            </span>
            <!-- [本地增强] 在场状态徽章 -->
            <div class="nd-id">
              <h2 class="gm-detail-name npc-detail-name" :class="{ unknown: npcDisplayName(selected, selected.名字) === '未知' }">
                {{ npcDisplayName(selected, selected.名字) }}
              </h2>
              <p class="nd-sub">
                <template v-if="npcKnownLabel(selected) && npcDisplayName(selected, selected.名字) === '未知'">
                  {{ npcKnownLabel(selected) }} ·
                </template>
                {{ formatRealmWithStage(selected.境界) }} · {{ selected.与玩家关系 || '相识' }}
              </p>
            </div>
          </header>

          <div class="nd-favor">
            <div class="gm-meter">
              <div class="gm-meter-row">
                <span>好感 · {{ favorInfo(selected.好感度).label }}</span>
                <b>{{ selected.好感度 ?? 0 }}<i> / 100</i></b>
              </div>
              <div class="gm-meter-track"><span :style="{ width: favorInfo(selected.好感度).percent + '%' }"></span></div>
            </div>
            <label class="nd-follow" title="关注的人物会在每回合由 AI 主动更新状态">
              <span class="gm-switch">
                <input type="checkbox" :checked="!!selected.实时关注" :disabled="busy === selected.名字" @change="toggleFollow(selected)" />
                <span></span>
              </span>
              <span>实时关注</span>
            </label>
          </div>

          <PageTabs v-model="tab" :tabs="detailTabs" label="人物详情分类" />

          <div class="nd-body">
            <!-- 概况 -->
            <template v-if="tab === 'overview'">
              <dl class="gm-kv nd-kv">
                <dt>性别</dt><dd>{{ npcField(selected, selected.性别) }}</dd>
                <dt>种族</dt><dd>{{ npcField(selected, selected.种族, '人族') }}</dd>
                <dt>年龄</dt><dd>{{ npcAge(selected) }}</dd>
                <dt>生辰</dt><dd>{{ npcBirthday(selected) }}</dd>
                <dt>身份</dt><dd>{{ npcKnownIdentity(selected) || '未知' }}</dd>
                <dt>出身</dt><dd>{{ npcField(selected, nameOf(selected.出生)) }}</dd>
                <dt>势力</dt><dd>{{ npcField(selected, selected.势力归属, '无') }}</dd>
                <dt>所在</dt><dd>{{ selected.当前位置?.描述 || '行踪未定' }}</dd>
              </dl>
              <section v-if="selected.当前外貌状态 || selected.当前内心想法" class="gm-section nd-now">
                <h4 class="gm-label">此刻</h4>
                <p v-if="selected.当前外貌状态" class="gm-prose"><b>神态</b>{{ selected.当前外貌状态 }}</p>
              </section>
              <!-- 心理活动：此刻的想法，独立成栏且常驻，看不透时给出说明而不是整栏消失 -->
              <section class="gm-section nd-thought">
                <h4 class="gm-label">心理活动</h4>
                <p v-if="thoughtText" class="gm-prose thought">{{ thoughtText }}</p>
                <p v-else class="gm-muted">暂时看不透此人在想什么。</p>
              </section>
              <section v-if="traits(selected).length" class="gm-section">
                <h4 class="gm-label">性格</h4>
                <div class="chips"><span v-for="tr in traits(selected)" :key="tr" class="gm-chip">{{ tr }}</span></div>
              </section>
              <section v-if="bottomLines(selected).length" class="gm-section">
                <h4 class="gm-label">人格底线</h4>
                <div class="chips"><span v-for="b in bottomLines(selected)" :key="b" class="gm-chip bad">{{ b }}</span></div>
              </section>
            </template>

            <!-- 关系：一个角色可有多条关系，每条一张卡（对象 / 关系 / 好感 / 知姓名 / 本角色称对方 / 备注） -->
            <template v-else-if="tab === 'relation'">
              <section class="gm-section nd-relation" @input="relDirty = true">
                <header class="rel-bar">
                  <h4 class="gm-label">关系 <em class="rel-count">{{ relDraft.length }}</em></h4>
                  <label class="rel-search">
                    <Search :size="14" />
                    <input v-model="relQuery" class="cc-input" type="search" placeholder="搜对象或关系" aria-label="搜关系" />
                  </label>
                  <span class="spacer"></span>
                  <button type="button" class="cc-btn small" @click="addRelation">＋ 添加关系</button>
                  <button type="button" class="cc-btn small primary" :disabled="savingRelation" @click="saveRelation">
                    {{ savingRelation ? '保存中…' : '保存' }}
                  </button>
                </header>

                <p class="rel-note">
                  「对象 = {{ playerName }}」那条会同时更新名录里的关系与好感，两层称呼也会写进 AI：正文按场合挑着叫，人前一套、私下另一套；关系变近了，AI 会自己把私下那层往前挪。其余条目只记在这份档案里，AI 暂不读取。
                </p>

                <div v-for="{ r, i } in relFiltered" :key="i" class="rel-card">
                  <div class="rel-row">
                    <label class="rel-field rel-obj">
                      <span class="rel-label">对象</span>
                      <input v-model="r.对象" class="cc-input" :placeholder="`如 ${playerName}`" :list="`rel-names-${i}`" />
                      <datalist :id="`rel-names-${i}`">
                        <option :value="playerName"></option>
                        <option v-for="p in allNpcs" :key="p.名字" :value="p.名字"></option>
                      </datalist>
                    </label>
                    <label class="rel-field rel-rel">
                      <span class="rel-label">关系</span>
                      <input v-model="r.关系" class="cc-input" :list="`rel-presets-${i}`" placeholder="师徒 / 同门 / 道侣 / 仇敌" />
                      <datalist :id="`rel-presets-${i}`">
                        <option v-for="p in RELATION_PRESETS" :key="p" :value="p"></option>
                      </datalist>
                    </label>
                    <label class="rel-field rel-favor">
                      <span class="rel-label">好感</span>
                      <input v-model.number="r.好感" class="cc-input" type="number" min="-100" max="100" step="1" />
                    </label>
                    <div class="rel-field rel-know">
                      <span class="rel-label">知姓名</span>
                      <button
                        type="button"
                        class="rel-switch"
                        role="switch"
                        :aria-checked="r.知姓名"
                        :class="{ on: r.知姓名 }"
                        :title="r.知姓名 ? '已知姓名，名录显示真名' : '未知姓名，名录只显示指代'"
                        @click="r.知姓名 = !r.知姓名; relDirty = true"
                      >
                        <i></i>
                      </button>
                    </div>
                    <button type="button" class="rel-del" title="删除这条关系" aria-label="删除这条关系" @click="removeRelation(i)">
                      <Trash2 :size="15" />
                    </button>
                  </div>

                  <div class="rel-row rel-call">
                    <label class="rel-field rel-wide">
                      <span class="rel-label">外人面前 / 正式场合</span>
                      <input v-model="r.正式称呼" class="cc-input" placeholder="陆先生 / 陆道友 / 陆师兄" />
                    </label>
                    <label class="rel-field rel-wide">
                      <span class="rel-label">私下怎么叫</span>
                      <input v-model="r.私下称呼" class="cc-input" placeholder="清羽 / 阿羽 / 主人" />
                    </label>
                  </div>

                  <label class="rel-field rel-wide">
                    <span class="rel-label">备注</span>
                    <textarea v-model="r.备注" class="cc-input rel-textarea" rows="2" placeholder="关系变化、约定、冲突或隐藏背景"></textarea>
                  </label>
                </div>

                <p v-if="!relFiltered.length" class="gm-muted rel-empty">
                  {{ relDraft.length ? '没有符合的关系' : '还没有记录关系，点「添加关系」写一条' }}
                </p>

                <div class="rel-actions">
                  <button type="button" class="cc-btn small" @click="resetRelationDraft">还原</button>
                  <button type="button" class="cc-btn small primary" :disabled="savingRelation" @click="saveRelation">
                    {{ savingRelation ? '保存中…' : '保存' }}
                  </button>
                </div>
              </section>
            </template>

            <!-- 风华：仅酒馆；肖像面板并入本页底部 -->
            <template v-else-if="tab === 'splendor'">
              <SplendorProfile :view="npcSplendor" />
              <section class="gm-section nd-portrait">
                <h4 class="gm-label">肖像</h4>
                <PortraitPanel
                  :key="selected.名字"
                  :target="npcTarget(selected.名字)"
                  :display-name="selected.名字"
                  @change="onPortraitChange"
                />
              </section>
            </template>

            <!-- 属性：血 / 法 / 神 / 寿 > 先天八司表 > 其余 -->
            <template v-else-if="tab === 'attrs'">
              <section class="gm-section nd-vitals">
                <StatBlock :vitals="npcVitals(selected)" :stats="npcStats(selected)" />
              </section>
              <section class="gm-section">
                <h4 class="gm-label">先天八司</h4>
                <table v-if="eightSiRows.length" class="nd-eight-table">
                  <thead>
                    <tr><th>属性</th><th>数值</th><th>作用</th></tr>
                  </thead>
                  <tbody>
                    <template v-for="row in eightSiRows" :key="row.key">
                      <tr>
                        <th scope="row">{{ row.key }}</th>
                        <td class="num">{{ row.value }}</td>
                        <td class="effect">{{ row.effect }}</td>
                      </tr>
                    </template>
                  </tbody>
                </table>
                <p v-else class="gm-muted">先天八司尚未入册。</p>
              </section>
              <dl class="gm-kv nd-kv">
                <dt>境界</dt><dd>{{ formatRealmWithStage(selected.境界) }}</dd>
                <dt>灵根</dt>
                <dd>
                  <template v-if="isSpiritRootUnknown(selected)">
                    <span class="root-unknown" title="尚未探明：他的灵根是什么还没个说法，只有你明确问出来才会定下">未知</span>
                  </template>
                  <template v-else>
                    {{ formatSpiritRoot(selected.灵根).name }}<template v-if="formatSpiritRoot(selected.灵根).grade"> · {{ formatSpiritRoot(selected.灵根).grade }}</template>
                  </template>
                </dd>
              </dl>
              <section v-if="talentsOf(selected).length" class="gm-section">
                <h4 class="gm-label">天赋</h4>
                <div class="chips">
                  <span v-for="tl in talentsOf(selected)" :key="tl.name" class="gm-chip gold talent-chip" :title="tl.title">
                    {{ tl.name }}<em v-if="tl.bonus" class="talent-bonus">{{ tl.bonus }}</em>
                  </span>
                </div>
              </section>
            </template>

            <!-- 装备：17 个具名槽，只读；好感够了就能去背包页替他换 -->
            <template v-else-if="tab === 'equip'">
              <div class="nd-equip-head">
                <span class="gm-muted">已装备 <b>{{ npcEquippedCount }}</b> / {{ EQUIP_SLOTS.length }}</span>
                <button v-if="canDressNpc" type="button" class="cc-btn small" @click="goDress(selected.名字)">
                  <span>去背包页整装</span>
                </button>
                <span v-else class="gm-muted">好感满 {{ NPC_EQUIP_FAVOR }} 后可替他整装</span>
              </div>

              <EquipSlots
                class="nd-equip-slots"
                :slots="npcEquipSlotViews"
                :active="npcActiveSlot"
                @select="npcActiveSlot = $event"
              />

              <section v-if="npcEquipItem" class="gm-section">
                <h4 class="gm-label">{{ npcActiveSlot }}</h4>
                <p class="gm-prose">
                  <QualityText :quality="npcEquipItem.品质">{{ npcEquipItem.名称 }}</QualityText>
                  <template v-if="npcEquipLines.length"> · {{ npcEquipLines.join('；') }}</template>
                </p>
                <p v-if="isDefaultOutfit(npcEquipItem)" class="gm-muted">默认行头：正文没提衣着时自动补的，不算装备，也不加任何属性。</p>
              </section>
              <p v-else class="gm-muted">这一格还空着。</p>

              <section v-if="npcEquipSummary.length" class="gm-section">
                <h4 class="gm-label">装备加成</h4>
                <ul class="gm-list">
                  <li v-for="line in npcEquipSummary" :key="line" class="gm-row">
                    <span class="gm-row-sub">{{ line }}</span>
                  </li>
                </ul>
              </section>
            </template>

            <!-- 记忆：背景简介 + 生平经历（时间倒序） -->
            <template v-else-if="tab === 'memory'">
              <section class="gm-section mem-intro">
                <h4 class="gm-label">背景简介</h4>
                <p class="gm-prose">{{ memoryIntro(selected) }}</p>
              </section>

              <header class="gm-sec-head mem-head">
                <span class="gm-sec-seal">历</span>
                <h3>生平经历</h3>
                <span class="aside">{{ memories.length ? `共 ${memories.length} 条 · 新近在前` : '尚无记载' }}</span>
              </header>

              <div class="mem-tools">
                <span class="spacer"></span>
                <label class="mem-count">
                  总结最旧
                  <input v-model.number="summarizeCount" class="gm-field" type="number" min="3" :max="Math.max(3, memories.length)" />
                  条
                </label>
                <button type="button" class="cc-btn small" :disabled="memories.length < 3 || summarizing" :title="memories.length < 3 ? '至少 3 条记忆才能总结' : ''" @click="summarize">
                  <Loader2 v-if="summarizing" :size="14" class="cc-spin" />
                  <Sparkles v-else :size="14" />
                  <span>{{ summarizing ? '总结中' : 'AI 总结' }}</span>
                </button>
              </div>

              <ol v-if="pagedMemories.length" class="mem-list">
                <li v-for="m in pagedMemories" :key="m.index" class="mem-item">
                  <p v-if="m.time || m.place" class="mem-stamp">
                    <span v-if="m.time" class="mem-time">{{ m.time }}</span>
                    <span v-if="m.place" class="mem-place">{{ m.place }}</span>
                  </p>
                  <p class="mem-text">{{ m.text }}</p>
                  <span class="mem-ops">
                    <button type="button" class="cc-icon-btn" title="编辑" aria-label="编辑" @click="editMemory(m.index, m.text)"><Pencil :size="14" /></button>
                    <button type="button" class="cc-icon-btn danger" title="删除" aria-label="删除" @click="removeMemory(m.index)"><Trash2 :size="14" /></button>
                  </span>
                </li>
              </ol>
              <p v-else class="gm-muted">暂无经历记载。</p>

              <div v-if="memPages > 1" class="gm-pager">
                <button type="button" class="cc-icon-btn" aria-label="上一页" :disabled="memPage <= 1" @click="memPage--"><ChevronLeft :size="14" /></button>
                <span>{{ memPage }} / {{ memPages }}</span>
                <button type="button" class="cc-icon-btn" aria-label="下一页" :disabled="memPage >= memPages" @click="memPage++"><ChevronRight :size="14" /></button>
              </div>

              <section v-if="summaries.length" class="gm-section">
                <h4 class="gm-label">记忆总结</h4>
                <ol class="mem-list">
                  <li v-for="(s, i) in summaries" :key="i" class="mem-item summary">
                    <p class="mem-text">{{ s }}</p>
                    <span class="mem-ops">
                      <button type="button" class="cc-icon-btn danger" title="删除总结" aria-label="删除总结" @click="removeSummary(i)"><Trash2 :size="14" /></button>
                    </span>
                  </li>
                </ol>
              </section>
            </template>

            <!-- 背包 -->
            <template v-else-if="tab === 'bag'">
              <div v-if="currencies.length" class="coins">
                <span v-for="c in currencies" :key="c.name" class="gm-chip gold">{{ c.name }} {{ c.amount }}</span>
              </div>
              <ul v-if="npcItems.length" class="gm-list">
                <li v-for="it in npcItems" :key="it.物品ID || it.名称" class="gm-row bag-row">
                  <span class="gm-row-main">
                    <QualityText class="gm-row-title" :quality="it.品质">{{ it.名称 }}<template v-if="it.数量 > 1"> ×{{ it.数量 }}</template></QualityText>
                    <span class="gm-row-sub">{{ it.类型 }}<template v-if="qualityLabel(it.品质)"> · {{ qualityLabel(it.品质) }}</template><template v-if="it.描述"> · {{ it.描述 }}</template></span>
                  </span>
                  <span class="bag-ops">
                    <button type="button" class="cc-btn small ghost" title="交易" @click="queueItemAction(selected, it, 'trade')"><Handshake :size="14" /><span>交易</span></button>
                    <button type="button" class="cc-btn small ghost" title="索要" @click="queueItemAction(selected, it, 'request')"><HandHelping :size="14" /><span>索要</span></button>
                    <button type="button" class="cc-btn small ghost danger" title="偷窃" @click="queueItemAction(selected, it, 'steal')"><EyeOff :size="14" /><span>偷窃</span></button>
                  </span>
                </li>
              </ul>
              <p v-else-if="!currencies.length" class="gm-muted">身无长物。</p>
            </template>

            <!-- 私密 -->
            <template v-else-if="tab === 'private'">
              <dl class="gm-kv nd-kv">
                <template v-for="row in privateRows" :key="row.label">
                  <dt>{{ row.label }}</dt><dd>{{ row.value }}</dd>
                </template>
              </dl>
              <section v-if="adultAllowed && nsfw.nsfwMode" class="gm-section nd-intimate">
                <IntimatePortraitPanel
                  :key="`intimate-${selected.名字}`"
                  :target="npcTarget(selected.名字)"
                  :display-name="selected.名字"
                />
              </section>
            </template>
          </div>

          <footer class="gm-detail-foot nd-foot">
            <button type="button" class="cc-btn small" title="导出人物数据（JSON）" @click="exportNpc(selected)"><Download :size="14" /><span>导出人物</span></button>
            <button type="button" class="cc-btn small" title="导出记忆（JSON）" @click="exportNpcMemories(selected)"><FileDown :size="14" /><span>导出记忆</span></button>
            <button v-if="inTavern" type="button" class="cc-btn small" title="导出到世界书（不含记忆）" @click="toWorldbook"><BookUp :size="14" /><span>世界书</span></button>
            <button type="button" class="cc-btn small danger" title="删除人物" @click="removeNpc"><Trash2 :size="14" /><span>删除</span></button>
          </footer>
        </div>
        <EmptyState v-else glyph="缘" title="选择一位人物" desc="左侧列表点选即可查看详情" compact />
      </template>
      </ListDetail>
    </div>

    <!-- 主角肖像：主角不在 NPC 名录里，单独弹窗处理 -->
    <Teleport to="body">
      <div v-if="playerPortraitOpen" class="pt-modal" role="dialog" aria-label="主角肖像" @click.self="playerPortraitOpen = false">
        <div class="pt-modal-box">
          <header class="pt-modal-head">
            <div>
              <h4>{{ playerRow?.name || '主角' }} 的肖像</h4>
              <p>肖像会显示在人物名录首位，可随时更换或解除。</p>
            </div>
            <button type="button" class="cc-icon-btn" aria-label="关闭" @click="playerPortraitOpen = false"><X :size="16" /></button>
          </header>
          <div class="pt-modal-body">
            <PortraitPanel :target="PLAYER_TARGET" :display-name="playerRow?.name || '主角'" @change="onPortraitChange" />
            <IntimatePortraitPanel
              v-if="adultAllowed && nsfw.nsfwMode"
              :target="PLAYER_TARGET"
              :display-name="playerRow?.name || '主角'"
            />
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  BookOpen, BookUp, ChevronDown, ChevronLeft, ChevronRight, Download, EyeOff, FileDown, HandHelping, Handshake,
  ImagePlus, Info, Loader2, Package, Pencil, Search, Shirt, Sparkles, Star, Trash2, X, Zap,
} from 'lucide-vue-next';
import type { NpcProfile } from '@/schema/game';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useCharacterStore } from '@/app/stores/characterStore';
import { formatRealmWithStage } from '@/engine/rules/technique/realmUtils';

import { isTavernEnv, isAdultContentAllowed } from '@/engine/ai/tavern';
import { getNsfwSettingsFromStorage } from '@/engine/prompt/nsfw';
import { toast } from '@/shared/utils/toast';
import {
  EIGHT_SI_KEYS, ageFrom, descOf, favorInfo, formatSpiritRoot, nameOf, normalizeEightSi, qualityLabel, toNumber, vitalInfo,
} from '@/shared/utils/gameDisplay';
import {
  isSpiritRootUnknown, knownOr, npcAgeText, npcDisplayName, npcInitial, npcKnownIdentity, npcKnownLabel,
} from '@/engine/rules/npc/npcReveal';
import {
  deleteMemory, deleteNpc, deleteSummary, exportNpc, exportNpcMemories, exportNpcToWorldbook, memoryParts,
  queueItemAction, setFollow, summarizeMemories, updateMemory,
} from '@/engine/rules/npc/npcService';
import { askText, confirmDialog } from '@/app/composables/useDialog';
import ListDetail from '@/ui/components/game/ListDetail.vue';
import EmptyState from '@/ui/components/game/EmptyState.vue';
import SealBadge from '@/ui/components/game/SealBadge.vue';
import PageTabs from '@/ui/components/game/PageTabs.vue';
import StatBlock from '@/ui/components/game/StatBlock.vue';
import QualityText from '@/ui/components/game/QualityText.vue';
import EquipSlots, { type EquipCellView } from '@/ui/components/game/EquipSlots.vue';
import SplendorProfile from '@/ui/components/game/SplendorProfile.vue';
import PortraitPanel from '@/ui/components/game/PortraitPanel.vue';
import IntimatePortraitPanel from '@/ui/components/game/IntimatePortraitPanel.vue';
import { splendorFromNpc } from '@/engine/rules/character/splendor';
import { npcStatsOf } from '@/engine/rules/character/characterStats';
import { fateEffectSummary } from '@/engine/rules/character/fateDerived';
import { fateDisplayInt } from '@/shared/constants/fateAttributes';
import { EQUIP_SLOTS, equipmentBonusLines, slotItemIdOf } from '@/shared/constants/equipmentSlots';
import { isDefaultOutfit } from '@/shared/constants/npcDefaultOutfit';
import { NPC_EQUIP_FAVOR, npcEquipSlots } from '@/engine/rules/item/npcEquipment';
import {
  getPortraitId, npcTarget, PLAYER_KEY, PLAYER_TARGET, resolvePortraitMap, type PortraitHolder,
} from '@/engine/rules/image/portraitService';

defineOptions({ name: 'NpcsPage' });

const gs = useGameStateStore();
const route = useRoute();
const router = useRouter();

const allNpcs = computed<NpcProfile[]>(() =>
  Object.entries(gs.relationships || {})
    .filter(([, v]) => v && typeof v === 'object')
    .map(([k, v]) => ({ ...v, 名字: v.名字 || k })),
);

// ─── 筛选 / 排序 ───
const query = ref('');
const filter = ref<'all' | 'follow' | 'sect'>('all');
const relationFilter = ref('');
const sortKey = ref<'favor' | 'realm' | 'name'>('favor');

const mySect = computed(() => String((gs.sectMemberInfo as any)?.宗门名称 || ''));

const filters = computed(() => [
  { key: 'all' as const, label: '全部', count: allNpcs.value.length },
  { key: 'follow' as const, label: '关注中', count: allNpcs.value.filter((n) => n.实时关注).length },
  ...(mySect.value ? [{ key: 'sect' as const, label: '同门', count: allNpcs.value.filter((n) => n.势力归属 === mySect.value).length }] : []),
]);

const relationOptions = computed(() => [...new Set(allNpcs.value.map((n) => n.与玩家关系).filter(Boolean))]);

const REALM_ORDER = ['凡人', '练气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体', '渡劫', '大乘', '真仙'];
const realmRank = (n: NpcProfile) => {
  const name = String((n.境界 as any)?.名称 ?? n.境界 ?? '');
  const i = REALM_ORDER.findIndex((r) => name.includes(r));
  return i < 0 ? -1 : i;
};

const list = computed(() => {
  const q = query.value.trim();
  let arr = allNpcs.value.filter((n) => {
    if (!q) return true;
    // 姓名未公开时按「未知」与已知称呼一并可搜，避免搜索不到自己刚见过的人
    return npcDisplayName(n, n.名字).includes(q) || npcKnownLabel(n).includes(q) || n.名字.includes(q);
  });
  if (filter.value === 'follow') arr = arr.filter((n) => n.实时关注);
  if (filter.value === 'sect') arr = arr.filter((n) => n.势力归属 === mySect.value);
  if (relationFilter.value) arr = arr.filter((n) => n.与玩家关系 === relationFilter.value);
  const sorted = [...arr];
  if (sortKey.value === 'favor') sorted.sort((a, b) => toNumber(b.好感度) - toNumber(a.好感度));
  if (sortKey.value === 'realm') sorted.sort((a, b) => realmRank(b) - realmRank(a));
  if (sortKey.value === 'name') {
    sorted.sort((a, b) => npcDisplayName(a, a.名字).localeCompare(npcDisplayName(b, b.名字), 'zh'));
  }
  return sorted;
});

// ─── [本地增强] 在场分类：主角 / 在场 / 离场 / 已故 ───
const playerRow = computed(() => {
  const c: any = gs.character;
  if (!c?.名字) return null;
  return {
    name: String(c.名字),
    realm: formatRealmWithStage(c.境界),
    role: String(c.出生 || c.身份 || '修士'),
  };
});
// 出生可能是 {名称,描述} 结构，直接 String() 会显示成 [object Object]
const playerRole = computed(() => knownOr(nameOf((gs.character as any)?.出生), '修士'));

// ─── 主角档案：别人能看的概况自己也该能看 ───
/** 主角外貌（角色.身份.外貌）：以前只有变量面板里能读到，现在名录里直接展示并可改 */
const playerLook = computed(() => String((gs.character as any)?.外貌 || '').trim());
/** 列表行里的外貌摘要：太长的一行放不下，只取头 24 个字 */
const playerLookBrief = computed(() => {
  const look = playerLook.value.replace(/\s+/g, ' ');
  if (!look) return '';
  return look.length > 24 ? `${look.slice(0, 24)}…` : look;
});

const playerProfile = computed(() => {
  const c: any = gs.character;
  if (!c) return { gender: '未注明', race: '人族', age: '不详', birthday: '不详', root: '未知', place: '行踪未定' };
  const birth = c.出生日期;
  const age = birth ? ageFrom(birth, gs.gameTime) : 0;
  const root = c.灵根 ? formatSpiritRoot(c.灵根) : null;
  const place = gs.location as any;
  return {
    gender: c.性别 ? String(c.性别) : '未注明',
    race: c.种族 ? String(c.种族) : '人族',
    age: age > 0 ? `${age} 岁` : '不详',
    birthday: birth ? `${birth.年} 年 ${birth.月} 月 ${birth.日} 日` : '不详',
    root: root ? `${root.name}${root.grade ? ` · ${root.grade}` : ''}` : '未知',
    place: String(place?.描述 || place?.地点 || '行踪未定'),
  };
});

const playerDetailOpen = ref(false);
const openPlayerDetail = () => {
  selectedName.value = '';
  playerDetailOpen.value = true;
  detailOpen.value = true;
};

/** 改主角外貌：写回 角色.身份.外貌 并立刻存档，下一回合的正文与生图都会用新的一段 */
const editPlayerAppearance = async () => {
  const c: any = gs.character;
  if (!c) return;
  const v = await askText({
    title: '外貌描写',
    message: '这段会存进角色档案：之后的正文描写、肖像与私密生图都照着它来。',
    label: '外貌',
    defaultValue: playerLook.value,
    placeholder: '例：身量清瘦，眉骨略高，左眉尾一道旧疤，常穿洗得发白的青衫。',
    multiline: true,
    confirmText: '保存',
  });
  if (v === null) return;
  const text = v.trim();
  if (text === playerLook.value) return;
  if (text) c.外貌 = text;
  else delete c.外貌;
  try {
    await useCharacterStore().saveCurrentGame();
    toast.success(text ? '外貌已保存' : '外貌已清空');
  } catch (e) {
    toast.error(`保存失败：${e instanceof Error ? e.message : String(e)}`);
  }
};

/** 在场状态：未填视为"在场"（兼容旧存档） */
const presenceOf = (n: NpcProfile): '在场' | '离场' | '已故' => {
  const v = String((n as any).在场状态 || '').trim();
  if (v === '离场' || v === '已故') return v;
  return '在场';
};

/** 分组：在场 / 离场 / 已故（空组不显示） */
const grouped = computed(() => {
  const defs: Array<{ key: string; label: string; presence: '在场' | '离场' | '已故' }> = [
    { key: 'present', label: '在场人物', presence: '在场' },
    { key: 'away', label: '离场人物', presence: '离场' },
    { key: 'dead', label: '已故人物', presence: '已故' },
  ];
  return defs
    .map((d) => ({ key: d.key, label: d.label, items: list.value.filter((n) => presenceOf(n) === d.presence) }))
    .filter((g) => g.items.length > 0);
});

const collapsed = ref(new Set<string>());
const toggleGroup = (key: string) => {
  const next = new Set(collapsed.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  collapsed.value = next;
};

const clearFilters = () => {
  query.value = '';
  filter.value = 'all';
  relationFilter.value = '';
};

// ─── 选中 ───
const selectedName = ref('');
const detailOpen = ref(false);
const selected = computed(() => allNpcs.value.find((n) => n.名字 === selectedName.value) || null);

const select = (name: string) => {
  playerDetailOpen.value = false;
  selectedName.value = name;
  detailOpen.value = true;
};

const applyQuery = () => {
  const q = route.query.npc;
  if (typeof q === 'string' && q) select(q);
  else if (!selected.value && list.value.length && window.innerWidth > 768) selectedName.value = list.value[0].名字;

  // 后台生图小窗的「查看」会带上要打开的页签：肖像已并入风华页，旧链接做兼容映射
  const rawTab = route.query.tab;
  const tabQuery = rawTab === 'portrait' ? 'splendor' : rawTab;
  if (typeof tabQuery === 'string' && tabQuery) {
    const target = detailTabs.value.find((t) => t.key === tabQuery && !(t as { hidden?: boolean }).hidden);
    if (target) tab.value = tabQuery;
  }
  // 主角不在名录里，肖像走单独弹窗
  if (route.query.portrait === 'player') playerPortraitOpen.value = true;
};
onMounted(applyQuery);
onActivated(applyQuery);
watch(() => [route.query.npc, route.query.tab, route.query.portrait], applyQuery);

// ─── 环境 ───
const inTavern = ref(false);
/**
 * [本地改造] 是否展示成人向资料（私密 / 风华页签）。
 * 原来这两个页签挂的是 `inTavern`（isTavernEnv），桌面便携版永远没有
 * window.TavernHelper，于是即使 NSFW 模式开着、存档里也有数据，页签也不出现，
 * 看起来就像「根本没有身体部位开发这些属性」。改成按成人内容开关判断。
 * inTavern 保留给「世界书导出」这类真正依赖酒馆的功能。
 */
const adultAllowed = ref(false);
const nsfw = ref<{ nsfwMode: boolean; nsfwGenderFilter: string }>({ nsfwMode: false, nsfwGenderFilter: 'all' });
const refreshEnv = () => {
  inTavern.value = isTavernEnv();
  adultAllowed.value = isAdultContentAllowed();
  nsfw.value = getNsfwSettingsFromStorage();
};
onMounted(refreshEnv);
onActivated(refreshEnv);

const showPrivate = computed(() => {
  const n = selected.value;
  if (!n?.私密信息 || !adultAllowed.value || !nsfw.value.nsfwMode) return false;
  const g = nsfw.value.nsfwGenderFilter;
  // 扶他 / 伪娘是新增的性别，不受旧版「只看男/只看女」偏好过滤，否则默认设置下根本看不到私密页
  if (g === 'male') return n.性别 === '男' || n.性别 === '扶他' || n.性别 === '伪娘';
  if (g === 'female') return n.性别 === '女' || n.性别 === '扶他' || n.性别 === '伪娘';
  return true;
});

// ─── 详情标签 ───
const tab = ref('overview');
/** 心理活动 = 当前内心想法；老数据或 AI 写成「心理活动」字段的，这里一并兜住 */
const thoughtText = computed(() => {
  const n = selected.value as unknown as Record<string, unknown> | undefined;
  const v = String(n?.当前内心想法 ?? n?.心理活动 ?? '').trim();
  return v;
});
const memories = computed(() => (Array.isArray(selected.value?.记忆) ? selected.value!.记忆 : []));
const summaries = computed(() => {
  const s = selected.value?.记忆总结 as unknown;
  if (Array.isArray(s)) return s.map(String);
  return typeof s === 'string' && s ? [s] : [];
});
const npcItems = computed(() => Object.values(selected.value?.背包?.物品 || {}).filter((i) => i && typeof i === 'object'));

const currencies = computed(() => {
  const bag = selected.value?.背包;
  if (!bag) return [];
  const wallet = bag.货币 && typeof bag.货币 === 'object' ? Object.values(bag.货币) : [];
  if (wallet.length) return wallet.filter((c) => toNumber(c?.数量) > 0).map((c) => ({ name: c.名称 || c.币种, amount: toNumber(c.数量) }));
  const stones = bag.灵石 || ({} as Record<string, number>);
  return (['下品', '中品', '上品', '极品'] as const)
    .filter((k) => toNumber(stones[k]) > 0)
    .map((k) => ({ name: `${k}灵石`, amount: toNumber(stones[k]) }));
});

const npcSplendor = computed(() => splendorFromNpc(selected.value));

// ─── [装备] 17 个具名槽，按槽里的 ID 回这个人的背包取物品 ───
const npcActiveSlot = ref('头部');
const npcEquipBag = computed<Record<string, any>>(() => {
  const bag = (selected.value as any)?.背包;
  return bag && typeof bag === 'object' && bag.物品 && typeof bag.物品 === 'object' ? bag.物品 : {};
});
const npcEquipSlotViews = computed<EquipCellView[]>(() => {
  const slots = (selected.value ? npcEquipSlots(selected.value) : {}) as Record<string, unknown>;
  return EQUIP_SLOTS.map((meta) => {
    const id = slotItemIdOf(slots[meta.key]);
    const item = id ? npcEquipBag.value[id] : null;
    return { key: meta.key, label: meta.label, group: meta.group, item: (item ?? null) as EquipCellView['item'] };
  });
});
/** 系统补的默认行头只占格，不算「已装备」 */
const npcEquippedCount = computed(
  () => npcEquipSlotViews.value.filter((s) => s.item && !isDefaultOutfit(s.item)).length,
);
const npcEquipItem = computed(
  () => npcEquipSlotViews.value.find((s) => s.key === npcActiveSlot.value)?.item ?? null,
);
const npcEquipLines = computed(() => (npcEquipItem.value ? equipmentBonusLines(npcEquipItem.value) : []));
const npcEquipSummary = computed(() =>
  npcEquipSlotViews.value
    .filter((s) => s.item && !isDefaultOutfit(s.item))
    .flatMap((s) => equipmentBonusLines(s.item).map((line) => `${s.item!.名称}：${line}`)),
);
const canDressNpc = computed(() => Number(selected.value?.好感度 ?? 0) >= NPC_EQUIP_FAVOR);
const goDress = (name: string) => {
  void router.push({ name: 'Inventory', query: { equip: name } });
};

// 页签带图标：参考稿的横向 tab 条每个都有小图，扫一眼就知道走哪
const detailTabs = computed(() => [
  { key: 'overview', label: '概况', icon: Info },
  { key: 'relation', label: '关系', icon: Handshake, hidden: playerDetailOpen.value },
  { key: 'splendor', label: '风华', icon: Sparkles, hidden: !adultAllowed.value },
  { key: 'attrs', label: '属性', icon: Zap },
  { key: 'equip', label: '装备', icon: Shirt, count: npcEquippedCount.value || null },
  { key: 'memory', label: '记忆', icon: BookOpen, count: memories.value.length || null },
  { key: 'bag', label: '背包', icon: Package, count: npcItems.value.length || null },
  { key: 'private', label: '私密', icon: EyeOff, hidden: !showPrivate.value },
]);

// ─── 关系与称呼（手动台账） ───
// 一个角色对多个人各有关系，所以这里是列表：增一条、改一条、删一条。
// 只有「对象 = 玩家」那条在保存时同步回 与玩家关系 / 好感度 / 姓名已公开，
// 剩下的只活在 关系录 里——AI 不读它，页面自己读，不会互相覆盖。
const RELATION_PRESETS = ['道侣', '师徒', '同门', '朋友', '挚友', '父母', '子女', '兄妹', '姐弟', '主仆', '上下级', '邻里', '情敌', '仇敌', '陌生人'];

interface RelationEntry {
  对象: string;
  关系: string;
  好感: number;
  知姓名: boolean;
  正式称呼: string;
  私下称呼: string;
  备注: string;
}

const clampFavor = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(-100, Math.min(100, Math.round(Number(v)))) : 0);

const playerName = computed(() => playerRow.value?.name || '玩家');

/** 从档案里拉出一份可编辑副本：没有关系录时，用老的「与玩家关系」合成第一条 */
const relationDraftOf = (n: NpcProfile): RelationEntry[] => {
  const saved = Array.isArray(n.关系录) ? n.关系录 : [];
  const toPlayer = n.对玩家称呼 || {};
  if (saved.length) {
    return saved.map((r) => {
      const isPlayer = String(r.对象 || '') === playerName.value;
      return {
        对象: String(r.对象 || ''),
        关系: String(r.关系 || ''),
        好感: clampFavor(r.好感),
        知姓名: r.知姓名 !== false,
        // 玩家那条的称呼以档案顶层的 对玩家称呼 为准（AI 写的就是这份）
        正式称呼: String((isPlayer && toPlayer.正式) || r.正式称呼 || ''),
        私下称呼: String((isPlayer && toPlayer.私下) || r.私下称呼 || r.本角色称对方 || ''),
        备注: String(r.备注 || ''),
      };
    });
  }
  return [{
    对象: playerName.value,
    关系: String(n.与玩家关系 || ''),
    好感: clampFavor(n.好感度),
    知姓名: n.姓名已公开 !== false,
    正式称呼: String(toPlayer.正式 || ''),
    私下称呼: String(toPlayer.私下 || ''),
    备注: '',
  }];
};

const relDraft = ref<RelationEntry[]>([]);
const savingRelation = ref(false);
const relQuery = ref('');
// 手上还有没保存的改动时，不要被 AI 回合后的自动刷新冲掉
const relDirty = ref(false);

const resetRelationDraft = () => {
  relDraft.value = selected.value ? relationDraftOf(selected.value) : [];
  relDirty.value = false;
};

// 切换人物或切回这一栏时重拉草稿，免得把上一个人的关系存到下一个人身上
watch([selected, tab], () => {
  if (tab.value === 'relation' && !playerDetailOpen.value) resetRelationDraft();
}, { immediate: true });

// AI 回合后档案里的关系与两层称呼会变，页面没在编辑就跟着刷新
watch(
  () => [
    selected.value?.与玩家关系,
    selected.value?.好感度,
    selected.value?.对玩家称呼?.正式,
    selected.value?.对玩家称呼?.私下,
  ],
  () => {
    if (tab.value === 'relation' && !playerDetailOpen.value && !relDirty.value) resetRelationDraft();
  },
);

const addRelation = () => {
  relDraft.value.push({ 对象: '', 关系: '', 好感: 0, 知姓名: true, 正式称呼: '', 私下称呼: '', 备注: '' });
  relDirty.value = true;
};

const removeRelation = (i: number) => {
  relDraft.value.splice(i, 1);
  relDirty.value = true;
};

const relFiltered = computed(() => {
  const q = relQuery.value.trim();
  if (!q) return relDraft.value.map((r, i) => ({ r, i }));
  return relDraft.value.map((r, i) => ({ r, i })).filter(({ r }) => (r.对象 + r.关系 + r.备注).includes(q));
});

const saveRelation = async () => {
  const n = selected.value;
  if (!n) return;
  const entries = relDraft.value
    .map((r) => ({
      对象: r.对象.trim(),
      关系: r.关系.trim(),
      好感: clampFavor(r.好感),
      知姓名: r.知姓名 !== false,
      正式称呼: r.正式称呼.trim(),
      私下称呼: r.私下称呼.trim(),
      备注: r.备注.trim(),
    }))
    .filter((r) => r.对象 || r.关系);

  // 对象没填就不要存空条目，界面上提示一下比留一行空白干净
  if (entries.some((r) => !r.对象)) {
    toast.warning('有一条关系还没写对象，填上再保存');
    return;
  }

  savingRelation.value = true;
  try {
    n.关系录 = entries.map((r) => ({
      对象: r.对象,
      关系: r.关系,
      好感: r.好感,
      知姓名: r.知姓名,
      ...(r.正式称呼 ? { 正式称呼: r.正式称呼 } : {}),
      ...(r.私下称呼 ? { 私下称呼: r.私下称呼 } : {}),
      ...(r.备注 ? { 备注: r.备注 } : {}),
    }));

    // 与玩家那条同步回老字段，名录排序、正文提示词、好感条都还是同一份数据
    const mine = entries.find((r) => r.对象 === playerName.value);
    if (mine) {
      if (mine.关系) n.与玩家关系 = mine.关系;
      else delete (n as Partial<NpcProfile>).与玩家关系;
      n.好感度 = mine.好感;
      n.姓名已公开 = mine.知姓名;

      // 两层称呼写进 AI 会读的那份，正文才分得清人前叫人什么、私下叫人什么
      if (mine.正式称呼 || mine.私下称呼) {
        n.对玩家称呼 = {
          ...(mine.正式称呼 ? { 正式: mine.正式称呼 } : {}),
          ...(mine.私下称呼 ? { 私下: mine.私下称呼 } : {}),
        };
      }
    }

    await useCharacterStore().saveCurrentGame();
    relDraft.value = relationDraftOf(n);
    relDirty.value = false;
    toast.success('关系与称呼已保存');
  } catch (e) {
    toast.error(`保存失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    savingRelation.value = false;
  }
};

// ─── [生图管理] 肖像 ───
const portraitMap = ref<Record<string, string>>({});
const portraitOf = (key: string) => portraitMap.value[key] || '';

const portraitEntries = computed(() => {
  const entries: Array<{ key: string; holder: PortraitHolder | null }> = [];
  const me = gs.character as unknown as PortraitHolder | null;
  if (me?.名字) entries.push({ key: PLAYER_KEY, holder: me });
  for (const npc of allNpcs.value) entries.push({ key: npc.名字, holder: npc as unknown as PortraitHolder });
  return entries;
});

const refreshPortraits = async () => {
  try {
    portraitMap.value = await resolvePortraitMap(portraitEntries.value);
  } catch (e) {
    console.warn('[肖像] 读取肖像失败', e);
  }
};

const portraitSignature = computed(() => portraitEntries.value.map((e) => `${e.key}:${getPortraitId(e.holder)}`).join('|'));
watch(portraitSignature, () => void refreshPortraits());
onMounted(refreshPortraits);
onActivated(refreshPortraits);

const playerPortraitOpen = ref(false);
const openPlayerPortrait = () => {
  playerPortraitOpen.value = true;
};

/** 列表上的「生成肖像」按钮：选中该人物并跳到风华页（肖像面板在本页底部） */
const openPortrait = (name: string) => {
  select(name);
  tab.value = 'splendor';
};

const onPortraitChange = () => {
  void refreshPortraits();
};

watch(selectedName, () => {
  memPage.value = 1;
  if (tab.value === 'private' && !showPrivate.value) tab.value = 'overview';
  if (tab.value === 'splendor' && !adultAllowed.value) tab.value = 'overview';
});

// ─── 展示辅助 ───
/** 生辰：只报月日；没写就说不知道，别编一个 */
const npcBirthday = (n: NpcProfile) => {
  const b = n.出生日期 as Record<string, unknown> | undefined;
  const 月 = Number(b?.月);
  const 日 = Number(b?.日);
  if (!Number.isFinite(月) || !Number.isFinite(日) || 月 <= 0 || 日 <= 0) return '未知';
  return `${月}月${日}日`;
};
const npcAge = (n: NpcProfile) => {
  const computedAge = n.出生日期 ? ageFrom(n.出生日期, gs.gameTime) : 0;
  return npcAgeText(n, computedAge);
};
/** 未探明的字段一律「未知」：姓名都没公开的陌生人，别把他的底细端到玩家面前 */
const npcField = (n: NpcProfile, value: unknown, fallback = '未知') =>
  n.姓名已公开 === false ? '未知' : knownOr(value, fallback);
/** 列表副标题：境界 · 已知身份（探明后）或关系 */
const npcRowSub = (n: NpcProfile) => {
  const tail = npcKnownIdentity(n) || n.与玩家关系 || '相识';
  return `${formatRealmWithStage(n.境界)} · ${tail}`;
};
const traits = (n: NpcProfile) => (Array.isArray(n.性格特征) ? n.性格特征 : n.性格 ? [n.性格] : []).filter(Boolean);
const bottomLines = (n: NpcProfile) => (Array.isArray(n.人格底线) ? n.人格底线 : n.人格底线 ? [n.人格底线] : []).filter(Boolean);
/**
 * 天赋加成：写成「魅力+3,灵性+2」或数组都认。
 * 天赋是真实数值而不是叙事标签（见 [天赋库] 规则），所以界面上必须看得见数字，
 * 不能只藏在 title 里。
 */
const talentBonusOf = (t: unknown): string => {
  if (!t || typeof t !== 'object') return '';
  const raw = (t as Record<string, unknown>).加成
    ?? (t as Record<string, unknown>).bonus
    ?? (t as Record<string, unknown>).bonuses;
  if (Array.isArray(raw)) return raw.map(String).join('、');
  return typeof raw === 'string' ? raw.trim().replace(/[,，]/g, '、') : '';
};
const talentsOf = (n: NpcProfile) => (Array.isArray(n.天赋) ? n.天赋 : []).map((t) => {
  const name = nameOf(t);
  const desc = descOf(t);
  const bonus = talentBonusOf(t);
  return {
    name,
    bonus,
    title: [desc, bonus ? `加成：${bonus}` : ''].filter(Boolean).join('｜'),
  };
}).filter((t) => t.name);

/**
 * 八司表：与角色页同款——五维在前、三命在后，每组首行插一条小标题。
 * NPC 只有一个八司字段（不分先天后天），所以数值列就一列，「作用」列说明这点数换来什么。
 */
const eightSiRows = computed(() => {
  const n = selected.value;
  if (!n) return [];
  const s = normalizeEightSi(n.先天八司);
  const stats = npcStats(n);
  const realmName = String((n.境界 as any)?.名称 ?? n.境界 ?? '');
  const age = n.出生日期 ? ageFrom(n.出生日期, gs.gameTime) : 0;
  return EIGHT_SI_KEYS.map((key) => {
    const value = Number(s[key] ?? 0);
    return {
      key,
      value: fateDisplayInt(value),
      effect: fateEffectSummary(key, value, {
        已入道: !!realmName && realmName !== '凡人',
        境界: n.境界,
        年龄: age,
        上限: { 血量: stats.血量, 法力: stats.法力, 神识: stats.神识 },
        魅力最终: value,
      }),
    };
  });
});

/** 背景简介：出身、身份、势力与关系拼成一句，给生平经历垫个底 */
const memoryIntro = (n: NpcProfile) => {
  const parts: string[] = [];
  const origin = npcField(n, nameOf(n.出生), '');
  if (origin) parts.push(`出身${origin}`);
  const identity = npcKnownIdentity(n);
  if (identity) parts.push(`现为${identity}`);
  const sect = npcField(n, n.势力归属, '');
  if (sect && sect !== '无') parts.push(`隶属${sect}`);
  const relation = npcField(n, n.与玩家关系, '');
  if (relation && relation !== '陌生人') parts.push(`与你是${relation}`);
  return parts.length ? `${parts.join('，')}。` : '来历未明。';
};
const npcVitals = (n: NpcProfile) => {
  const a = (n.属性 || {}) as any;
  const age = n.出生日期 ? ageFrom(n.出生日期, gs.gameTime) : 0;
  const s = npcStats(n);
  return [
    vitalInfo('血量', a.血量?.当前 ?? a.气血?.当前, s.血量 || a.血量?.上限),
    vitalInfo('法力', a.法力?.当前 ?? a.灵气?.当前, s.法力 || a.法力?.上限),
    vitalInfo('神识', a.神识?.当前, s.神识 || a.神识?.上限),
    vitalInfo('寿元', age, s.寿命),
  ];
};

/** NPC 的九项数据：与玩家同一套推导（utils/characterStats.ts） */
const npcStats = (n: NpcProfile) => npcStatsOf(n as unknown as Record<string, any>, {
  年龄: n.出生日期 ? ageFrom(n.出生日期, gs.gameTime) : undefined,
});

const privateRows = computed(() => {
  const p = selected.value?.私密信息 as Record<string, any> | undefined;
  if (!p) return [];
  const rows: { label: string; value: string }[] = [];
  const add = (label: string, v: unknown) => {
    if (v === undefined || v === null || v === '') return;
    const value = Array.isArray(v) ? v.join('、') : typeof v === 'boolean' ? (v ? '是' : '否') : String(v);
    if (value) rows.push({ label, value });
  };
  add('处子', p.是否为处女);
  add('性格倾向', p.性格倾向);
  add('性取向', p.性取向);
  add('经验', p.性经验等级);
  add('当前状态', p.当前性状态);
  add('渴望程度', p.性渴望程度);
  add('次数', p.性交总次数);
  add('伴侣', p.性伴侣名单);
  add('癖好', p.性癖好);
  add('特殊体质', p.特殊体质);
  add('亲密偏好', p.亲密偏好);
  add('禁忌', p.禁忌清单);
  add('生育', p.生育状态?.当前状态);
  return rows;
});

// ─── 记忆分页 ───
const MEM_PAGE = 10;
const memPage = ref(1);
const memPages = computed(() => Math.max(1, Math.ceil(memories.value.length / MEM_PAGE)));
/** 生平经历一律新近在前：记忆按时间追加，翻过来就是时间倒序 */
const pagedMemories = computed(() =>
  memories.value
    .map((m, index) => ({ index, ...memoryParts(m) }))
    .reverse()
    .slice((memPage.value - 1) * MEM_PAGE, memPage.value * MEM_PAGE),
);
watch(memPages, (n) => {
  if (memPage.value > n) memPage.value = n;
});

// ─── 操作 ───
const busy = ref('');
const run = async (name: string, fn: () => Promise<unknown>, fail = '操作失败') => {
  busy.value = name;
  try {
    await fn();
  } catch (e) {
    toast.error(`${fail}：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    busy.value = '';
  }
};

const toggleFollow = (n: NpcProfile) => run(n.名字, () => setFollow(n.名字, !n.实时关注));

const editMemory = async (index: number, text: string) => {
  const n = selected.value;
  if (!n) return;
  const v = await askText({ title: '编辑记忆', defaultValue: text, multiline: true, confirmText: '保存' });
  if (v === null || v === text) return;
  await run(n.名字, () => updateMemory(n.名字, index, v), '保存失败');
};

const removeMemory = async (index: number) => {
  const n = selected.value;
  if (!n) return;
  const ok = await confirmDialog({ title: '删除记忆', message: `删除 ${n.名字} 的这条记忆？`, details: [memoryParts(memories.value[index]).text], confirmText: '删除', danger: true });
  if (ok) await run(n.名字, () => deleteMemory(n.名字, index), '删除失败');
};

const removeSummary = async (index: number) => {
  const n = selected.value;
  if (!n) return;
  const ok = await confirmDialog({ title: '删除记忆总结', message: '删除后无法恢复。', confirmText: '删除', danger: true });
  if (ok) await run(n.名字, () => deleteSummary(n.名字, index), '删除失败');
};

const summarizeCount = ref(10);
const summarizing = ref(false);
const summarize = async () => {
  const n = selected.value;
  if (!n) return;
  const count = Math.min(Math.max(3, summarizeCount.value || 10), memories.value.length);
  const ok = await confirmDialog({ title: 'AI 总结记忆', message: `把 ${n.名字} 最旧的 ${count} 条记忆交给 AI 总结成一段，原条目会被删除。`, confirmText: '开始总结' });
  if (!ok) return;
  summarizing.value = true;
  try {
    const done = await summarizeMemories(n.名字, count);
    toast.success(`已总结 ${done} 条记忆`);
  } catch (e) {
    toast.error(`总结失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    summarizing.value = false;
  }
};

const toWorldbook = () =>
  run(selected.value!.名字, async () => {
    const book = await exportNpcToWorldbook(selected.value!);
    toast.success(`已写入世界书「${book}」`);
  }, '导出失败');

const removeNpc = async () => {
  const n = selected.value;
  if (!n) return;
  const ok = await confirmDialog({
    title: '删除人物',
    message: `从人物名录中删除「${n.名字}」？其记忆、好感、背包会一并删除，无法恢复。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  await run(n.名字, async () => {
    await deleteNpc(n.名字);
    selectedName.value = '';
    detailOpen.value = false;
  }, '删除失败');
};
</script>

<style scoped>
.npcs-page {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  height: 100%;
  min-height: 0;
  padding-top: 1rem;
}

.npc-layout {
  display: flex;
  flex: 1;
  min-height: 0;
}

/* 人物详情包含长文本和多组属性，桌面端与列表保持接近的视觉比重。 */
.npc-layout :deep(.list-detail) {
  grid-template-columns: minmax(0, 1fr) minmax(480px, 1fr);
}

@media (max-width: 1100px) {
  .npc-layout :deep(.list-detail) {
    grid-template-columns: minmax(0, 1fr) minmax(420px, 0.95fr);
  }
}

.npc-list {
  padding-right: 0.25rem;
}

.npc-row {
  padding: 0;
  gap: 0;
}

.npc-row-main {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  flex: 1;
  min-width: 0;
  padding: 0.55rem 0.85rem;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.npc-row:hover {
  background: var(--gm-block-hover);
}

.favor-mini {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  flex-shrink: 0;
  width: 90px;
}

.favor-mini b {
  font-size: 14px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.favor-track {
  position: relative;
  width: 100%;
  height: 4px;
  border-radius: 2px;
  background: var(--cc-inset);
  overflow: hidden;
}

.favor-track > span {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: inherit;
  background: rgba(var(--cc-gold-rgb), 0.7);
}

.star {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  margin-right: 0.35rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--cc-text-3);
  cursor: pointer;
}

.star:hover {
  color: var(--cc-gold);
  background: var(--gm-block-2);
}

.star.on {
  color: var(--cc-gold);
}

/* ---------- 肖像（已并入风华页底部） ---------- */
.nd-portrait {
  margin-top: 1.25rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--gm-line);
}

.disc-img {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  object-fit: cover;
  display: block;
}

.portrait-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  margin-right: 0.15rem;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--cc-text-3);
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease;
}

.portrait-btn:hover {
  color: var(--cc-gold);
  border-color: color-mix(in srgb, var(--cc-gold) 45%, transparent);
}

.pt-modal {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1.5rem;
  background: rgba(0, 0, 0, 0.55);
}

.pt-modal-box {
  display: flex;
  flex-direction: column;
  width: min(720px, 100%);
  max-height: 86vh;
  overflow: hidden;
  border: 1px solid var(--cc-border);
  border-radius: 12px;
  background: var(--gm-block);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.35);
}

.pt-modal-head {
  display: flex;
  align-items: flex-start;
  gap: 1rem;
  padding: 1rem 1.1rem 0.7rem;
}

.pt-modal-head h4 {
  margin: 0;
  font-size: 16px;
  letter-spacing: 0.06em;
}

.pt-modal-head p {
  margin: 0.3rem 0 0;
  font-size: 12px;
  color: var(--cc-text-3);
}

.pt-modal-head .cc-icon-btn {
  margin-left: auto;
}

.pt-modal-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 1.1rem 1.1rem;
}

/* ---------- 详情 ---------- */
.npc-detail {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.nd-head {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 1.25rem 1.25rem 0.75rem;
}

.nd-id {
  min-width: 0;
}

.nd-sub {
  margin: 0.2rem 0 0;
  font-size: 14px;
  color: var(--cc-text-2);
}

.nd-favor {
  display: flex;
  align-items: flex-end;
  gap: 1.25rem;
  padding: 0 1.25rem 0.9rem;
}

.nd-favor .gm-meter {
  flex: 1;
  max-width: 360px;
}

.nd-follow {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  flex-shrink: 0;
  font-size: 14px;
  letter-spacing: 0.1em;
  color: var(--cc-text-2);
  cursor: pointer;
}

.npc-detail :deep(.page-tabs) {
  padding: 0 0.75rem;
}

.nd-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 1rem 1.25rem 1.25rem;
}

.nd-kv {
  margin-bottom: 1.1rem;
}

/* ── 主角档案：外貌一段独占一块，长文可读、随时能改 ── */
.player-look-brief {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.85;
}

.nd-look-head {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  margin-bottom: 0.55rem;
}

.nd-look-head .gm-label {
  flex: 1;
  min-width: 0;
}

.nd-look-edit {
  flex-shrink: 0;
}

.nd-look-text {
  padding: 0.75rem 0.9rem;
  border: 1px solid var(--gm-line, var(--cc-border));
  border-radius: 8px;
  background: var(--cc-surface-2);
}

.nd-look-empty {
  margin: 0;
  padding: 0.75rem 0.9rem;
  border: 1px dashed var(--gm-line, var(--cc-border));
  border-radius: 8px;
}
/* 灵根「未知」：混沌未定，用虚线与弱色表示「还没个说法」，与「无灵根」区分开 */
.root-unknown {
  color: var(--cc-text-3);
  letter-spacing: 0.2em;
  border-bottom: 1px dashed var(--cc-line, var(--gm-line));
  cursor: help;
}

.nd-now b {
  margin-right: 0.6rem;
  font-size: 13px;
  font-weight: 400;
  letter-spacing: 0.2em;
  color: var(--cc-gold);
}

.nd-now .thought,
.nd-thought .thought {
  font-style: italic;
  color: var(--gm-text-psy);
}

/* 心理活动是正文之外的一栏念白，字号略大于普通字段、行距放宽，读起来像台词边上的旁白 */
.nd-thought .thought {
  font-size: 15px;
  line-height: 1.8;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.nd-vitals {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.mem-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}

.mem-tools .spacer {
  flex: 1;
}

.mem-count {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 13px;
  color: var(--cc-text-2);
}

.mem-count .gm-field {
  width: 64px;
  height: 32px;
  padding: 0 0.5rem;
  text-align: center;
}

.mem-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.mem-item {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 0.2rem 0.75rem;
  padding: 0.7rem 0 0.7rem 1rem;
  border-bottom: 1px solid var(--gm-line);
}

.mem-item::before {
  content: '';
  position: absolute;
  left: 0;
  top: 1.05rem;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: rgba(var(--cc-gold-rgb), 0.7);
}

.mem-item.summary::before {
  background: var(--cc-seal);
}

/* 时间与地点同列并排：时间用金色，地点淡一档 */
.mem-stamp {
  grid-column: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.3rem;
  margin: 0;
}

.mem-time {
  font-size: 12px;
  letter-spacing: 0.05em;
  color: var(--cc-gold);
}

.mem-place {
  font-size: 12px;
  color: var(--cc-text-2);
}

.mem-place::before {
  content: '·';
  margin-right: 0.3rem;
  color: var(--cc-text-3);
}

/* 先天八司表：与玩家角色页同一套分组与小标题，NPC 只有一列数值 */
.nd-eight-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

.nd-eight-table th,
.nd-eight-table td {
  padding: 0.42rem 0.6rem;
  border-bottom: 1px solid var(--gm-line);
  text-align: left;
  font-weight: 400;
}

.nd-eight-table thead th {
  font-size: 12px;
  letter-spacing: 0.16em;
  color: var(--cc-text-2);
}

.nd-eight-table tbody th {
  color: var(--cc-text-2);
  letter-spacing: 0.1em;
}

/* 装备页：格位图与背包页共用同一张图，这里只补页头间距 */
.nd-equip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 0.7rem;
}

.nd-equip-head b {
  font-size: 17px;
  color: var(--cc-gold);
}

.nd-equip-slots {
  margin: 0 auto 0.9rem;
}

.nd-eight-table .num {
  width: 72px;
  font-variant-numeric: tabular-nums;
  color: var(--cc-text);
}

.nd-eight-table .effect {
  font-size: 13px;
  color: var(--cc-text-2);
}

.nd-eight-table .group-row td {
  padding-top: 0.7rem;
  font-size: 12px;
  letter-spacing: 0.16em;
  color: var(--cc-gold);
}

.mem-head {
  margin: 0.2rem 0 0.6rem;
}

.mem-intro {
  margin-bottom: 1.1rem;
}

.mem-text {
  grid-column: 1;
  margin: 0;
  font-size: 15px;
  line-height: 1.8;
  color: var(--cc-text);
  word-break: break-word;
}

.mem-ops {
  grid-column: 2;
  grid-row: 1 / span 2;
  display: flex;
  gap: 0.3rem;
  align-self: start;
  opacity: 0.55;
  transition: opacity 0.2s ease;
}

.mem-item:hover .mem-ops,
.mem-ops:focus-within {
  opacity: 1;
}

.coins {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-bottom: 0.9rem;
}

.bag-row {
  flex-wrap: wrap;
}

.bag-ops {
  display: flex;
  gap: 0.25rem;
}

.parts {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.part-head {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  font-size: 14px;
}

.part-head span {
  font-size: 13px;
  color: var(--cc-text-2);
}

.nd-foot {
  flex-wrap: wrap;
}

.nd-foot .cc-btn {
  flex: 0 1 auto;
}

.nd-foot .cc-btn.danger {
  margin-left: auto;
}

@media (hover: none) {
  .mem-ops {
    opacity: 1;
  }
}

@media (max-width: 768px) {
  .npcs-page {
    padding-top: 0.75rem;
  }

  .npc-layout :deep(.list-detail) {
    grid-template-columns: minmax(0, 1fr);
  }

  .npc-tools .gm-seg {
    order: 3;
  }

  .favor-mini {
    width: 64px;
  }

  .portrait-btn {
    width: 28px;
    height: 28px;
    margin-right: 0.1rem;
  }

  .bag-ops .cc-btn span {
    display: none;
  }
}

/* ---------- [本地增强] 在场分组 ---------- */
.npc-groups {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  width: 100%;
}

.npc-group-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.45rem 0.7rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--gm-block);
  cursor: pointer;
  user-select: none;
}

.npc-group-head b {
  font-size: 14px;
  letter-spacing: 0.08em;
}

.npc-group-head em {
  font-style: normal;
  font-size: 12px;
  color: var(--cc-text-3);
}

.npc-group-head .fold {
  margin-left: auto;
  color: var(--cc-text-3);
  transition: transform 0.2s ease;
}

.npc-group-head .fold.folded {
  transform: rotate(-90deg);
}

.npc-group .npc-list {
  margin-top: 0.4rem;
}

.player-row .gm-row-title {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}

/* 姓名未探明：显示「未知」，用弱化的字体提示这是个还没认识的人 */
.gm-row-title.unknown,
.gm-detail-name.unknown {
  color: var(--cc-text-3);
  letter-spacing: 0.3em;
}

/**
 * NPC 名字不是页面主标题，只是「这是谁」，不需要 30px/600 的立轴大字。
 * white-ui.css 里把 .gm-detail-name 统一加粗到 600（权重 0,3,0），
 * 所以要带 :root[data-theme] 前缀压过它，只在本页生效 ——
 * 背包/功法/宗门的详情标题仍保持原样。
 */
/* 兜底（没有 data-theme 时也生效） */
.gm-detail-name.npc-detail-name {
  font-size: 24px;
  font-weight: 400;
  letter-spacing: 0.08em;
}

:root[data-theme] .gm-detail-name.npc-detail-name {
  font-size: 24px;
  font-weight: 400;
  letter-spacing: 0.08em;
}

/* 「未知」二字靠拉开的字距表达疏离感，上面那条会覆盖掉，这里补回来 */
:root[data-theme] .gm-detail-name.npc-detail-name.unknown {
  letter-spacing: 0.3em;
}

.follow-mini {
  color: var(--cc-gold);
  vertical-align: -2px;
}

/* ---------- 天赋 ---------- */
/* 天赋带着真实数值，所以在 chip 里把加成一起显示：名字后面跟一段弱化的小字。
   只把「魅力+3」放进 title 的话，玩家点开人物页看到的还是一串没有意义的标签。 */
.talent-chip {
  display: inline-flex;
  align-items: baseline;
  gap: 0.35em;
}

.talent-bonus {
  font-style: normal;
  font-size: 0.78em;
  letter-spacing: 0.02em;
  color: var(--cc-text-3);
}

:root[data-theme] .talent-bonus {
  color: var(--cc-text-3);
}

/* ============================================================
   关系与称呼
   一张卡 = 一条关系。参照档案稿：对象/关系/好感/知姓名 挤在同一行，
   称呼与备注各占一整行，卡底色比纸深一档，靠细线与留白分区。
   ============================================================ */
.nd-relation {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}

.rel-bar {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.rel-bar h4 {
  margin: 0;
}

.rel-count {
  font-style: normal;
  font-weight: 400;
  color: var(--cc-text-3);
}

.rel-bar .spacer {
  flex: 1 1 auto;
}

.rel-search {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0 0.5rem;
  height: 30px;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--cc-input);
  color: var(--cc-text-3);
}

.rel-search .cc-input {
  border: 0;
  background: transparent;
  padding: 0;
  height: 26px;
  width: 9rem;
}

.rel-note {
  margin: 0;
  font-size: 0.74rem;
  line-height: 1.7;
  color: var(--cc-text-3);
}

.rel-card {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: 0.8rem 0.85rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--cc-bg-soft);
}

.rel-row {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(0, 1.2fr) 96px 58px 30px;
  align-items: end;
  gap: 0.55rem;
}

.rel-field {
  display: flex;
  flex-direction: column;
  gap: 0.28rem;
  min-width: 0;
}

.rel-label {
  font-size: 0.74rem;
  letter-spacing: 0.03em;
  color: var(--cc-text-3);
}

.rel-favor .cc-input {
  text-align: center;
  font-variant-numeric: tabular-nums;
}

/* 知姓名：标签与开关同一行，和左边的输入框底边对齐 */
.rel-know {
  flex-direction: row;
  align-items: center;
  gap: 0.35rem;
  padding-bottom: 5px;
}

/* 两层称呼并排：人前一套、私下另一套，别做成上下两行让人以为二选一 */
.rel-call {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.55rem;
  align-items: end;
}

.rel-wide {
  width: 100%;
}

.rel-textarea {
  resize: vertical;
  min-height: 46px;
  line-height: 1.6;
}

/* 知姓名开关：档案稿里是金色圆钮，关掉时退成灰色 */
.rel-switch {
  width: 38px;
  height: 21px;
  padding: 2px;
  border: 0;
  border-radius: 999px;
  background: var(--cc-border-strong);
  cursor: pointer;
  transition: background 0.16s ease;
}

.rel-switch i {
  display: block;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(40, 30, 12, 0.22);
  transition: transform 0.16s ease;
}

.rel-switch.on {
  background: var(--cc-gold);
}

.rel-switch.on i {
  transform: translateX(17px);
}

.rel-del {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: transparent;
  color: var(--cc-danger);
  cursor: pointer;
}

.rel-del:hover {
  background: color-mix(in srgb, var(--cc-danger) 9%, transparent);
  border-color: color-mix(in srgb, var(--cc-danger) 35%, transparent);
}

.rel-empty {
  margin: 0.2rem 0 0;
  font-size: 0.82rem;
}

.rel-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}

@media (max-width: 720px) {
  .rel-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }

  .rel-know,
  .rel-del {
    justify-self: start;
  }
}

</style>
