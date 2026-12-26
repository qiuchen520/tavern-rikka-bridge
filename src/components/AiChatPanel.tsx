import { useEffect, useRef, useState } from "react";
import type { Dispatch } from "react";
import type { WorkspaceState } from "../types/model";
import type { WorkspaceAction } from "../state/reducer";
import type { AiSettings } from "../ai/settings";
import { activeProvider } from "../ai/settings";
import { applyChatEdit, currentTextFor, sendChat } from "../ai/chat";
import type { ChatEdit, ChatTurn } from "../ai/chat";
import type { ChatImage } from "../ai/types";
import { readImageFiles } from "../utils/image";
import { toast } from "../ui/toast";
import { Help, Icon } from "./ui";
import { DiffView } from "./DiffView";

const STORAGE_KEY = "trb.chat";
const KEEP = 60;

function loadTurns(): ChatTurn[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatTurn[];
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(-KEEP).map(t => ({ ...t, images: undefined }));
  } catch {
    return [];
  }
}

interface AppliedInfo {
  label: string;
  before: string;
  after: string;
}

interface Props {
  workspace: WorkspaceState;
  dispatch: Dispatch<WorkspaceAction>;
  ai: AiSettings;
  onOpenAiSettings: () => void;
}

export function AiChatPanel({ workspace, dispatch, ai, onOpenAiSettings }: Props) {
  const [turns, setTurns] = useState<ChatTurn[]>(loadTurns);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState<Record<string, AppliedInfo>>({});
  const [viewing, setViewing] = useState<Record<string, boolean>>({});
  const [undo, setUndo] = useState<WorkspaceState[]>([]);
  const [images, setImages] = useState<ChatImage[]>([]);
  const [liveThink, setLiveThink] = useState("");
  const [pending, setPending] = useState<{ key: string; edit: ChatEdit }[]>([]);
  const [queueOpen, setQueueOpen] = useState(false);
  const stopRef = useRef(false);
  const imgRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const provider = activeProvider(ai);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(turns.slice(-KEEP).map(t => ({ ...t, images: undefined }))),
      );
    } catch {
      /* 存不下就算了 */
    }
  }, [turns]);

  useEffect(() => {
    const el = boxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, busy]);

  const addImages = async (files: FileList | File[]) => {
    try {
      const got = await readImageFiles(files);
      if (got.length === 0) return;
      setImages(list => [...list, ...got].slice(0, 4));
    } catch (e) {
      setError("读不了这张图：" + (e as Error).message);
    }
  };

  const send = async (override?: string) => {
    const text = (override ?? input).trim() || (images.length > 0 ? "看看这张图。" : "");
    if (!text || busy) return;
    if (!provider) {
      setError("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }

    setError(null);
    const history = turns;
    const sentImages = images;
    setInput("");
    setImages([]);
    setTurns([
      ...history,
      { role: "user", content: text, images: sentImages.length ? sentImages : undefined },
    ]);
    setBusy(true);
    setLiveThink("");

    try {
      const res = await sendChat(
        provider,
        workspace,
        history,
        text,
        sentImages.length ? sentImages : undefined,
        (kind, chunk) => {
          if (kind === "thinking") setLiveThink(t => t + chunk);
        },
      );
      setTurns(t => [
        ...t,
        { role: "assistant", content: res.text, edits: res.edits, thinking: res.thinking },
      ]);
    } catch (e) {
      setTurns(t => [
        ...t,
        { role: "assistant", content: "出错了：" + (e as Error).message },
      ]);
    } finally {
      setBusy(false);
      setLiveThink("");
    }
  };

  // ===== 连续执行：它自己一条接一条改，改完再复查一遍 =====
  const runAgent = async () => {
    if (busy) return;
    if (!provider) {
      setError("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }
    if (turns.length === 0) {
      setError("先告诉它要改什么（发文字或清单截图），再点连续执行。");
      return;
    }

    setError(null);
    setBusy(true);
    stopRef.current = false;

    let ws = workspace;
    let list = turns;
    const MAX_STEPS = 8;
    let changed = 0;

    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        if (stopRef.current) break;

        const prompt =
          step === 0
            ? "按上面的清单从上往下做，一次只改一条。"
            : "上一处已经应用。继续下一条。";

        const history = list;
        list = [...list, { role: "user", content: prompt }];
        setTurns(list);
        setLiveThink("");

        const res = await sendChat(provider, ws, history, prompt, undefined, (kind, chunk) => {
          if (kind === "thinking") setLiveThink(t => t + chunk);
        });

        const aiTurn: ChatTurn = {
          role: "assistant",
          content: res.text,
          edits: res.edits,
          thinking: res.thinking,
        };
        list = [...list, aiTurn];
        setTurns(list);
        setLiveThink("");

        if (!res.edits || res.edits.length === 0) break;

        // 不改，先攒进「待应用」队列
        const aiIndex = list.length - 1;
        const queued = res.edits.map((e, j) => ({ key: `${aiIndex}-${j}`, edit: e }));
        setPending(pl => [...pl, ...queued]);
        changed += queued.length;
        if (stopRef.current) break;
      }

      // 最后复查一遍
      if (!stopRef.current && changed > 0) {
        const reviewPrompt = "改完了。请把整张卡复查一遍：刚才的改动有没有互相冲突、有没有漏掉的条目，简短总结一下。";
        const history = list;
        list = [...list, { role: "user", content: reviewPrompt }];
        setTurns(list);
        setLiveThink("");

        const res = await sendChat(provider, ws, history, reviewPrompt, undefined, (kind, chunk) => {
          if (kind === "thinking") setLiveThink(t => t + chunk);
        });
        list = [
          ...list,
          { role: "assistant", content: res.text, edits: [], thinking: res.thinking },
        ];
        setTurns(list);
      }

      toast(
        changed > 0
          ? `生成完毕：${changed} 处改动待应用，点右下角小球看`
          : "这次没生成改动",
        changed > 0 ? "ok" : "info",
      );
    } catch (e) {
      setError("连续执行出错：" + (e as Error).message);
    } finally {
      setBusy(false);
      setLiveThink("");
    }
  };

  const applyEdit = (turnIdx: number, editIdx: number, edit: ChatEdit) => {
    const before = edit.find ?? currentTextFor(workspace, edit);
    const next = applyChatEdit(workspace, edit);
    if (!next) {
      setError(
        edit.find
          ? `这条改不了：原文里找不到「${edit.find.slice(0, 24)}…」——多半已经被改过了，让它重新给一次。`
          : `这条改不了：没找到 ${edit.label}（世界书条目名可能对不上）`,
      );
      return;
    }
    setError(null);
    setUndo(u => [...u, workspace].slice(-10));
    dispatch({ type: "REPLACE", workspace: next });
    setApplied(a => ({
      ...a,
      [`${turnIdx}-${editIdx}`]: { label: edit.label, before, after: edit.content },
    }));
    toast(`已应用到「${edit.label}」`, "ok");
  };

  const applyAll = (turnIdx: number, edits: ChatEdit[]) => {
    let cur = workspace;
    const infos: Record<string, AppliedInfo> = {};
    edits.forEach((e, j) => {
      const before = e.find ?? currentTextFor(cur, e);
      const next = applyChatEdit(cur, e);
      if (next) {
        cur = next;
        infos[`${turnIdx}-${j}`] = { label: e.label, before, after: e.content };
      }
    });

    const okCount = Object.keys(infos).length;
    if (okCount === 0) {
      setError("这些改动一个都没应用上");
      return;
    }
    setUndo(u => [...u, workspace].slice(-10));
    dispatch({ type: "REPLACE", workspace: cur });
    setApplied(a => ({ ...a, ...infos }));
    toast(`已应用 ${okCount} 处改动`, "ok");
  };

  const undoLast = () => {
    if (undo.length === 0) return;
    const last = undo[undo.length - 1];
    setUndo(undo.slice(0, -1));
    dispatch({ type: "REPLACE", workspace: last });
    toast("已撤销上一次应用", "info");
  };

  const newChat = () => {
    if (turns.length > 0 && !confirm("清空当前对话？")) return;
    setTurns([]);
    setApplied({});
    setViewing({});
    setError(null);
  };

  const applyPending = (item: { key: string; edit: ChatEdit }) => {
    const before = item.edit.find ?? currentTextFor(workspace, item.edit);
    const next = applyChatEdit(workspace, item.edit);
    if (!next) {
      setError(
        item.edit.find
          ? `这条路改不了：原文里找不到「${item.edit.find.slice(0, 20)}…」`
          : `这条路改不了：没找到 ${item.edit.label}`,
      );
      return;
    }
    setUndo(u => [...u, workspace].slice(-10));
    dispatch({ type: "REPLACE", workspace: next });
    setApplied(a => ({
      ...a,
      [item.key]: { label: item.edit.label, before, after: item.edit.content },
    }));
    setPending(pl => pl.filter(x => x.key !== item.key));
    toast(`已应用：${item.edit.label}`, "ok");
  };

  const applyAllPending = () => {
    let cur = workspace;
    let ok = 0;
    const infos: Record<string, AppliedInfo> = {};
    for (const item of pending) {
      const before = item.edit.find ?? currentTextFor(cur, item.edit);
      const next = applyChatEdit(cur, item.edit);
      if (!next) continue;
      cur = next;
      ok += 1;
      infos[item.key] = { label: item.edit.label, before, after: item.edit.content };
    }
    if (ok === 0) {
      setError("这些改动都应用不上（原文可能已经变过了）");
      return;
    }
    setUndo(u => [...u, workspace].slice(-10));
    dispatch({ type: "REPLACE", workspace: cur });
    setApplied(a => ({ ...a, ...infos }));
    setPending([]);
    toast(`已应用 ${ok} 处改动`, "ok");
  };

  return (
    <div className="panel chat-panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">
            AI 助手
            <Help title="怎么边聊边改">
              直接跟它说要改什么，比如「把角色描述写具体一点」「帮我加一条世界书条目」。
              <br />
              <br />
              它回你话的同时，会在下面列出想改的地方，点「应用」才会真的写进工作区。
              应用之后那条会收起来变成一行确认，点「看改动」可以展开红绿对比。
              <br />
              <br />
              它能看到你当前整张卡（角色信息、设定、世界书），所以回答是照着这张卡来的。
            </Help>
          </div>
          <p className="panel-desc">边聊边改：点「应用」写进工作区，右下角会提示，改动可对比、可撤销。</p>
        </div>

        <div className="panel-actions">
          {undo.length > 0 && (
            <button className="btn sm ghost" onClick={undoLast}>
              撤销上次应用
            </button>
          )}
          <button className="btn sm" onClick={newChat}>
            新对话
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

      <div className="chat-box" ref={boxRef}>
        {turns.length === 0 && (
          <div className="chat-empty">
            <strong>跟柚溪说点什么</strong>
            <p>「把性格写具体一点」「开场白太干了，加个雨夜」「世界书里补一条地点设定」</p>
          </div>
        )}

        {turns.map((t, i) => (
          <div key={i} className={`chat-msg ${t.role}`}>
            <span className="chat-role">{t.role === "user" ? "你" : "柚溪"}</span>
            {t.images && t.images.length > 0 && (
              <div className="chat-thumbs">
                {t.images.map((img, k) => (
                  <img key={k} src={`data:${img.mime};base64,${img.data}`} alt="" />
                ))}
              </div>
            )}
            {t.thinking && (
              <details className="chat-think">
                <summary>思考过程 · {t.thinking.length} 字</summary>
                <pre>{t.thinking}</pre>
              </details>
            )}
            <div className="chat-bubble">{t.content}</div>

            {t.edits && t.edits.length > 0 && (
              <div className="chat-edits">
                <div className="chat-edits-head">
                  <span className="tag muted">想改 {t.edits.length} 处</span>
                  <span className="spacer" />
                  {t.edits.length > 1 && !t.edits.every((_, j) => applied[`${i}-${j}`]) && (
                    <button className="btn sm" onClick={() => applyAll(i, t.edits ?? [])}>
                      全部应用
                    </button>
                  )}
                </div>

                {t.edits.map((e, j) => {
                  const key = `${i}-${j}`;
                  const info = applied[key];

                  // 已应用 → 收起来，只留一行确认
                  if (info) {
                    const open = viewing[key] ?? false;
                    return (
                      <div key={j} className="chat-edit is-applied">
                        <div className="chat-edit-head">
                          <span className="tag green">已应用</span>
                          <span className="applied-label">{info.label}</span>
                          <span className="applied-delta">
                            {info.before.length} → {info.after.length} 字
                          </span>
                          <span className="spacer" />
                          <button
                            className="btn sm ghost"
                            onClick={() => setViewing(v => ({ ...v, [key]: !open }))}
                          >
                            {open ? "收起" : "看改动"}
                          </button>
                        </div>
                        {open && <DiffView before={info.before} after={info.after} />}
                      </div>
                    );
                  }

                  return (
                    <div key={j} className="chat-edit">
                      <div className="chat-edit-head">
                        <span className="tag">{e.label}</span>
                        <span className="tag muted">{e.find ? "小改" : "整段"}</span>
                        <span className="spacer" />
                        <button className="btn sm primary" onClick={() => applyEdit(i, j, e)}>
                          应用
                        </button>
                      </div>
                      {e.find ? (
                        <div className="chat-edit-body patch">
                          <div className="patch-del">− {e.find}</div>
                          <div className="patch-add">+ {e.content}</div>
                        </div>
                      ) : (
                        <pre className="chat-edit-body">{e.content}</pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}

        {busy && (
          <div className="chat-msg assistant">
            <span className="chat-role">柚溪</span>
            {liveThink && (
              <details className="chat-think" open>
                <summary>正在思考… · {liveThink.length} 字</summary>
                <pre>{liveThink}</pre>
              </details>
            )}
            <div className="chat-bubble typing">正在想……</div>
          </div>
        )}
      </div>

      {turns.length > 0 && (
        <div className="chat-quick">
          <button className="btn sm primary" onClick={() => void runAgent()} disabled={busy}>
            连续执行 ▶
          </button>
          {busy && (
            <button className="btn sm danger" onClick={() => { stopRef.current = true; }}>
              停
            </button>
          )}
          <button className="btn sm" onClick={() => void send("继续下一条")} disabled={busy}>
            继续下一条 →
          </button>
          <button
            className="btn sm"
            onClick={() => void send("先把我给的清单完整列一遍，编号写清楚，先别改")}
            disabled={busy}
          >
            先列出清单
          </button>
          <button
            className="btn sm ghost"
            onClick={() => void send("刚才那条不对，重来一次")}
            disabled={busy}
          >
            这条重做
          </button>
        </div>
      )}

      <div className="chat-attach">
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
          <button className="btn sm" onClick={() => imgRef.current?.click()} disabled={busy}>
            <Icon name="plus" size={13} />
            图片
          </button>
          {images.map((img, i) => (
            <div key={i} className="img-thumb sm">
              <img src={`data:${img.mime};base64,${img.data}`} alt="" />
              <button
                className="icon-btn"
                title="移除"
                onClick={() => setImages(l => l.filter((_, j) => j !== i))}
              >
                <Icon name="x" size={11} />
              </button>
            </div>
          ))}
      </div>

      {pending.length > 0 && queueOpen && (
        <div className="orb-panel queue-panel">
          <div className="orb-head">
            <span className="orb-dot done" />
            <strong>待应用的改动 · {pending.length}</strong>
            <span className="spacer" />
            <button className="btn sm primary" onClick={applyAllPending}>
              全部应用
            </button>
            <button className="icon-btn" onClick={() => setQueueOpen(false)} title="收起">
              <Icon name="x" size={14} />
            </button>
          </div>
          <div className="orb-body">
            {pending.map(item => (
              <div key={item.key} className="queue-item">
                <div className="queue-item-head">
                  <span className="tag">{item.edit.label}</span>
                  <span className="tag muted">{item.edit.find ? "小改" : "整段"}</span>
                  <span className="spacer" />
                  <button className="btn sm primary" onClick={() => applyPending(item)}>
                    应用
                  </button>
                </div>
                {item.edit.find ? (
                  <div className="chat-edit-body patch">
                    <div className="patch-del">− {item.edit.find}</div>
                    <div className="patch-add">+ {item.edit.content}</div>
                  </div>
                ) : (
                  <pre className="chat-edit-body">{item.edit.content.slice(0, 300)}</pre>
                )}
              </div>
            ))}
          </div>
          <div className="orb-foot">
            <button className="btn sm ghost" onClick={() => setPending([])}>
              全部丢弃
            </button>
          </div>
        </div>
      )}

      {pending.length > 0 && (
        <button
          className="orb orb-queue"
          onClick={() => setQueueOpen(o => !o)}
          title={`待应用 ${pending.length} 处改动`}
        >
          <span className="orb-queue-num">{pending.length}</span>
        </button>
      )}

      <div className="chat-input">
        <textarea
          rows={2}
          value={input}
          onChange={e => setInput(e.target.value)}
          onPaste={e => {
            const files = Array.from(e.clipboardData.files);
            if (files.length > 0) {
              e.preventDefault();
              void addImages(files);
            }
          }}
          onKeyDown={e => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder="想怎么改？（Ctrl + Enter 发送）"
        />
        <button
          className="btn primary"
          onClick={() => void send()}
          disabled={busy || (!input.trim() && images.length === 0)}
        >
          {busy ? "…" : "发送"}
        </button>
      </div>
    </div>
  );
}
