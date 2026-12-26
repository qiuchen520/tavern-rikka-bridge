import type { LorebookEntry, WorkspaceState } from "../types/model";
import type { AiTarget, CheckResult, Issue } from "./types";

// ============================================================
// 八股化扫描（移植自 CardForge 的 npc-checker / npc-rules）
// ============================================================

const BAGUA: { type: string; source: string; suggest: string }[] = [
  { type: "模糊词", source: "似乎|几乎|仿佛|宛如|好像", suggest: "改成具体描写，不要含糊其辞" },
  {
    type: "八股微表情",
    source: "嘴角(?:微微)?上扬|眼[里中](?:闪过|涌起)一?丝|指尖(?:微微)?(?:泛白|颤抖)|眉头(?:微微)?(?:一皱|蹙起)",
    suggest: "改成自然动作（「她笑了」「她皱眉」就够）",
  },
  {
    type: "语气描写",
    source: "带着[\\u4e00-\\u9fa5]{1,4}的口吻|用[\\u4e00-\\u9fa5]{1,4}的语气|充满[\\u4e00-\\u9fa5]{1,4}的味道",
    suggest: "删掉——让对话本身说话",
  },
  {
    type: "极端情绪词",
    source: "陷入极大的[\\u4e00-\\u9fa5]{1,5}|极度(?:羞耻|恐惧|愤怒|悲伤|震惊)|万念俱灰",
    suggest: "改成具体行为或环境反应",
  },
  {
    type: "否定转折句",
    source: "不是[\\u4e00-\\u9fa5]{1,15}而是[\\u4e00-\\u9fa5]{1,15}",
    suggest: "直接陈述，别用「不是A而是B」句式",
  },
  {
    type: "性格标签化",
    source: "[她他]很(?:温柔|善良|坚强|聪明|开朗|内向|傲娇|腹黑|温暖|冷漠|可爱|漂亮)",
    suggest: "改成具体行为（「会把受伤的小动物带回家」代替「她很温柔」）",
  },
  {
    type: "万能美人描写",
    source: "精致的(?:脸蛋|五官|轮廓|下颚)|白皙的(?:皮肤|肌肤)|桃花眼|柳叶眉|樱桃[嘴小]口|肌肤胜雪|沉鱼落雁|倾国倾城",
    suggest: "只写偏离默认印象的特征，别用万能美人模板",
  },
  {
    type: "陈旧比喻",
    source: "像(?:小兽|小兔子|惊弓之鸟|受惊的[\\u4e00-\\u9fa5]{1,3})|投石入湖|心湖泛起涟漪|心如刀绞",
    suggest: "改成直接描述",
  },
];

export interface BaguaHit {
  word: string;
  type: string;
  suggest: string;
}

export function scanBagua(text: string): BaguaHit[] {
  const hits: BaguaHit[] = [];
  if (!text) return hits;
  for (const rule of BAGUA) {
    const re = new RegExp(rule.source, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      hits.push({ word: m[0], type: rule.type, suggest: rule.suggest });
      if (m.index === re.lastIndex) re.lastIndex += 1;
    }
  }
  return hits;
}

// ============================================================
// 工具
// ============================================================

export function blockText(ws: WorkspaceState, key: string): string {
  return ws.systemPromptBlocks
    .filter(b => b.enabled && b.key === key)
    .map(b => b.content.trim())
    .filter(Boolean)
    .join("\n\n");
}

export function estTokens(text: string): number {
  return Math.round(text.length * 1.3);
}

const TOO_COMMON_KEYS = [
  "的", "了", "是", "在", "有", "和", "他", "她", "我", "你",
  "我们", "他们", "这个", "那个", "什么", "怎么", "一个", "可以",
  "没有", "不是", "就是", "系统", "世界", "人物", "等级", "修炼", "任务",
];

// ============================================================
// 1. 基础信息体检
// ============================================================

