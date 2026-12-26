import { useMemo } from "react";
import { diffStats, lineDiff } from "../utils/diff";

/** 红绿行对比：看清到底改了哪里。 */
export function DiffView({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => lineDiff(before, after), [before, after]);
  const stat = useMemo(() => diffStats(lines), [lines]);

  if (lines.length === 0) {
    return <p className="note">内容和原来一模一样，没有变化。</p>;
  }

  return (
    <div className="diffview">
      <div className="diffview-stat">
        <span className="dv-add">+{stat.added} 行</span>
        <span className="dv-del">−{stat.removed} 行</span>
        <span className="spacer" />
        <span>
          {before.length} → {after.length} 字
        </span>
      </div>
      <div className="diffview-body">
        {lines.map((l, i) => (
          <div key={i} className={`dl-row ${l.type}`}>
            <span className="dl-sign">{l.type === "add" ? "+" : l.type === "del" ? "−" : " "}</span>
            <span className="dl-text">{l.text || " "}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
