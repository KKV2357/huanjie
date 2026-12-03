// =======================================================================
//  世界观分类：现代 / 古代(武侠) / 修仙(仙侠)
//
//  创角第 1 步选定的世界必须归属其中一类；后续的特质、开局物品、
//  开局伙伴、开局身份都按这个分类做筛选，避免「现代都市带着储物戒」
//  或「武侠江湖里冒出高精灵」这类串味的内容。
// =======================================================================

export type WorldGenre = '现代' | '古代' | '修仙';

/** 内容归属：'通用' 表示三种世界观下都允许出现 */
export type ContentGenre = WorldGenre | '通用';

export interface WorldGenreDef {
  key: WorldGenre;
  /** 界面上显示的完整标签 */
  label: string;
  /** 短标签，用在卡片角标 */
  short: string;
  hint: string;
  color: string;
}

export const WORLD_GENRES: WorldGenreDef[] = [
  {
    key: '现代',
    label: '现代 · 都市',
    short: '现代',
    hint: '科技、都市与当代生活；灵气复苏、赛博义体也归此类',
    color: '#3f7f96',
  },
  {
    key: '古代',
    label: '古代 · 武侠',
    short: '古代',
    hint: '王朝、江湖、镖局与内功；兵刃暗器、武学秘籍',
    color: '#8a6234',
  },
  {
    key: '修仙',
    label: '修仙 · 仙侠',
    short: '修仙',
    hint: '宗门、灵气与大道；丹符阵器、法器灵兽',
    color: '#6b5aa6',
  },
];

export const WORLD_GENRE_KEYS: WorldGenre[] = ['现代', '古代', '修仙'];

/** 创角列表的默认分组顺序：修仙在前，现代、武侠在后 */
export const WORLD_GENRE_RANK: Record<WorldGenre, number> = {
  修仙: 0,
  现代: 1,
  古代: 2,
};

/** 自定义世界表单里的选项；首项为空值占位，强制用户显式三选一 */
export const WORLD_GENRE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '', label: '请选择世界观（必选）' },
  ...WORLD_GENRES.map(g => ({ value: g.key, label: g.label })),
];

export function isWorldGenre(value: unknown): value is WorldGenre {
  return value === '现代' || value === '古代' || value === '修仙';
}

/** 兼容旧数据里的英文 / 别名写法 */
export function normalizeWorldGenre(value: unknown): WorldGenre | null {
  if (isWorldGenre(value)) return value;
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (['modern', 'city', '都市', '现代都市', '科幻', '未来'].includes(v)) return '现代';
  if (['ancient', 'wuxia', 'martial', '武侠', '江湖', '古风'].includes(v)) return '古代';
  if (['xianxia', 'cultivation', 'immortal', '仙侠', '修真', '玄幻'].includes(v)) return '修仙';
  return null;
}

export function genreLabel(genre: WorldGenre): string {
  return WORLD_GENRES.find(g => g.key === genre)?.label ?? genre;
}

export function genreColor(genre: WorldGenre): string {
  return WORLD_GENRES.find(g => g.key === genre)?.color ?? '#8a8577';
}

/**
 * 旧存档 / 云端世界 / AI 推演结果没有 genre 时按文本推断。
 * 推断不出来时回落到「修仙」——这是本项目原本的主题材。
 */
export function inferWorldGenre(input: {
  name?: string | null;
  era?: string | null;
  description?: string | null;
} | null | undefined): WorldGenre {
  if (!input) return '修仙';
  const text = `${input.name ?? ''} ${input.era ?? ''} ${(input.description ?? '').slice(0, 400)}`;

  // 先判现代特征（都市 / 科技 / 具体公元年份）
  if (/现代|都市|地球|赛博|科技|公司|互联网|网络|手机|机械|义体|霓虹|超自然管理局|公元|20\d{2}年|21\d{2}年|星际时代|觉醒者/.test(text)) {
    return '现代';
  }
  // 再判武侠特征
  if (/江湖|武侠|武林|王朝|朝廷|镖局|内功|内力|门派|掌门|科举|皇帝|大侠|剑客|客栈|捕快|县衙/.test(text)) {
    return '古代';
  }
  return '修仙';
}

/** 世界对象 -> 确定的分类（带兜底） */
export function resolveWorldGenre(world: {
  genre?: unknown;
  name?: string | null;
  era?: string | null;
  description?: string | null;
} | null | undefined): WorldGenre {
  if (!world) return '修仙';
  return normalizeWorldGenre(world.genre) ?? inferWorldGenre(world);
}

/** 内容是否允许出现在某个世界观下 */
export function isGenreCompatible(content: ContentGenre | undefined, world: WorldGenre): boolean {
  return !content || content === '通用' || content === world;
}

/** 内置世界中被移除的旧世界观（诡异 / 魔法），用于清理旧存档里的残留 */
export const REMOVED_LOCAL_WORLD_NAMES: string[] = ['魔法纪元', '诡异世界'];
