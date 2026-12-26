import { useEffect, useRef, useState } from "react";
import { clearActivity, getActivity, subscribeAi } from "../ui/aiFeed";
import { Icon } from "./ui";

/** 右下角小球：点开能看到 AI 正在说什么、想什么。 */
export function AiOrb() {
  const [, tick] = useState(0);
  const [open, setOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => subscribeAi(() => tick(n => n + 1)), []);

  const act = getActivity();
  const running = act?.status === "running";

  useEffect(() => {
    const el = bodyRef.current;
    if (open && el) el.scrollTop = el.scrollHeight;
  }, [open, act?.text, act?.thinking]);

  return (
    <>
      {open && (
        <div className="orb-panel">
          <div className="orb-head">
            <span className={`orb-dot ${act ? act.status : "idle"}`} />
            <strong>{act ? act.label : "AI 活动"}</strong>
            <span className="spacer" />
            {act && (
              <span className="orb-time">
                {act.endedAt
                  ? `${((act.endedAt - act.startedAt) / 1000).toFixed(1)}s`
                  : "进行中…"}
              </span>
            )}
            <button className="icon-btn" onClick={() => setOpen(false)} title="收起">
              <Icon name="x" size={14} />
            </button>
          </div>

          <div className="orb-body" ref={bodyRef}>
            {!act && <p className="orb-empty">还没有 AI 调用。</p>}

            {act && act.error && <p className="note red">{act.error}</p>}

            {act && act.thinking && (
              <div className="orb-block">
                <span className="orb-label">思考</span>
                <pre className="orb-pre think">{act.thinking}</pre>
              </div>
            )}

            {act && (
              <div className="orb-block">
                <span className="orb-label">输出</span>
                <pre className="orb-pre">{act.text || (running ? "……" : "（空）")}</pre>
              </div>
            )}
          </div>

          <div className="orb-foot">
            <button className="btn sm ghost" onClick={() => clearActivity()}>
              清空
            </button>
          </div>
        </div>
      )}

      <button
        className={`orb ${running ? "is-running" : ""}`}
        onClick={() => setOpen(o => !o)}
        title={act ? `AI：${act.label}` : "AI 活动"}
      >
        <span className="orb-core" />
        {running && <span className="orb-pulse" />}
      </button>
    </>
  );
}
