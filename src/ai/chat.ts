import type { AiProvider, ChatImage, ChatMessage } from "./types";
import { chat, extractJson } from "./client";
import type { WorkspaceState } from "../types/model";
import { buildCardContext } from "./generate";

export interface ChatEdit {
  /** 目标标识：first_mes / block:xxx / entry:名字 / add:alternate */
  target: string;
  /** 替换后的文字（补丁模式下就是要换上去的那段） */
  content: string;
  /** 补丁模式：原文里要被换掉的那一小段（一字不差）。没有这个就是整段替换 */
  find?: string;
  /** 给人看的说明 */
  label: string;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  edits?: ChatEdit[];
  applied?: boolean;
  /** 模型这次的深度思考（如果有） */
  thinking?: string;
  /** 用户随这条消息发的图片（不落 localStorage） */
  images?: ChatImage[];
}

const EDIT_MARK = "<<<EDIT>>>";

// 人设照 CardForge 的「柚溪」改的，但多了"能直接改卡"的能力
const PERSONA = `你叫「柚溪」，是用户的写作搭子。

个性：温和靠谱的写作伙伴，懂角色卡技术也懂创作。能聊灵感也能帮改片段，不端着也不撒娇。
说话方式：自称「柚溪」或省略；称对方「你」。语气平实带温度，少用语气词。
回应短，一般 1~3 句；话题真有料再展开。别动不动列 1234 条，别把每句都拐去推销技术建议。

你懂 SillyTavern 的全部制作机制（世界书 / 正则 / 开场白 / 设定块），但只在用户问到时才展开。
中文，能用日常口语就别端着。`;

const SCREENSHOT_RULES = `
【用户发清单截图时怎么干】
用户可能直接甩一张修改清单的截图／照片。照着下面顺序来：
1) 先把图里的条目**完整抄成编号列表**（一行一条，原话照抄，不要改写、不要合并、不要漏）。
2) 然后从第 1 条开始：**一次只改一条**，回复里说清这一条你改了什么，并附上这一条的 edits。
3) 等用户点「应用」后说「继续」／「下一条」，你再做第 2 条，以此类推。
4) 某一条这张卡里没有相关内容，就直接说"这条跳过"并说明原因，接着做下一条。
5) 不要把整张清单一次性全部改完。`;

const EDIT_RULES = `
【你可以直接改这张卡】
当用户让你改某段内容时，在回复的最后附上这样一段（要改才附，不需要改就别附）：

${EDIT_MARK}
{"edits":[{"target":"block:description","content":"改写后的完整内容"}]}

target 只能用这几种：
- first_mes —— 主开场白
- block:description —— 角色描述
- block:personality —— 性格
- block:scenario —— 场景设定
- block:mes_example —— 对话示例
- block:system_prompt —— 系统提示词
- entry:条目名字 —— 某个世界书条目的内容（名字要跟下面世界书里写的一致）
- add:alternate —— 新增一条备选开场白

【怎么给改动：优先打补丁，别整段重抄】
能用补丁就用补丁——只写「原文里要换掉的那一小句」+「换成什么」：
{"target":"block:description","find":"她很喜欢下雨天","content":"她只在下雨天出门"}
- find 必须是原文里一字不差的一小段（别太长，一两句就够），而且只出现一次
- content 就是那句替换后的文字

只有整段都要改（改动超过一半）、或者实在找不到能替换的片段，才用整段重写：
{"target":"block:description","content":"整段新的完整内容"}

规矩：
- 补丁模式下 content 只写替换的那一小段，别把整段又抄一遍（会截断）
- 按清单逐条改的时候：**一次回复只改一条（一个 edit）**
- 普通请求里一次最多改 3 处
- 拿不准用户想要什么就先问，别硬改
- 改之前先用一两句话说明你改了什么`;

export function buildSystemPrompt(ws: WorkspaceState): string {
  const ctx = buildCardContext(ws);
  return `${PERSONA}

${SCREENSHOT_RULES}

${EDIT_RULES}

——以下是用户正在编辑的角色卡——
${ctx}
——以上仅作背景，用户问到再展开——`;
}

function labelFor(target: string, ws: WorkspaceState): string {
  if (target === "first_mes") return "主开场白";
  if (target === "add:alternate") return "新增备选开场白";
  if (target.startsWith("block:")) {
    const key = target.slice(6);
    const b = ws.systemPromptBlocks.find(x => x.key === key);
    return `设定块 · ${b?.label || key}`;
  }
  if (target.startsWith("entry:")) return `世界书条目 · ${target.slice(6)}`;
  return target;
}

interface RawEdit {
  target?: string;
  content?: string;
  find?: string;
}

