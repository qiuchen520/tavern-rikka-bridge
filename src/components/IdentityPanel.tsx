import type { PanelProps } from "./types";

export function IdentityPanel({ workspace, dispatch }: PanelProps) {
  const patch = (p: Partial<typeof workspace>) => dispatch({ type: "PATCH_META", patch: p });

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">角色信息</h2>
          <p className="panel-desc">这些内容会写进导出的角色卡头部。</p>
        </div>
      </div>

      <div className="identity">
        <div className="avatar-box">
          {workspace.avatarDataUrl ? (
            <img src={workspace.avatarDataUrl} alt="角色头像" className="avatar-img" />
          ) : (
            <div className="avatar-blank">无头像</div>
          )}
          <span className="chip muted">{sourceLabel(workspace.sourceSpec)}</span>
        </div>

        <div className="identity-fields">
          <label className="field">
            <span className="field-label">角色名称</span>
            <input
              className="input-lg"
              value={workspace.characterName}
              onChange={e => patch({ characterName: e.target.value })}
              placeholder="例如：妮妮"
            />
          </label>

          <div className="grid-2">
            <label className="field">
              <span className="field-label">创作者</span>
              <input
                value={workspace.characterCreator}
                onChange={e => patch({ characterCreator: e.target.value })}
                placeholder="可留空"
              />
            </label>
            <label className="field">
              <span className="field-label">角色版本</span>
              <input
                value={workspace.characterVersion}
                onChange={e => patch({ characterVersion: e.target.value })}
                placeholder="例如：1.0"
              />
            </label>
          </div>

          <label className="field">
            <span className="field-label">
              标签<span className="field-hint">用逗号分隔</span>
            </span>
            <input
              value={workspace.characterTags.join(", ")}
              onChange={e =>
                patch({
                  characterTags: e.target.value
                    .split(",")
                    .map(s => s.trim())
                    .filter(Boolean),
                })
              }
              placeholder="猫娘, 日常, 治愈"
            />
          </label>
        </div>
      </div>
    </div>
  );
}

function sourceLabel(spec: string | undefined): string {
  switch (spec) {
    case "v1":
      return "V1 角色卡";
    case "v2":
      return "V2 角色卡";
    case "v3":
      return "V3 角色卡";
    case "lorebook":
      return "独立世界书";
    default:
      return "手动创建";
  }
}