export function checkBasicInfo(ws: WorkspaceState): CheckResult {
  const issues: Issue[] = [];

  const required: { key: string; label: string; value: string; min: number }[] = [
    { key: "name", label: "角色名", value: ws.characterName, min: 1 },
    { key: "description", label: "角色描述", value: blockText(ws, "description"), min: 50 },
    { key: "personality", label: "性格", value: blockText(ws, "personality"), min: 10 },
    { key: "first_mes", label: "开场白", value: ws.characterFirstMes, min: 30 },
  ];

  for (const f of required) {
    const v = f.value.trim();
    if (!v) {
      issues.push({
        id: `basic:${f.key}:empty`,
        severity: "error",
        title: `${f.label}是空的`,
        description: `必填项。空着的话 AI 很难理解这个角色。`,
        location: f.label,
      });
    } else if (v.length < f.min) {
      issues.push({
        id: `basic:${f.key}:short`,
        severity: "warning",
        title: `${f.label}字数偏少（${v.length}/${f.min}）`,
        description: `建议至少 ${f.min} 字，角色的立体感才够。`,
        location: f.label,
      });
    }
  }

  if (!blockText(ws, "scenario").trim()) {
    issues.push({
      id: "basic:scenario",
      severity: "info",
      title: "场景设定是空的",
      description: "可选，但写了能让角色更稳定地待在自己的世界里。",
      location: "场景",
    });
  }
  if (!blockText(ws, "mes_example").trim()) {
    issues.push({
      id: "basic:mes_example",
      severity: "info",
      title: "对话示例是空的",
      description: "可选，但示例对话能明显提升说话风格的一致性。",
      location: "对话示例",
    });
  }

  const totalChars =
    blockText(ws, "description").length +
    blockText(ws, "personality").length +
    blockText(ws, "scenario").length +
    ws.characterFirstMes.length +
    blockText(ws, "mes_example").length +
    blockText(ws, "system_prompt").length;
  const tokenEst = estTokens(String(totalChars));

  if (tokenEst > 4000) {
    issues.push({
      id: "basic:token",
      severity: "warning",
      title: `基础字段 token 偏多（约 ${tokenEst}）`,
      description: "基础字段合计超过 4000 token，会挤占世界书和对话历史的空间。",
      location: "基础信息",
    });
  }

  const errors = issues.filter(i => i.severity === "error").length;
  return {
    key: "basic_info",
    name: "基础信息体检",
    description: "核心字段齐全度 + token 估算",
    passed: errors === 0,
    summary: issues.length === 0 ? "基础字段齐全" : `${issues.length} 处问题（约 ${tokenEst} token）`,
    issues,
  };
}

// ============================================================
// 2. 设定块结构
// ============================================================

export function checkBlocks(ws: WorkspaceState): CheckResult {
  const issues: Issue[] = [];
  const blocks = ws.systemPromptBlocks;

  for (const b of blocks) {
    if (b.enabled && !b.content.trim()) {
      issues.push({
        id: `block:${b.id}:empty`,
        severity: "error",
        title: `「${b.label || b.key}」启用了但内容是空的`,
        description: "空块导出时不会产生任何内容，删掉更干净。",
        location: b.label || b.key,
        fixId: "delete_block",
        fixPayload: { blockId: b.id },
      });
    }
  }

  // 同字段同内容重复
  const seen = new Map<string, string>();
  for (const b of blocks) {
    if (!b.enabled) continue;
    const key = `${b.key}::${b.content.trim()}`;
    if (!b.content.trim()) continue;
    if (seen.has(key)) {
      issues.push({
        id: `block:${b.id}:dup`,
        severity: "warning",
        title: `「${b.label || b.key}」和另一块内容完全一样`,
        description: "重复内容会被导出两次，白白消耗 token。",
        location: b.label || b.key,
        fixId: "delete_block",
        fixPayload: { blockId: b.id },
      });
    } else {
      seen.set(key, b.id);
    }
  }

  const custom = blocks.filter(
    b => b.enabled && !["system_prompt", "description", "personality", "scenario", "mes_example",
      "creator_notes", "post_history_instructions", "depth_prompt"].includes(b.key),
  );
  if (custom.length > 0) {
    issues.push({
      id: "block:custom",
      severity: "info",
      title: `有 ${custom.length} 个自定义块`,
      description: "rikkahub 不认识自定义字段，导出时会自动并进系统提示词，不会丢。",
      location: "角色设定",
    });
  }

  const errors = issues.filter(i => i.severity === "error").length;
  return {
    key: "blocks",
    name: "设定块结构",
    description: "空块 / 重复块 / 自定义块",
    passed: errors === 0,
    summary: `${blocks.length} 块${issues.length ? ` · ${issues.length} 处问题` : " · 结构正常"}`,
    issues,
  };
}

