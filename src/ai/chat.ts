import type { AiProvider, ChatImage, ChatMessage } from "./types";
import { chat, extractJson } from "./client";
import type { LorebookEntry, WorkspaceState } from "../types/model";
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
- entry:条目名字 —— 某个世界书条目的**正文内容**
- keys:条目名字 —— 某个世界书条目的**关键词列表**（content 用逗号分隔，如 "图书馆, 旧书"）
- constant:条目名字 —— 把条目设成常驻 / 取消常驻（content 写 true 或 false）
- enabled:条目名字 —— 启用 / 停用条目（content 写 true 或 false）
- addentry:世界书名 —— 新增一条世界书条目（content 是 JSON：{"name":"…","keys":["…"],"content":"…"}）
- add:alternate —— 新增一条备选开场白

更多（真要用的时候才用，别乱来）：
- meta:name / meta:creator / meta:version / meta:tags —— 角色名 / 创作者 / 版本 / 标签
- addblock:字段名 / delblock:字段名 —— 新增或删除一个设定块（字段名同 block:xxx）
- addkeys:条目名 / rmkeys:条目名 —— 给条目加关键词 / 删关键词（content 逗号分隔）
- secondary:条目名 —— 换次要关键词
- position:条目名 —— 注入位置（before_system_prompt / after_system_prompt / top_of_chat / bottom_of_chat / at_depth）
- depth:条目名 / order:条目名 / scandepth:条目名 —— 数字
- selective: / useregex: / casesensitive: 条目名 —— true / false
- renameentry:旧名字 —— content = 新名字
- delentry:条目名 —— 删条目
- addbook:书名 / delbook:书名 —— 增删世界书
- addregex —— content 是 JSON：{"name":"…","find":"…","replace":"…","displayOnly":true}
- delregex:规则名
- addpreset —— content 是 JSON：{"role":"assistant","content":"…"}
- delpreset:序号（从 1 开始）
- delalt:序号或内容片段 —— 删掉某条备选开场白
- promotealt:序号 —— 把某条备选提成主开场白
- replace —— 全局查找替换（content 是 JSON：{"find":"…","replace":"…"}）

**你可以改关键词**：想删掉某个关键词、加新关键词、把太通用的词换掉，就用 keys: 这个 target。
**你可以改常驻**：把没必要常驻的条目改成关键词触发，用 constant: 打 false。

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
  if (target.startsWith("keys:")) return `关键词 · ${target.slice(5)}`;
  if (target.startsWith("constant:")) return `常驻 · ${target.slice(9)}`;
  if (target.startsWith("enabled:")) return `启用 · ${target.slice(8)}`;
  if (target.startsWith("addentry:")) return `新增条目 → ${target.slice(9)}`;
  if (target.startsWith("addkeys:")) return `加关键词 · ${target.slice(8)}`;
  if (target.startsWith("rmkeys:")) return `删关键词 · ${target.slice(7)}`;
  if (target.startsWith("secondary:")) return `次关键词 · ${target.slice(10)}`;
  if (target.startsWith("position:")) return `注入位置 · ${target.slice(9)}`;
  if (target.startsWith("depth:")) return `注入深度 · ${target.slice(6)}`;
  if (target.startsWith("order:")) return `优先级 · ${target.slice(6)}`;
  if (target.startsWith("scandepth:")) return `扫描深度 · ${target.slice(10)}`;
  if (target.startsWith("selective:")) return `次关键词约束 · ${target.slice(10)}`;
  if (target.startsWith("useregex:")) return `关键词正则 · ${target.slice(9)}`;
  if (target.startsWith("casesensitive:")) return `区分大小写 · ${target.slice(14)}`;
  if (target.startsWith("renameentry:")) return `改条目名 · ${target.slice(12)}`;
  if (target.startsWith("delentry:")) return `删除条目 · ${target.slice(9)}`;
  if (target.startsWith("addbook:")) return `新增世界书 · ${target.slice(8)}`;
  if (target.startsWith("delbook:")) return `删除世界书 · ${target.slice(8)}`;
  if (target.startsWith("delblock:")) return `删除设定块 · ${target.slice(9)}`;
  if (target.startsWith("addblock:")) return `新增设定块 · ${target.slice(9)}`;
  if (target.startsWith("delalt:")) return `删除备选开场白 · ${target.slice(7)}`;
  if (target.startsWith("promotealt:")) return `备选提为主开场 · #${target.slice(11)}`;
  if (target.startsWith("delregex:")) return `删除规则 · ${target.slice(9)}`;
  if (target.startsWith("delpreset:")) return `删除预设消息 · #${target.slice(10)}`;
  if (target === "addregex") return "新增替换规则";
  if (target === "addpreset") return "新增预设消息";
  if (target === "replace") return "全局替换";
  if (target === "meta:name") return "角色名";
  if (target === "meta:creator") return "创作者";
  if (target === "meta:version") return "角色版本";
  if (target === "meta:tags") return "标签";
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


