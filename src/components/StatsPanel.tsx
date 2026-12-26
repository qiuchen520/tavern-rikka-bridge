import { useMemo } from "react";
import type { PanelProps } from "./types";
import { blockText } from "../diagnostics/checks";

export function StatsPanel({ workspace }: PanelProps) {
  const s = useMemo(() => {
    let chars = 0;
    for (const b of workspace.systemPromptBlocks) if (b.enabled) chars += b.content.length;
    chars += workspace.characterFirstMes.length;
    for (const g of workspace.characterAlternateGreetings) chars += g.length;

    let entries = 0;
    let enabledEntries = 0;
    let constantEntries = 0;
    let worldChars = 0;
    const ranked: { id: string; name: string; chars: number; constant: boolean }[] = [];

    for (const lb of workspace.lorebooks) {
      for (const e of lb.entries) {
        entries += 1;
        if (e.enabled) enabledEntries += 1;
        if (e.enabled && e.constant) constantEntries += 1;
        if (e.enabled) {
          worldChars += e.content.length;
          ranked.push({ id: e.id, name: e.name || "未命名", chars: e.content.length, constant: e.constant });
        }
      }
    }
    ranked.sort((a, b) => b.chars - a.chars);

    return {
      blocks: workspace.systemPromptBlocks.length,
      cardChars: chars,
      alternates: workspace.characterAlternateGreetings.length,
      regex: workspace.regexEntries.length,
      lorebooks: workspace.lorebooks.length,
      entries,
      enabledEntries,
      constantEntries,
      worldChars,
      worldTokens: Math.round(worldChars * 1.3),
      cardTokens: Math.round(chars * 1.3),
      top5: ranked.slice(0, 5),
    };
  }, [workspace]);

  const enabledPct = s.entries > 0 ? Math.round((s.enabledEntries / s.entries) * 100) : 0;
  const constPct = s.enabledEntries > 0 ? Math.round((s.constantEntries / s.enabledEntries) * 100) : 0;

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">统计</div>
          <p className="panel-desc">这张卡现在有多重、东西都堆在哪。</p>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <span className="stat-value">~{s.cardTokens.toLocaleString()}</span>
          <span className="stat-label">角色内容 token</span>
          <span className="stat-sub">{s.cardChars.toLocaleString()} 字符</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">~{s.worldTokens.toLocaleString()}</span>
          <span className="stat-label">世界书 token</span>
          <span className="stat-sub">{s.worldChars.toLocaleString()} 字符</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{s.entries}</span>
          <span className="stat-label">世界书条目</span>
          <span className="stat-sub">{s.enabledEntries} 启用 · {s.entries - s.enabledEntries} 禁用</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{s.constantEntries}</span>
          <span className="stat-label">常驻条目</span>
          <span className="stat-sub">每轮都要吃一次</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{s.blocks}</span>
          <span className="stat-label">设定块</span>
          <span className="stat-sub">{s.alternates} 条备选开场白</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{s.regex}</span>
          <span className="stat-label">替换规则</span>
          <span className="stat-sub">{s.lorebooks} 本世界书</span>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <span className="card-title">世界书结构</span>
        </div>

        <div className="dist-row">
          <span className="dist-label">启用的条目</span>
          <div className="dist-bar">
            <div className="dist-fill green" style={{ width: `${enabledPct}%` }} />
          </div>
          <span className="dist-num">{s.enabledEntries}/{s.entries}</span>
        </div>

        <div className="dist-row">
          <span className="dist-label">其中常驻</span>
          <div className="dist-bar">
            <div className="dist-fill amber" style={{ width: `${constPct}%` }} />
          </div>
          <span className="dist-num">{s.constantEntries}</span>
        </div>
      </div>

      {s.top5.length > 0 && (
        <div className="card">
          <div className="card-head">
            <span className="card-title">最长的 5 条</span>
            <span className="tag muted">越靠前越吃上下文</span>
          </div>
          {s.top5.map(e => (
            <div key={e.id} className="dist-row">
              <span className="dist-label">{e.name}</span>
              <div className="dist-bar">
                <div
                  className={`dist-fill ${e.constant ? "amber" : "accent"}`}
                  style={{ width: `${Math.min(100, (e.chars / Math.max(1, s.top5[0].chars)) * 100)}%` }}
                />
              </div>
              <span className="dist-num">{e.chars.toLocaleString()} 字</span>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <span className="card-title">字段速览</span>
        </div>
        <div className="stat-rows">
          {[
            ["角色描述", blockText(workspace, "description")],
            ["性格", blockText(workspace, "personality")],
            ["场景", blockText(workspace, "scenario")],
            ["对话示例", blockText(workspace, "mes_example")],
            ["系统提示词", blockText(workspace, "system_prompt")],
            ["主开场白", workspace.characterFirstMes],
          ].map(([label, text]) => (
            <div key={label} className="stat-row">
              <span className="dist-label">{label}</span>
              <span className="dist-num">{text.length.toLocaleString()} 字</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