// ============================================================
// 3. 世界书结构诊断
// ============================================================

export function checkWorldbook(ws: WorkspaceState): CheckResult {
  const issues: Issue[] = [];
  let total = 0;

  for (const lb of ws.lorebooks) {
    for (const e of lb.entries) {
      total += 1;
      const name = e.name || "(未命名条目)";

      if (!e.content.trim()) {
        issues.push({
          id: `wb:${e.id}:content`,
          severity: "error",
          title: `条目「${name}」内容是空的`,
          description: "内容为空的条目即使触发了也注入不了任何东西。",
          location: `《${lb.name}》${name}`,
          fixId: "delete_entry",
          fixPayload: { lorebookId: lb.id, entryId: e.id },
        });
      }

      if (e.enabled && !e.constant && e.keys.length === 0) {
        issues.push({
          id: `wb:${e.id}:nokeys`,
          severity: "error",
          title: `条目「${name}」既非常驻又没关键词`,
          description: "它永远不会被触发。要么加关键词，要么设成常驻。",
          location: `《${lb.name}》${name}`,
          fixId: "make_constant",
          fixPayload: { lorebookId: lb.id, entryId: e.id },
        });
      }

      if (e.insertionOrder !== 100) {
        issues.push({
          id: `wb:${e.id}:order`,
          severity: "warning",
          title: `条目「${name}」优先级是 ${e.insertionOrder}，建议统一成 100`,
          description: "统一的优先级能避免同一段对话里条目插入顺序忽上忽下。",
          location: `《${lb.name}》${name}`,
          fixId: "order_to_100",
          fixPayload: { lorebookId: lb.id, entryId: e.id },
        });
      }

      if (e.keys.some(k => !k.trim())) {
        issues.push({
          id: `wb:${e.id}:blankkey`,
          severity: "warning",
          title: `条目「${name}」的关键词里有空白项`,
          description: "空关键词会在任何文本上命中，等于整条常驻。",
          location: `《${lb.name}》${name}`,
          fixId: "filter_empty_keys",
          fixPayload: { lorebookId: lb.id, entryId: e.id },
        });
      }

      if (!e.name.trim()) {
        issues.push({
          id: `wb:${e.id}:noname`,
          severity: "warning",
          title: "有条目没起名字",
          description: "名字只影响管理，但条目多了会找不到。",
          location: `《${lb.name}》`,
          fixId: "name_entry_from_keys",
          fixPayload: { lorebookId: lb.id, entryId: e.id },
        });
      }

      if (e.selective && e.secondaryKeys.length === 0) {
        issues.push({
          id: `wb:${e.id}:selective`,
          severity: "warning",
          title: `条目「${name}」开了「需要次要关键词」但没填次关键词`,
          description: "这样它永远命中不了。",
          location: `《${lb.name}》${name}`,
        });
      }

      if (e.useRegex) {
        let ok = true;
        try {
          new RegExp(e.keys.join("|") || "(?!)");
        } catch {
          ok = false;
        }
        if (!ok) {
          issues.push({
            id: `wb:${e.id}:regex`,
            severity: "error",
            title: `条目「${name}」的关键词正则写错了`,
            description: "语法错误的正则会让条目直接失效。",
            location: `《${lb.name}》${name}`,
          });
        }
      }

      if (e.enabled && e.content.length > 2000) {
        issues.push({
          id: `wb:${e.id}:long`,
          severity: "warning",
          title: `条目「${name}」内容很长（${e.content.length} 字）`,
          description: "单条超过 2000 字会一次吃掉大量上下文，建议拆成几条。",
          location: `《${lb.name}》${name}`,
        });
      }
    }
  }

  // 内容完全一样的条目（复制粘贴留下的）
  const seenContent = new Map<string, string>();
  for (const lb of ws.lorebooks) {
    for (const e of lb.entries) {
      const body = e.content.trim();
      if (!e.enabled || body.length < 20) continue;
      const dupOf = seenContent.get(body);
      if (dupOf) {
        issues.push({
          id: `wb:${e.id}:dupcontent`,
          severity: "warning",
          title: `条目「${e.name || "未命名"}」和「${dupOf}」内容一模一样`,
          description: "重复条目会让同一段设定被注入两次，白烧 token。",
          location: `《${lb.name}》${e.name || "未命名"}`,
          fixId: "delete_entry",
          fixPayload: { lorebookId: lb.id, entryId: e.id },
        });
      } else {
        seenContent.set(body, e.name || "未命名");
      }
    }
  }

  const errors = issues.filter(i => i.severity === "error").length;
  return {
    key: "worldbook",
    name: "世界书结构",
    description: "空条目 / 无关键词 / 优先级 / 命名",
    passed: errors === 0,
    summary: total === 0 ? "没有世界书（不需要可以忽略）" : `${total} 条${issues.length ? ` · ${issues.length} 处问题` : " · 结构正常"}`,
    issues,
  };
}

