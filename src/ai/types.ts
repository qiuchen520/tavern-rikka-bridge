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

export interface ChatImage {
  mime: string;
  /** base64（不带 data: 前缀） */
  data: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
  images?: ChatImage[];
}
