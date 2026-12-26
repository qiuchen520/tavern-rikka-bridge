import type { AiProvider } from "./types";
import { canUseProvider } from "./client";

const STORAGE_KEY = "trb.ai";

export interface AiSettings {
  providers: AiProvider[];
  activeId: string | null;
}

export function defaultProviders(): AiProvider[] {
  return [
    {
      id: "openai",
      name: "OpenAI 兼容",
      type: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      model: "gpt-4o-mini",
      temperature: 0.7,
      enabled: true,
    },
    {
      id: "claude",
      name: "Claude (Anthropic)",
      type: "claude",
      baseUrl: "https://api.anthropic.com",
      apiKey: "",
      model: "claude-sonnet-4-20250514",
      temperature: 0.7,
      enabled: false,
    },
    {
      id: "gemini",
      name: "Gemini (Google)",
      type: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "",
      model: "gemini-2.0-flash",
      temperature: 0.7,
      enabled: false,
    },
  ];
}

export function loadSettings(): AiSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiSettings>;
      const saved = Array.isArray(parsed.providers) ? parsed.providers : [];
      const merged = defaultProviders().map(d => {
        const hit = saved.find(p => p && p.id === d.id);
        return hit ? { ...d, ...hit } : d;
      });
      return { providers: merged, activeId: parsed.activeId ?? null };
    }
  } catch {
    /* 读取失败就用默认配置 */
  }
  return { providers: defaultProviders(), activeId: null };
}

export function saveSettings(s: AiSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* 隐私模式下写不进去，忽略 */
  }
}

/** 当前实际会用的服务商：手选的优先，其次第一个已启用且能用的。 */
export function activeProvider(s: AiSettings): AiProvider | null {
  if (s.activeId) {
    const picked = s.providers.find(p => p.id === s.activeId);
    if (picked && canUseProvider(picked)) return picked;
  }
  return s.providers.find(p => p.enabled && canUseProvider(p)) ?? null;
}

export function providerById(s: AiSettings, id: string): AiProvider | null {
  return s.providers.find(p => p.id === id) ?? null;
}

export function updateProvider(s: AiSettings, id: string, patch: Partial<AiProvider>): AiSettings {
  return {
    ...s,
    providers: s.providers.map(p => (p.id === id ? { ...p, ...patch } : p)),
  };
}
