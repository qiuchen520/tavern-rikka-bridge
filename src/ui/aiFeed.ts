export interface AiActivity {
  id: number;
  label: string;
  text: string;
  thinking: string;
  status: "running" | "done" | "error";
  error?: string;
  startedAt: number;
  endedAt?: number;
  model?: string;
  baseUrl?: string;
}

const MAX = 12;

let list: AiActivity[] = [];
let seq = 0;
const subs = new Set<() => void>();
let scheduled = false;

function flush() {
  scheduled = false;
  subs.forEach(fn => fn());
}

function emitThrottled() {
  if (scheduled) return;
  scheduled = true;
  window.setTimeout(flush, 70);
}

export function subscribeAi(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

/** 最近的活动，最新的在最前面。 */
export function getActivities(): AiActivity[] {
  return list;
}

function find(id: number): AiActivity | undefined {
  return list.find(a => a.id === id);
}

export function beginActivity(
  label: string,
  meta?: { model?: string; baseUrl?: string },
): number {
  const act: AiActivity = {
    id: ++seq,
    label,
    text: "",
    thinking: "",
    status: "running",
    startedAt: Date.now(),
    model: meta?.model,
    baseUrl: meta?.baseUrl,
  };
  list = [act, ...list].slice(0, MAX);
  flush();
  return act.id;
}

export function pushDelta(id: number, kind: "text" | "thinking", chunk: string): void {
  const act = find(id);
  if (!act) return;
  if (kind === "text") act.text += chunk;
  else act.thinking += chunk;
  emitThrottled();
}

export function endActivity(id: number, error?: string): void {
  const act = find(id);
  if (!act) return;
  act.status = error ? "error" : "done";
  act.error = error;
  act.endedAt = Date.now();
  flush();
}

export function clearActivity(): void {
  list = [];
  flush();
}
