import type { WorkspaceState } from "../types/model";
import { emptyWorkspace } from "../types/model";
import type { AiSettings } from "../ai/settings";
import { defaultProviders } from "../ai/settings";

export const PROJECT_APP = "tavern-rikka-bridge";
export const PROJECT_KIND = "project";
export const PROJECT_VERSION = 1;

export interface ProjectFile {
  app: string;
  kind: "project";
  version: number;
  savedAt: string;
  /** 导出时的软件说明，只给人看 */
  note: string;
  workspace: WorkspaceState;
  ai?: AiSettings;
}

/**
 * 本软件专属的工程文件。
 * 和「导出给 rikkahub」的卡片 JSON 不是一回事：这里存的是整个工作区，
 * 拖回来能接着改；API Key 会被抹掉，不跟着文件走。
 */
export function buildProject(ws: WorkspaceState, ai: AiSettings): ProjectFile {
  return {
    app: PROJECT_APP,
    kind: PROJECT_KIND,
    version: PROJECT_VERSION,
    savedAt: new Date().toISOString(),
    note: "tavern-rikka-bridge 工程文件 —— 拖回网站即可继续编辑。API Key 不会被保存。",
    workspace: ws,
    ai: {
      activeId: ai.activeId,
      providers: ai.providers.map(p => ({ ...p, apiKey: "" })),
    },
  };
}

export function isProjectText(text: string): boolean {
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    return !!o && o.kind === PROJECT_KIND && o.app === PROJECT_APP;
  } catch {
    return false;
  }
}

export interface LoadedProject {
  workspace: WorkspaceState;
  ai: AiSettings | null;
  savedAt: string;
}

export function readProject(text: string): LoadedProject | null {
  try {
    const o = JSON.parse(text) as Partial<ProjectFile>;
    if (!o || o.kind !== PROJECT_KIND || !o.workspace) return null;

    const w = o.workspace as Partial<WorkspaceState>;
    const ws: WorkspaceState = {
      ...emptyWorkspace(),
      ...w,
      characterAlternateGreetings: Array.isArray(w.characterAlternateGreetings)
        ? w.characterAlternateGreetings
        : [],
      characterTags: Array.isArray(w.characterTags) ? w.characterTags : [],
      systemPromptBlocks: Array.isArray(w.systemPromptBlocks) ? w.systemPromptBlocks : [],
      presetMessages: Array.isArray(w.presetMessages) ? w.presetMessages : [],
      regexEntries: Array.isArray(w.regexEntries) ? w.regexEntries : [],
      lorebooks: Array.isArray(w.lorebooks) ? w.lorebooks : [],
    };

    let ai: AiSettings | null = null;
    if (o.ai && Array.isArray(o.ai.providers)) {
      const base = defaultProviders();
      const merged = base.map(d => {
        const hit = o.ai!.providers.find(p => p && p.id === d.id);
        return hit ? { ...d, ...hit, apiKey: "" } : d;
      });
      ai = { providers: merged, activeId: o.ai.activeId ?? null };
    }

    return { workspace: ws, ai, savedAt: o.savedAt ?? "" };
  } catch {
    return null;
  }
}
