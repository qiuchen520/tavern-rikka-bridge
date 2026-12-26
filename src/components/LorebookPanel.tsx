import { useState } from "react";
import type { PanelProps } from "./types";
import type { Lorebook, LorebookEntry, LorebookPosition, LorebookRole } from "../types/model";
import type { AiSettings } from "../ai/settings";
import { activeProvider } from "../ai/settings";
import { generateLoreEntries } from "../ai/generate";
import type { GenEntry } from "../ai/generate";
import { Check, Field, Help, Icon } from "./ui";

const POSITIONS: { value: LorebookPosition; label: string }[] = [
  { value: "before_system_prompt", label: "系统提示之前" },
  { value: "after_system_prompt", label: "系统提示之后" },
  { value: "top_of_chat", label: "对话顶部" },
  { value: "bottom_of_chat", label: "对话底部" },
  { value: "at_depth", label: "指定深度" },
];

const ROLES: { value: LorebookRole; label: string }[] = [
  { value: "system", label: "系统" },
  { value: "user", label: "用户" },
  { value: "assistant", label: "角色" },
];

interface Props extends PanelProps {
  onExport: (idx: number) => void;
  ai: AiSettings;
}

export function LorebookPanel({ workspace, dispatch, onExport, ai }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(workspace.lorebooks[0]?.id ?? null);
  const selected =
    workspace.lorebooks.find(l => l.id === selectedId) ?? workspace.lorebooks[0] ?? null;

  const entryCount = workspace.lorebooks.reduce((n, l) => n + l.entries.length, 0);

  const provider = activeProvider(ai);
  const [genCount, setGenCount] = useState(5);
  const [genTopic, setGenTopic] = useState("");
  const [genBusy, setGenBusy] = useState(false);
  const [genErr, setGenErr] = useState<string | null>(null);
  const [genList, setGenList] = useState<GenEntry[]>([]);

  const runGen = async () => {
    if (!provider) {
      setGenErr("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }
    if (!selected) return;
    setGenBusy(true);
    setGenErr(null);
    try {
      const list = await generateLoreEntries(provider, workspace, genCount, genTopic);
      setGenList(list);
    } catch (e) {
      setGenErr((e as Error).message);
    } finally {
      setGenBusy(false);
    }
  };

  const applyGen = () => {
    if (!selected || genList.length === 0) return;
    dispatch({ type: "ADD_LOREBOOK_ENTRIES", lorebookId: selected.id, entries: genList });
    setGenList([]);
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">
            世界书
            <Help title="关于世界书">
              世界书就是一堆「关键词 → 一段设定」的条目：聊天里提到某个关键词，那段设定就会被塞进上下文。
              <br />
              rikkahub 不会自动读取角色卡里内嵌的世界书，所以导出时会把它们单独存成文件，
              需要在 rikkahub 里手动「世界书 → 导入」，再挂到助手上。
            </Help>
          </div>
          <p className="panel-desc">
            {workspace.lorebooks.length} 本 · {entryCount} 条设定
          </p>
        </div>
        <div className="panel-actions">
          <button
            className="btn sm"
            onClick={() => void runGen()}
            disabled={genBusy || !selected}
            title="让 AI 按角色卡的设定批量补条目"
          >
            <Icon name="pulse" size={14} />
            {genBusy ? "生成中…" : "AI 生成条目"}
          </button>
          <button className="btn sm" onClick={() => dispatch({ type: "ADD_LOREBOOK" })}>
            <Icon name="plus" size={14} />
            新增世界书
          </button>
        </div>
      </div>

      {(genList.length > 0 || genErr) && (
        <div className="card">
          <div className="card-head">
            <span className="card-title">AI 生成的条目</span>
            <span className="tag muted">{genList.length} 条</span>
            <span className="spacer" />
            <button className="btn sm" onClick={() => setGenList([])}>
              丢弃
            </button>
            <button className="btn sm primary" onClick={applyGen} disabled={genList.length === 0}>
              全部加入《{selected?.name || "未命名"}》
            </button>
          </div>

          {genErr && <p className="note red">{genErr}</p>}

          {genList.map((e, i) => (
            <div key={i} className="subcard">
              <div className="subcard-head">
                <span className="tag muted">#{i + 1}</span>
                <strong>{e.name}</strong>
                <span className="spacer" />
                <span className="entry-keys">{e.keys.join(" / ") || "无关键词"}</span>
              </div>
              <p className="note">{e.content}</p>
            </div>
          ))}
        </div>
      )}

      {selected && workspace.lorebooks.length > 0 && (
        <div className="card">
          <div className="card-head">
            <span className="card-title">AI 批量生成</span>
            <span className="tag muted">会追加到《{selected.name || "未命名"}》</span>
          </div>
          <div className="gen-row">
            <label className="inline-field">
              <span className="field-label">数量</span>
              <input
                type="number"
                min={1}
                max={20}
                value={genCount}
                onChange={e => setGenCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                style={{ width: 80 }}
              />
            </label>
            <input
              className="grow"
              value={genTopic}
              onChange={e => setGenTopic(e.target.value)}
              placeholder="想补哪方面？（可选）例如：地点 / 组织 / 人物关系 / 规则"
            />
          </div>
        </div>
      )}

      {workspace.lorebooks.length === 0 && (
        <p className="empty-inline">
          还没有世界书。导入带世界书的角色卡会自动出现在这里，也可以点右上角手动新建。
        </p>
      )}

      {workspace.lorebooks.length > 0 && (
        <div className="lb-layout">
          <aside className="lb-list">
            {workspace.lorebooks.map(lb => (
              <button
                key={lb.id}
                className={`lb-item ${selected?.id === lb.id ? "active" : ""}`}
                onClick={() => setSelectedId(lb.id)}
              >
                <span className="lb-name">{lb.name || "未命名"}</span>
                <span className="lb-count">{lb.entries.length} 条</span>
              </button>
            ))}
          </aside>

          <section className="lb-detail">
            {selected && (
              <>
                <div className="lb-toolbar">
                  <span className="spacer" />
                  <button
                    className="btn sm"
                    onClick={() => onExport(workspace.lorebooks.findIndex(l => l.id === selected.id))}
                  >
                    单独导出这本
                  </button>
                  <button
                    className="btn sm danger"
                    onClick={() => {
                      if (confirm(`删除世界书「${selected.name}」？`)) {
                        dispatch({ type: "REMOVE_LOREBOOK", id: selected.id });
                      }
                    }}
                  >
                    删除这本
                  </button>
                </div>

                <LorebookDetail
                  book={selected}
                  onMeta={patch => dispatch({ type: "UPDATE_LOREBOOK", id: selected.id, patch })}
                  onAddEntry={() => dispatch({ type: "ADD_LOREBOOK_ENTRY", lorebookId: selected.id })}
                  onUpdateEntry={(entryId, patch) =>
                    dispatch({ type: "UPDATE_LOREBOOK_ENTRY", lorebookId: selected.id, entryId, patch })
                  }
                  onRemoveEntry={entryId =>
                    dispatch({ type: "REMOVE_LOREBOOK_ENTRY", lorebookId: selected.id, entryId })
                  }
                />
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function LorebookDetail({
  book,
  onMeta,
  onAddEntry,
  onUpdateEntry,
  onRemoveEntry,
}: {
  book: Lorebook;
  onMeta: (patch: Partial<Lorebook>) => void;
  onAddEntry: () => void;
  onUpdateEntry: (entryId: string, patch: Partial<LorebookEntry>) => void;
  onRemoveEntry: (entryId: string) => void;
}) {
  return (
    <div className="lb-detail-inner">
      <div className="card">
        <div className="grid-2">
          <Field label="世界书名称">
            <input value={book.name} onChange={e => onMeta({ name: e.target.value })} />
          </Field>
          <Field label="描述">
            <input value={book.description} onChange={e => onMeta({ description: e.target.value })} />
          </Field>
        </div>
        <Check checked={book.enabled} onChange={v => onMeta({ enabled: v })}>
          启用这本世界书
        </Check>
      </div>

      <div className="lb-entries-head">
        <span className="card-title">条目（{book.entries.length}）</span>
        <span className="spacer" />
        <button className="btn sm" onClick={onAddEntry}>
          <Icon name="plus" size={14} />
          新增条目
        </button>
      </div>

      {book.entries.length === 0 && <p className="empty-inline">这本世界书还没有条目。</p>}

      {book.entries.map(e => (
        <EntryEditor
          key={e.id}
          entry={e}
          onChange={patch => onUpdateEntry(e.id, patch)}
          onRemove={() => onRemoveEntry(e.id)}
        />
      ))}
    </div>
  );
}

function EntryEditor({
  entry,
  onChange,
  onRemove,
}: {
  entry: LorebookEntry;
  onChange: (patch: Partial<LorebookEntry>) => void;
  onRemove: () => void;
}) {
  const showDepth = entry.position === "at_depth";

  return (
    <details className={`entry ${entry.enabled ? "" : "is-off"}`}>
      <summary>
        <span className="entry-dot" data-on={entry.enabled} />
        <span className="entry-name">{entry.name || "未命名条目"}</span>
        <span className="entry-keys">
          {entry.constant ? "常驻" : entry.keys.slice(0, 4).join(" / ") || "无关键词"}
        </span>
        <span className="entry-len">{entry.content.trim().length} 字</span>
      </summary>

      <div className="entry-body">
        <div className="card-head">
          <input
            className="ghost-input grow"
            value={entry.name}
            onChange={e => onChange({ name: e.target.value })}
            placeholder="条目名"
          />
          <Check checked={entry.enabled} onChange={v => onChange({ enabled: v })}>
            启用
          </Check>
          <Check checked={entry.constant} onChange={v => onChange({ constant: v })}>
            常驻（不用关键词也生效）
          </Check>
          <button className="icon-btn danger" onClick={onRemove} title="删除条目">
            <Icon name="trash" size={15} />
          </button>
        </div>

        <div className="grid-2">
          <Field label="关键词" hint="逗号分隔">
            <input
              value={entry.keys.join(", ")}
              onChange={e =>
                onChange({
                  keys: e.target.value
                    .split(",")
                    .map(s => s.trim())
                    .filter(Boolean),
                })
              }
              placeholder="图书馆, 旧书"
            />
          </Field>
          <Field label="次要关键词" hint="逗号分隔">
            <input
              value={entry.secondaryKeys.join(", ")}
              onChange={e =>
                onChange({
                  secondaryKeys: e.target.value
                    .split(",")
                    .map(s => s.trim())
                    .filter(Boolean),
                })
              }
            />
          </Field>
        </div>

        <Field label="内容">
          <textarea
            rows={5}
            value={entry.content}
            onChange={e => onChange({ content: e.target.value })}
            placeholder="命中关键词时要插入的设定……"
          />
        </Field>

        <details className="entry-adv">
          <summary>进阶设置</summary>
          <div className="entry-adv-body">
            <div className="grid-4">
              <Field label="插入位置">
                <select
                  value={entry.position}
                  onChange={e => onChange({ position: e.target.value as LorebookPosition })}
                >
                  {POSITIONS.map(p => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </Field>

              {showDepth && (
                <>
                  <Field label="注入深度">
                    <input
                      type="number"
                      value={entry.insertionDepth}
                      onChange={e => onChange({ insertionDepth: Number(e.target.value) || 0 })}
                    />
                  </Field>
                  <Field label="注入角色">
                    <select
                      value={entry.role}
                      onChange={e => onChange({ role: e.target.value as LorebookRole })}
                    >
                      {ROLES.map(r => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </>
              )}

              <Field label="优先级">
                <input
                  type="number"
                  value={entry.insertionOrder}
                  onChange={e => onChange({ insertionOrder: Number(e.target.value) || 0 })}
                />
              </Field>
              <Field label="扫描深度">
                <input
                  type="number"
                  value={entry.scanDepth}
                  onChange={e => onChange({ scanDepth: Number(e.target.value) || 0 })}
                />
              </Field>
            </div>

            <div className="scope-row">
              <Check checked={entry.useRegex} onChange={v => onChange({ useRegex: v })}>
                关键词按正则匹配
              </Check>
              <Check checked={entry.caseSensitive} onChange={v => onChange({ caseSensitive: v })}>
                区分大小写
              </Check>
              <Check checked={entry.selective} onChange={v => onChange({ selective: v })}>
                需要次要关键词同时命中
              </Check>
            </div>
          </div>
        </details>
      </div>
    </details>
  );
}
