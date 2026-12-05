/**
 * 领域注册表
 *
 * 每个领域声明自己的根路径、可写路径规则与不变量。
 * 注册表在**启动时**校验一批结构性问题（重复 id、根路径重叠、模式非法），
 * 有问题直接抛错 —— 把「运行到某一步才发现的静默错乱」提前到启动期暴露。
 */

import { type PathRule, isValidPattern, matchPattern } from './pathRule';

export interface Invariant {
  readonly id: string;
  readonly label: string;
  /** 通过返回 undefined，失败返回问题描述 */
  check(state: unknown): string | undefined;
}

export interface DomainSpec {
  /** 唯一 id，例如 '角色.属性' */
  readonly id: string;
  /** 中文名，用于日志与错误提示 */
  readonly label: string;
  /** 领域根路径，例如 ['角色', '属性'] */
  readonly root: readonly string[];
  /** 可写路径规则；deny 规则无论顺序都优先 */
  readonly rules: readonly PathRule[];
  /** 提交后必须成立的不变量 */
  readonly invariants?: readonly Invariant[];
}

export interface ResolvedRule {
  readonly domain: DomainSpec;
  readonly rule: PathRule;
  /** `*` 捕获到的段 */
  readonly captures: readonly string[];
}

export interface InvariantFailure {
  readonly id: string;
  readonly label: string;
  readonly problem: string;
}

export interface Registry {
  readonly domains: readonly DomainSpec[];
  /** 按完整路径找归属领域与命中规则；找不到领域返回 undefined */
  resolve(path: readonly string[]): ResolvedRule | undefined;
  /** 运行所有不变量，返回失败项 */
  checkInvariants(state: unknown): InvariantFailure[];
}

export class RegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RegistryError';
  }
}

function isPrefix(prefix: readonly string[], path: readonly string[]): boolean {
  if (prefix.length > path.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (prefix[i] !== path[i]) return false;
  }
  return true;
}

function pickRule(
  rules: readonly PathRule[],
  relative: readonly string[]
): { rule: PathRule; captures: readonly string[] } | undefined {
  for (const rule of rules) {
    const captures = matchPattern(rule.pattern, relative);
    if (captures !== undefined) return { rule, captures };
  }
  return undefined;
}

export function createRegistry(domains: readonly DomainSpec[]): Registry {
  const ids = new Set<string>();
  const roots: { id: string; root: readonly string[] }[] = [];
  const invariantIds = new Set<string>();

  for (const domain of domains) {
    if (!domain.id) throw new RegistryError('领域缺少 id');
    if (ids.has(domain.id)) throw new RegistryError(`领域 id 重复：${domain.id}`);
    ids.add(domain.id);

    const root = domain.root.map((s) => s.trim()).filter(Boolean);
    if (root.length === 0) throw new RegistryError(`${domain.id} 的 root 不能为空`);

    for (const other of roots) {
      if (isPrefix(other.root, root) || isPrefix(root, other.root)) {
        throw new RegistryError(
          `领域根路径重叠：${other.id}(${other.root.join('.')}) 与 ${domain.id}(${root.join('.')})`
        );
      }
    }
    roots.push({ id: domain.id, root });

    domain.rules.forEach((rule, index) => {
      if (!isValidPattern(rule.pattern)) {
        throw new RegistryError(
          `${domain.id} 的第 ${index} 条规则模式非法：${rule.pattern}（** 只能出现在末尾）`
        );
      }
    });

    for (const inv of domain.invariants ?? []) {
      if (invariantIds.has(inv.id)) throw new RegistryError(`不变量 id 重复：${inv.id}`);
      invariantIds.add(inv.id);
    }
  }

  // 根路径长的优先，保证 角色.属性 抢在 角色 前面
  const ordered = [...domains].sort((a, b) => b.root.length - a.root.length);

  return {
    domains,

    resolve(path) {
      const domain = ordered.find((d) => isPrefix(d.root, path));
      if (!domain) return undefined;

      const relative = path.slice(domain.root.length);

      // deny 优先：规则书写顺序不影响安全性
      const deny = pickRule(
        domain.rules.filter((r) => r.deny === true),
        relative
      );
      if (deny) return { domain, rule: deny.rule, captures: deny.captures };

      const allow = pickRule(
        domain.rules.filter((r) => r.deny !== true),
        relative
      );
      if (allow) return { domain, rule: allow.rule, captures: allow.captures };

      // 没被任何规则覆盖 = 不可写。默认拒绝比默认放开安全。
      return {
        domain,
        rule: {
          pattern: relative.join('.'),
          deny: true,
          reason: `${domain.label} 未开放路径「${relative.join('.') || '(根)'}」的写入`,
        },
        captures: [],
      };
    },

    checkInvariants(state) {
      const failures: InvariantFailure[] = [];
      for (const domain of domains) {
        for (const inv of domain.invariants ?? []) {
          const problem = inv.check(state);
          if (problem) failures.push({ id: inv.id, label: inv.label, problem });
        }
      }
      return failures;
    },
  };
}
