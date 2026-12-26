import type { WorkspaceState } from "../types/model";

export interface RecentCard {
  id: string;
  name: string;
  sourceSpec?: string;
  savedAt: number;
  workspace: WorkspaceState;
}

const KEY = "trb.recent";
const MAX = 8;
const AVATAR_LIMIT = 120000;

export function listRecent(): RecentCard[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as RecentCard[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function save(list: RecentCard[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return;
  } catch {
    // 存不下就砍掉一半再试
    try {
      localStorage.setItem(KEY, JSON.stringify(list.slice(0, 3)));
    } catch {
      /* 放弃 */
    }
  }
}

/** 导入一张卡之后记一笔，下次在首页能直接点回来。 */
export function pushRecent(ws: WorkspaceState): void {
  const list = listRecent();
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const copy: WorkspaceState = { ...ws };
  if (copy.avatarDataUrl && copy.avatarDataUrl.length > AVATAR_LIMIT) {
    delete copy.avatarDataUrl;
  }
  const item: RecentCard = {
    id,
    name: ws.characterName || "未命名角色",
    sourceSpec: ws.sourceSpec,
    savedAt: Date.now(),
    workspace: copy,
  };
  save([item, ...list].slice(0, MAX));
}

export function removeRecent(id: string): void {
  save(listRecent().filter(x => x.id !== id));
}

export function clearRecent(): void {
  save([]);
}

export function timeAgo(ts: number): string {
  const d = Date.now() - ts;
  const min = Math.floor(d / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 小时前`;
  const day = Math.floor(h / 24);
  if (day < 30) return `${day} 天前`;
  const dt = new Date(ts);
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
}
