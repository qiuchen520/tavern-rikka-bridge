import type { PanelProps } from "./types";
import { Help, Icon } from "./ui";

export function GreetingPanel({ workspace, dispatch }: PanelProps) {
  const alt = workspace.characterAlternateGreetings;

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
          <button
            className="btn sm"
            onClick={() => dispatch({ type: "ADD_ALTERNATE_GREETING" })}
          >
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
    </div>
  );
}
