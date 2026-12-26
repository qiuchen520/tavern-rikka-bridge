import type { WorkspaceState } from "../types/model";

export interface CardVersion {
  id: string;
  /** 用户起的名字 */
  name: string;
  /** 当时的角色名 */
  cardName: string;
  savedAt: number;
  workspace: WorkspaceState;
}

const KEY = "trb.versions";
const MAX = 30;
const AVATAR_LIMIT = 120000;

export function listVersions(): CardVersion[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as CardVersion[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function save(list: CardVersion[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return;
  } catch {
    // 存不下就砍掉最老的再试
    for (const n of [list.length - 1, Math.floor(list.length / 2), 3]) {
      try {
        localStorage.setItem(KEY, JSON.stringify(list.slice(0, Math.max(1, n))));
        return;
      } catch {
        /* 继续缩 */
      }
    }
  }
}

/** 导出前存一份快照。 */
export function saveVersion(ws: WorkspaceState, name: string): CardVersion {
  const copy: WorkspaceState = { ...ws };
  if (copy.avatarDataUrl && copy.avatarDataUrl.length > AVATAR_LIMIT) {
    delete copy.avatarDataUrl;
  }
  const item: CardVersion = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || defaultVersionName(),
    cardName: ws.characterName || "未命名角色",
    savedAt: Date.now(),
    workspace: copy,
  };
  save([item, ...listVersions()].slice(0, MAX));
  return item;
}

export function removeVersion(id: string): void {
  save(listVersions().filter(v => v.id !== id));
}

export function clearVersions(): void {
  save([]);
}

export function defaultVersionName(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
