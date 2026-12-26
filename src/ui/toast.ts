export interface ToastItem {
  id: number;
  text: string;
  kind: "ok" | "err" | "info";
}

type Listener = (t: ToastItem) => void;

let seq = 0;
const listeners = new Set<Listener>();

export function toast(text: string, kind: ToastItem["kind"] = "ok"): void {
  const item: ToastItem = { id: ++seq, text, kind };
  listeners.forEach(fn => fn(item));
}

export function subscribeToast(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
