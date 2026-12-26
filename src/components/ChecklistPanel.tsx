import { useEffect, useRef, useState } from "react";
import type { Dispatch } from "react";
import type { WorkspaceState } from "../types/model";
import type { WorkspaceAction } from "../state/reducer";
import type { AiSettings } from "../ai/settings";
import { activeProvider } from "../ai/settings";
import { extractItemsFromImages, parseChecklist, revertDiffs, runChecklist } from "../ai/checklist";
import type { ChecklistRun } from "../ai/checklist";
import type { ChatImage } from "../ai/types";
import { readImageFiles } from "../utils/image";
import { toast } from "../ui/toast";
import { Help, Icon } from "./ui";
import { DiffView } from "./DiffView";

const STORAGE_KEY = "trb.checklist";

function loadText(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

interface Props {
  workspace: WorkspaceState;
  dispatch: Dispatch<WorkspaceAction>;
  ai: AiSettings;
  onOpenAiSettings: () => void;
}

export function ChecklistPanel({ workspace, dispatch, ai, onOpenAiSettings }: Props) {
  const [text, setText] = useState(loadText);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ChecklistRun[]>([]);
  const [openDiff, setOpenDiff] = useState<Record<number, boolean>>({});
  const [undo, setUndo] = useState<WorkspaceState[]>([]);
  const [images, setImages] = useState<ChatImage[]>([]);
  const imgRef = useRef<HTMLInputElement>(null);

  const provider = activeProvider(ai);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, text);
    } catch {
      /* 忽略 */
    }
  }, [text]);

  const items = parseChecklist(text);

  const addImages = async (files: FileList | File[]) => {
    try {
      const got = await readImageFiles(files);
      if (got.length === 0) return;
      setImages(list => [...list, ...got].slice(0, 6));
    } catch (e) {
      setError("读不了这张图：" + (e as Error).message);
    }
  };

  const recognize = async () => {
    if (busy) return;
    if (!provider) {
      setError("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }
    if (images.length === 0) {
      setError("先上传清单截图。");
      return;
    }
    setError(null);
    setBusy(true);
    setProgress("正在识别图片里的清单…");
    try {
      const got = await extractItemsFromImages(provider, images);
      setText(t => ((t.trim() ? t.trim() + "\n" : "") + got.join("\n")));
      setImages([]);
      toast(`从图片里认出 ${got.length} 条`, "ok");
    } catch (e) {
      setError("识别失败：" + (e as Error).message);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const start = async () => {
    if (busy) return;
    if (!provider) {
      setError("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }
    if (items.length === 0) {
      setError("清单是空的，先把要改的内容贴进来。");
      return;
    }

    setError(null);
    setResults([]);
    setOpenDiff({});
    setBusy(true);
    setUndo(u => [...u, workspace].slice(-6));

    try {
      const { results: out, finalWs } = await runChecklist(
        provider,
        workspace,
        items,
        (done, total, label) => setProgress(`${label}  (${done}/${total})`),
        next => dispatch({ type: "REPLACE", workspace: next }),
      );
      dispatch({ type: "REPLACE", workspace: finalWs });
      setResults(out);

      const changed = out.filter(r => r.status === "done").length;
      toast(`清单执行完：改了 ${changed} 条 / 共 ${out.length} 条`, "ok");
    } catch (e) {
      setError("执行失败：" + (e as Error).message);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const update = (index: number, patch: Partial<ChecklistRun>) =>
    setResults(list => list.map(r => (r.index === index ? { ...r, ...patch } : r)));

  const approve = (r: ChecklistRun) => {
    update(r.index, { approved: true });
    toast(`已通过：${r.item.slice(0, 20)}`, "ok");
  };

  const revert = (r: ChecklistRun) => {
    if (r.diffs.length === 0) return;
    setUndo(u => [...u, workspace].slice(-6));
    dispatch({ type: "REPLACE", workspace: revertDiffs(workspace, r.diffs) });
    update(r.index, { reverted: true, approved: false });
    toast("已撤回这一条", "info");
  };

  const approveAll = () => {
    setResults(list => list.map(r => (r.status === "done" && !r.reverted ? { ...r, approved: true } : r)));
    toast("全部通过", "ok");
  };

  const undoLastRun = () => {
    if (undo.length === 0) return;
    const last = undo[undo.length - 1];
    setUndo(undo.slice(0, -1));
    dispatch({ type: "REPLACE", workspace: last });
    setResults([]);
    toast("已撤销整次执行", "info");
  };

  const counts = {
    done: results.filter(r => r.status === "done").length,
    skip: results.filter(r => r.status === "skip").length,
    manual: results.filter(r => r.status === "manual").length,
    error: results.filter(r => r.status === "error").length,
    approved: results.filter(r => r.approved).length,
    reverted: results.filter(r => r.reverted).length,
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">
            清单执行
            <Help title="怎么用">
              把别人给你的、或者你自己整理的修改清单整段粘进来（一行一条就行，带序号也能认）。
              <br />
              <br />
              点「开始执行」，AI 会按条往下改，能自动改的直接写进工作区。
              <br />
              <br />
              改完下面会出来一份核验清单：每条写着改了什么、能展开看红绿对比。
              满意就点「通过」，不满意就「撤回」——撤回会把这条的内容还原回去。
            </Help>
          </div>
          <p className="panel-desc">粘贴清单 → AI 逐条执行 → 逐条核对通过或撤回。</p>
        </div>

        <div className="panel-actions">
          {undo.length > 0 && (
            <button className="btn sm ghost" onClick={undoLastRun}>
              撤销整次执行
            </button>
          )}
          <button className="btn sm primary" onClick={() => void start()} disabled={busy}>
            {busy ? "执行中…" : `开始执行 (${items.length} 条)`}
          </button>
        </div>
      </div>

      {error && (
        <div className="note red banner-row">
          <span>{error}</span>
          <span className="spacer" />
          {!provider && (
            <button className="btn sm" onClick={onOpenAiSettings}>
              去填接口
            </button>
          )}
          <button className="icon-btn" onClick={() => setError(null)} title="关闭">
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      {busy && <div className="note">正在执行：{progress || "准备中…"}</div>}

      <div className="card">
        <div className="card-head">
          <span className="card-title">清单截图</span>
          <span className="tag muted">最多 6 张</span>
          <span className="spacer" />
          <button className="btn sm" onClick={() => imgRef.current?.click()} disabled={busy}>
            <Icon name="plus" size={14} />
            上传图片
          </button>
          <button
            className="btn sm primary"
            onClick={() => void recognize()}
            disabled={busy || images.length === 0}
          >
            识别成清单文字
          </button>
        </div>
        <input
          ref={imgRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={e => {
            if (e.target.files) void addImages(e.target.files);
            e.target.value = "";
          }}
        />
        {images.length === 0 ? (
          <p className="empty-inline">把清单截图拖进来、粘贴到下面输入框里，或者点「上传图片」。</p>
        ) : (
          <div className="img-strip">
            {images.map((img, i) => (
              <div key={i} className="img-thumb">
                <img src={`data:${img.mime};base64,${img.data}`} alt="" />
                <button
                  className="icon-btn"
                  title="移除"
                  onClick={() => setImages(l => l.filter((_, j) => j !== i))}
                >
                  <Icon name="x" size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <span className="card-title">修改清单</span>
          <span className="tag muted">{items.length} 条</span>
          <span className="spacer" />
          <button className="btn sm ghost" onClick={() => setText("")} disabled={busy || text === ""}>
            清空
          </button>
        </div>
        <textarea
          rows={10}
          value={text}
          onChange={e => setText(e.target.value)}
          onPaste={e => {
            const files = Array.from(e.clipboardData.files);
            if (files.length > 0) {
              e.preventDefault();
              void addImages(files);
            }
          }}
          disabled={busy}
          placeholder={"一行一条，比如：\n1. 把 personality 精简成两行标签\n2. 开场白太干，加个雨夜氛围\n3. 世界书里的「系统」关键词太通用，换掉\n4. 把 description 里那段对话示例搬到 mes_example"}
        />
        <p className="note">每 6 条打一次 AI，条数多会慢一会儿；中途随时可以停（关掉页面就停）。</p>
      </div>

      {results.length > 0 && (
        <>
          <div className="score-card">
            <div className="score-meta">
              <span className="score-label">核验清单</span>
              <span className="score-counts">
                已改 {counts.done} · 跳过 {counts.skip} · 需人工 {counts.manual} · 出错 {counts.error}
                {counts.approved > 0 && ` · 已通过 ${counts.approved}`}
                {counts.reverted > 0 && ` · 已撤回 ${counts.reverted}`}
              </span>
            </div>
            <span className="spacer" />
            <button className="btn sm" onClick={approveAll} disabled={counts.done === 0}>
              全部通过
            </button>
          </div>

          <div className="diag-list">
            {results.map(r => {
              const open = openDiff[r.index] ?? false;
              return (
                <div key={r.index} className={`ck-item ${r.status} ${r.reverted ? "is-reverted" : ""}`}>
                  <div className="ck-head">
                    <span className="ck-num">{r.index + 1}</span>
                    <span className={`tag ${statusTone(r.status)}`}>{statusLabel(r.status)}</span>
                    <span className="ck-text">{r.item}</span>
                    <span className="spacer" />
                    {r.approved && <span className="tag green">已通过</span>}
                    {r.reverted && <span className="tag muted">已撤回</span>}
                  </div>

                  {r.summary && <div className="ck-summary">{r.summary}</div>}

                  {r.diffs.length > 0 && (
                    <div className="ck-actions">
                      <button
                        className="btn sm ghost"
                        onClick={() => setOpenDiff(m => ({ ...m, [r.index]: !open }))}
                      >
                        {open ? "收起改动" : `看改动 (${r.diffs.length})`}
                      </button>
                      <span className="spacer" />
                      {!r.reverted && !r.approved && (
                        <>
                          <button className="btn sm danger" onClick={() => revert(r)}>
                            撤回
                          </button>
                          <button className="btn sm primary" onClick={() => approve(r)}>
                            通过
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {open &&
                    r.diffs.map((d, j) => (
                      <div key={j} className="ck-diff">
                        <div className="ck-diff-label">{d.target}</div>
                        <DiffView before={d.before} after={d.after} />
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function statusLabel(s: ChecklistRun["status"]): string {
  if (s === "done") return "已修改";
  if (s === "skip") return "跳过";
  if (s === "manual") return "需人工";
  return "出错";
}

function statusTone(s: ChecklistRun["status"]): string {
  if (s === "done") return "green";
  if (s === "error") return "";
  return "muted";
}
