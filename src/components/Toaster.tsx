import { useEffect, useState } from "react";
import { subscribeToast } from "../ui/toast";
import type { ToastItem } from "../ui/toast";

/** 右下角提示条：任何地方调 toast() 都会在这里冒出来。 */
export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    return subscribeToast(t => {
      setItems(list => [...list, t].slice(-4));
      window.setTimeout(() => {
        setItems(list => list.filter(x => x.id !== t.id));
      }, 2800);
    });
  }, []);

  if (items.length === 0) return null;

  return (
    <div className="toaster">
      {items.map(t => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
