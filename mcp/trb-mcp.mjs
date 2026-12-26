#!/usr/bin/env node
/**
 * tavern-rikka-bridge · 本地 MCP server（零依赖，stdio JSON-RPC）
 *
 * 把「打开卡片 / 读字段 / 写字段 / 打补丁 / 管世界书 / 校验 / 导出 / 版本」
 * 全部暴露成 MCP 工具，外面任何支持 MCP 的客户端（Claude Desktop、Cherry Studio…）
 * 都能直接接上来操作你的卡。
 *
 * 用法：node trb-mcp.mjs
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

// ============================================================
// 状态
// ============================================================

let ws = null;         // 当前工作区
let cardPath = null;   // 当前卡片文件
let versionDir = null; // 版本目录

const MAX_ENTRY_PREVIEW = 60;

// ============================================================
// 数据模型小工具
// ============================================================

const uuid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function emptyWorkspace() {
  return {
    characterName: "",
    characterFirstMes: "",
    characterAlternateGreetings: [],
    characterCreator: "",
    characterVersion: "",
    characterTags: [],
    systemPromptBlocks: [],
    presetMessages: [],
    regexEntries: [],
    lorebooks: [],
    sourceSpec: "manual",
  };
}

function blockOf(target) {
  const key = target.startsWith("block:") ? target.slice(6) : target;
  return ws.systemPromptBlocks.find(b => b.key === key) || null;
}

function entryOf(name) {
  for (const lb of ws.lorebooks) {
    for (const e of lb.entries) {
      if ((e.name || "").trim() === name.trim()) return { lb, e };
    }
  }
  return null;
}

function getField(target) {
  if (target === "first_mes") return ws.characterFirstMes;
  if (target.startsWith("block:")) {
    const b = blockOf(target);
    return b ? b.content : "";
  }
  if (target.startsWith("entry:")) {
    const hit = entryOf(target.slice(6));
    return hit ? hit.e.content : "";
  }
  throw new Error(`未知 target：${target}（只能是 first_mes / block:xxx / entry:名字）`);
}

function setField(target, content) {
  if (target === "first_mes") {
    ws.characterFirstMes = content;
    return;
  }
  if (target.startsWith("block:")) {
    const b = blockOf(target);
    if (!b) throw new Error(`没有这个设定块：${target}`);
    b.content = content;
    return;
  }
  if (target.startsWith("entry:")) {
    const hit = entryOf(target.slice(6));
    if (!hit) throw new Error(`没找到世界书条目：${target.slice(6)}`);
    hit.e.content = content;
    return;
  }
  throw new Error(`未知 target：${target}`);
}

// ============================================================
// 读 / 写卡片文件
// ============================================================

function blocksFromCardData(d) {
  const out = [];
  const push = (key, label, text) => {
    if (!text || !String(text).trim()) return;
    out.push({ id: uuid(), key, label, content: String(text), enabled: true });
  };
  push("system_prompt", "系统提示词", d.system_prompt);
  push("description", "角色描述", d.description);
  push("personality", "性格", d.personality);
  push("scenario", "场景", d.scenario);
  push("mes_example", "对话示例", d.mes_example);
  push("creator_notes", "创作者备注", d.creator_notes);
  push("post_history_instructions", "历史后指令", d.post_history_instructions);
  const depth = d.extensions && d.extensions.depth_prompt;
  if (depth && depth.prompt) push("depth_prompt", "深度提示", depth.prompt);
  return out;
}

function lorebookFromCharacterBook(book) {
  if (!book || !Array.isArray(book.entries) || book.entries.length === 0) return [];
  return [
    {
      id: uuid(),
      name: book.name || "内嵌世界书",
      description: book.description || "",
      enabled: true,
      entries: book.entries.map((e, i) => ({
        id: uuid(),
        name: e.name || e.comment || `条目${i + 1}`,
        keys: Array.isArray(e.keys) ? e.keys : [],
        secondaryKeys: Array.isArray(e.secondary_keys) ? e.secondary_keys : [],
        content: e.content || "",
        enabled: e.enabled !== false,
        constant: !!e.constant,
        selective: !!e.selective,
        insertionOrder: e.insertion_order ?? e.priority ?? 100,
        position: e.position === "after_char" ? "after_system_prompt" : "before_system_prompt",
        role: "system",
        insertionDepth: 0,
        caseSensitive: !!e.case_sensitive,
        useRegex: false,
        scanDepth: 0,
      })),
    },
  ];
}

function workspaceFromCard(card) {
  const d = card.data || card;
  const w = emptyWorkspace();
  w.sourceSpec = card.spec === "chara_card_v3" ? "v3" : "v2";
  w.characterName = d.name || "";
  w.characterFirstMes = d.first_mes || "";
  w.characterAlternateGreetings = Array.isArray(d.alternate_greetings) ? d.alternate_greetings : [];
  w.characterCreator = d.creator || "";
  w.characterVersion = d.character_version || "";
  w.characterTags = Array.isArray(d.tags) ? d.tags : [];
  w.systemPromptBlocks = blocksFromCardData(d);
  w.lorebooks = lorebookFromCharacterBook(d.character_book);
  w.rawExtensions = d.extensions || undefined;
  const rx = d.extensions && Array.isArray(d.extensions.regex_scripts) ? d.extensions.regex_scripts : [];
  w.regexEntries = rx.map(s => ({
    id: uuid(),
    name: s.scriptName || "未命名正则",
    findRegex: s.findRegex || "",
    replaceString: s.replaceString || "",
    scope: { user: true, assistant: true, display: !!s.markdownOnly },
    disabled: !!s.disabled,
    trimStrings: Array.isArray(s.trimStrings) ? s.trimStrings : [],
  }));
  return w;
}

function openCard(file) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new Error(`文件不存在：${abs}`);
  const text = fs.readFileSync(abs, "utf8");
  const json = JSON.parse(text);

  if (json && json.kind === "project" && json.workspace) {
    ws = { ...emptyWorkspace(), ...json.workspace };
  } else if (json && (json.spec === "chara_card_v2" || json.spec === "chara_card_v3" || json.data)) {
    ws = workspaceFromCard(json);
  } else if (json && json.assistant) {
    // .rikka.json
    const a = json.assistant;
    const w = emptyWorkspace();
    w.sourceSpec = "manual";
    w.characterName = a.name || "";
    w.characterFirstMes = a.firstMes || "";
    w.characterAlternateGreetings = a.alternateGreetings || [];
    w.characterCreator = a.creator || "";
    w.characterVersion = a.characterVersion || "";
    w.characterTags = a.tags || [];
    w.systemPromptBlocks = blocksFromCardData({
      description: a.description,
      personality: a.personality,
      scenario: a.scenario,
      mes_example: a.mesExample,
      creator_notes: a.creatorNotes,
      post_history_instructions: a.postHistoryInstructions,
      system_prompt: a.systemPrompt,
    });
    w.lorebooks = (json.lorebooks || []).map(lb => ({
      id: uuid(),
      name: lb.data?.name || "世界书",
      description: lb.data?.description || "",
      enabled: lb.data?.enabled !== false,
      entries: (lb.data?.entries || []).map(e => ({
        id: uuid(),
        name: e.name || "未命名条目",
        keys: Array.isArray(e.keywords) ? e.keywords : [],
        secondaryKeys: [],
        content: e.content || "",
        enabled: e.enabled !== false,
        constant: !!e.constantActive,
        selective: false,
        insertionOrder: e.priority ?? 100,
        position: e.position || "before_system_prompt",
        role: e.role || "system",
        insertionDepth: e.injectDepth ?? 0,
        caseSensitive: !!e.caseSensitive,
        useRegex: !!e.useRegex,
        scanDepth: e.scanDepth ?? 0,
      })),
    }));
    ws = w;
  } else {
    throw new Error("这个 JSON 认不出来（不是 .card.json / .rikka.json / .trb-project.json）");
  }

  cardPath = abs;
  versionDir = path.join(path.dirname(abs), ".trb-versions");
  return ws;
}

function requireCard() {
  if (!ws || !cardPath) throw new Error("还没打开卡片。先调用 open_card");
}

function saveProject() {
  requireCard();
  const out = {
    app: "tavern-rikka-bridge",
    kind: "project",
    version: 1,
    savedAt: new Date().toISOString(),
    note: "由 MCP 写入",
    workspace: ws,
  };
  fs.writeFileSync(cardPath.replace(/\.card\.json$|\.rikka\.json$/, "") + ".trb-project.json", JSON.stringify(out, null, 2), "utf8");
}

// ============================================================
// 导出 + 校验（和网页版同一套规则）
// ============================================================

function pick(blocks, key) {
  return blocks.filter(b => b.enabled && b.key === key).map(b => b.content.trim()).filter(Boolean).join("\n\n");
}

function dedupe(text) {
  const seen = new Set();
  const out = [];
  for (const p of text.split(/\n{2,}/)) {
    const k = p.trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out.join("\n\n");
}

function mergedSystemPrompt(w) {
  const parts = [];
  const sp = pick(w.systemPromptBlocks, "system_prompt");
  if (sp) parts.push(sp);
  const pairs = [
    ["mes_example", "Example Dialogue"],
    ["post_history_instructions", "Post History Instructions"],
    ["depth_prompt", "Depth Prompt"],
    ["creator_notes", "Creator Notes"],
  ];
  for (const [k, label] of pairs) {
    const v = pick(w.systemPromptBlocks, k);
    if (v) parts.push(`## ${label}\n${v}`);
  }
  for (const b of w.systemPromptBlocks) {
    if (!b.enabled) continue;
    if (["system_prompt", "description", "personality", "scenario", "mes_example", "creator_notes", "post_history_instructions", "depth_prompt"].includes(b.key)) continue;
    parts.push(`## ${b.label || b.key}\n${b.content.trim()}`);
  }
  if (w.presetMessages.length > 1) {
    const rest = w.presetMessages.slice(1);
    if (rest.length) parts.push("## Preset Messages\n" + rest.map(m => `### ${m.role}\n${m.content}`).join("\n\n"));
  }
  return dedupe(parts.join("\n\n"));
}

function buildCard(w) {
  const g = k => pick(w.systemPromptBlocks, k);
  const entries = (w.lorebooks[0]?.entries || []);
  const innerBook = w.lorebooks[0]
    ? {
        name: w.lorebooks[0].name,
        description: w.lorebooks[0].description,
        scan_depth: 100,
        token_budget: 2048,
        recursive_scanning: false,
        extensions: {},
        entries: entries.map((e, i) => ({
          keys: e.keys,
          secondary_keys: e.secondaryKeys,
          content: e.content,
          extensions: {},
          enabled: e.enabled,
          insertion_order: e.insertionOrder,
          case_sensitive: e.caseSensitive,
          name: e.name,
          comment: e.name,
          selective: e.selective,
          constant: e.constant,
          position: e.position === "after_system_prompt" || e.position === "bottom_of_chat" ? "after_char" : "before_char",
          id: i,
        })),
      }
    : undefined;

  return {
    spec: "chara_card_v2",
    spec_version: "2.0",
    data: {
      name: w.characterName,
      description: g("description"),
      personality: g("personality"),
      scenario: g("scenario"),
      first_mes: w.characterFirstMes,
      mes_example: g("mes_example"),
      creator_notes: g("creator_notes"),
      system_prompt: mergedSystemPrompt(w),
      post_history_instructions: g("post_history_instructions"),
      alternate_greetings: w.characterAlternateGreetings,
      character_book: innerBook,
      tags: w.characterTags,
      creator: w.characterCreator,
      character_version: w.characterVersion,
      extensions: {
        ...(w.rawExtensions || {}),
        regex_scripts: w.regexEntries.map(e => ({
          id: e.id,
          scriptName: e.name,
          findRegex: e.findRegex,
          replaceString: e.replaceString,
          trimStrings: e.trimStrings,
          placement: e.scope.user && e.scope.assistant ? [1, 2] : e.scope.user ? [1] : [2],
          disabled: e.disabled,
          markdownOnly: e.scope.display,
          promptOnly: false,
          runOnEdit: false,
          substituteRegex: 0,
        })),
      },
    },
  };
}

function buildRikka(w) {
  const g = k => pick(w.systemPromptBlocks, k);
  return {
    format: "rikkahub-bridge",
    version: 1,
    exportedAt: new Date().toISOString(),
    assistant: {
      name: w.characterName,
      firstMes: w.characterFirstMes,
      alternateGreetings: [...w.characterAlternateGreetings],
      systemPrompt: mergedSystemPrompt(w),
      description: g("description"),
      personality: g("personality"),
      scenario: g("scenario"),
      mesExample: g("mes_example"),
      creatorNotes: g("creator_notes"),
      postHistoryInstructions: g("post_history_instructions"),
      creator: w.characterCreator,
      characterVersion: w.characterVersion,
      tags: [...w.characterTags],
      regex: w.regexEntries,
    },
    lorebooks: w.lorebooks.map(lb => ({
      version: 1,
      type: "lorebook",
      data: {
        id: lb.id,
        name: lb.name,
        description: lb.description,
        enabled: lb.enabled,
        entries: lb.entries.map(e => ({
          type: "regex",
          id: e.id,
          name: e.name,
          enabled: e.enabled,
          priority: e.insertionOrder,
          position: e.position,
          content: e.content,
          injectDepth: e.insertionDepth,
          role: e.role,
          keywords: [...e.keys, ...e.secondaryKeys],
          useRegex: e.useRegex,
          caseSensitive: e.caseSensitive,
          scanDepth: e.scanDepth,
          constantActive: e.constant,
        })),
      },
    })),
  };
}

const KEYWORD_META_RE = /^\s*关键词\s*[\[【]/;

function validate(w, card, rikka) {
  const errors = [];

  const text = [
    card.data.description,
    card.data.personality,
    card.data.scenario,
    card.data.mes_example,
    card.data.system_prompt,
    card.data.creator_notes,
    card.data.post_history_instructions,
  ].join("\n");

  for (const b of w.systemPromptBlocks) {
    if (!b.enabled || !b.content.trim()) continue;
    if (!text.includes(b.content.trim())) errors.push(`设定块「${b.label || b.key}」在导出里找不到了（可能被截断）`);
  }

  if (card.data.first_mes !== w.characterFirstMes) errors.push(".card.json 的 first_mes 对不上");
  if (rikka.assistant.firstMes !== w.characterFirstMes) errors.push(".rikka.json 的 firstMes 对不上");
  if (KEYWORD_META_RE.test(card.data.system_prompt.split("\n")[0] || "")) errors.push("system_prompt 混进了「关键词[...]」元信息");

  const lb0 = w.lorebooks[0];
  if (lb0 && card.data.character_book) {
    if (card.data.character_book.entries.length !== lb0.entries.length) errors.push("character_book 条目数对不上");
    card.data.character_book.entries.forEach((e, i) => {
      const s = lb0.entries[i];
      if (!s) return;
      if (e.content !== s.content) errors.push(`条目「${s.name}」内容不一致`);
      if ((e.keys || []).join(",") !== s.keys.join(",")) errors.push(`条目「${s.name}」关键词没写进 keys`);
    });
  }

  rikka.lorebooks.forEach((out, i) => {
    const s = w.lorebooks[i];
    if (!s) return;
    if (out.data.entries.length !== s.entries.length) errors.push(`《${s.name}》条目数对不上`);
    out.data.entries.forEach((e, j) => {
      const src = s.entries[j];
      if (!src) return;
      if (e.content !== src.content) errors.push(`《${s.name}》条目「${src.name}」内容不一致`);
      const want = [...src.keys, ...src.secondaryKeys];
      if (e.keywords.join(",") !== want.join(",")) errors.push(`《${s.name}》条目「${src.name}」keywords 写错了`);
    });
  });

  // 读回
  try {
    JSON.parse(JSON.stringify(card));
    JSON.parse(JSON.stringify(rikka));
  } catch (e) {
    errors.push("读回失败：" + e.message);
  }

  return errors;
}

// ============================================================
// 简易体检
// ============================================================

function diagnose(w) {
  const issues = [];
  if (!w.characterName.trim()) issues.push({ level: "error", msg: "角色名是空的" });
  if (!w.characterFirstMes.trim()) issues.push({ level: "warning", msg: "开场白是空的" });
  if (!pick(w.systemPromptBlocks, "description")) issues.push({ level: "warning", msg: "角色描述是空的" });

  const keyMap = new Map();
  let constant = 0;
  for (const lb of w.lorebooks) {
    for (const e of lb.entries) {
      if (!e.content.trim()) issues.push({ level: "error", msg: `条目「${e.name}」内容是空的` });
      if (e.enabled && e.constant) constant++;
      if (e.enabled && !e.constant && e.keys.length === 0) issues.push({ level: "error", msg: `条目「${e.name}」没关键词又非常驻，永远不会触发` });
      if (e.insertionOrder !== 100) issues.push({ level: "warning", msg: `条目「${e.name}」优先级 ${e.insertionOrder}，建议 100` });
      for (const k of e.keys) {
        if (!k.trim()) continue;
        if (!keyMap.has(k)) keyMap.set(k, []);
        keyMap.get(k).push(e.name);
      }
    }
  }
  for (const [k, names] of keyMap) {
    if (names.length > 1) issues.push({ level: "warning", msg: `关键词「${k}」同时触发 ${names.length} 个条目：${names.join(" / ")}` });
  }
  if (constant >= 4) issues.push({ level: "warning", msg: `有 ${constant} 条常驻，每轮都吃上下文` });

  return issues;
}

// ============================================================
// 版本
// ============================================================

function saveVersion(name) {
  requireCard();
  if (!versionDir) versionDir = path.join(path.dirname(cardPath), ".trb-versions");
  fs.mkdirSync(versionDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const label = (name || stamp).replace(/[\\/:*?"<>|]/g, "_");
  const file = path.join(versionDir, `${stamp}__${label}.json`);
  fs.writeFileSync(file, JSON.stringify({ name: label, savedAt: Date.now(), workspace: ws }, null, 2), "utf8");
  return file;
}

function listVersions() {
  if (!versionDir || !fs.existsSync(versionDir)) return [];
  return fs
    .readdirSync(versionDir)
    .filter(f => f.endsWith(".json"))
    .sort()
    .reverse()
    .map(f => ({ file: f, path: path.join(versionDir, f) }));
}

// ============================================================
// 工具定义
// ============================================================

const T = (name, description, properties, required, run) => ({
  def: { name, description, inputSchema: { type: "object", properties, required: required || [] } },
  run,
});

const S = (desc) => ({ type: "string", description: desc });

const TOOLS = [
  T("list_cards", "列出一个目录下的卡片文件（.card.json / .rikka.json / .trb-project.json）", {
    dir: S("目录路径"),
  }, ["dir"], a => {
    const dir = path.resolve(a.dir);
    if (!fs.existsSync(dir)) throw new Error("目录不存在：" + dir);
    const files = fs.readdirSync(dir)
      .filter(f => /\.(card|rikka)\.json$|\.trb-project\.json$/.test(f))
      .map(f => {
        const st = fs.statSync(path.join(dir, f));
        return `${f}  (${(st.size / 1024).toFixed(1)} KB)`;
      });
    return files.length ? files.join("\n") : "这个目录下没有卡片文件";
  }),

  T("open_card", "打开一张卡片（.card.json / .rikka.json / .trb-project.json），后续工具都作用在它上面", {
    path: S("卡片文件路径"),
  }, ["path"], a => {
    openCard(a.path);
    return summarize();
  }),

  T("card_summary", "看当前卡片的概览", {}, [], () => {
    requireCard();
    return summarize();
  }),

  T("read_field", "读一个字段的内容", {
    target: S("first_mes / block:description / block:personality / block:scenario / block:mes_example / block:system_prompt / entry:条目名"),
  }, ["target"], a => getField(a.target)),

  T("write_field", "整段替换一个字段的内容", {
    target: S("同 read_field"),
    content: S("新的完整内容"),
  }, ["target", "content"], a => {
    requireCard();
    setField(a.target, a.content);
    return `已写入 ${a.target}（${a.content.length} 字）`;
  }),

  T("patch_field", "在字段里做一次替换（比整段重写安全，也省 token）", {
    target: S("同 read_field"),
    find: S("原文里要被替换的那一段（一字不差）"),
    replace: S("换成什么"),
  }, ["target", "find", "replace"], a => {
    requireCard();
    const cur = getField(a.target);
    const idx = cur.indexOf(a.find);
    if (idx < 0) throw new Error("原文里找不到要找的那段，没动");
    setField(a.target, cur.slice(0, idx) + a.replace + cur.slice(idx + a.find.length));
    return `已替换 ${a.target} 里的一段`;
  }),

  T("list_blocks", "列出所有设定块（key / 名字 / 字数 / 是否启用）", {}, [], () => {
    requireCard();
    if (ws.systemPromptBlocks.length === 0) return "没有设定块";
    return ws.systemPromptBlocks
      .map(b => `[${b.enabled ? "启用" : "停用"}] ${b.key} · ${b.label || ""} · ${b.content.length} 字`)
      .join("\n");
  }),

  T("list_entries", "列出世界书条目（名字 / 关键词 / 字数 / 常驻或触发）", {}, [], () => {
    requireCard();
    const rows = [];
    for (const lb of ws.lorebooks) {
      for (const e of lb.entries) {
        rows.push(
          `《${lb.name}》${e.name} | ${e.enabled ? "启用" : "停用"} | ${e.constant ? "常驻" : "触发"} | ` +
            `keys=${e.keys.join(",") || "无"} | ${e.content.length} 字 | ${e.content.slice(0, MAX_ENTRY_PREVIEW).replace(/\s+/g, " ")}…`,
        );
      }
    }
    return rows.length ? rows.join("\n") : "没有世界书条目";
  }),

  T("set_entry", "改一个世界书条目的字段（名字/关键词/内容/常驻/启用/优先级/位置）", {
    name: S("条目当前的完整名字"),
    newName: S("（可选）新名字"),
    keys: { type: "array", items: { type: "string" }, description: "（可选）主关键词数组" },
    secondaryKeys: { type: "array", items: { type: "string" }, description: "（可选）次要关键词" },
    content: S("（可选）新内容"),
    enabled: { type: "boolean", description: "（可选）是否启用" },
    constant: { type: "boolean", description: "（可选）是否常驻" },
    insertionOrder: { type: "number", description: "（可选）优先级，默认 100" },
    position: S("（可选）before_system_prompt / after_system_prompt / top_of_chat / bottom_of_chat / at_depth"),
  }, ["name"], a => {
    requireCard();
    const hit = entryOf(a.name);
    if (!hit) throw new Error("没找到条目：" + a.name);
    const e = hit.e;
    if (a.newName !== undefined) e.name = a.newName;
    if (a.keys !== undefined) e.keys = a.keys;
    if (a.secondaryKeys !== undefined) e.secondaryKeys = a.secondaryKeys;
    if (a.content !== undefined) e.content = a.content;
    if (a.enabled !== undefined) e.enabled = a.enabled;
    if (a.constant !== undefined) e.constant = a.constant;
    if (a.insertionOrder !== undefined) e.insertionOrder = a.insertionOrder;
    if (a.position !== undefined) e.position = a.position;
    return `已更新条目「${e.name}」`;
  }),

  T("add_entry", "新增一个世界书条目", {
    lorebook: S("（可选）世界书名字，不填就用第一本，没有就新建"),
    name: S("条目名"),
    keys: { type: "array", items: { type: "string" }, description: "关键词" },
    content: S("内容"),
    constant: { type: "boolean", description: "（可选）是否常驻" },
  }, ["name", "content"], a => {
    requireCard();
    let lb = a.lorebook ? ws.lorebooks.find(l => l.name === a.lorebook) : ws.lorebooks[0];
    if (!lb) {
      lb = { id: uuid(), name: a.lorebook || "新世界书", description: "", enabled: true, entries: [] };
      ws.lorebooks.push(lb);
    }
    lb.entries.push({
      id: uuid(),
      name: a.name,
      keys: Array.isArray(a.keys) ? a.keys : [],
      secondaryKeys: [],
      content: a.content,
      enabled: true,
      constant: !!a.constant,
      selective: false,
      insertionOrder: 100,
      position: "before_system_prompt",
      role: "system",
      insertionDepth: 0,
      caseSensitive: false,
      useRegex: false,
      scanDepth: 0,
    });
    return `已新增条目「${a.name}」到《${lb.name}》`;
  }),

  T("delete_entry", "删除一个世界书条目", {
    name: S("条目的完整名字"),
  }, ["name"], a => {
    requireCard();
    for (const lb of ws.lorebooks) {
      const i = lb.entries.findIndex(e => (e.name || "").trim() === a.name.trim());
      if (i >= 0) {
        lb.entries.splice(i, 1);
        return `已删除条目「${a.name}」`;
      }
    }
    throw new Error("没找到条目：" + a.name);
  }),

  T("diagnose", "跑一遍本地体检（空字段、空条目、没关键词、优先级、重复关键词、常驻过多）", {}, [], () => {
    requireCard();
    const issues = diagnose(ws);
    if (issues.length === 0) return "没发现问题";
    return issues.map(i => `[${i.level}] ${i.msg}`).join("\n");
  }),

  T("validate", "做一次导出校验（会不会截断、关键词有没有写进去、有没有串进元信息）", {}, [], () => {
    requireCard();
    const card = buildCard(ws);
    const rikka = buildRikka(ws);
    const errs = validate(ws, card, rikka);
    return errs.length === 0 ? "校验通过" : errs.map(e => "· " + e).join("\n");
  }),

  T("export", "导出成文件。默认两种格式都出；校验不过就不写文件", {
    dir: S("输出目录，默认跟当前卡片同目录"),
    target: S("both（默认） / card / rikka"),
  }, [], a => {
    requireCard();
    const dir = a.dir ? path.resolve(a.dir) : path.dirname(cardPath);
    const target = a.target || "both";
    const base = (ws.characterName || "character").replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, "_").slice(0, 60);

    const card = buildCard(ws);
    const rikka = buildRikka(ws);
    const errs = validate(ws, card, rikka);
    if (errs.length > 0) throw new Error("校验没过，没写文件：\n" + errs.join("\n"));

    fs.mkdirSync(dir, { recursive: true });
    const written = [];
    if (target === "both" || target === "card") {
      const p = path.join(dir, `${base}.card.json`);
      fs.writeFileSync(p, JSON.stringify(card, null, 2), "utf8");
      written.push(p);
    }
    if (target === "both" || target === "rikka") {
      const p = path.join(dir, `${base}.rikka.json`);
      fs.writeFileSync(p, JSON.stringify(rikka, null, 2), "utf8");
      written.push(p);
    }
    return "已写出：\n" + written.join("\n");
  }),

  T("save_version", "给当前状态存一个版本快照（存在卡片旁边的 .trb-versions/ 里）", {
    name: S("版本名字"),
  }, ["name"], a => "已存版本：" + saveVersion(a.name)),

  T("list_versions", "列出这个卡片的所有版本快照", {}, [], () => {
    requireCard();
    const list = listVersions();
    if (list.length === 0) return "还没有版本";
    return list.map(v => v.file).join("\n");
  }),

  T("restore_version", "回到某个版本快照（按文件名）", {
    file: S("list_versions 返回的文件名"),
  }, ["file"], a => {
    requireCard();
    const p = path.join(versionDir, a.file);
    if (!fs.existsSync(p)) throw new Error("没有这个版本文件：" + a.file);
    const data = JSON.parse(fs.readFileSync(p, "utf8"));
    ws = { ...emptyWorkspace(), ...data.workspace };
    return `已回到版本：${data.name || a.file}`;
  }),
];

function summarize() {
  const blocks = ws.systemPromptBlocks;
  const entries = ws.lorebooks.reduce((n, l) => n + l.entries.length, 0);
  const constant = ws.lorebooks.reduce((n, l) => n + l.entries.filter(e => e.constant && e.enabled).length, 0);
  return [
    `文件：${cardPath}`,
    `角色：${ws.characterName || "(未命名)"}`,
    `设定块 ${blocks.length}（${blocks.reduce((n, b) => n + b.content.length, 0)} 字）`,
    `世界书 ${ws.lorebooks.length} 本 · 条目 ${entries} 条（常驻 ${constant}）`,
    `开场白 ${ws.characterFirstMes.length} 字 · 备选 ${ws.characterAlternateGreetings.length} 条`,
  ].join("\n");
}

// ============================================================
// JSON-RPC over stdio
// ============================================================

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function handle(msg) {
  const { id, method, params } = msg;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "tavern-rikka-bridge", version: "1.0.0" },
      },
    });
    return;
  }

  if (method === "notifications/initialized" || method === "initialized") return;

  if (method === "ping") {
    send({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS.map(t => t.def) } });
    return;
  }

  if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments || {};
    const tool = TOOLS.find(t => t.def.name === name);
    if (!tool) {
      send({
        jsonrpc: "2.0",
        id,
        result: { isError: true, content: [{ type: "text", text: "没有这个工具：" + name }] },
      });
      return;
    }
    try {
      const out = tool.run(args);
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: String(out) }] } });
    } catch (e) {
      send({
        jsonrpc: "2.0",
        id,
        result: { isError: true, content: [{ type: "text", text: (e && e.message) || String(e) }] },
      });
    }
    return;
  }

  if (id !== undefined) {
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found: " + method } });
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", line => {
  const text = line.trim();
  if (!text) return;
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return;
  }
  try {
    handle(msg);
  } catch (e) {
    if (msg && msg.id !== undefined) {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: (e && e.message) || String(e) } });
    }
  }
});

process.stderr.write("[trb-mcp] 已启动，等客户端连接\n");
