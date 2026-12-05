/**
 * 功法逐层加成的分配曲线，全项目唯一一份。
 *
 * 【第 65 轮改】第一层从 60% 降到 **30%**，剩下的 70% 由后面各层平分。
 * 层数按「节点数」算，即 `总层数`（本身就含修满才进的大成层）：
 *   2 层书共 20% → 6 / 14
 *   4 层书共 20% → 6 / 4.6 / 4.6 / 4.8
 *   6 层书共 20% → 6 / 2.8 × 5
 *   10 层书共 20% → 6 / 1.5 × 8 + 2
 *
 * 属性加成和修炼速度都从这里取，免得两处各写一套对不上。零依赖，可进冒烟测试。
 */

/** 第一层占整样的比例 */
export const FIRST_LAYER_SHARE = 0.3;

const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * 把总量拆成「第一层 30% + 其余平分 70%」。
 * 除不尽时零头补最后一层，保证各层之和等于总量，不出现 12+4+3.9=19.9。
 *
 * @param total 这一样属性全书的总量，已过额度约束
 * @param layerCount 节点数（= 总层数，含大成层）
 */
export function firstLayerHeavyCurve(total: unknown, layerCount: unknown): number[] {
  const n = Math.max(1, Math.floor(Number(layerCount)) || 1);
  const sum = Math.max(0, Number(total) || 0);
  if (!(sum > 0)) return Array.from({ length: n }, () => 0);
  if (n === 1) return [round1(sum)];

  const head = round1(sum * FIRST_LAYER_SHARE);
  const remain = round1(sum - head);
  const each = Math.floor((remain / (n - 1)) * 10) / 10;
  const curve: number[] = [head];
  let given = 0;
  for (let i = 1; i < n; i += 1) {
    const v = i === n - 1 ? round1(remain - given) : each;
    given = round1(given + v);
    curve.push(v);
  }
  return curve;
}

/** 同一曲线，但直接给出「修到第 layer 层时的累计值」（1-based） */
export function cumulativeOfCurve(curve: readonly number[], layer: number): number {
  const cap = Math.max(0, Math.min(curve.length, Math.floor(Number(layer)) || 0));
  let sum = 0;
  for (let i = 0; i < cap; i += 1) sum = round1(sum + (curve[i] ?? 0));
  return sum;
}
