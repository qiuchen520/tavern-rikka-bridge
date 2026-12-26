import { useState } from "react";
import type { PanelProps } from "./types";
import type { SystemPromptBlock } from "../types/model";
import type { AiSettings } from "../ai/settings";
import { activeProvider } from "../ai/settings";
import { expandBlock } from "../ai/generate";
import { Help, Icon } from "./ui";
import { AiDiffModal } from "./AiDiffModal";

const KEY_OPTIONS: { value: string; label: string }[] = [
  { value: "system_prompt", label: "系统提示词" },
  { value: "description", label: "角色描述" },
  { value: "personality", label: "性格" },
  { value: "scenario", label: "场景" },
  { value: "mes_example", label: "对话示例" },
  { value: "creator_notes", label: "创作者备注" },
  { value: "post_history_instructions", label: "历史后指令" },
  { value: "depth_prompt", label: "深度提示" },
  { value: "custom", label: "自定义" },
];

interface Props extends PanelProps {
  ai: AiSettings;
}

export function SystemPromptPanel({ workspace, dispatch, ai }: Props) {
  const [err, setErr] = useState<string | null>(null);
  const [modal, setModal] = useState<{
    blockId: string;
    original: string;
    rewritten: string;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const provider = activeProvider(ai);

  const askExpand = async (block: SystemPromptBlock) => {
    if (!provider) {
      setErr("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }
    setErr(null);
    setModal({ blockId: block.id, original: block.content, rewritten: "", loading: true, error: null });
    try {
      const text = await expandBlock(provider, workspace, block.key, block.label, block.content);
      setModal(m => (m ? { ...m, rewritten: text, loading: false } : m));
    } catch (e) {
      setModal(m => (m ? { ...m, loading: false, error: (e as Error).message } : m));
    }
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">
            角色设定
            <Help title="关于角色设定">
              rikkahub 导入角色卡时只读取四类内容：系统提示词、角色描述、性格、场景。其余内容（对话示例、
              创作者备注、历史后指令……）在导出时会自动合并进系统提示词，不会丢失。
              <br />
              关掉某一行的「启用」，导出时就会把这一块排除掉。
              <br />
              每块右边的「AI 扩写」会让模型按整张卡的上下文补写这一块。
            </Help>
          </div>
          <p className="panel-desc">角色是什么样、怎么说话，都写在这里。</p>
        </div>
        <button className="btn sm" onClick={() => dispatch({ type: "ADD_SYSTEM_BLOCK" })}>
          <Icon name="plus" size={14} />
          新增一块
        </button>
      </div>

      {err && (
        <div className="note red banner-row">
          <span>{err}</span>
          <span className="spacer" />
          <button className="icon-btn" onClick={() => setErr(null)} title="关闭">
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      {workspace.systemPromptBlocks.length === 0 && (
        <p className="empty-inline">还没有内容。点右上角「新增一块」开始写，或者导入一张角色卡自动填充。</p>
      )}

      {workspace.systemPromptBlocks.map((b, i) => (
        <BlockEditor
          key={b.id}
          block={b}
          isFirst={i === 0}
          isLast={i === workspace.systemPromptBlocks.length - 1}
          onChange={patch => dispatch({ type: "UPDATE_SYSTEM_BLOCK", id: b.id, patch })}
          onRemove={() => dispatch({ type: "REMOVE_SYSTEM_BLOCK", id: b.id })}
          onMove={dir => dispatch({ type: "MOVE_SYSTEM_BLOCK", id: b.id, direction: dir })}
          onExpand={() => void askExpand(b)}
        />
      ))}

      {modal && (
        <AiDiffModal
          title={`AI 扩写 · ${KEY_OPTIONS.find(o => o.value === (workspace.systemPromptBlocks.find(b => b.id === modal.blockId)?.key ?? ""))?.label ?? "设定块"}`}
          original={modal.original}
          rewritten={modal.rewritten}
          loading={modal.loading}
          error={modal.error}
          applyLabel="替换这块内容"
          onApply={() => {
            dispatch({ type: "UPDATE_SYSTEM_BLOCK", id: modal.blockId, patch: { content: modal.rewritten } });
            setModal(null);
          }}
          onRegenerate={() => {
            const b = workspace.systemPromptBlocks.find(x => x.id === modal.blockId);
            if (b) void askExpand(b);
          }}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}

function BlockEditor({
  block,
  isFirst,
  isLast,
  onChange,
  onRemove,
  onMove,
  onExpand,
}: {
  block: SystemPromptBlock;
  isFirst: boolean;
  isLast: boolean;
  onChange: (patch: Partial<SystemPromptBlock>) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  onExpand: () => void;
}) {
  return (
    <div className={`card ${block.enabled ? "" : "is-off"}`}>
      <div className="card-head">
        <select
          className="select-sm"
          value={block.key}
          onChange={e => onChange({ key: e.target.value })}
          title="这一块导出时对应的字段"
        >
          {KEY_OPTIONS.map(o => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <input
          className="ghost-input grow"
          value={block.label}
          onChange={e => onChange({ label: e.target.value })}
          placeholder="给自己看的标题"
        />
        <label className="check">
          <input
            type="checkbox"
            checked={block.enabled}
            onChange={e => onChange({ enabled: e.target.checked })}
          />
          <span>启用</span>
        </label>
        <button className="btn sm" onClick={onExpand} title="让 AI 按整张卡的上下文补写这一块">
          AI 扩写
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
        rows={7}
        value={block.content}
        onChange={e => onChange({ content: e.target.value })}
        placeholder="这一块的内容……"
      />
    </div>
  );
}
