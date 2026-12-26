import type { LorebookEntry, WorkspaceState } from "../types/model";
import type { CheckResult, FixId, FixPayload } from "./types";

export interface FixOutcome {
  ws: WorkspaceState;
  label: string;
}

function findEntry(ws: WorkspaceState, lbId: string | undefined, entryId: string | undefined): LorebookEntry | null {
  if (!lbId || !entryId) return null;
  const lb = ws.lorebooks.find(l => l.id === lbId);
  if (!lb) return null;
  return lb.entries.find(e => e.id === entryId) ?? null;
}

function replaceEntry(ws: WorkspaceState, lbId: string, entryId: string, next: LorebookEntry): WorkspaceState {
  return {
    ...ws,
    lorebooks: ws.lorebooks.map(lb =>
      lb.id !== lbId
        ? lb
        : { ...lb, entries: lb.entries.map(e => (e.id === entryId ? next : e)) },
    ),
  };
}

function removeEntry(ws: WorkspaceState, lbId: string, entryId: string): WorkspaceState {
  return {
    ...ws,
    lorebooks: ws.lorebooks.map(lb =>
      lb.id !== lbId ? lb : { ...lb, entries: lb.entries.filter(e => e.id !== entryId) },
    ),
  };
}

/** 应用一条规则修复，返回新的工作区；没有实际变化就返回 null。 */
export function applyFix(ws: WorkspaceState, fixId: FixId, payload: FixPayload): FixOutcome | null {
  const { lorebookId, entryId } = payload;

  switch (fixId) {
    case "order_to_100": {
      const e = findEntry(ws, lorebookId, entryId);
      if (!e || e.insertionOrder === 100) return null;
      return {
        ws: replaceEntry(ws, lorebookId!, entryId!, { ...e, insertionOrder: 100 }),
        label: `把「${e.name || "未命名"}」的优先级改成 100`,
      };
    }

    case "make_constant": {
      const e = findEntry(ws, lorebookId, entryId);
      if (!e || e.constant) return null;
      return {
        ws: replaceEntry(ws, lorebookId!, entryId!, { ...e, constant: true, selective: false }),
        label: `把「${e.name || "未命名"}」改成常驻`,
      };
    }

    case "filter_empty_keys": {
      const e = findEntry(ws, lorebookId, entryId);
      if (!e) return null;
      const cleaned = e.keys.filter(k => k.trim());
      if (cleaned.length === e.keys.length) return null;
      return {
        ws: replaceEntry(ws, lorebookId!, entryId!, { ...e, keys: cleaned }),
        label: `清掉「${e.name || "未命名"}」里的空关键词`,
      };
    }

    case "name_entry_from_keys": {
      const e = findEntry(ws, lorebookId, entryId);
      if (!e || e.name.trim()) return null;
      const name = e.keys[0] || "未命名条目";
      return {
        ws: replaceEntry(ws, lorebookId!, entryId!, { ...e, name }),
        label: `给条目起名叫「${name}」`,
      };
    }

    case "delete_entry": {
      const e = findEntry(ws, lorebookId, entryId);
      if (!e) return null;
      return {
        ws: removeEntry(ws, lorebookId!, entryId!),
        label: `删除空条目「${e.name || "未命名"}」`,
      };
    }

    case "delete_block": {
      const b = ws.systemPromptBlocks.find(x => x.id === payload.blockId);
      if (!b) return null;
      return {
        ws: { ...ws, systemPromptBlocks: ws.systemPromptBlocks.filter(x => x.id !== b.id) },
        label: `删除空设定块「${b.label || b.key}」`,
      };
    }

    case "delete_regex": {
      const r = ws.regexEntries.find(x => x.id === payload.regexId);
      if (!r) return null;
      return {
        ws: { ...ws, regexEntries: ws.regexEntries.filter(x => x.id !== r.id) },
        label: `删除空规则「${r.name || "未命名"}」`,
      };
    }

    default:
      return null;
  }
}

export interface BatchFixOutcome {
  ws: WorkspaceState;
  fixed: number;
  labels: string[];
}

/** 把所有能自动修的规则问题一次修完（按顺序，每条基于上一条的结果）。 */
export function applyAllFixes(ws: WorkspaceState, results: CheckResult[]): BatchFixOutcome {
  let cur = ws;
  const labels: string[] = [];

  for (const r of results) {
    for (const issue of r.issues) {
      if (!issue.fixId) continue;
      const out = applyFix(cur, issue.fixId, issue.fixPayload ?? {});
      if (out) {
        cur = out.ws;
        labels.push(out.label);
      }
    }
  }

  return { ws: cur, fixed: labels.length, labels };
}