// ============================================================
// 4. 关键词冲突
// ============================================================

export function checkKeywordConflicts(ws: WorkspaceState): CheckResult {
  const issues: Issue[] = [];

  interface Hit {
    id: string;
    name: string;
    lorebookId: string;
  }
  const map = new Map<string, Hit[]>();

  for (const lb of ws.lorebooks) {
    for (const e of lb.entries) {
      if (!e.enabled || e.constant) continue;
      for (const raw of e.keys) {
        const k = raw.trim();
        if (!k) continue;
        const list = map.get(k) ?? [];
        list.push({ id: e.id, name: e.name || "(未命名)", lorebookId: lb.id });
        map.set(k, list);
      }
    }
  }

  const rekey = (h: Hit, problem: string, suggestion: string): Issue["aiOp"] => ({
    kind: "rekey",
    lorebookId: h.lorebookId,
    entryId: h.id,
    problem,
    suggestion,
  });

  // 1) 同一个关键词被多个条目共用 —— 从第二个开始，每条都给一个"换关键词"动作
  for (const [k, list] of map) {
    if (list.length < 2) continue;
    for (let i = 1; i < list.length; i++) {
      const me = list[i];
      const others = list.filter((_, j) => j !== i).map(h => h.name).join(" / ");
      issues.push({
        id: `kw:dup:${k}:${me.id}`,
        severity: "warning",
        title: `关键词「${k}」还会同时触发「${others}」`,
        description:
          "聊天里出现一次这个词，两个条目就会被一起注入，白烧 token。给这一条换个不会撞车的词。",
        location: `${me.name} ↔ ${others}`,
        aiOp: rekey(
          me,
          `关键词「${k}」会和条目「${others}」同时被触发`,
          "换掉「" + k + "」这个关键词，换成不会撞车、又能准确命中的词",
        ),
      });
    }
  }

  // 2) 过度通用的词 —— 每个用到它的条目各报一条
  for (const [k, list] of map) {
    if (!TOO_COMMON_KEYS.includes(k)) continue;
    for (const h of list) {
      issues.push({
        id: `kw:common:${k}:${h.id}`,
        severity: "error",
        title: `条目「${h.name}」用了通用词「${k}」当关键词`,
        description: "这种词几乎每句话里都有，条目会一直被触发，等于常驻。",
        location: h.name,
        aiOp: rekey(
          h,
          `关键词「${k}」太通用，几乎每句话都会命中`,
          "换成一两个更具体、只有说到相关内容时才会出现的词",
        ),
      });
    }
  }

  // 3) 关键词互为包含：「图书」和「图书馆」会一起命中
  const keyList = Array.from(map.keys());
  for (let i = 0; i < keyList.length; i++) {
    for (let j = i + 1; j < keyList.length; j++) {
      const a = keyList[i];
      const b = keyList[j];
      if (a.length < 2 || b.length < 2) continue;
      if (!a.includes(b) && !b.includes(a)) continue;

      const shortKey = a.length <= b.length ? a : b;
      const longKey = shortKey === a ? b : a;
      const shortHit = (map.get(shortKey) ?? [])[0];

      issues.push({
        id: `kw:contain:${a}:${b}`,
        severity: "warning",
        title: `关键词「${shortKey}」和「${longKey}」互相包含`,
        description: "长的那个一出现，短的那个也会同时命中，等于一句话激活两个条目。",
        location: [shortKey, longKey]
          .map(k => (map.get(k) ?? []).map(h => h.name).join(" / "))
          .join("  ↔  "),
        aiOp: shortHit
          ? rekey(
              shortHit,
              `关键词「${shortKey}」是「${longKey}」的一部分，会跟着一起命中`,
              `把「${shortKey}」换掉，改成和「${longKey}」不重叠、但仍能描述这个条目的词`,
            )
          : undefined,
      });
    }
  }

  // 4) 两个条目共用 2 个以上关键词 → 基本该合并
  const pairHits = new Map<string, { a: Hit; b: Hit; n: number }>();
  for (const list of map.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [x, y] = list[i].id < list[j].id ? [list[i], list[j]] : [list[j], list[i]];
        const key = `${x.id}|${y.id}`;
        const cur = pairHits.get(key);
        if (cur) cur.n += 1;
        else pairHits.set(key, { a: x, b: y, n: 1 });
      }
    }
  }
  for (const [key, hit] of pairHits) {
    if (hit.n < 2) continue;
    const sameBook = hit.a.lorebookId === hit.b.lorebookId;
    issues.push({
      id: `kw:overlap:${key}`,
      severity: "warning",
      title: `「${hit.a.name}」和「${hit.b.name}」共用了 ${hit.n} 个关键词`,
      description: "这两个条目几乎总是同时触发，多半是内容该合并成一条。",
      location: `${hit.a.name} ↔ ${hit.b.name}`,
      aiOp: sameBook
        ? {
            kind: "merge",
            lorebookId: hit.a.lorebookId,
            entryIds: [hit.a.id, hit.b.id],
            problem: `两个条目共用了 ${hit.n} 个关键词，几乎总是一起被触发`,
            suggestion: "合并成一条，关键词取并集",
          }
        : undefined,
    });
  }

  return {
    key: "keyword_conflicts",
    name: "关键词冲突",
    description: "重复关键词 / 过度通用的词 / 互相包含 / 该合并的",
    passed: issues.filter(i => i.severity === "error").length === 0,
    summary: `${map.size} 个关键词${issues.length ? ` · ${issues.length} 处冲突` : " · 无冲突"}`,
    issues,
  };
}

