import type { AiProvider } from "../ai/types";
import { chat, extractJson, JSON_QUOTE_RULE } from "../ai/client";
import type { LorebookEntry, WorkspaceState } from "../types/model";
import type { CheckResult, Issue } from "./types";

const MAX_ENTRIES = 60;
const SNIPPET = 160;

interface FlatEntry {
  index: number;
  lorebookId: string;
  lorebookName: string;
  entry: LorebookEntry;
}

function flatten(ws: WorkspaceState): FlatEntry[] {
  const out: FlatEntry[] = [];
  for (const lb of ws.lorebooks) {
    for (const e of lb.entries) {
      out.push({ index: out.length + 1, lorebookId: lb.id, lorebookName: lb.name, entry: e });
    }
  }
  return out;
}

interface RawFinding {
  type?: string;
  ids?: number[];
  id?: number;
  title?: string;
  description?: string;
  suggestion?: string;
}

// ============================================================
// AI 世界书体检：查重复条目 / 关键词打架 / 该合并的
// ============================================================

export async function aiWorldbookCheck(
  provider: AiProvider,
  ws: WorkspaceState,
): Promise<CheckResult> {
  const flat = flatten(ws);

  if (flat.length === 0) {
    return {
      key: "ai_worldbook",
      name: "AI 世界书体检",
      description: "重复条目 / 关键词打架 / 该合并的",
      passed: true,
      summary: "没有世界书条目，没什么可查",
      issues: [],
      fromAi: true,
    };
  }

  const shown = flat.slice(0, MAX_ENTRIES);
  const lines = shown
    .map(
      f =>
        `#${f.index} [${f.lorebookName}] ${f.entry.name || "未命名"} | 关键词: ${
          f.entry.enabled ? f.entry.keys.join(",") || "无" : "已禁用"
        } | ${f.entry.constant ? "常驻" : "触发"} | ${f.entry.content.length}字\n${f.entry.content
          .slice(0, SNIPPET)
          .replace(/\s+/g, " ")}`,
    )
    .join("\n\n");

  const prompt = `你是 SillyTavern 世界书审查专家。下面是一张角色卡的世界书条目清单（共 ${flat.length} 条${
    flat.length > MAX_ENTRIES ? `，只给出前 ${MAX_ENTRIES} 条` : ""
  }）。

【条目清单】
${lines}

请找出下面三类问题：

1. **内容重复 / 高度相似** → 两条说的其实是一回事，应该合并（type: "merge"，ids 填要合并的编号）
2. **关键词打架** → 某个关键词会同时命中多个条目、或关键词互为包含（比如「图书」和「图书馆」）、
   或用了「世界」「系统」这种一抓一大把的通用词（type: "rekey"，id 填要改的条目编号）
3. **条目拆得太碎** → 明明该写在一起的内容被拆成好几条（type: "merge"）
4. **常驻条目没必要常驻** → 这条内容只有聊到相关话题时才用得上，每轮都注入纯属浪费（type: "unpin"）

输出 JSON 数组，没有问题就输出 []：
[
  {
    "type": "merge",
    "ids": [3, 7],
    "title": "一句话说清是什么问题",
    "description": "为什么该合并",
    "suggestion": "合并后应该保留哪些信息"
  },
  {
    "type": "rekey",
    "id": 5,
    "title": "一句话说清是什么问题",
    "description": "为什么这个关键词不行",
    "suggestion": "应该换成什么样的关键词"
  },
  {
    "type": "unpin",
    "id": 9,
    "title": "一句话说清为什么不用常驻",
    "description": "这条什么时候才会用到",
    "suggestion": "应该用什么关键词去触发它"
  }
]`;

  const raw = await chat(
    provider,
    [
      { role: "system", content: "你是世界书设计专家，专门查重复和关键词冲突。" + JSON_QUOTE_RULE },
      { role: "user", content: prompt },
    ],
    { temperature: 0.3, label: "AI 世界书体检" },
  );

  const parsed = extractJson<RawFinding[]>(raw);
  const findings = Array.isArray(parsed) ? parsed : [];

  const issues: Issue[] = [];
  const byIndex = new Map<number, FlatEntry>(flat.map(f => [f.index, f]));

  findings.forEach(f => {
    if (!f) return;

    if (f.type === "merge" && Array.isArray(f.ids)) {
      const hits = f.ids.map(n => byIndex.get(Number(n))).filter((x): x is FlatEntry => !!x);
      const sameBook = hits.every(h => h.lorebookId === hits[0]?.lorebookId);
      if (hits.length >= 2 && sameBook) {
        issues.push({
          id: `aiwb:merge:${hits.map(h => h.index).join("-")}`,
          severity: "warning",
          title: f.title || `${hits.length} 个条目可以合并`,
          description: `${f.description || ""}${f.suggestion ? `\n建议：${f.suggestion}` : ""}`,
          location: hits.map(h => h.entry.name || "未命名").join(" + "),
          aiOp: {
            kind: "merge",
            lorebookId: hits[0].lorebookId,
            entryIds: hits.map(h => h.entry.id),
            problem: f.description || "条目内容重复",
            suggestion: f.suggestion || "合并保留所有有用信息",
          },
        });
        return;
      }
    }

    if (f.type === "unpin" && f.id != null) {
      const hit = byIndex.get(Number(f.id));
      if (hit && hit.entry.constant) {
        issues.push({
          id: `aiwb:unpin:${hit.index}`,
          severity: "warning",
          title: f.title || `条目「${hit.entry.name || "未命名"}」没必要常驻`,
          description: `${f.description || ""}${f.suggestion ? `\n建议：${f.suggestion}` : ""}`,
          location: `《${hit.lorebookName}》${hit.entry.name || "未命名"}`,
          aiOp: {
            kind: "unpin",
            lorebookId: hit.lorebookId,
            entryId: hit.entry.id,
            problem: f.description || "这条不必每轮都注入",
            suggestion: f.suggestion || "给它几个能准确命中的关键词，改成关键词触发",
          },
        });
        return;
      }
    }

    if (f.type === "rekey" && f.id != null) {
      const hit = byIndex.get(Number(f.id));
      if (hit) {
        issues.push({
          id: `aiwb:rekey:${hit.index}`,
          severity: "warning",
          title: f.title || `条目「${hit.entry.name || "未命名"}」的关键词有问题`,
          description: `${f.description || ""}${f.suggestion ? `\n建议：${f.suggestion}` : ""}`,
          location: `《${hit.lorebookName}》${hit.entry.name || "未命名"}`,
          aiOp: {
            kind: "rekey",
            lorebookId: hit.lorebookId,
            entryId: hit.entry.id,
            problem: f.description || "关键词冲突",
            suggestion: f.suggestion || "换成更精确、不会撞车的关键词",
          },
        });
      }
    }
  });

  return {
    key: "ai_worldbook",
    name: "AI 世界书体检",
    description: "重复条目 / 关键词打架 / 该合并的",
    passed: issues.length === 0,
    summary: issues.length === 0 ? "没发现重复或打架的条目" : `发现 ${issues.length} 处可以优化`,
    issues,
    fromAi: true,
  };
}

