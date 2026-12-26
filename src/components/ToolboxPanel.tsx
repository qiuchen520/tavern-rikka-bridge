import { useMemo, useState } from "react";
import type { PanelProps } from "./types";
import {
  ALL_SCOPE,
  type TransformScope,
  makeReplacer,
  makeXmlToMarkdownTransform,
  mapWorkspaceStrings,
  previewTransform,
  xmlToMarkdown,
} from "../utils/transform";
import { Check, Field } from "./ui";

const SCOPE_LABELS: { key: keyof TransformScope; label: string; hint: string }[] = [
  { key: "meta", label: "角色信息", hint: "名称 / 标签 / 开场白" },
  { key: "systemPrompt", label: "角色设定", hint: "所有块的内容" },
  { key: "preset", label: "预设消息", hint: "全部消息内容" },
  { key: "regex", label: "替换规则", hint: "名称 / 查找 / 替换" },
  { key: "lorebook", label: "世界书", hint: "书名 / 关键词 / 内容" },
];

export function ToolboxPanel({ workspace, dispatch }: PanelProps) {
  const [scope, setScope] = useState<TransformScope>(ALL_SCOPE);

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">批量工具</h2>
          <p className="panel-desc">
            对整个工作区做批量修改。<strong>应用后会直接改掉内容</strong>，动手前先看一眼预览数。
          </p>
        </div>
      </div>

      <ScopeSelector scope={scope} onChange={setScope} />
      <ReplaceTool workspace={workspace} dispatch={dispatch} scope={scope} />
      <XmlToMarkdownTool workspace={workspace} dispatch={dispatch} scope={scope} />
    </div>
  );
}

