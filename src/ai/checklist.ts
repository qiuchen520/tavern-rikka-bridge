import type { AiProvider, ChatImage } from "./types";
import { chat, extractJson, JSON_QUOTE_RULE } from "./client";
import type { WorkspaceState } from "../types/model";
import { applyChatEdit, currentTextFor } from "./chat";
import type { ChatEdit } from "./chat";
import { buildCardContext } from "./generate";

export type ItemStatus = "done" | "skip" | "manual" | "error";

export interface ChecklistDiff {
  target: string;
  label: string;
  before: string;
  after: string;
}

export interface ChecklistRun {
  index: number;
  item: string;
  status: ItemStatus;
  summary: string;
  diffs: ChecklistDiff[];
  /** 用户是否已经点过「通过」 */
  approved?: boolean;
  /** 是否已被撤回 */
  reverted?: boolean;
}

/** 把用户粘进来的清单按行拆成条目。 */
export function parseChecklist(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:[-*•·]|\d+[.、)]|（\d+）|\(\d+\))\s*/, "").trim())
    .filter(l => l.length >= 2)
    // 去掉明显是标题的行
    .filter(l => !/^[#【\[]/.test(l));
}

interface RawResult {
  index?: number;
  status?: string;
  summary?: string;
  edits?: { target?: string; content?: string; find?: string }[];
}

const EDIT_RULES = `【你可以直接改这张卡】
每条如果有要改的地方，用 edits 给出改动：
- target 只能是：first_mes / block:description / block:personality / block:scenario /
  block:mes_example / block:system_prompt / entry:条目名字 / add:alternate
- content 必须是改完之后的【完整内容】，不是 diff
- 一条清单最多 3 个 edits`;

const BATCH = 6;

function buildPrompt(ws: WorkspaceState, chunk: string[]): string {
  const lines = chunk.map((t, i) => `${i}. ${t}`).join("\n");
  return `你是角色卡改写执行器。下面是一份修改清单里的 ${chunk.length} 条，请逐条执行。

【当前角色卡】
${buildCardContext(ws)}

【要执行的清单条目】
${lines}

${EDIT_RULES}

逐条判断：
- done：已经在 edits 里给出改法
- skip：这张卡里没有相关内容，跳过（summary 说一句为什么）
- manual：需要用户自己决定，给不出安全的自动改法

只输出 JSON 数组，长度顺序必须和上面一一对应：
[
  {"index": 0, "status": "done", "summary": "一句话说清改了什么", "edits": [{"target":"block:personality","content":"……"}]},
  {"index": 1, "status": "skip", "summary": "卡里没有这一项"}
]`;
}

export interface ProgressFn {
  (done: number, total: number, label: string): void;
}

/** 按清单逐条执行。返回每条的结果 + 最终工作区。 */
export async function runChecklist(
  provider: AiProvider,
  ws: WorkspaceState,
  items: string[],
  onProgress: ProgressFn,
  onState: (next: WorkspaceState) => void,
): Promise<{ results: ChecklistRun[]; finalWs: WorkspaceState }> {
  let cur = ws;
  const results: ChecklistRun[] = [];

  for (let start = 0; start < items.length; start += BATCH) {
    const chunk = items.slice(start, start + BATCH);
    onProgress(start, items.length, `第 ${start + 1}~${start + chunk.length} 条`);

    let parsed: RawResult[] = [];
    try {
      const raw = await chat(
        provider,
        [
          { role: "system", content: "你是角色卡改写执行器，只输出 JSON 数组。" + JSON_QUOTE_RULE },
          { role: "user", content: buildPrompt(cur, chunk) },
        ],
        { temperature: 0.3, label: `清单执行 ${start + 1}-${start + chunk.length}` },
      );
      const got = extractJson<RawResult[]>(raw);
      parsed = Array.isArray(got) ? got : [];
    } catch (e) {
      for (let i = 0; i < chunk.length; i++) {
        results.push({
          index: start + i,
          item: chunk[i],
          status: "error",
          summary: "AI 调用失败：" + (e as Error).message,
          diffs: [],
        });
      }
      continue;
    }

    for (let i = 0; i < chunk.length; i++) {
      const item = chunk[i];
      const r = parsed.find(x => Number(x?.index) === i) ?? null;

      if (!r) {
        results.push({
          index: start + i,
          item,
          status: "error",
          summary: "AI 没返回这一条的结果",
          diffs: [],
        });
        continue;
      }

      const rawStatus = (r.status ?? "").toLowerCase();
      const status: ItemStatus =
        rawStatus === "done" || rawStatus === "skip" || rawStatus === "manual" ? rawStatus : "skip";

      const diffs: ChecklistDiff[] = [];

      if (status === "done" && Array.isArray(r.edits)) {
        for (const e of r.edits.slice(0, 3)) {
          if (!e || !e.target || typeof e.content !== "string" || !e.content.trim()) continue;
          const edit: ChatEdit = {
            target: e.target,
            content: e.content,
            find: typeof e.find === "string" && e.find.trim() ? e.find : undefined,
            label: e.target,
          };
          const before = edit.find ?? currentTextFor(cur, edit);
          const next = applyChatEdit(cur, edit);
          if (!next) continue;
          cur = next;
          diffs.push({ target: e.target, label: edit.label, before, after: e.content });
        }
      }

      results.push({
        index: start + i,
        item,
        status: diffs.length > 0 ? "done" : status,
        summary: r.summary || (status === "done" ? "已改" : ""),
        diffs,
      });
    }

    onState(cur);
  }

  onProgress(items.length, items.length, "完成");
  return { results, finalWs: cur };
}

/** 把某一条清单的改动撤回（内容还原成改动前）。 */
export function revertDiffs(ws: WorkspaceState, diffs: ChecklistDiff[]): WorkspaceState {
  let cur = ws;
  for (const d of diffs) {
    if (d.target === "first_mes") {
      cur = { ...cur, characterFirstMes: d.before };
    } else if (d.target.startsWith("block:")) {
      const key = d.target.slice(6);
      cur = {
        ...cur,
        systemPromptBlocks: cur.systemPromptBlocks.map(b =>
          b.key === key ? { ...b, content: d.before } : b,
        ),
      };
    } else if (d.target.startsWith("entry:")) {
      const name = d.target.slice(6).trim();
      cur = {
        ...cur,
        lorebooks: cur.lorebooks.map(lb => ({
          ...lb,
          entries: lb.entries.map(e => (e.name.trim() === name ? { ...e, content: d.before } : e)),
        })),
      };
    } else if (d.target === "add:alternate") {
      cur = { ...cur, characterAlternateGreetings: cur.characterAlternateGreetings.slice(0, -1) };
    }
  }
  return cur;
}

// ============================================================
// 从图片里读清单
// ============================================================

export async function extractItemsFromImages(
  provider: AiProvider,
  images: ChatImage[],
): Promise<string[]> {
  if (images.length === 0) throw new Error("没有图片");

  const raw = await chat(
    provider,
    [
      { role: "system", content: "你负责把图片里的清单誊写下来，只输出 JSON 字符串数组。" },
      {
        role: "user",
        content:
          "这些是我要改的内容清单的截图。请把里面每一条逐行抄下来：一行一条，不要改写、不要合并、不要漏。\n" +
          "只输出 JSON 字符串数组，例如 [\"把 personality 精简成两行\",\"开场白加个雨夜氛围\"]",
        images,
      },
    ],
    { temperature: 0.1, label: "识别图片清单" },
  );

  const parsed = extractJson<string[]>(raw);
  if (Array.isArray(parsed)) {
    return parsed.map(String).map(t => t.trim()).filter(Boolean);
  }

  // 模型没给 JSON 就按行硬拆
  return raw
    .split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:[-*•·]|\d+[.、)])\s*/, "").trim())
    .filter(l => l.length >= 2);
}