// ============================================================
// 合并条目
// ============================================================

export interface MergedEntry {
  name: string;
  keys: string[];
  content: string;
}

export async function aiMergeEntries(
  provider: AiProvider,
  entries: LorebookEntry[],
  suggestion: string,
): Promise<MergedEntry> {
  const blocks = entries
    .map(
      (e, i) =>
        `【条目 ${i + 1}】\n名字：${e.name || "未命名"}\n关键词：${e.keys.join(", ") || "无"}\n内容：\n${e.content}`,
    )
    .join("\n\n");

  const prompt = `请把下面几个世界书条目合并成一条。

${blocks}

【合并建议】
${suggestion || "保留所有有用的信息，去掉重复的表述"}

要求：
- 名字要能涵盖全部内容
- 关键词取并集，去掉重复的和过于通用的
- 内容合并成一段通顺的设定，不要重复说同一件事
- 只输出 JSON，不要其他文字：
{ "name": "合并后的名字", "keys": ["关键词1", "关键词2"], "content": "合并后的内容" }`;

  const raw = await chat(
    provider,
    [
      { role: "system", content: "你是世界书编辑，负责把重复条目合并成一条。" + JSON_QUOTE_RULE },
      { role: "user", content: prompt },
    ],
    { temperature: 0.4, label: "AI 合并条目" },
  );

  const parsed = extractJson<Partial<MergedEntry>>(raw);
  if (!parsed || !parsed.content) throw new Error("模型没给出可用的合并结果");

  return {
    name: String(parsed.name ?? entries[0]?.name ?? "合并条目"),
    keys: Array.isArray(parsed.keys) ? parsed.keys.map(String).filter(Boolean) : [],
    content: String(parsed.content),
  };
}

// ============================================================
// 重写关键词
// ============================================================

export async function aiSuggestKeys(
  provider: AiProvider,
  entry: LorebookEntry,
  allKeys: string[],
  problem: string,
  suggestion: string,
): Promise<string[]> {
  const prompt = `请给下面这个世界书条目重新设计关键词。

【条目名】${entry.name || "未命名"}
【现有关键词】${entry.keys.join(", ") || "无"}
【条目内容】
${entry.content.slice(0, 1200)}

【全部条目在用的关键词（避免撞车）】
${allKeys.slice(0, 200).join(", ")}

【问题】
${problem || "关键词冲突"}

【建议】
${suggestion || "换成更精确的词"}

要求：
- 2~6 个关键词，具体、能从聊天内容里自然出现
- 不要和上面已有的关键词重复，也不要用「世界」「系统」这种通用词
- 不要彼此包含（比如同时给「图书」和「图书馆」）
- 只输出 JSON 数组：["关键词1", "关键词2"]`;

  const raw = await chat(
    provider,
    [
      { role: "system", content: "你是世界书关键词设计专家，只输出 JSON 数组。" + JSON_QUOTE_RULE },
      { role: "user", content: prompt },
    ],
    { temperature: 0.4, label: "AI 重设关键词" },
  );

  const parsed = extractJson<string[]>(raw);
  if (!Array.isArray(parsed)) throw new Error("模型没给出可用的关键词");
  const keys = parsed.map(String).map(s => s.trim()).filter(Boolean);
  if (keys.length === 0) throw new Error("模型给的关键词是空的");
  return keys;
}

/** 收集当前工作区里所有在用的关键词（给重写关键词时做参照）。 */
export function allKeysOf(ws: WorkspaceState, exceptEntryId?: string): string[] {
  const set = new Set<string>();
  for (const lb of ws.lorebooks) {
    for (const e of lb.entries) {
      if (e.id === exceptEntryId) continue;
      for (const k of e.keys) if (k.trim()) set.add(k.trim());
    }
  }
  return Array.from(set);
}
