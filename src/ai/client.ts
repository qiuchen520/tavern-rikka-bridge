import type { AiProvider, ChatMessage } from "./types";
import { beginActivity, endActivity, pushDelta } from "../ui/aiFeed";

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  /** 右下角小球里显示的任务名 */
  label?: string;
  /** 传 false 就退回普通请求（不走流式） */
  stream?: boolean;
  /** 边收边回调：text = 正文，thinking = 思考 */
  onDelta?: (kind: "text" | "thinking", chunk: string) => void;
}

/** 按模型名估一个输出上限，避免每次都顶到服务端限额。 */
export function modelMaxTokens(model: string): number {
  const m = (model || "").toLowerCase();
  if (m.includes("gemini")) {
    if (m.includes("gemini-1")) return 8192;
    if (m.includes("gemini-2.0") || m.includes("gemini-2-0")) return 8192;
    return 65536;
  }
  if (m.includes("claude") || m.includes("opus") || m.includes("sonnet") || m.includes("haiku")) {
    if (m.includes("claude-3-5") || m.includes("claude-3.5")) return 8192;
    if (m.includes("claude-3-7") || m.includes("claude-3.7")) return 32000;
    if (m.includes("claude-3") || m.includes("claude-2")) return 4096;
    return 32000;
  }
  if (m.includes("gpt-3.5")) return 4096;
  if (m.includes("gpt-4o") || m.includes("gpt-4-turbo")) return 16384;
  if (m.includes("gpt-4.1") || m.includes("gpt-4.5")) return 32768;
  if (m.includes("gpt-4")) return 8192;
  if (/gpt-?[5-9]/.test(m) || /(^|[^a-z0-9])o[134](-|$)/.test(m)) return 32768;
  if (m.includes("deepseek")) return m.includes("reasoner") ? 32768 : 8192;
  return 8192;
}

export function providerMaxTokens(p: AiProvider): number {
  const custom = Number(p.maxTokens);
  return custom > 0 ? Math.floor(custom) : modelMaxTokens(p.model);
}

export function canUseProvider(p: AiProvider | null | undefined): boolean {
  if (!p) return false;
  if (!p.baseUrl || !p.model) return false;
  if (p.type !== "openai" && !p.apiKey) return false;
  return true;
}

function authHeaders(p: AiProvider): Record<string, string> {
  if (!p.apiKey) return {};
  if (p.type === "claude") return { "x-api-key": p.apiKey };
  if (p.type === "gemini") return { "x-goog-api-key": p.apiKey };
  return { Authorization: `Bearer ${p.apiKey}` };
}


/** 拼上代理前缀（如果用户填了）。 */
function withProxy(p: AiProvider, url: string): string {
  const proxy = (p.proxyUrl || "").trim();
  if (!proxy) return url;
  if (proxy.includes("{url}")) return proxy.replace("{url}", encodeURIComponent(url));
  if (/[=?]$/.test(proxy)) return proxy + encodeURIComponent(url);
  return proxy.replace(/\/+$/, "") + "/" + url;
}

async function apiFetch(p: AiProvider, url: string, init: RequestInit): Promise<Response> {
  const finalUrl = withProxy(p, url);
  try {
    return await fetch(finalUrl, init);
  } catch (e) {
    throw new Error(
      `连不上接口（${(e as Error).message}）。多半是浏览器跨域 CORS 被拦了：` +
        "换一个支持浏览器直连的中转，或者在「AI 设置」里填一个代理前缀。",
    );
  }
}


// ============================================================
// 多模态：把图片塞进各家的消息格式
// ============================================================

function openAIContent(m: ChatMessage): unknown {
  if (!m.images || m.images.length === 0) return m.content;
  return [
    { type: "text", text: m.content },
    ...m.images.map(img => ({
      type: "image_url",
      image_url: { url: `data:${img.mime};base64,${img.data}` },
    })),
  ];
}

function claudeContent(m: ChatMessage): unknown {
  if (!m.images || m.images.length === 0) return m.content;
  return [
    ...m.images.map(img => ({
      type: "image",
      source: { type: "base64", media_type: img.mime, data: img.data },
    })),
    { type: "text", text: m.content },
  ];
}

function geminiParts(m: ChatMessage): unknown[] {
  return [
    { text: m.content },
    ...(m.images ?? []).map(img => ({
      inline_data: { mime_type: img.mime, data: img.data },
    })),
  ];
}

// ============================================================
// SSE
// ============================================================

async function readSSE(res: Response, onData: (data: string) => void): Promise<void> {
  if (!res.body) throw new Error("没有响应体，无法流式读取");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("data:")) onData(line.slice(5).trim());
    }
  }
  const tail = buf.trim();
  if (tail.startsWith("data:")) onData(tail.slice(5).trim());
}

// ============================================================
// 三家流式
// ============================================================

interface Sink {
  text: (t: string) => void;
  think: (t: string) => void;
}

