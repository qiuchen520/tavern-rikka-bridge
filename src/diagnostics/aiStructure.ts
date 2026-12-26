import type { AiProvider } from "../ai/types";
import { chat, extractJson, JSON_QUOTE_RULE } from "../ai/client";
import type { WorkspaceState } from "../types/model";
import { blockText } from "./checks";
import type { CheckResult, Issue } from "./types";

/** 各字段"本来该放什么"（照 CardForge 的说法：personality 是给 AI 的便利贴） */
export const FIELD_RULES: { key: string; label: string; rule: string }[] = [
  { key: "personality", label: "性格", rule: "简短的性格标签（1~3 行，像便利贴）。不该写世界观、长段外貌、剧情、对话示例" },
  { key: "description", label: "角色描述", rule: "角色本身：外貌、身份、背景。不该写对话示例或给 AI 的指令" },
  { key: "scenario", label: "场景设定", rule: "故事发生的场景 / 处境，几句话说清。不是人物设定" },
  { key: "mes_example", label: "对话示例", rule: "<START> 开头的示例对话，用 {{user}} / {{char}}" },
  { key: "system_prompt", label: "系统提示词", rule: "给 AI 的行为指令（怎么说、怎么演）。不该放角色设定正文" },
  { key: "creator_notes", label: "创作者备注", rule: "给人看的作者说明。不该放正文设定（AI 读不到会丢）" },
];

interface RawFinding {
  from?: string;
  to?: string;
  title?: string;
  description?: string;
  suggestion?: string;
}

function labelOf(ws: WorkspaceState, key: string): string {
  if (key === "first_mes") return "主开场白";
  const f = FIELD_RULES.find(r => r.key === key);
  if (f) return f.label;
  const b = ws.systemPromptBlocks.find(x => x.key === key);
  return b?.label || key;
}

function fieldText(ws: WorkspaceState, key: string): string {
  if (key === "first_mes") return ws.characterFirstMes;
  return blockText(ws, key);
}

// ============================================================
// AI 结构归位体检
// ============================================================

export async function aiStructureCheck(
  provider: AiProvider,
  ws: WorkspaceState,
): Promise<CheckResult> {
  const parts: string[] = [];
  for (const f of FIELD_RULES) {
    const text = fieldText(ws, f.key).trim();
    if (!text) continue;
    parts.push(
      `【${f.key} — ${f.label}】(${text.length} 字)\n定位：${f.rule}\n内容：\n${text.slice(0, 1200)}${
        text.length > 1200 ? "\n…（后略）" : ""
      }`,
    );
  }
  if (ws.characterFirstMes.trim()) {
    parts.push(
      `【first_mes — 主开场白】(${ws.characterFirstMes.length} 字)\n定位：角色说出的第一句话，应该是可演的场景\n内容：\n${ws.characterFirstMes.slice(0, 1200)}`,
    );
  }

  if (parts.length === 0) {
    return {
      key: "ai_structure",
      name: "AI 结构归位体检",
      description: "内容有没有放错字段",
      passed: true,
      summary: "没有可以检查的内容",
      issues: [],
      fromAi: true,
    };
  }

  const prompt = `你是 SillyTavern 角色卡审查专家。下面是一张卡各个字段的内容和它们该放什么。

${parts.join("\n\n————\n\n")}

请找出**内容放错字段**的地方。最常见的几种：
- personality 本该是"便利贴"（短短的性格标签），却塞进了世界观、长段外貌、剧情或对话示例
- description 里混进了对话示例 / 给 AI 的指令
- scenario 被写成了人物设定
- creator_notes（作者备注）里放了正文设定（AI 读不到，等于丢掉）
- first_mes 里塞了一大段设定说明
- mes_example 里写的是设定不是对话

判断标准以每条标注的"定位"为准。**只报确实放错、而且搬过去能解决问题的**，别吹毛求疵。

输出 JSON 数组，没问题输出 []：
[
  {
    "from": "personality",
    "to": "description",
    "title": "一句话说清问题",
    "description": "具体哪里不对",
    "suggestion": "应该把哪部分搬到哪"
  }
]

from 和 to 只能是这些值：personality / description / scenario / mes_example / system_prompt / creator_notes / first_mes`;

  const raw = await chat(
    provider,
    [
      { role: "system", content: "你是角色卡结构审查专家，只输出 JSON 数组。" + JSON_QUOTE_RULE },
      { role: "user", content: prompt },
    ],
    { temperature: 0.2, label: "AI 结构归位体检" },
  );

  const parsed = extractJson<RawFinding[]>(raw);
  const findings = Array.isArray(parsed) ? parsed : [];

  const issues: Issue[] = [];
  findings.forEach(f => {
    if (!f || !f.from || !f.to || f.from === f.to) return;

    const fromBlock = ws.systemPromptBlocks.find(b => b.key === f.from && b.enabled);
    if (!fromBlock) return; // 只能搬已有块里的内容

    issues.push({
      id: `aistruct:${f.from}:${f.to}:${issues.length}`,
      severity: "warning",
      title: f.title || `${labelOf(ws, f.from)} 里有该放到 ${labelOf(ws, f.to)} 的内容`,
      description: `${f.description || ""}${f.suggestion ? `\n建议：${f.suggestion}` : ""}`,
      location: `${labelOf(ws, f.from)} → ${labelOf(ws, f.to)}`,
      aiOp: {
        kind: "move",
        fromBlockId: fromBlock.id,
        fromKey: f.from,
        toKey: f.to,
        problem: f.description || "内容放错字段了",
        suggestion: f.suggestion || "把该搬的部分搬到目标字段",
      },
    });
  });

  return {
    key: "ai_structure",
    name: "AI 结构归位体检",
    description: "内容有没有放错字段（便利贴写成了百科全书）",
    passed: issues.length === 0,
    summary: issues.length === 0 ? "各字段内容都在该在的位置" : `发现 ${issues.length} 处放错了地方`,
    issues,
    fromAi: true,
  };
}

// ============================================================
// 真的搬一次
// ============================================================

export interface MovedText {
  from: string;
  to: string;
}

export async function aiMoveContent(
  provider: AiProvider,
  fromLabel: string,
  toLabel: string,
  fromText: string,
  toText: string,
  problem: string,
  suggestion: string,
): Promise<MovedText> {
  const prompt = `请把下面这段内容里"放错地方"的部分搬到另一个字段去。

【当前字段：${fromLabel}】
${fromText}

【目标字段：${toLabel}】
${toText.trim() || "（现在是空的）"}

【发现的问题】
${problem || "内容放错字段了"}

【建议】
${suggestion || "把不属于当前字段的部分搬到目标字段"}

要求：
- "from" 是搬走之后【当前字段】剩下的内容（删掉搬走的部分，保留其它原样）
- "to" 是搬过去之后【目标字段】的完整内容（原本已有的内容要保留，新内容接在后面）
- 不要改写、不要润色，只做搬移
- 如果目标字段原来是空的，"to" 就是搬过去的那部分

只输出 JSON：{"from": "……", "to": "……"}`;

  const raw = await chat(
    provider,
    [
      { role: "system", content: "你是角色卡编辑，只做内容搬移，不改写。" + JSON_QUOTE_RULE },
      { role: "user", content: prompt },
    ],
    { temperature: 0.2, label: "AI 搬移内容" },
  );

  const parsed = extractJson<Partial<MovedText>>(raw);
  if (!parsed || typeof parsed.from !== "string" || typeof parsed.to !== "string") {
    throw new Error("模型没给出可用的搬移结果");
  }
  return { from: parsed.from, to: parsed.to };
}