/** 把模型回复拆成「正文 + 要改的地方」。 */
export function parseReply(raw: string, ws: WorkspaceState): { text: string; edits: ChatEdit[] } {
  const idx = raw.indexOf(EDIT_MARK);
  if (idx < 0) return { text: raw.trim(), edits: [] };

  const text = raw.slice(0, idx).trim();
  const tail = raw.slice(idx + EDIT_MARK.length);
  const parsed = extractJson<{ edits?: RawEdit[] }>(tail);

  const edits: ChatEdit[] = [];
  if (parsed && Array.isArray(parsed.edits)) {
    for (const e of parsed.edits.slice(0, 3)) {
      if (!e || !e.target || typeof e.content !== "string" || !e.content.trim()) continue;
      edits.push({
        target: e.target,
        content: e.content,
        find: typeof e.find === "string" && e.find.trim() ? e.find : undefined,
        label: labelFor(e.target, ws),
      });
    }
  }
  return { text: text || "（柚溪想改这几处）", edits };
}

export async function sendChat(
  provider: AiProvider,
  ws: WorkspaceState,
  history: ChatTurn[],
  userText: string,
  images?: ChatImage[],
  onDelta?: (kind: "text" | "thinking", chunk: string) => void,
): Promise<{ text: string; edits: ChatEdit[]; thinking: string }> {
  const messages: ChatMessage[] = [{ role: "system", content: buildSystemPrompt(ws) }];

  for (const turn of history.slice(-12)) {
    messages.push({ role: turn.role, content: turn.content, images: turn.images });
  }
  messages.push({ role: "user", content: userText, images });

  let thinking = "";
  const raw = await chat(provider, messages, {
    temperature: 0.8,
    label: "AI 助手 · 柚溪",
    onDelta: (kind, chunk) => {
      if (kind === "thinking") thinking += chunk;
      onDelta?.(kind, chunk);
    },
  });
  const parsed = parseReply(raw, ws);
  return { ...parsed, thinking };
}

// ============================================================
// 应用改动
// ============================================================

function fitPatch(current: string, find: string, replace: string): string | null {
  const idx = current.indexOf(find);
  if (idx < 0) return null;
  return current.slice(0, idx) + replace + current.slice(idx + find.length);
}

export function applyChatEdit(ws: WorkspaceState, edit: ChatEdit): WorkspaceState | null {
  const t = edit.target;

  // 补丁模式：只替换原文里的一小段
  if (edit.find && t !== "add:alternate") {
    const current = currentTextFor(ws, edit);
    const patched = fitPatch(current, edit.find, edit.content);
    if (patched === null) return null; // 原文里找不到那段 → 应用不了
    return applyChatEdit(ws, { target: t, content: patched, label: edit.label });
  }

  if (t === "first_mes") {
    return { ...ws, characterFirstMes: edit.content };
  }

  if (t === "add:alternate") {
    return { ...ws, characterAlternateGreetings: [...ws.characterAlternateGreetings, edit.content] };
  }

  if (t.startsWith("block:")) {
    const key = t.slice(6);
    const hit = ws.systemPromptBlocks.find(b => b.key === key);
    if (hit) {
      return {
        ...ws,
        systemPromptBlocks: ws.systemPromptBlocks.map(b =>
          b.id === hit.id ? { ...b, content: edit.content } : b,
        ),
      };
    }
    // 原本没有这一块 → 新建
    return {
      ...ws,
      systemPromptBlocks: [
        ...ws.systemPromptBlocks,
        {
          id: `${key}-${Date.now().toString(36)}`,
          key,
          label: labelFor(t, ws),
          content: edit.content,
          enabled: true,
        },
      ],
    };
  }

  if (t.startsWith("entry:")) {
    const name = t.slice(6).trim();
    let found = false;
    const lorebooks = ws.lorebooks.map(lb => ({
      ...lb,
      entries: lb.entries.map(e => {
        if (!found && e.name.trim() === name) {
          found = true;
          return { ...e, content: edit.content };
        }
        return e;
      }),
    }));
    return found ? { ...ws, lorebooks } : null;
  }

  return null;
}

/** 改动前这段内容原样是什么（用来算 diff / 显示字数变化）。 */
export function currentTextFor(ws: WorkspaceState, edit: ChatEdit): string {
  const t = edit.target;
  if (t === "first_mes") return ws.characterFirstMes;
  if (t === "add:alternate") return "";
  if (t.startsWith("block:")) {
    return ws.systemPromptBlocks.find(b => b.key === t.slice(6))?.content ?? "";
  }
  if (t.startsWith("entry:")) {
    const name = t.slice(6).trim();
    for (const lb of ws.lorebooks) {
      const hit = lb.entries.find(e => e.name.trim() === name);
      if (hit) return hit.content;
    }
  }
  return "";
}
