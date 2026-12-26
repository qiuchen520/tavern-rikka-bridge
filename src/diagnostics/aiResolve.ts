import type { AiProvider } from "../ai/types";
import type { LorebookEntry, WorkspaceState } from "../types/model";
import type { Issue } from "./types";
import { aiRewrite, applyAiText, targetLabel, targetText } from "./aiChecks";
import { aiMergeEntries, aiSuggestKeys, allKeysOf } from "./aiWorldbook";
import { aiMoveContent } from "./aiStructure";

export interface ResolvedAiIssue {
  ws: WorkspaceState;
  /** 右侧预览里显示的东西 */
  preview: string;
  /** 撤销栈里显示的操作名 */
  label: string;
}

/** 拿到这条 AI 问题作用对象的原文（弹窗左半边）。 */
export function originalFor(ws: WorkspaceState, issue: Issue): string {
  if (issue.ai) return targetText(ws, issue.ai.target);

  const op = issue.aiOp;
  if (!op) return "";

  // 搬移类：看的是源设定块
  if (op.kind === "move") {
    const b = ws.systemPromptBlocks.find(x => x.id === op.fromBlockId);
    return b ? b.content : "";
  }

  const lb = ws.lorebooks.find(l => l.id === op.lorebookId);
  if (!lb) return "";

  if (op.kind === "merge") {
    return op.entryIds
      .map(id => lb.entries.find(e => e.id === id))
      .filter((e): e is LorebookEntry => !!e)
      .map(e => `【${e.name || "未命名"}】\n关键词：${e.keys.join(", ") || "无"}\n\n${e.content}`)
      .join("\n\n————————\n\n");
  }

  const e = lb.entries.find(x => x.id === op.entryId);
  return e ? `【${e.name || "未命名"}】\n关键词：${e.keys.join(", ") || "无"}\n\n${e.content}` : "";
}

function mergeIntoWorkspace(
  ws: WorkspaceState,
  lorebookId: string,
  ids: string[],
  merged: { name: string; keys: string[]; content: string },
): WorkspaceState {
  return {
    ...ws,
    lorebooks: ws.lorebooks.map(lb => {
      if (lb.id !== lorebookId) return lb;
      const keepId = ids[0];
      const entries = lb.entries
        .filter(e => !ids.includes(e.id) || e.id === keepId)
        .map(e =>
          e.id === keepId ? { ...e, name: merged.name, keys: merged.keys, content: merged.content } : e,
        );
      return { ...lb, entries };
    }),
  };
}

/** 跑一次 AI，把这条问题解决掉，返回新的工作区。 */
export async function resolveAiIssue(
  provider: AiProvider,
  ws: WorkspaceState,
  issue: Issue,
): Promise<ResolvedAiIssue | null> {
  // 1) 纯文本改写
  if (issue.ai) {
    const fix = issue.ai;
    const text = await aiRewrite(
      provider,
      targetText(ws, fix.target),
      targetLabel(fix.target),
      fix.problem,
      fix.suggestion,
    );
    return {
      ws: applyAiText(ws, fix.target, text),
      preview: text,
      label: `AI 改写「${targetLabel(fix.target)}」`,
    };
  }

  const op = issue.aiOp;
  if (!op) return null;

  // 2) 把放错字段的内容搬到另一个字段
  if (op.kind === "move") {
    const fromBlock = ws.systemPromptBlocks.find(b => b.id === op.fromBlockId);
    if (!fromBlock) return null;
    const toExisting = ws.systemPromptBlocks.find(b => b.key === op.toKey);

    const moved = await aiMoveContent(
      provider,
      fromBlock.label || op.fromKey,
      op.toKey,
      fromBlock.content,
      toExisting?.content ?? "",
      op.problem,
      op.suggestion,
    );

    const nextBlocks = ws.systemPromptBlocks.map(b =>
      b.id === fromBlock.id ? { ...b, content: moved.from } : b,
    );
    const target = nextBlocks.find(b => b.key === op.toKey);
    const withTarget = target
      ? nextBlocks.map(b => (b.key === op.toKey ? { ...b, content: moved.to } : b))
      : [
          ...nextBlocks,
          {
            id: `${op.toKey}-${Date.now().toString(36)}`,
            key: op.toKey,
            label: op.toKey,
            content: moved.to,
            enabled: true,
          },
        ];

    return {
      ws: { ...ws, systemPromptBlocks: withTarget },
      preview: moved.to,
      label: `把「${fromBlock.label || op.fromKey}」的内容搬到「${op.toKey}」`,
    };
  }

  const lb = ws.lorebooks.find(l => l.id === op.lorebookId);
  if (!lb) return null;

  // 3) 合并重复条目
  if (op.kind === "merge") {
    const entries = op.entryIds
      .map(id => lb.entries.find(e => e.id === id))
      .filter((e): e is LorebookEntry => !!e);
    if (entries.length < 2) return null;

    const merged = await aiMergeEntries(provider, entries, op.suggestion);
    return {
      ws: mergeIntoWorkspace(ws, op.lorebookId, op.entryIds, merged),
      preview: `【${merged.name}】\n关键词：${merged.keys.join(", ")}\n\n${merged.content}`,
      label: `合并 ${entries.length} 个条目 →「${merged.name}」`,
    };
  }

  // 4) 常驻 → 关键词触发（先让 AI 补关键词）
  if (op.kind === "unpin") {
    const entry = lb.entries.find(e => e.id === op.entryId);
    if (!entry) return null;

    const keys = await aiSuggestKeys(
      provider,
      entry,
      allKeysOf(ws, entry.id),
      op.problem || "这条常驻占着上下文，改成关键词触发更好",
      op.suggestion || "生成几个能准确命中这条的关键词",
    );

    return {
      ws: {
        ...ws,
        lorebooks: ws.lorebooks.map(l =>
          l.id !== op.lorebookId
            ? l
            : {
                ...l,
                entries: l.entries.map(e =>
                  e.id === op.entryId ? { ...e, constant: false, selective: false, keys } : e,
                ),
              },
        ),
      },
      preview: `关键词：${keys.join(", ")}\n\n改成「关键词触发」——不再每轮常驻，聊到才注入\n\n${entry.content}`,
      label: `把「${entry.name || "未命名"}」改成关键词触发`,
    };
  }

  // 5) 重设关键词
  const entry = lb.entries.find(e => e.id === op.entryId);
  if (!entry) return null;

  const keys = await aiSuggestKeys(
    provider,
    entry,
    allKeysOf(ws, entry.id),
    op.problem,
    op.suggestion,
  );

  return {
    ws: {
      ...ws,
      lorebooks: ws.lorebooks.map(l =>
        l.id !== op.lorebookId
          ? l
          : { ...l, entries: l.entries.map(e => (e.id === op.entryId ? { ...e, keys } : e)) },
      ),
    },
    preview: `关键词：${keys.join(", ")}\n\n（条目内容不变）\n\n${entry.content}`,
    label: `重设「${entry.name || "未命名"}」的关键词`,
  };
}
