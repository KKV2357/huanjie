/**
 * 行动类型 → 行动队列文案。功法 / 物品页的「通知 AI」按钮统一从这里取文案，
 * 提示词统一重构时只改这一处（docs/功能页重写规格.md 第 17 章）。
 */
import { useActionQueueStore } from '@/app/stores/actionQueueStore';

type Builder = (name: string, extra?: Record<string, unknown>) => { itemType: string; description: string };

export const ACTION_TEXTS: Record<string, Builder> = {
  cultivate: (n) => ({ itemType: '功法', description: `开始修炼《${n}》，提升功法熟练度` }),
  secluded_cultivation: (n) => ({ itemType: '闭关', description: `进入闭关状态，专心修炼《${n}》，效率大幅提升` }),
  deep_cultivation: (n, x) => ({ itemType: '功法', description: `深修《${n}》${x?.days ?? 1}天` }),
  breakthrough: (n) => ({ itemType: '突破', description: `尝试突破《${n}》的当前境界，进入更高层次` }),
  draw_talisman: (n) => ({ itemType: '符篆', description: `备好符纸符墨，把「${n}」画成符篆收起来（画符也算把那门法术施展一次，熟练度与使用次数各加一）` }),
};

/** 行动队列里的 type：深修记为 cultivate（与旧版一致） */
const QUEUE_TYPE: Record<string, string> = {
  draw_talisman: 'custom',
  deep_cultivation: 'cultivate',
};

export function queueGameAction(kind: keyof typeof ACTION_TEXTS, name = '', extra?: Record<string, unknown>) {
  const text = ACTION_TEXTS[kind](name, extra);
  useActionQueueStore().addAction({
    type: (QUEUE_TYPE[kind] || kind) as any,
    itemName: name || text.itemType,
    itemType: text.itemType,
    description: text.description,
  });
  return text.description;
}
