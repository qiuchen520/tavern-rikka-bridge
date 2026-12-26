import type { AiProvider, ChatMessage } from "./types";

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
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

export async function chat(
  provider: AiProvider,
  messages: ChatMessage[],
  opts: ChatOptions = {},
): Promise<string> {
  if (!canUseProvider(provider)) throw new Error("AI 服务商未配置完整（需要 baseUrl + model + apiKey）");

  const temperature = opts.temperature ?? provider.temperature ?? 0.7;
  const cap = providerMaxTokens(provider);
  const maxTokens = Math.min(opts.maxTokens ?? cap, cap);

  if (provider.type === "claude") return callClaude(provider, messages, temperature, maxTokens);
  if (provider.type === "gemini") return callGemini(provider, messages, temperature, maxTokens);
  return callOpenAI(provider, messages, temperature, maxTokens);
}

async function callOpenAI(
  p: AiProvider,
  messages: ChatMessage[],
  temperature: number,
  maxTokens: number,
): Promise<string> {
  const base = p.baseUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(p) },
    body: JSON.stringify({
      model: p.model,
      messages: messages.map(m => ({ role: m.role, content: m.content })),
      temperature,
      max_tokens: maxTokens,
    }),
  });
  if (!res.ok) throw new Error(`OpenAI 接口错误 (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("返回格式异常：" + JSON.stringify(data).slice(0, 200));
  return content;
}

async function callClaude(
  p: AiProvider,
  messages: ChatMessage[],
  temperature: number,
  maxTokens: number,
): Promise<string> {
  const base = p.baseUrl.replace(/\/+$/, "");
  const system = messages.find(m => m.role === "system");
  const rest = messages.filter(m => m.role !== "system");

  const body: Record<string, unknown> = {
    model: p.model,
    max_tokens: maxTokens,
    temperature,
    messages: rest.map(m => ({ role: m.role, content: m.content })),
  };
  if (system) body.system = system.content;

  const res = await fetch(`${base}/v1/messages`, {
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

async function callGemini(
  p: AiProvider,
  messages: ChatMessage[],
  temperature: number,
  maxTokens: number,
): Promise<string> {
  const base = p.baseUrl.replace(/\/+$/, "");
  let systemInstruction: string | null = null;
  const contents: { role: string; parts: { text: string }[] }[] = [];

  for (const m of messages) {
    if (m.role === "system") {
      systemInstruction = m.content;
    } else {
      contents.push({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      });
    }
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig: { temperature, maxOutputTokens: maxTokens },
  };
  if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };

  const res = await fetch(`${base}/v1beta/models/${p.model}:generateContent`, {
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