async function streamOpenAI(
  p: AiProvider,
  messages: ChatMessage[],
  temperature: number,
  maxTokens: number,
  sink: Sink,
): Promise<string> {
  const base = p.baseUrl.replace(/\/+$/, "");
  const res = await apiFetch(p, `${base}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(p) },
    body: JSON.stringify({
      model: p.model,
      messages: messages.map(m => ({ role: m.role, content: openAIContent(m) })),
      temperature,
      max_tokens: maxTokens,
      stream: true,
    }),
  });
  if (!res.ok) throw new Error(`OpenAI 接口错误 (${res.status}): ${(await res.text()).slice(0, 300)}`);

  let full = "";
  await readSSE(res, data => {
    if (data === "[DONE]") return;
    let j: {
      choices?: { delta?: { content?: string; reasoning_content?: string; reasoning?: string } }[];
    };
    try {
      j = JSON.parse(data);
    } catch {
      return;
    }
    const d = j.choices?.[0]?.delta;
    if (!d) return;
    const think = d.reasoning_content ?? d.reasoning;
    if (typeof think === "string" && think) sink.think(think);
    if (typeof d.content === "string" && d.content) {
      full += d.content;
      sink.text(d.content);
    }
  });
  return full;
}

async function streamClaude(
  p: AiProvider,
  messages: ChatMessage[],
  temperature: number,
  maxTokens: number,
  sink: Sink,
): Promise<string> {
  const base = p.baseUrl.replace(/\/+$/, "");
  const system = messages.find(m => m.role === "system");
  const rest = messages.filter(m => m.role !== "system");

  const body: Record<string, unknown> = {
    model: p.model,
    max_tokens: maxTokens,
    temperature,
    stream: true,
    messages: rest.map(m => ({ role: m.role, content: claudeContent(m) })),
  };
  if (system) body.system = system.content;

  const res = await apiFetch(p, `${base}/v1/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(p),
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Claude 接口错误 (${res.status}): ${(await res.text()).slice(0, 300)}`);

  let full = "";
  await readSSE(res, data => {
    let j: { type?: string; delta?: { type?: string; text?: string; thinking?: string } };
    try {
      j = JSON.parse(data);
    } catch {
      return;
    }
    if (j.type !== "content_block_delta" || !j.delta) return;
    if (j.delta.type === "text_delta" && j.delta.text) {
      full += j.delta.text;
      sink.text(j.delta.text);
    } else if (j.delta.type === "thinking_delta" && j.delta.thinking) {
      sink.think(j.delta.thinking);
    }
  });
  return full;
}

async function streamGemini(
  p: AiProvider,
  messages: ChatMessage[],
  temperature: number,
  maxTokens: number,
  sink: Sink,
): Promise<string> {
  const base = p.baseUrl.replace(/\/+$/, "");
  let systemInstruction: string | null = null;
  const contents: { role: string; parts: unknown[] }[] = [];

  for (const m of messages) {
    if (m.role === "system") systemInstruction = m.content;
    else
      contents.push({
        role: m.role === "assistant" ? "model" : "user",
        parts: geminiParts(m),
      });
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig: { temperature, maxOutputTokens: maxTokens },
  };
  if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };

  const res = await apiFetch(p, `${base}/v1beta/models/${p.model}:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(p) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Gemini 接口错误 (${res.status}): ${(await res.text()).slice(0, 300)}`);

  let full = "";
  await readSSE(res, data => {
    let j: { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
    try {
      j = JSON.parse(data);
    } catch {
      return;
    }
    const parts = j.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      if (typeof part.text !== "string" || !part.text) continue;
      if (part.thought) sink.think(part.text);
      else {
        full += part.text;
        sink.text(part.text);
      }
    }
  });
  return full;
}

// ============================================================
// 非流式兜底
// ============================================================

async function callOpenAI(p: AiProvider, messages: ChatMessage[], temperature: number, maxTokens: number) {
  const base = p.baseUrl.replace(/\/+$/, "");
  const res = await apiFetch(p, `${base}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(p) },
    body: JSON.stringify({
      model: p.model,
      messages: messages.map(m => ({ role: m.role, content: openAIContent(m) })),
      temperature,
      max_tokens: maxTokens,
    }),
  });
  if (!res.ok) throw new Error(`OpenAI 接口错误 (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("返回格式异常：" + JSON.stringify(data).slice(0, 200));
  return content;
}

async function callClaude(p: AiProvider, messages: ChatMessage[], temperature: number, maxTokens: number) {
  const base = p.baseUrl.replace(/\/+$/, "");
  const system = messages.find(m => m.role === "system");
  const rest = messages.filter(m => m.role !== "system");
  const body: Record<string, unknown> = {
    model: p.model,
    max_tokens: maxTokens,
    temperature,
    messages: rest.map(m => ({ role: m.role, content: claudeContent(m) })),
  };
  if (system) body.system = system.content;

  const res = await apiFetch(p, `${base}/v1/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(p),
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Claude 接口错误 (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { content?: { type?: string; text?: string }[] };
  const blocks = (data.content ?? []).filter(b => b.type === "text" && typeof b.text === "string");
  if (blocks.length === 0) throw new Error("返回格式异常：" + JSON.stringify(data).slice(0, 200));
  return blocks.map(b => b.text).join("");
}

async function callGemini(p: AiProvider, messages: ChatMessage[], temperature: number, maxTokens: number) {
  const base = p.baseUrl.replace(/\/+$/, "");
  let systemInstruction: string | null = null;
  const contents: { role: string; parts: unknown[] }[] = [];
  for (const m of messages) {
    if (m.role === "system") systemInstruction = m.content;
    else
      contents.push({
        role: m.role === "assistant" ? "model" : "user",
        parts: geminiParts(m),
      });
  }
  const body: Record<string, unknown> = {
    contents,
    generationConfig: { temperature, maxOutputTokens: maxTokens },
  };
  if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };

  const res = await apiFetch(p, `${base}/v1beta/models/${p.model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(p) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Gemini 接口错误 (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof text !== "string") throw new Error("返回格式异常：" + JSON.stringify(data).slice(0, 200));
  return text;
}

async function chatOnce(
  provider: AiProvider,
  messages: ChatMessage[],
  temperature: number,
  maxTokens: number,
  activityId: number,
): Promise<string> {
  let out: string;
  if (provider.type === "claude") out = await callClaude(provider, messages, temperature, maxTokens);
  else if (provider.type === "gemini") out = await callGemini(provider, messages, temperature, maxTokens);
  else out = await callOpenAI(provider, messages, temperature, maxTokens);
  if (out) pushDelta(activityId, "text", out);
  return out;
}

// ============================================================
// 对外
// ============================================================

function resolveParams(provider: AiProvider, opts: ChatOptions) {
  const temperature = opts.temperature ?? provider.temperature ?? 0.7;
  const cap = providerMaxTokens(provider);
  const maxTokens = Math.min(opts.maxTokens ?? cap, cap);
  return { temperature, maxTokens };
}

/** 流式调用：边收边推给右下角小球。 */
export async function chatStream(
  provider: AiProvider,
  messages: ChatMessage[],
  opts: ChatOptions = {},
): Promise<string> {
  if (!canUseProvider(provider)) throw new Error("AI 服务商未配置完整（需要 baseUrl + model + apiKey）");
  const { temperature, maxTokens } = resolveParams(provider, opts);
  const id = beginActivity(opts.label ?? "AI 调用", { model: provider.model, baseUrl: provider.baseUrl });

  const sink: Sink = {
    text: t => {
      pushDelta(id, "text", t);
      opts.onDelta?.("text", t);
    },
    think: t => {
      pushDelta(id, "thinking", t);
      opts.onDelta?.("thinking", t);
    },
  };

  try {
    let out: string;
    if (provider.type === "claude") out = await streamClaude(provider, messages, temperature, maxTokens, sink);
    else if (provider.type === "gemini") out = await streamGemini(provider, messages, temperature, maxTokens, sink);
    else out = await streamOpenAI(provider, messages, temperature, maxTokens, sink);
    endActivity(id);
    return out;
  } catch (e) {
    endActivity(id, (e as Error).message);
    throw e;
  }
}

/** 一次性拿完整结果。默认走流式（小球能看见），失败退回普通请求。 */
export async function chat(
  provider: AiProvider,
  messages: ChatMessage[],
  opts: ChatOptions = {},
): Promise<string> {
  if (!canUseProvider(provider)) throw new Error("AI 服务商未配置完整（需要 baseUrl + model + apiKey）");

  if (opts.stream === false) {
    const { temperature, maxTokens } = resolveParams(provider, opts);
    const id = beginActivity(opts.label ?? "AI 调用", { model: provider.model, baseUrl: provider.baseUrl });
    try {
      const out = await chatOnce(provider, messages, temperature, maxTokens, id);
      endActivity(id);
      return out;
    } catch (e) {
      endActivity(id, (e as Error).message);
      throw e;
    }
  }

  try {
    return await chatStream(provider, messages, opts);
  } catch (e) {
    // 有的中转不支持流式 → 再试一次普通请求
    const { temperature, maxTokens } = resolveParams(provider, opts);
    const id = beginActivity(opts.label ?? "AI 调用（非流式）", { model: provider.model, baseUrl: provider.baseUrl });
    try {
      const out = await chatOnce(provider, messages, temperature, maxTokens, id);
      endActivity(id);
      return out;
    } catch {
      endActivity(id, (e as Error).message);
      throw e;
    }
  }
}

/** 去掉模型爱包的那层 ``` 围栏。 */
export function stripFence(raw: string): string {
  return raw
    .replace(/^\s*```[a-zA-Z]*\s*\n?/, "")
    .replace(/\n?```\s*$/, "")
    .trim();
}

/** 从可能带废话的回复里抠出 JSON。 */
export function extractJson<T>(raw: string): T | null {
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const m = cleaned.match(/[[{][\s\S]*[\]}]/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as T;
  } catch {
    return null;
  }
}

export const JSON_QUOTE_RULE =
  "重要：JSON 字符串内部如果要引用别名、称号或直接引语，必须使用中文引号「」『』，禁止用英文双引号（会破坏 JSON 解析）。";
