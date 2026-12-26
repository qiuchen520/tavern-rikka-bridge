export type Severity = "error" | "warning" | "info";

export type FixId =
  | "order_to_100"
  | "make_constant"
  | "delete_entry"
  | "filter_empty_keys"
  | "delete_block"
  | "delete_regex"
  | "name_entry_from_keys";

export interface FixPayload {
  lorebookId?: string;
  entryId?: string;
  blockId?: string;
  regexId?: string;
}

export type AiTarget =
  | { kind: "block"; id: string; label: string }
  | { kind: "firstMes" }
  | { kind: "entry"; lorebookId: string; entryId: string; label: string };

export interface AiFix {
  target: AiTarget;
  /** 问题描述，给模型看的 */
  problem: string;
  /** 改写建议 */
  suggestion: string;
}

/** 需要改动世界书结构的 AI 操作（不是简单换一段文字）。 */
export type AiOp =
  | {
      kind: "merge";
      lorebookId: string;
      entryIds: string[];
      problem: string;
      suggestion: string;
    }
  | {
      kind: "rekey";
      lorebookId: string;
      entryId: string;
      problem: string;
      suggestion: string;
    }
  | {
      /** 常驻改成关键词触发（AI 补关键词） */
      kind: "unpin";
      lorebookId: string;
      entryId: string;
      problem: string;
      suggestion: string;
    }
  | {
      /** 把放错字段的内容搬到另一个字段 */
      kind: "move";
      fromBlockId: string;
      fromKey: string;
      toKey: string;
      problem: string;
      suggestion: string;
    };

export interface Issue {
  id: string;
  severity: Severity;
  title: string;
  description?: string;
  location?: string;
  fixId?: FixId;
  fixPayload?: FixPayload;
  ai?: AiFix;
  aiOp?: AiOp;
}

export interface CheckResult {
  key: string;
  name: string;
  description: string;
  passed: boolean;
  summary: string;
  issues: Issue[];
  /** 是否来自 AI 体检 */
  fromAi?: boolean;
}

export function scoreOf(results: CheckResult[]): number {
  let penalty = 0;
  for (const r of results) {
    for (const i of r.issues) {
      if (i.severity === "error") penalty += 9;
      else if (i.severity === "warning") penalty += 4;
      else penalty += 1;
    }
  }
  return Math.max(0, Math.min(100, 100 - penalty));
}

export function countBySeverity(results: CheckResult[]): Record<Severity, number> {
  const c: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const r of results) for (const i of r.issues) c[i.severity] += 1;
  return c;
}