/** 改某个条目的某个字段，找不到就返回 null */
function mapEntry(
  ws: WorkspaceState,
  name: string,
  fn: (e: LorebookEntry) => LorebookEntry,
): WorkspaceState | null {
  const n = name.trim();
  let found = false;
  const lorebooks = ws.lorebooks.map(lb => ({
    ...lb,
    entries: lb.entries.map(e => {
      if (!found && (e.name || "").trim() === n) {
        found = true;
        return fn(e);
      }
      return e;
    }),
  }));
  return found ? { ...ws, lorebooks } : null;
}

function truthy(text: string): boolean {
  return /^(true|1|是|yes|on)$/i.test(text.trim());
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

  if (t.startsWith("keys:")) {
    const name = t.slice(5).trim();
    const keys = parseKeys(edit.content);
    let found = false;
    const lorebooks = ws.lorebooks.map(lb => ({
      ...lb,
      entries: lb.entries.map(e => {
        if (!found && (e.name || "").trim() === name) {
          found = true;
          return { ...e, keys };
        }
        return e;
      }),
    }));
    return found ? { ...ws, lorebooks } : null;
  }

  if (t.startsWith("constant:")) {
    const name = t.slice(9).trim();
    const val = /^(true|1|是|yes)$/i.test(edit.content.trim());
    let found = false;
    const lorebooks = ws.lorebooks.map(lb => ({
      ...lb,
      entries: lb.entries.map(e => {
        if (!found && (e.name || "").trim() === name) {
          found = true;
          return { ...e, constant: val, selective: val ? false : e.selective };
        }
        return e;
      }),
    }));
    return found ? { ...ws, lorebooks } : null;
  }

  if (t.startsWith("enabled:")) {
    const name = t.slice(8).trim();
    const val = /^(true|1|是|yes)$/i.test(edit.content.trim());
    let found = false;
    const lorebooks = ws.lorebooks.map(lb => ({
      ...lb,
      entries: lb.entries.map(e => {
        if (!found && (e.name || "").trim() === name) {
          found = true;
          return { ...e, enabled: val };
        }
        return e;
      }),
    }));
    return found ? { ...ws, lorebooks } : null;
  }

  if (t.startsWith("addentry:")) {
    const bookName = t.slice(9).trim();
    let parsed: { name?: string; keys?: string[] | string; content?: string; constant?: boolean } | null = null;
    try {
      parsed = JSON.parse(edit.content) as { name?: string; keys?: string[] | string; content?: string; constant?: boolean };
    } catch {
      return null;
    }
    if (!parsed || !parsed.name) return null;
    const lb = ws.lorebooks.find(l => l.name === bookName) ?? ws.lorebooks[0];
    const entry: LorebookEntry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: parsed.name,
      keys: Array.isArray(parsed.keys) ? parsed.keys.map(String) : parseKeys(String(parsed.keys ?? "")),
      secondaryKeys: [],
      content: String(parsed.content ?? ""),
      enabled: true,
      constant: !!parsed.constant,
      selective: false,
      insertionOrder: 100,
      position: "before_system_prompt",
      role: "system",
      insertionDepth: 0,
      caseSensitive: false,
      useRegex: false,
      scanDepth: 0,
    };
    if (lb) {
      return {
        ...ws,
        lorebooks: ws.lorebooks.map(l => (l.id === lb.id ? { ...l, entries: [...l.entries, entry] } : l)),
      };
    }
    return {
      ...ws,
      lorebooks: [
        ...ws.lorebooks,
        { id: `${Date.now().toString(36)}`, name: bookName || "新世界书", description: "", enabled: true, entries: [entry] },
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

  // ---------- 角色元信息 ----------
  if (t === "meta:name") return { ...ws, characterName: edit.content.trim() };
  if (t === "meta:creator") return { ...ws, characterCreator: edit.content.trim() };
  if (t === "meta:version") return { ...ws, characterVersion: edit.content.trim() };
  if (t === "meta:tags") {
    return {
      ...ws,
      characterTags: edit.content.split(/[,，、\n]/).map(x => x.trim()).filter(Boolean),
    };
  }

  // ---------- 设定块：新增 / 删除 ----------
  if (t.startsWith("addblock:")) {
    const key = t.slice(9).trim();
    return {
      ...ws,
      systemPromptBlocks: [
        ...ws.systemPromptBlocks,
        {
          id: `${key}-${Date.now().toString(36)}`,
          key,
          label: labelFor(`block:${key}`, ws),
          content: edit.content,
          enabled: true,
        },
      ],
    };
  }
  if (t.startsWith("delblock:")) {
    const key = t.slice(9).trim();
    const next = ws.systemPromptBlocks.filter(b => b.key !== key);
    if (next.length === ws.systemPromptBlocks.length) return null;
    return { ...ws, systemPromptBlocks: next };
  }

  // ---------- 备选开场白：删 / 提为主开场 ----------
  if (t.startsWith("delalt:")) {
    const arg = t.slice(7).trim();
    const idx = Number(arg);
    const list = ws.characterAlternateGreetings.slice();
    if (Number.isFinite(idx) && idx >= 1 && idx <= list.length) {
      list.splice(idx - 1, 1);
      return { ...ws, characterAlternateGreetings: list };
    }
    const at = list.findIndex(g => g.includes(arg));
    if (at < 0) return null;
    list.splice(at, 1);
    return { ...ws, characterAlternateGreetings: list };
  }
  if (t.startsWith("promotealt:")) {
    const idx = Number(t.slice(11).trim());
    if (!Number.isFinite(idx) || idx < 1 || idx > ws.characterAlternateGreetings.length) return null;
    const list = ws.characterAlternateGreetings.slice();
    const picked = list.splice(idx - 1, 1)[0];
    const old = ws.characterFirstMes;
    return {
      ...ws,
      characterFirstMes: picked,
      characterAlternateGreetings: old.trim() ? [old, ...list] : list,
    };
  }

  // ---------- 世界书条目：字段级 ----------
  if (t.startsWith("addkeys:")) {
    const keys = parseKeys(edit.content);
    return mapEntry(ws, t.slice(8), e => ({
      ...e,
      keys: Array.from(new Set([...e.keys, ...keys])),
    }));
  }
  if (t.startsWith("rmkeys:")) {
    const drop = new Set(parseKeys(edit.content));
    return mapEntry(ws, t.slice(7), e => ({
      ...e,
      keys: e.keys.filter(k => !drop.has(k.trim())),
    }));
  }
  if (t.startsWith("secondary:")) {
    const keys = parseKeys(edit.content);
    return mapEntry(ws, t.slice(10), e => ({ ...e, secondaryKeys: keys }));
  }
  if (t.startsWith("position:")) {
    const pos = edit.content.trim();
    const ok = ["before_system_prompt", "after_system_prompt", "top_of_chat", "bottom_of_chat", "at_depth"];
    if (!ok.includes(pos)) return null;
    return mapEntry(ws, t.slice(9), e => ({ ...e, position: pos as LorebookEntry["position"] }));
  }
  if (t.startsWith("depth:")) {
    const v = Number(edit.content.trim());
    if (!Number.isFinite(v)) return null;
    return mapEntry(ws, t.slice(6), e => ({ ...e, insertionDepth: v }));
  }
  if (t.startsWith("order:")) {
    const v = Number(edit.content.trim());
    if (!Number.isFinite(v)) return null;
    return mapEntry(ws, t.slice(6), e => ({ ...e, insertionOrder: v }));
  }
  if (t.startsWith("scandepth:")) {
    const v = Number(edit.content.trim());
    if (!Number.isFinite(v)) return null;
    return mapEntry(ws, t.slice(10), e => ({ ...e, scanDepth: v }));
  }
  if (t.startsWith("selective:")) {
    return mapEntry(ws, t.slice(10), e => ({ ...e, selective: truthy(edit.content) }));
  }
  if (t.startsWith("useregex:")) {
    return mapEntry(ws, t.slice(9), e => ({ ...e, useRegex: truthy(edit.content) }));
  }
  if (t.startsWith("casesensitive:")) {
    return mapEntry(ws, t.slice(14), e => ({ ...e, caseSensitive: truthy(edit.content) }));
  }
  if (t.startsWith("renameentry:")) {
    return mapEntry(ws, t.slice(12), e => ({ ...e, name: edit.content.trim() }));
  }
  if (t.startsWith("delentry:")) {
    const name = t.slice(9).trim();
    let found = false;
    const lorebooks = ws.lorebooks.map(lb => ({
      ...lb,
      entries: lb.entries.filter(e => {
        if (!found && (e.name || "").trim() === name) {
          found = true;
          return false;
        }
        return true;
      }),
    }));
    return found ? { ...ws, lorebooks } : null;
  }

  // ---------- 世界书：增 / 删 ----------
  if (t.startsWith("addbook:")) {
    const name = t.slice(8).trim() || "新世界书";
    return {
      ...ws,
      lorebooks: [
        ...ws.lorebooks,
        { id: `${Date.now().toString(36)}`, name, description: edit.content.trim(), enabled: true, entries: [] },
      ],
    };
  }
  if (t.startsWith("delbook:")) {
    const name = t.slice(8).trim();
    const next = ws.lorebooks.filter(l => l.name !== name);
    if (next.length === ws.lorebooks.length) return null;
    return { ...ws, lorebooks: next };
  }

  // ---------- 正则：增 / 删 ----------
  if (t === "addregex") {
    try {
      const r = JSON.parse(edit.content) as { name?: string; find?: string; replace?: string; displayOnly?: boolean };
      return {
        ...ws,
        regexEntries: [
          ...ws.regexEntries,
          {
            id: `${Date.now().toString(36)}`,
            name: String(r.name ?? "新规则"),
            findRegex: String(r.find ?? ""),
            replaceString: String(r.replace ?? ""),
            scope: { user: true, assistant: true, display: !!r.displayOnly },
            disabled: false,
            trimStrings: [],
          },
        ],
      };
    } catch {
      return null;
    }
  }
  if (t.startsWith("delregex:")) {
    const name = t.slice(9).trim();
    const next = ws.regexEntries.filter(r => r.name !== name);
    if (next.length === ws.regexEntries.length) return null;
    return { ...ws, regexEntries: next };
  }

  // ---------- 预设消息：增 / 删 ----------
  if (t === "addpreset") {
    try {
      const m = JSON.parse(edit.content) as { role?: string; content?: string };
      const role = m.role === "user" || m.role === "system" ? m.role : "assistant";
      return {
        ...ws,
        presetMessages: [
          ...ws.presetMessages,
          { id: `${Date.now().toString(36)}`, role, content: String(m.content ?? "") },
        ],
      };
    } catch {
      return null;
    }
  }
  if (t.startsWith("delpreset:")) {
    const idx = Number(t.slice(10).trim());
    if (!Number.isFinite(idx) || idx < 1 || idx > ws.presetMessages.length) return null;
    const next = ws.presetMessages.slice();
    next.splice(idx - 1, 1);
    return { ...ws, presetMessages: next };
  }

  // ---------- 全局替换 ----------
  if (t === "replace") {
    let r: { find?: string; replace?: string };
    try {
      r = JSON.parse(edit.content) as { find?: string; replace?: string };
    } catch {
      return null;
    }
    const find = String(r.find ?? "");
    if (!find) return null;
    const rep = String(r.replace ?? "");
    let hit = 0;
    const sub = (text: string) => {
      if (!text.includes(find)) return text;
      hit += 1;
      return text.split(find).join(rep);
    };
    const next: WorkspaceState = {
      ...ws,
      characterFirstMes: sub(ws.characterFirstMes),
      characterAlternateGreetings: ws.characterAlternateGreetings.map(sub),
      systemPromptBlocks: ws.systemPromptBlocks.map(b => ({ ...b, content: sub(b.content) })),
      presetMessages: ws.presetMessages.map(m => ({ ...m, content: sub(m.content) })),
      lorebooks: ws.lorebooks.map(lb => ({
        ...lb,
        entries: lb.entries.map(e => ({ ...e, content: sub(e.content) })),
      })),
    };
    return hit > 0 ? next : null;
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
  if (t.startsWith("keys:")) {
    const hit = findEntryByName(ws, t.slice(5));
    return hit ? hit.keys.join(", ") : "";
  }
  if (t.startsWith("constant:")) {
    const hit = findEntryByName(ws, t.slice(9));
    return hit ? (hit.constant ? "true" : "false") : "";
  }
  if (t.startsWith("enabled:")) {
    const hit = findEntryByName(ws, t.slice(8));
    return hit ? (hit.enabled ? "true" : "false") : "";
  }
  if (t.startsWith("secondary:")) {
    const hit = findEntryByName(ws, t.slice(10));
    return hit ? hit.secondaryKeys.join(", ") : "";
  }
  if (t.startsWith("renameentry:")) return t.slice(12);
  if (t === "meta:name") return ws.characterName;
  if (t === "meta:creator") return ws.characterCreator;
  if (t === "meta:version") return ws.characterVersion;
  if (t === "meta:tags") return ws.characterTags.join(", ");
  return "";
}

function findEntryByName(ws: WorkspaceState, name: string): LorebookEntry | null {
  const n = name.trim();
  for (const lb of ws.lorebooks) {
    const hit = lb.entries.find(e => (e.name || "").trim() === n);
    if (hit) return hit;
  }
  return null;
}

function parseKeys(text: string): string[] {
  return text
    .replace(/^\s*\[|\]\s*$/g, "")
    .split(/[,，、;；\n]/)
    .map(k => k.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}
