import { useState } from "react";
import type { PanelProps } from "./types";
import type { AiSettings } from "../ai/settings";
import { activeProvider } from "../ai/settings";
import { GREETING_LENGTHS, GREETING_STYLES, generateGreeting } from "../ai/generate";
import { Help, Icon } from "./ui";
import { AiDiffModal } from "./AiDiffModal";

interface Props extends PanelProps {
  ai: AiSettings;
}

export function GreetingPanel({ workspace, dispatch, ai }: Props) {
  const alt = workspace.characterAlternateGreetings;

  const [style, setStyle] = useState(GREETING_STYLES[0].id);
  const [length, setLength] = useState("medium");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const provider = activeProvider(ai);

  const runGenerate = async () => {
    if (!provider) {
      setErr("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const text = await generateGreeting(provider, workspace, style, length, extra);
      setPreview(text);
    } catch (e) {
      setErr("生成失败：" + (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const regenerate = async () => {
    setPreview("");
    await runGenerate();
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">
            开场白
            <Help title="什么是开场白">
              角色说出的第一句话。rikkahub 导入角色卡时只认一个开场白，所以这里只有「主开场白」会被直接用上；
              备选开场白会留在卡片里，需要时用左侧「批量导出」给每个开场白各生成一份角色卡。
            </Help>
          </div>
          <p className="panel-desc">角色开场的第一个回复。</p>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <span className="card-title">AI 生成开场白</span>
          <span className="tag muted">用「AI 设置」里的模型</span>
        </div>

        <div className="gen-row">
          <label className="inline-field">
            <span className="field-label">风格</span>
            <select value={style} onChange={e => setStyle(e.target.value)}>
              {GREETING_STYLES.map(s => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-field">
            <span className="field-label">篇幅</span>
            <select value={length} onChange={e => setLength(e.target.value)}>
              {GREETING_LENGTHS.map(l => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <p className="note">{GREETING_STYLES.find(s => s.id === style)?.desc}</p>

        <input
          value={extra}
          onChange={e => setExtra(e.target.value)}
          placeholder="额外要求（可选）：例如「雨夜」「用第二人称」「先让角色提问」"
        />

        <div className="card-foot">
          <button className="btn primary" onClick={() => void runGenerate()} disabled={busy}>
            <Icon name="pulse" size={14} />
            {busy ? "生成中…" : "生成并预览"}
          </button>
          {err && <span className="note red">{err}</span>}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <span className="card-title">主开场白</span>
          <span className="tag green">导出时生效</span>
        </div>
        <textarea
          rows={7}
          value={workspace.characterFirstMes}
          onChange={e => dispatch({ type: "PATCH_META", patch: { characterFirstMes: e.target.value } })}
          placeholder="角色登场的第一句话……"
        />
      </div>

      <div className="card">
        <div className="card-head">
          <span className="card-title">备选开场白</span>
          <span className="tag muted">{alt.length} 条</span>
          <span className="spacer" />
          <button className="btn sm" onClick={() => dispatch({ type: "ADD_ALTERNATE_GREETING" })}>
            <Icon name="plus" size={14} />
            新增备选
          </button>
        </div>

        {alt.length === 0 && (
          <p className="empty-inline">还没有备选开场白。想要「同一个角色、不同开场」就加在这里。</p>
        )}

        {alt.map((g, i) => (
          <div key={i} className="subcard">
            <div className="subcard-head">
              <span className="tag muted">#{i + 1}</span>
              <span className="spacer" />
              <button
                className="btn sm ghost"
                onClick={() => dispatch({ type: "PROMOTE_ALTERNATE_TO_FIRST_MES", index: i })}
              >
                换到主开场白
              </button>
              <button
                className="btn sm danger"
                onClick={() => dispatch({ type: "REMOVE_ALTERNATE_GREETING", index: i })}
              >
                删除
              </button>
            </div>
            <textarea
              rows={4}
              value={g}
              onChange={e =>
                dispatch({
                  type: "UPDATE_ALTERNATE_GREETING",
                  index: i,
                  content: e.target.value,
                })
              }
              placeholder="备选的开场白……"
            />
          </div>
        ))}
      </div>

      {preview !== null && (
        <AiDiffModal
          title="AI 生成开场白 · 预览"
          original={workspace.characterFirstMes}
          rewritten={preview}
          loading={busy}
          error={err}
          applyLabel="替换主开场白"
          onApply={() => {
            dispatch({ type: "PATCH_META", patch: { characterFirstMes: preview } });
            setPreview(null);
          }}
          onApplyAs={() => {
            dispatch({ type: "ADD_ALTERNATE_GREETING" });
            dispatch({
              type: "UPDATE_ALTERNATE_GREETING",
              index: workspace.characterAlternateGreetings.length,
              content: preview,
            });
            setPreview(null);
          }}
          applyAsLabel="存为备选"
          onRegenerate={() => void regenerate()}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}
