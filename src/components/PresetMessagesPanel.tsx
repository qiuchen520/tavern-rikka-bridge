import type { PanelProps } from "./types";
import type { PresetMessage, PresetRole } from "../types/model";
import { Help, Icon } from "./ui";

const ROLES: { value: PresetRole; label: string }[] = [
  { value: "assistant", label: "角色" },
  { value: "user", label: "用户" },
  { value: "system", label: "系统" },
];

export function PresetMessagesPanel({ workspace, dispatch }: PanelProps) {
  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">
            预设消息
            <Help title="关于预设消息">
              「预设消息」是一段预先写好的对话，导入 rikkahub 后会摆在对话最前面。
              <br />
              第一条「角色」消息会被当成开场白用；剩下的消息导出时会并进系统提示词，不会丢。
            </Help>
          </div>
          <p className="panel-desc">预先写进对话开头的消息。</p>
        </div>
        <button className="btn sm" onClick={() => dispatch({ type: "ADD_PRESET" })}>
          <Icon name="plus" size={14} />
          新增消息
        </button>
      </div>

      {workspace.presetMessages.length === 0 && (
        <p className="empty-inline">还没有预设消息。</p>
      )}

      {workspace.presetMessages.map((m, i) => (
        <PresetEditor
          key={m.id}
          msg={m}
          isFirst={i === 0}
          isLast={i === workspace.presetMessages.length - 1}
          firstMesPreview={i === 0 ? workspace.characterFirstMes : undefined}
          onChange={patch => dispatch({ type: "UPDATE_PRESET", id: m.id, patch })}
          onRemove={() => dispatch({ type: "REMOVE_PRESET", id: m.id })}
          onMove={dir => dispatch({ type: "MOVE_PRESET", id: m.id, direction: dir })}
          onPromote={() => dispatch({ type: "PROMOTE_PRESET_TO_FIRST_MES", id: m.id })}
        />
      ))}
    </div>
  );
}

function PresetEditor({
  msg,
  isFirst,
  isLast,
  firstMesPreview,
  onChange,
  onRemove,
  onMove,
  onPromote,
}: {
  msg: PresetMessage;
  isFirst: boolean;
  isLast: boolean;
  firstMesPreview?: string;
  onChange: (patch: Partial<PresetMessage>) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  onPromote: () => void;
}) {
  const isLikelyFirstMes = isFirst && msg.role === "assistant";

  return (
    <div className="card">
      <div className="card-head">
        <select
          className="select-sm"
          value={msg.role}
          onChange={e => onChange({ role: e.target.value as PresetRole })}
        >
          {ROLES.map(r => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
        {isLikelyFirstMes && <span className="tag green">作为开场白</span>}
        <span className="spacer" />
        <button className="btn sm ghost" onClick={onPromote}>
          设为开场白
        </button>
        <button className="icon-btn" disabled={isFirst} onClick={() => onMove(-1)} title="上移">
          <Icon name="up" size={15} />
        </button>
        <button className="icon-btn" disabled={isLast} onClick={() => onMove(1)} title="下移">
          <Icon name="down" size={15} />
        </button>
        <button className="icon-btn danger" onClick={onRemove} title="删除">
          <Icon name="trash" size={15} />
        </button>
      </div>

      <textarea
        rows={5}
        value={msg.content}
        onChange={e => onChange({ content: e.target.value })}
        placeholder="消息内容……"
      />

      {firstMesPreview !== undefined && firstMesPreview !== msg.content && msg.role === "assistant" && (
        <p className="note amber">
          这条和「开场白」页的主开场白内容不一样。导出时以主开场白为准。
        </p>
      )}
    </div>
  );
}