// ============================================================
// 5. Token 占用
// ============================================================

export function checkTokenUsage(ws: WorkspaceState): CheckResult {
  const issues: Issue[] = [];
  let constant = 0;
  let triggered = 0;

  for (const lb of ws.lorebooks) {
    for (const e of lb.entries) {
      if (!e.enabled) continue;
      const t = estTokens(e.content);
      if (e.constant) constant += t;
      else triggered += t;
    }
  }

  if (constant > 8000) {
    issues.push({
      id: "token:constant",
      severity: "warning",
      title: `常驻条目合计约 ${constant} token`,
      description: "常驻条目每轮对话都会注入。超过 8000 会明显挤占上下文，建议把一些改成关键词触发。",
      location: "世界书 · 常驻条目",
    });
  }

  return {
    key: "token_usage",
    name: "Token 占用",
    description: "常驻 vs 触发 · 吃上下文的大户",
    passed: issues.length === 0,
    summary: `常驻约 ${constant} · 触发约 ${triggered} · 合计约 ${constant + triggered} token`,
    issues,
  };
}

// ============================================================
// 6. 注入位置
// ============================================================

export function checkTriggerSettings(ws: WorkspaceState): CheckResult {
  const issues: Issue[] = [];

  for (const lb of ws.lorebooks) {
    if (lb.entries.length === 0) {
      issues.push({
        id: `trig:${lb.id}:emptybook`,
        severity: "info",
        title: `世界书《${lb.name || "未命名"}》里一条条目都没有`,
        description: "空世界书导出后是没用的，可以删掉。",
        location: `《${lb.name || "未命名"}》`,
      });
    }
    for (const e of lb.entries) {
      if (!e.enabled) continue;
      if (e.position === "at_depth" && e.insertionDepth === 0) {
        issues.push({
          id: `trig:${e.id}:depth`,
          severity: "info",
          title: `条目「${e.name || "未命名"}」按深度注入，但深度是 0`,
          description: "深度 0 一般表示最靠后的位置，确认这是你想要的。",
          location: `《${lb.name}》${e.name || "未命名"}`,
        });
      }
    }
  }

  return {
    key: "trigger_settings",
    name: "注入位置",
    description: "按深度注入 / 空世界书",
    passed: issues.filter(i => i.severity === "error").length === 0,
    summary: issues.length ? `${issues.length} 处提醒` : "注入设置看着正常",
    issues,
  };
}

