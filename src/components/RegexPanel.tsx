import type { PanelProps } from "./types";
import type { RegexEntry } from "../types/model";
import { Check, Help, Icon } from "./ui";

const TEMPLATES: { name: string; findRegex: string; replaceString: string; scope: { user: boolean; assistant: boolean; display: boolean } }[] = [
  {
    name: "隐藏 HTML 标签",
    findRegex: "<\\/?[a-zA-Z][a-zA-Z0-9-]*[^>]*>",
    replaceString: "",
    scope: { user: false, assistant: true, display: true },
  },
  {
    name: "隐藏思维链 <Analysis>",
    findRegex: "<Analysis>[\\s\\S]*?<\\/Analysis>",
    replaceString: "",
    scope: { user: true, assistant: true, display: false },
  },
  {
    name: "折叠变量更新 <UpdateVariable>",
    findRegex: "<UpdateVariable>[\\s\\S]*?<\\/UpdateVariable>",
    replaceString: "<details><summary>变量更新</summary>$&</details>",
    scope: { user: false, assistant: true, display: true },
  },
  {
    name: "删除多余空行",
    findRegex: "\\n{3,}",
    replaceString: "\\n\\n",
    scope: { user: false, assistant: true, display: true },
  },
  {
    name: "移除 {{user}} 占位符",
    findRegex: "\\{\\{user\\}\\}\\s*[:：]?\\s*",
    replaceString: "",
    scope: { user: true, assistant: true, display: false },
  },
];

export function RegexPanel({ workspace, dispatch }: PanelProps) {
  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">
            替换规则
            <Help title="关于替换规则">
              用正则表达式自动改写消息文本，比如把{" "}
              <code>&lt;thought&gt;…&lt;/thought&gt;</code> 删掉。
              <br />
              rikkahub 本身不会执行这些规则，它们会随角色卡一起导出，给支持该字段的其他酒馆工具使用。
            </Help>
          </div>
          <p className="panel-desc">自动改写文本的正则规则。</p>
        </div>
        <div className="panel-actions">
          <button className="btn sm" onClick={() => dispatch({ type: "ADD_REGEX" })}>
            <Icon name="plus" size={14} />
            新增规则
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <span className="card-title">常用模板</span>
          <span className="tag muted">点一下就加一条</span>
        </div>
        <div className="tpl-row">
          {TEMPLATES.map(t => (
            <button
              key={t.name}
              className="btn sm"
              onClick={() => dispatch({ type: "ADD_REGEX", preset: t })}
            >
              <Icon name="plus" size={13} />
              {t.name}
            </button>
          ))}
        </div>
      </div>

      {workspace.regexEntries.length === 0 && (
        <p className="empty-inline">还没有替换规则。</p>
      )}

      {workspace.regexEntries.map(r => (
        <RegexEditor
          key={r.id}
          entry={r}
          onChange={patch => dispatch({ type: "UPDATE_REGEX", id: r.id, patch })}
          onRemove={() => dispatch({ type: "REMOVE_REGEX", id: r.id })}
        />
      ))}
    </div>
  );
}

function RegexEditor({
  entry,
  onChange,
  onRemove,
}: {
  entry: RegexEntry;
  onChange: (patch: Partial<RegexEntry>) => void;
  onRemove: () => void;
}) {
  let regexValid = true;
  if (entry.findRegex) {
    try {
      new RegExp(entry.findRegex);
    } catch {
      regexValid = false;
    }
  }

  return (
    <div className={`card ${entry.disabled ? "is-off" : ""}`}>
      <div className="card-head">
        <input
          className="ghost-input grow"
          value={entry.name}
          onChange={e => onChange({ name: e.target.value })}
          placeholder="规则名称"
        />
        <Check checked={!entry.disabled} onChange={v => onChange({ disabled: !v })}>
          启用
        </Check>
        <button className="icon-btn danger" onClick={onRemove} title="删除">
          <Icon name="trash" size={15} />
        </button>
      </div>

      <div className="grid-2">
        <label className="field">
          <span className="field-label">查找（正则）</span>
          <textarea
            rows={3}
            className={regexValid ? "" : "invalid"}
            value={entry.findRegex}
            onChange={e => onChange({ findRegex: e.target.value })}
            placeholder="例如：<thought>(.*?)</thought>"
          />
        </label>
        <label className="field">
          <span className="field-label">替换成</span>
          <textarea
            rows={3}
            value={entry.replaceString}
            onChange={e => onChange({ replaceString: e.target.value })}
            placeholder="例如：（思考已隐藏）"
          />
        </label>
      </div>

      {!regexValid && <p className="note red">正则语法有误，导出后规则可能失效。</p>}

      <div className="scope-row">
        <span className="scope-label">作用于</span>
        <Check checked={entry.scope.user} onChange={v => onChange({ scope: { ...entry.scope, user: v } })}>
          用户消息
        </Check>
        <Check
          checked={entry.scope.assistant}
          onChange={v => onChange({ scope: { ...entry.scope, assistant: v } })}
        >
          角色回复
        </Check>
        <Check
          checked={entry.scope.display}
          onChange={v => onChange({ scope: { ...entry.scope, display: v } })}
        >
          只改显示
        </Check>
      </div>
    </div>
  );
}