function ScopeSelector({
  scope,
  onChange,
}: {
  scope: TransformScope;
  onChange: (s: TransformScope) => void;
}) {
  const allOn = SCOPE_LABELS.every(s => scope[s.key]);
  return (
    <div className="card">
      <div className="card-head">
        <span className="card-title">作用范围</span>
        <span className="spacer" />
        <button
          className="btn sm ghost"
          onClick={() => {
            const v = !allOn;
            onChange({ meta: v, systemPrompt: v, preset: v, regex: v, lorebook: v });
          }}
        >
          {allOn ? "全部取消" : "全部勾选"}
        </button>
      </div>
      <div className="scope-grid">
        {SCOPE_LABELS.map(s => (
          <label key={s.key} className="scope-item">
            <input
              type="checkbox"
              checked={scope[s.key]}
              onChange={e => onChange({ ...scope, [s.key]: e.target.checked })}
            />
            <span className="scope-item-text">
              <strong>{s.label}</strong>
              <em>{s.hint}</em>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

function ReplaceTool({ workspace, dispatch, scope }: PanelProps & { scope: TransformScope }) {
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [isRegex, setIsRegex] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<string | null>(null);

  const previewCount = useMemo(() => {
    if (!find) return 0;
    try {
      const fn = makeReplacer({ find, replace, caseSensitive, isRegex });
      return previewTransform(workspace, fn, scope);
    } catch {
      return 0;
    }
  }, [find, replace, caseSensitive, isRegex, workspace, scope]);

  const apply = () => {
    setError(null);
    setLastResult(null);
    try {
      const fn = makeReplacer({ find, replace, caseSensitive, isRegex });
      const { workspace: next, replacements } = mapWorkspaceStrings(workspace, fn, scope);
      dispatch({ type: "REPLACE", workspace: next });
      setLastResult(`已替换 ${replacements} 处`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="card">
      <div className="card-head">
        <span className="card-title">查找并替换</span>
        <span className={`tag ${previewCount > 0 ? "green" : "muted"}`}>
          {previewCount > 0 ? `会影响 ${previewCount} 处` : "还没有命中"}
        </span>
      </div>

      <div className="grid-2">
        <Field label="查找">
          <textarea
            rows={3}
            value={find}
            onChange={e => setFind(e.target.value)}
            placeholder={isRegex ? "正则，例如：\\{\\{user\\}\\}" : "普通文字，例如：{{user}}"}
          />
        </Field>
        <Field label="替换成">
          <textarea
            rows={3}
            value={replace}
            onChange={e => setReplace(e.target.value)}
            placeholder="正则模式下可用 $1 引用分组"
          />
        </Field>
      </div>

      <div className="card-foot">
        <Check checked={caseSensitive} onChange={setCaseSensitive}>
          区分大小写
        </Check>
        <Check checked={isRegex} onChange={setIsRegex}>
          正则模式
        </Check>
        <span className="spacer" />
        <button className="btn primary" onClick={apply} disabled={!find}>
          应用替换
        </button>
      </div>

      {error && <p className="note red">{error}</p>}
      {lastResult && <p className="note green">{lastResult}</p>}
    </div>
  );
}

function XmlToMarkdownTool({ workspace, dispatch, scope }: PanelProps & { scope: TransformScope }) {
  const [headerLevel, setHeaderLevel] = useState(2);
  const [lowercaseTagNames, setLowercaseTagNames] = useState(true);
  const [demoIn, setDemoIn] = useState(
    `<personality>\n  外向、爱笑、对甜食毫无抵抗力\n</personality>\n<example>\n<user>你好</user>\n<char>嗨~</char>\n</example>`,
  );
  const [lastResult, setLastResult] = useState<string | null>(null);

  const previewCount = useMemo(() => {
    const fn = makeXmlToMarkdownTransform({ headerLevel, lowercaseTagNames });
    return previewTransform(workspace, fn, scope);
  }, [headerLevel, lowercaseTagNames, workspace, scope]);

  const demoOut = useMemo(
    () => xmlToMarkdown(demoIn, { headerLevel, lowercaseTagNames }),
    [demoIn, headerLevel, lowercaseTagNames],
  );

  const apply = () => {
    setLastResult(null);
    const fn = makeXmlToMarkdownTransform({ headerLevel, lowercaseTagNames });
    const { workspace: next, replacements } = mapWorkspaceStrings(workspace, fn, scope);
    dispatch({ type: "REPLACE", workspace: next });
    setLastResult(`已转换 ${replacements} 处`);
  };

  return (
    <div className="card">
      <div className="card-head">
        <span className="card-title">XML 标签 → Markdown 标题</span>
        <span className={`tag ${previewCount > 0 ? "green" : "muted"}`}>
          {previewCount > 0 ? `会影响 ${previewCount} 处` : "没有找到 XML"}
        </span>
      </div>

      <p className="note">
        把 <code>&lt;性格&gt;内容&lt;/性格&gt;</code> 变成 <code>## 性格</code> + 正文，嵌套的也会一层层转换。
        很多角色卡用 XML 标签分段，转成 Markdown 后模型读得更准，也更省 token。
      </p>

      <div className="card-foot">
        <label className="inline-field">
          <span className="field-label">标题级别</span>
          <select value={headerLevel} onChange={e => setHeaderLevel(Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6].map(n => (
              <option key={n} value={n}>{`H${n} (${"#".repeat(n)})`}</option>
            ))}
          </select>
        </label>
        <Check checked={lowercaseTagNames} onChange={setLowercaseTagNames}>
          标签名转小写
        </Check>
        <span className="spacer" />
        <button className="btn primary" onClick={apply} disabled={previewCount === 0}>
          应用到工作区
        </button>
      </div>

      <div className="grid-2">
        <Field label="试一段看看（不影响工作区）">
          <textarea rows={6} value={demoIn} onChange={e => setDemoIn(e.target.value)} />
        </Field>
        <Field label="转换结果">
          <textarea rows={6} value={demoOut} readOnly />
        </Field>
      </div>

      {lastResult && <p className="note green">{lastResult}</p>}
    </div>
  );
}