// ============================================================
// 7. 写作质量（八股化）
// ============================================================

interface CardField {
  name: string;
  text: string;
  aiTarget: AiTarget;
}

export function checkWritingQuality(ws: WorkspaceState): CheckResult {
  const issues: Issue[] = [];
  let total = 0;

  const cardFields: CardField[] = [];
  const addField = (key: string, name: string, text: string) => {
    const b = ws.systemPromptBlocks.find(x => x.enabled && x.key === key);
    if (!b || !text.trim()) return;
    cardFields.push({
      name,
      text,
      aiTarget: { kind: "block", id: b.id, label: b.label || name },
    });
  };

  const descBlock = ws.systemPromptBlocks.find(b => b.enabled && b.key === "description");
  const persBlock = ws.systemPromptBlocks.find(b => b.enabled && b.key === "personality");
  const scenBlock = ws.systemPromptBlocks.find(b => b.enabled && b.key === "scenario");
  const exBlock = ws.systemPromptBlocks.find(b => b.enabled && b.key === "mes_example");

  if (descBlock) addField("description", "角色描述", descBlock.content);
  if (persBlock) addField("personality", "性格", persBlock.content);
  if (scenBlock) addField("scenario", "场景", scenBlock.content);
  if (exBlock) addField("mes_example", "对话示例", exBlock.content);
  if (ws.characterFirstMes.trim()) {
    cardFields.push({
      name: "开场白",
      text: ws.characterFirstMes,
      aiTarget: { kind: "firstMes" },
    });
  }

  for (const f of cardFields) {
    const hits = scanBagua(f.text);
    if (hits.length === 0) continue;
    total += hits.length;

    const byType = new Map<string, string[]>();
    for (const h of hits) {
      const arr = byType.get(h.type) ?? [];
      arr.push(h.word);
      byType.set(h.type, arr);
    }

    for (const [type, words] of byType) {
      const uniq = Array.from(new Set(words));
      issues.push({
        id: `wq:${f.name}:${type}`,
        severity: "warning",
        title: `${f.name}里有「${type}」${words.length} 处`,
        description: `命中：${uniq.slice(0, 5).join("、")}${uniq.length > 5 ? "…" : ""} —— 建议改成具体描写。`,
        location: f.name,
        ai: {
          target: f.aiTarget,
          problem: `${type}：${uniq.slice(0, 5).join("、")}`,
          suggestion: "把八股化的表达改成具体、可感知的描写，保持原意和长度",
        },
      });
    }
  }

  let entryBagua = 0;
  for (const lb of ws.lorebooks) {
    for (const e of lb.entries) {
      if (!e.enabled || !e.content.trim()) continue;
      const hits = scanBagua(e.content);
      if (hits.length === 0) continue;
      entryBagua += hits.length;
      total += hits.length;
      const types = Array.from(new Set(hits.map(h => h.type))).join("、");
      issues.push({
        id: `wq:entry:${e.id}`,
        severity: "info",
        title: `条目「${e.name || "未命名"}」有八股化表达（${hits.length} 处）`,
        description: types,
        location: `《${lb.name}》${e.name || "未命名"}`,
        ai: {
          target: { kind: "entry", lorebookId: lb.id, entryId: e.id, label: e.name || "未命名条目" },
          problem: `八股化：${types}`,
          suggestion: "把八股化表达改成具体描写，保持设定信息不变",
        },
      });
    }
  }

  return {
    key: "writing_quality",
    name: "写作质量",
    description: "八股化 / 万能美人 / 性格标签化",
    passed: total === 0,
    summary: total === 0 ? "没发现八股化表达" : `${total} 处八股化（可用 AI 改写）`,
    issues,
  };
}

// ============================================================
// 8. 正则检查
// ============================================================

