import type { AiProvider } from "./types";
import { chat, extractJson } from "./client";
import type { WorkspaceState } from "../types/model";
import { blockText } from "../diagnostics/checks";

// ============================================================
// 角色卡上下文（所有生成功能都带上它）
// ============================================================

export function buildCardContext(ws: WorkspaceState): string {
  const lines: string[] = [];
  if (ws.characterName) lines.push(`角色名：${ws.characterName}`);

  const desc = blockText(ws, "description");
  const pers = blockText(ws, "personality");
  const scen = blockText(ws, "scenario");

  if (pers) lines.push(`性格：${pers.slice(0, 600)}`);
  if (scen) lines.push(`场景设定：${scen.slice(0, 600)}`);
  if (desc) lines.push(`角色描述：${desc.slice(0, 900)}`);
  if (ws.characterFirstMes) lines.push(`现有开场白：${ws.characterFirstMes.slice(0, 800)}`);

  let budget = 6000;
  const entries: string[] = [];
  for (const lb of ws.lorebooks) {
    for (const e of lb.entries) {
      if (!e.enabled || budget <= 0) continue;
      const body = e.content.slice(0, 300);
      const block = `【${e.name || "未命名"}】关键词[${e.keys.join(",")}]\n${body}`;
      entries.push(block);
      budget -= block.length;
    }
  }
  if (entries.length > 0) {
    lines.push(`\n世界书条目（部分）：\n${entries.join("\n")}`);
  }

  return lines.join("\n") || "（角色卡还是空的）";
}

// ============================================================
// 开场白生成（风格 / 篇幅预设来自 CardForge 的 GreetingEditor）
// ============================================================

export const GREETING_STYLES = [
  { id: "narrative", label: "叙事文学", desc: "用散文般的语言描写场景和角色，直接把用户带进故事" },
  { id: "atmosphere", label: "氛围叙事", desc: "大量环境描写营造氛围，用细节建立世界感" },
  { id: "event", label: "情境投入", desc: "用一个强烈的反差或事件开局，制造悬念" },
  { id: "menu", label: "系统菜单", desc: "展示选项或系统界面，适合多线剧情" },
];

export const GREETING_LENGTHS = [
  { id: "short", label: "短（300-500 字）", desc: "300-500字" },
  { id: "medium", label: "中（500-800 字）", desc: "500-800字" },
  { id: "long", label: "长（800-1500 字）", desc: "800-1500字" },
];

export async function generateGreeting(
  provider: AiProvider,
  ws: WorkspaceState,
  styleId: string,
  lengthId: string,
  extra: string,
): Promise<string> {
  if (!ws.characterName.trim()) throw new Error("先填角色名，模型才知道在给谁写");

  const style = GREETING_STYLES.find(s => s.id === styleId) ?? GREETING_STYLES[0];
  const length = GREETING_LENGTHS.find(l => l.id === lengthId) ?? GREETING_LENGTHS[1];

  const prompt = `你是专业的 SillyTavern 开场白撰写专家。请根据下面的角色卡信息写一段开场白。

【已有角色卡信息】
${buildCardContext(ws)}

【开场白要求】
- 风格：${style.label}——${style.desc}
- 篇幅：${length.desc}
- 好开场白的三要素：场景（在哪、什么时间）、角色（在做什么）、钩子（给用户接话的点）
- 用 {{user}} 代表用户，{{char}} 代表角色
- 动作描写用 *星号* 包裹
${extra ? "- 额外要求：" + extra : ""}

直接输出开场白内容，不要加任何说明。`;

  const out = await chat(provider, [
    { role: "system", content: "你是角色卡开场白撰写专家，直接输出开场白，不要解释。" },
    { role: "user", content: prompt },
  ], { temperature: 0.85, label: "生成开场白" });
  return out.trim();
}

// ============================================================
// 设定块扩写
// ============================================================

export const BLOCK_KEY_NAMES: Record<string, string> = {
  system_prompt: "系统提示词",
  description: "角色描述",
  personality: "性格",
  scenario: "场景设定",
  mes_example: "对话示例",
  creator_notes: "创作者备注",
  post_history_instructions: "历史后指令",
  depth_prompt: "深度提示",
  custom: "自定义块",
};

export async function expandBlock(
  provider: AiProvider,
  ws: WorkspaceState,
  key: string,
  label: string,
  current: string,
): Promise<string> {
  const human = BLOCK_KEY_NAMES[key] ?? label ?? key;
  const mode = current.trim() ? "扩写并润色" : "从零写一段";

  const prompt = `你是角色卡撰写专家。请根据整张角色卡的信息，为「${human}」这一块${mode}内容。

【整张角色卡的情况】
${buildCardContext(ws)}

【现在这块的内容】
${current.trim() || "（空）"}

要求：
- 只输出这一块本身的内容，不要标题、不要解释、不要 Markdown 代码块
- 和卡片里其它部分保持一致，不要自相矛盾
- 用 {{user}} 代表用户，{{char}} 代表角色
- 禁止八股化表达（不要「嘴角微微上扬」「似乎」「仿佛」「她很温柔」这种）
- 用具体行为代替抽象形容`;

  const out = await chat(provider, [
    { role: "system", content: "你是角色卡撰写专家，直接输出正文内容，不要任何说明。" },
    { role: "user", content: prompt },
  ], { temperature: 0.8, label: "AI 扩写设定" });
  return out.trim();
}

// ============================================================
// 世界书条目批量生成
// ============================================================

export interface GenEntry {
  name: string;
  keys: string[];
  content: string;
}

export async function generateLoreEntries(
  provider: AiProvider,
  ws: WorkspaceState,
  count: number,
  topic: string,
): Promise<GenEntry[]> {
  const prompt = `你是角色卡世界书设计专家。请为下面这张角色卡生成 ${count} 条世界书条目。

【角色卡情况】
${buildCardContext(ws)}

【这次要补什么方向】
${topic || "挑最缺的：地点、组织、人物关系、规则设定、物品，补足世界观"}

要求：
- 每条都要有：名字、关键词（2~5 个，要具体，不要「世界」「系统」这种通用词）、内容（80~300 字）
- 内容用客观陈述，写设定不写抒情
- 关键词是聊天里出现才会触发条目的词

只输出 JSON 数组，不要其他文字：
[
  { "name": "条目名", "keys": ["关键词1", "关键词2"], "content": "条目内容" }
]`;

  const raw = await chat(provider, [
    { role: "system", content: "你是世界书设计专家。只输出 JSON 数组。" },
    { role: "user", content: prompt },
  ], { temperature: 0.8, label: "AI 生成世界书条目" });

  const parsed = extractJson<GenEntry[]>(raw);
  if (!Array.isArray(parsed)) throw new Error("模型返回的不是 JSON 数组，换一次试试");

  return parsed
    .filter(e => e && (e.name || e.content))
    .map(e => ({
      name: String(e.name ?? "未命名条目"),
      keys: Array.isArray(e.keys) ? e.keys.map(String).filter(Boolean) : [],
      content: String(e.content ?? ""),
    }));
}
