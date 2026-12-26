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
  enabled: boolean;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}