export function checkRegex(ws: WorkspaceState): CheckResult {
  const issues: Issue[] = [];

  for (const r of ws.regexEntries) {
    const name = r.name || "(未命名规则)";

    if (!r.findRegex.trim()) {
      issues.push({
        id: `rx:${r.id}:empty`,
        severity: "error",
        title: `规则「${name}」没写查找内容`,
        description: "没有匹配模式，这条规则不会工作。",
        location: name,
        fixId: "delete_regex",
        fixPayload: { regexId: r.id },
      });
      continue;
    }

    try {
      new RegExp(r.findRegex);
    } catch (e) {
      issues.push({
        id: `rx:${r.id}:bad`,
        severity: "error",
        title: `规则「${name}」正则语法错误`,
        description: (e as Error).message,
        location: name,
      });
    }

    if (!r.disabled && !r.scope.user && !r.scope.assistant && !r.scope.display) {
      issues.push({
        id: `rx:${r.id}:scope`,
        severity: "warning",
        title: `规则「${name}」没有勾选任何作用范围`,
        description: "没勾范围就永远不会生效。",
        location: name,
      });
    }

    if (/(\.\*|\.\+)[^?+]/.test(r.findRegex) && !/\$$/.test(r.findRegex)) {
      issues.push({
        id: `rx:${r.id}:greedy`,
        severity: "warning",
        title: `规则「${name}」用了贪婪量词，可能匹配过宽`,
        description: "`.*` 没有加 ? 又没有锚定，可能一次吃掉一大段文本。",
        location: name,
      });
    }
  }

  const errors = issues.filter(i => i.severity === "error").length;
  return {
    key: "regex_scripts",
    name: "替换规则",
    description: "语法错误 / 作用范围 / 贪婪匹配",
    passed: errors === 0,
    summary: ws.regexEntries.length === 0
      ? "没有替换规则"
      : `${ws.regexEntries.length} 条规则${issues.length ? ` · ${issues.length} 处问题` : " · 正常"}`,
    issues,
  };
}

// ============================================================

export function checkConstantEntries(ws: WorkspaceState): CheckResult {
  const issues: Issue[] = [];
  const constants: { lorebookId: string; lorebookName: string; entry: LorebookEntry }[] = [];

  for (const lb of ws.lorebooks) {
    for (const e of lb.entries) {
      if (e.enabled && e.constant) constants.push({ lorebookId: lb.id, lorebookName: lb.name, entry: e });
    }
  }

  let tokens = 0;
  for (const c of constants) tokens += estTokens(c.entry.content);

  if (constants.length === 0) {
    return {
      key: "constant_entries",
      name: "常驻条目",
      description: "常驻太多会一路挤掉对话历史",
      passed: true,
      summary: "没有常驻条目",
      issues: [],
    };
  }

  const tooMany = constants.length >= 4 || tokens > 4000;

  if (tooMany) {
    for (const c of constants) {
      const t = estTokens(c.entry.content);
      issues.push({
        id: `const:${c.entry.id}`,
        severity: "warning",
        title: `常驻「${c.entry.name || "未命名"}」每轮都要吃掉约 ${t} token`,
        description:
          "常驻 = 每轮对话都原样塞进上下文。条目一多，能留给对话历史的空间就被挤掉。改成关键词触发通常就够用。",
        location: `《${c.lorebookName}》${c.entry.name || "未命名"}`,
        aiOp: {
          kind: "unpin",
          lorebookId: c.lorebookId,
          entryId: c.entry.id,
          problem: `现在 ${constants.length} 条常驻、合计约 ${tokens} token，太多了`,
          suggestion: "给这条生成几个准确的关键词，改成关键词触发",
        },
      });
    }
  }

  return {
    key: "constant_entries",
    name: "常驻条目",
    description: "常驻太多会一路挤掉对话历史",
    passed: issues.length === 0,
    summary: `${constants.length} 条常驻 · 约 ${tokens} token${
      tooMany ? " · 偏多，建议改成关键词触发" : ""
    }`,
    issues,
  };
}

export function runRuleChecks(ws: WorkspaceState): CheckResult[] {
  return [
    checkBasicInfo(ws),
    checkBlocks(ws),
    checkWorldbook(ws),
    checkKeywordConflicts(ws),
    checkTokenUsage(ws),
    checkConstantEntries(ws),
    checkTriggerSettings(ws),
    checkWritingQuality(ws),
    checkRegex(ws),
  ];
}
