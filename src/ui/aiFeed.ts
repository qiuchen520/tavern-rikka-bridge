export interface AiActivity {
  id: number;
  label: string;
  text: string;
  thinking: string;
  status: "running" | "done" | "error";
  error?: string;
  startedAt: number;
  endedAt?: number;
}

let current: AiActivity | null = null;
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

export function getActivity(): AiActivity | null {
  return current;
}

export function beginActivity(label: string): number {
  current = {
    id: ++seq,
    label,
    text: "",
    thinking: "",
    status: "running",
    startedAt: Date.now(),
  };
  flush();
  return current.id;
}

export function pushDelta(id: number, kind: "text" | "thinking", chunk: string): void {
  if (!current || current.id !== id) return;
  if (kind === "text") current.text += chunk;
  else current.thinking += chunk;
  emitThrottled();
}

export function endActivity(id: number, error?: string): void {
  if (!current || current.id !== id) return;
  current.status = error ? "error" : "done";
  current.error = error;
  current.endedAt = Date.now();
  flush();
}

export function clearActivity(): void {
  current = null;
  flush();
}
