import type { AiProvider } from "../ai/types";
import { chat, extractJson, JSON_QUOTE_RULE } from "../ai/client";
import type { WorkspaceState } from "../types/model";
import { blockText } from "./checks";
import type { AiTarget, CheckResult, Issue } from "./types";

// ============================================================
// 取 / 写目标文本
// ============================================================

export function targetText(ws: WorkspaceState, target: AiTarget): string {
  switch (target.kind) {
    case "firstMes":
      return ws.characterFirstMes;
    case "block":
      return ws.systemPromptBlocks.find(b => b.id === target.id)?.content ?? "";
    case "entry": {
      const lb = ws.lorebooks.find(l => l.id === target.lorebookId);
      return lb?.entries.find(e => e.id === target.entryId)?.content ?? "";
    }
  }
}

export function targetLabel(target: AiTarget): string {
  switch (target.kind) {
    case "firstMes":
      return "主开场白";
    case "block":
      return target.label;
    case "entry":
      return `世界书条目 · ${target.label}`;
  }
}

export function applyAiText(ws: WorkspaceState, target: AiTarget, text: string): WorkspaceState {
  switch (target.kind) {
    case "firstMes":
      return { ...ws, characterFirstMes: text };
    case "block":
      return {
        ...ws,
        systemPromptBlocks: ws.systemPromptBlocks.map(b =>
          b.id === target.id ? { ...b, content: text } : b,
        ),
      };
    case "entry":
      return {
        ...ws,
        lorebooks: ws.lorebooks.map(lb =>
          lb.id !== target.lorebookId
            ? lb
            : {
                ...lb,
                entries: lb.entries.map(e =>
                  e.id === target.entryId ? { ...e, content: text } : e,
                ),
              },
        ),
      };
  }
}

// ============================================================
// AI 体检：四大字段一致性
// ============================================================

interface RawConflict {
  field?: string;
  conflict_with?: string;
  title?: string;
  description?: string;
  fix_suggestion?: string;
}

function targetForField(ws: WorkspaceState, field: string | undefined): AiTarget | null {
  if (!field) return null;
  if (field === "first_mes") return { kind: "firstMes" };
  const b = ws.systemPromptBlocks.find(x => x.enabled && x.key === field);
  if (b) return { kind: "block", id: b.id, label: b.label || field };
  return null;
}

export async function aiConsistencyCheck(
  provider: AiProvider,
  ws: WorkspaceState,
): Promise<CheckResult> {
  const name = ws.characterName || "(未命名)";
  const description = blockText(ws, "description").slice(0, 1500);
  const personality = blockText(ws, "personality").slice(0, 800);
  const scenario = blockText(ws, "scenario").slice(0, 1000);
  const firstMes = ws.characterFirstMes.slice(0, 1500);

  if (!description && !personality && !firstMes) {
    return {
      key: "ai_consistency",
      name: "AI 一致性体检",
      description: "四大字段之间有没有互相矛盾",
      passed: true,
      summary: "基础字段都是空的，没什么可查",
      issues: [],
      fromAi: true,
    };
  }

  const sys =
    "你是 SillyTavern 写卡审查专家，专门找角色卡字段之间的逻辑矛盾。" + JSON_QUOTE_RULE;
  const prompt = `请检查这张角色卡四个字段之间有没有互相矛盾的地方。

【角色名】
${name}

【description 角色描述】
${description || "(空)"}

【personality 性格】
${personality || "(空)"}

【scenario 场景】
${scenario || "(空)"}

【first_mes 开场白】
${firstMes || "(空)"}

检查标准：
- 性格描述和开场白里的实际表现是否一致（比如写着「温柔」但开场态度冷漠）
- 年龄 / 性别 / 身份在不同字段里是否一致
- 场景设定和开场白是否对得上
- 角色行为是否符合 personality 的设定

只输出 JSON 数组，没问题就输出 []：
[
  {
    "field": "first_mes",
    "conflict_with": "personality",
    "title": "矛盾标题",
    "description": "具体矛盾说明",
    "fix_suggestion": "建议怎么改"
  }
]`;

  const raw = await chat(provider, [
    { role: "system", content: sys },
    { role: "user", content: prompt },
  ], { temperature: 0.3, label: "AI 角色一致性体检" });

  const parsed = extractJson<RawConflict[]>(raw);
  const list = Array.isArray(parsed) ? parsed : [];

  const issues: Issue[] = [];
  list.forEach((c, i) => {
    if (!c || (!c.title && !c.description)) return;
    const target = targetForField(ws, c.field);
    issues.push({
      id: `ai:consistency:${i}`,
      severity: "warning",
      title: c.title || "角色一致性问题",
      description: `${c.description || ""}${c.fix_suggestion ? `\n建议：${c.fix_suggestion}` : ""}`,
      location: `${c.field || "?"} ↔ ${c.conflict_with || "?"}`,
      ai: target
        ? {
            target,
            problem: c.description || "字段之间有矛盾",
            suggestion: c.fix_suggestion || "把矛盾的地方改掉，保持其余内容不变",
          }
        : undefined,
    });
  });

  return {
    key: "ai_consistency",
    name: "AI 一致性体检",
    description: "四大字段之间有没有互相矛盾",
    passed: issues.length === 0,
    summary: issues.length === 0 ? "四个字段没发现矛盾" : `发现 ${issues.length} 处矛盾`,
    issues,
    fromAi: true,
  };
}

// ============================================================
// AI 改写
// ============================================================

export async function aiRewrite(
  provider: AiProvider,
  original: string,
  fieldLabel: string,
  problem: string,
  suggestion: string,
): Promise<string> {
  if (!original.trim()) throw new Error("原文是空的，没法改写");

  const sys =
    "你是 SillyTavern 写卡专家，按要求改写角色卡里的某段内容，保持原来的长度和风格。";
  const prompt = `请按建议改写下面这段内容。

【位置】${fieldLabel}

【原文】
${original}

【发现的问题】
${problem || "(无具体描述)"}

【改写建议】
${suggestion || "修复上述问题"}

要求：
- 只改有问题的部分，不要整段推倒重写
- 保持原文的整体结构、语气和大致长度
- 直接输出改写后的完整内容，不要解释、不要前缀、不要 Markdown 代码块包裹`;

  const raw = await chat(provider, [
    { role: "system", content: sys },
    { role: "user", content: prompt },
  ], { temperature: 0.6, label: "AI 改写" });

  return raw
    .replace(/^\s*```[a-zA-Z]*\s*\n?/, "")
    .replace(/\n?```\s*$/, "")
    .trim();
}
