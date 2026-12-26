export type ProviderType = "openai" | "claude" | "gemini";

export interface AiProvider {
  id: ProviderType;
  name: string;
  type: ProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens?: number;
  /** 可选：跨域被拦时用的代理前缀 */
  proxyUrl?: string;
  enabled: boolean;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}
