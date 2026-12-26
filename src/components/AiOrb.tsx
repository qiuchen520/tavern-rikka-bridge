import { useEffect, useRef, useState } from "react";
import { clearActivity, getActivities, subscribeAi } from "../ui/aiFeed";
import type { AiActivity } from "../ui/aiFeed";
import { Icon } from "./ui";

function duration(a: AiActivity): string {
  if (!a.endedAt) return "进行中…";
  return `${((a.endedAt - a.startedAt) / 1000).toFixed(1)}s`;
}

/** 右下角小球：点开能看到每一次 AI 调用说了什么、想了什么（保留最近 12 次）。 */
export function AiOrb() {
  const [, tick] = useState(0);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => subscribeAi(() => tick(n => n + 1)), []);

  const list = getActivities();
  const running = list.some(a => a.status === "running");
  const expandedId = pick ?? list[0]?.id ?? null;

  useEffect(() => {
    const el = bodyRef.current;
    if (open && el) el.scrollTop = 0;
  }, [open, list[0]?.id]);

  return (
    <>
      {open && (
        <div className="orb-panel">
          <div className="orb-head">
            <span className={`orb-dot ${running ? "running" : list[0]?.status ?? "idle"}`} />
            <strong>AI 活动</strong>
            <span className="spacer" />
            <span className="orb-time">{list.length} 条</span>
            <button className="icon-btn" onClick={() => setOpen(false)} title="收起">
              <Icon name="x" size={14} />
            </button>
          </div>

          <div className="orb-body" ref={bodyRef}>
            {list.length === 0 && <p className="orb-empty">还没有 AI 调用。</p>}

            {list.map(a => {
              const expanded = a.id === expandedId;
              return (
                <div key={a.id} className={`orb-item ${a.status}`}>
                  <button
                    className="orb-item-head"
                    onClick={() => setPick(expanded && a.id === list[0]?.id ? null : a.id)}
                  >
                    <span className={`orb-dot ${a.status}`} />
                    <span className="orb-item-label">{a.label}</span>
                    <span className="orb-time">{duration(a)}</span>
                  </button>

                  {!expanded && a.status === "error" && (
                    <div className="orb-item-err">{a.error}</div>
                  )}

                  {expanded && (
                    <div className="orb-item-body">
                      {a.model && (
                        <div className="orb-meta">
                          {a.model}
                          {a.baseUrl ? ` · ${a.baseUrl}` : ""}
                        </div>
                      )}

                      {a.error && <p className="note red">{a.error}</p>}

                      {a.thinking && (
                        <div className="orb-block">
                          <span className="orb-label">思考</span>
                          <pre className="orb-pre think">{a.thinking}</pre>
                        </div>
                      )}

                      <div className="orb-block">
                        <span className="orb-label">输出</span>
                        <pre className="orb-pre">
                          {a.text || (a.status === "running" ? "……" : "（空）")}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="orb-foot">
            <button className="btn sm ghost" onClick={() => clearActivity()}>
              清空记录
            </button>
          </div>
        </div>
      )}

      <button
        className={`orb ${running ? "is-running" : ""}`}
        onClick={() => setOpen(o => !o)}
        title="AI 活动记录"
      >
        <span className="orb-core" />
        {running && <span className="orb-pulse" />}
      </button>
    </>
  );
}
