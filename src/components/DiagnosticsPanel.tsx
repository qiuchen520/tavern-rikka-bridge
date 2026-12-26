import { useMemo, useRef, useState } from "react";
import type { Dispatch } from "react";
import type { WorkspaceState } from "../types/model";
import type { WorkspaceAction } from "../state/reducer";
import type { AiSettings } from "../ai/settings";
import { activeProvider } from "../ai/settings";
import { runRuleChecks } from "../diagnostics/checks";
import { applyAllFixes, applyFix } from "../diagnostics/fixes";
import { aiConsistencyCheck } from "../diagnostics/aiChecks";
import { aiWorldbookCheck } from "../diagnostics/aiWorldbook";
import { aiStructureCheck } from "../diagnostics/aiStructure";
import { originalFor, resolveAiIssue } from "../diagnostics/aiResolve";
import { countBySeverity, scoreOf } from "../diagnostics/types";
import type { CheckResult, Issue } from "../diagnostics/types";
import { toast } from "../ui/toast";
import { Help, Icon } from "./ui";
import { DiffView } from "./DiffView";
import { AiDiffModal } from "./AiDiffModal";

const MAX_ROUNDS = 6;
const AI_BUDGET = 8;

interface LoopRound {
  round: number;
  before: number;
  after: number;
  fixed: number;
  aiFixed: number;
  note: string;
}

interface Props {
  workspace: WorkspaceState;
  dispatch: Dispatch<WorkspaceAction>;
  ai: AiSettings;
  onOpenAiSettings: () => void;
}

interface AiModalState {
  issue: Issue;
  original: string;
  preview: string;
  loading: boolean;
  error: string | null;
  next: { ws: WorkspaceState; label: string } | null;
}

export function DiagnosticsPanel({ workspace, dispatch, ai, onOpenAiSettings }: Props) {
  const ruleResults = useMemo(() => runRuleChecks(workspace), [workspace]);
  const [aiResults, setAiResults] = useState<CheckResult[]>([]);
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});

  const [undoStack, setUndoStack] = useState<{ label: string; ws: WorkspaceState }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [aiRunning, setAiRunning] = useState(false);
  const [aiStage, setAiStage] = useState("");
  const [looping, setLooping] = useState(false);
  const [loopLog, setLoopLog] = useState<LoopRound[]>([]);
  const stopRef = useRef(false);

  const [modal, setModal] = useState<AiModalState | null>(null);
  const [lastChange, setLastChange] = useState<{
    label: string;
    before: string;
    after: string;
  } | null>(null);
  const [showChange, setShowChange] = useState(false);

  const results = useMemo(() => [...ruleResults, ...aiResults], [ruleResults, aiResults]);
  const score = scoreOf(results);
  const counts = countBySeverity(results);
  const fixableCount = results.reduce((n, r) => n + r.issues.filter(i => i.fixId).length, 0);
  const aiFixableCount = results.reduce(
    (n, r) => n + r.issues.filter(i => i.ai || i.aiOp).length,
    0,
  );

  const provider = activeProvider(ai);

  const pushUndo = (label: string) =>
    setUndoStack(u => [...u, { label, ws: workspace }].slice(-12));

  const mutate = (next: WorkspaceState, label: string) => {
    pushUndo(label);
    dispatch({ type: "REPLACE", workspace: next });
    toast(`已应用：${label}`, "ok");
  };

  const doFix = (issue: Issue) => {
    if (!issue.fixId) return;
    const out = applyFix(workspace, issue.fixId, issue.fixPayload ?? {});
    if (out) mutate(out.ws, out.label);
  };

  const doFixAll = () => {
    const out = applyAllFixes(workspace, ruleResults);
    if (out.fixed === 0) return;
    mutate(out.ws, `一键修复 ${out.fixed} 处`);
  };

  const undo = () => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack(undoStack.slice(0, -1));
    dispatch({ type: "REPLACE", workspace: last.ws });
  };

  // ===== AI 深度体检：角色一致性 + 世界书 =====
  const runAiCheck = async () => {
    if (!provider) {
      setError("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }
    setAiRunning(true);
    setError(null);
    const out: CheckResult[] = [];
    const errs: string[] = [];

    setAiStage("角色一致性");
    try {
      out.push(await aiConsistencyCheck(provider, workspace));
    } catch (e) {
      errs.push("角色一致性：" + (e as Error).message);
    }

    setAiStage("世界书");
    try {
      out.push(await aiWorldbookCheck(provider, workspace));
    } catch (e) {
      errs.push("世界书：" + (e as Error).message);
    }

    setAiStage("结构归位");
    try {
      out.push(await aiStructureCheck(provider, workspace));
    } catch (e) {
      errs.push("结构归位：" + (e as Error).message);
    }

    setAiResults(out);
    if (errs.length > 0) setError("AI 体检部分失败 —— " + errs.join("；"));
    setAiStage("");
    setAiRunning(false);
  };

  // ===== 单条 AI 修复（文本改写 / 合并条目 / 重设关键词）=====
  const requestResolve = async (issue: Issue) => {
    if (!provider) return;
    const res = await resolveAiIssue(provider, workspace, issue);
    if (!res) throw new Error("这条没有可应用的结果");
    setModal(m =>
      m
        ? { ...m, loading: false, preview: res.preview, next: { ws: res.ws, label: res.label } }
        : m,
    );
  };

  const openAiFix = async (issue: Issue) => {
    if (!issue.ai && !issue.aiOp) return;
    if (!provider) {
      setError("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }
    setError(null);
    setModal({
      issue,
      original: originalFor(workspace, issue),
      preview: "",
      loading: true,
      error: null,
      next: null,
    });
    try {
      await requestResolve(issue);
    } catch (e) {
      setModal(m => (m ? { ...m, loading: false, error: (e as Error).message } : m));
    }
  };

  const regenerate = async () => {
    if (!modal) return;
    setModal({ ...modal, loading: true, preview: "", next: null, error: null });
    try {
      await requestResolve(modal.issue);
    } catch (e) {
      setModal(m => (m ? { ...m, loading: false, error: (e as Error).message } : m));
    }
  };

  const applyResolved = () => {
    if (!modal || !modal.next) return;
    setLastChange({ label: modal.next.label, before: modal.original, after: modal.preview });
    setShowChange(false);
    mutate(modal.next.ws, modal.next.label);
    setModal(null);
  };

  // ===== 自动迭代：规则修复 + AI 修复，循环到稳定 =====
  const runLoop = async () => {
    setLoopLog([]);
    setError(null);
    setLooping(true);
    stopRef.current = false;

    pushUndo("自动迭代之前");
    let cur = workspace;
    let budget = provider ? AI_BUDGET : 0;
    const handled = new Set<string>();
    const log: LoopRound[] = [];

    try {
      let seed: Issue[] = [];
      if (provider) {
        try {
          setAiStage("角色一致性");
          const r1 = await aiConsistencyCheck(provider, cur);
          setAiStage("世界书");
          const r2 = await aiWorldbookCheck(provider, cur);
          setAiStage("结构归位");
          const r3 = await aiStructureCheck(provider, cur);
          seed = r1.issues.concat(r2.issues, r3.issues);
          setAiResults([r1, r2, r3]);
        } catch (e) {
          setError("AI 体检失败，这次只跑规则修复：" + (e as Error).message);
        } finally {
          setAiStage("");
        }
      }

      for (let round = 1; round <= MAX_ROUNDS; round++) {
        if (stopRef.current) break;

        const checks = runRuleChecks(cur);
        const all = checks.reduce<Issue[]>((acc, r) => acc.concat(r.issues), []);
        const before = all.length;
        if (before === 0) {
          log.push({ round, before: 0, after: 0, fixed: 0, aiFixed: 0, note: "已经没问题了" });
          setLoopLog([...log]);
          break;
        }

        let fixed = 0;
        let aiFixed = 0;

        // 1) 规则能修的，直接修
        for (const is of all) {
          if (!is.fixId) continue;
          const out = applyFix(cur, is.fixId, is.fixPayload ?? {});
          if (out) {
            cur = out.ws;
            fixed += 1;
          }
        }

        // 2) 剩下的交给 AI 修一条，下一轮再扫
        const candidates = all.concat(seed).filter(i => (i.ai || i.aiOp) && !handled.has(i.id));
        if (provider && budget > 0 && candidates.length > 0 && !stopRef.current) {
          const issue = candidates[0];
          handled.add(issue.id);
          try {
            const res = await resolveAiIssue(provider, cur, issue);
            if (res) {
              cur = res.ws;
              aiFixed += 1;
              budget -= 1;
            }
          } catch (e) {
            setError("AI 修复失败：" + (e as Error).message);
          }
        }

        dispatch({ type: "REPLACE", workspace: cur });
        const after = runRuleChecks(cur).reduce((n, r) => n + r.issues.length, 0);
        log.push({
          round,
          before,
          after,
          fixed,
          aiFixed,
          note: fixed + aiFixed === 0 ? "这一轮没东西可改了" : "",
        });
        setLoopLog([...log]);

        if (fixed + aiFixed === 0) break;
      }
    } finally {
      setLooping(false);
    }
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">
            诊断优化
            <Help title="这套东西怎么用">
              先用纯本地规则扫一遍（不联网、瞬间出结果）：结构、关键词、token、八股化、正则。
              <br />
              <br />
              「一键修复」只处理能安全自动改的——比如优先级统一成 100、把没关键词的空条目改成常驻。
              <br />
              <br />
              「AI 深度体检」跑三项：① 角色四大字段有没有自相矛盾 ② 世界书里有没有重复条目、
              关键词打架、拆得太碎该合并的 ③ 内容有没有放错字段（比如 personality 本该是短短的便利贴，
              却塞进了整段世界观——这种会给出「搬移」方案）。
              <br />
              <br />
              「自动迭代」= 规则修复 + AI 修复反复跑，直到问题清干净或者不再变化（最多 6 轮、8 次 AI）。
              每一步都能撤销。
            </Help>
          </div>
          <p className="panel-desc">找问题 → 能自动修的直接修 → 剩下的让 AI 改（改写 / 合并 / 换关键词）→ 再扫一遍。</p>
        </div>

        <div className="panel-actions">
          <button className="btn sm" onClick={doFixAll} disabled={fixableCount === 0 || looping}>
            一键修复{fixableCount > 0 ? ` (${fixableCount})` : ""}
          </button>
          <button
            className="btn sm"
            onClick={() => void runAiCheck()}
            disabled={aiRunning || looping}
            title="角色一致性 + 世界书重复/关键词冲突"
          >
            {aiRunning ? `AI 体检中${aiStage ? " · " + aiStage : ""}…` : "AI 深度体检"}
          </button>
          <button className="btn sm primary" onClick={() => void runLoop()} disabled={looping}>
            {looping ? "迭代中…" : "自动迭代"}
          </button>
          {looping && (
            <button
              className="btn sm ghost"
              onClick={() => {
                stopRef.current = true;
              }}
            >
              停止
            </button>
          )}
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

      <div className="score-card">
        <div className={`score-num ${score >= 85 ? "good" : score >= 60 ? "mid" : "bad"}`}>
          {score}
        </div>
        <div className="score-meta">
          <span className="score-label">健康度</span>
          <span className="score-counts">
            错误 {counts.error} · 警告 {counts.warning} · 提示 {counts.info}
          </span>
        </div>
        <span className="spacer" />
        {aiFixableCount > 0 && <span className="tag muted">{aiFixableCount} 处可让 AI 改</span>}
        {undoStack.length > 0 && (
          <button className="btn sm ghost" onClick={undo} title={undoStack[undoStack.length - 1].label}>
            撤销「{undoStack[undoStack.length - 1].label}」
          </button>
        )}
      </div>

      {lastChange && (
        <div className="chat-edit is-applied">
          <div className="chat-edit-head">
            <span className="tag green">已应用</span>
            <span className="applied-label">{lastChange.label}</span>
            <span className="applied-delta">
              {lastChange.before.length} → {lastChange.after.length} 字
            </span>
            <span className="spacer" />
            <button className="btn sm ghost" onClick={() => setShowChange(v => !v)}>
              {showChange ? "收起" : "看改动"}
            </button>
          </div>
          {showChange && <DiffView before={lastChange.before} after={lastChange.after} />}
        </div>
      )}

      {loopLog.length > 0 && (
        <div className="loop-log">
          <div className="loop-log-head">迭代记录</div>
          {loopLog.map(l => (
            <div key={l.round} className="loop-row">
              <span className="loop-round">第 {l.round} 轮</span>
              <span>问题 {l.before} → {l.after}</span>
              <span>规则修 {l.fixed}</span>
              {l.aiFixed > 0 && <span className="loop-ai">AI 改 {l.aiFixed}</span>}
              {l.note && <span className="loop-note">{l.note}</span>}
            </div>
          ))}
        </div>
      )}

      <div className="diag-list">
        {results.map(r => {
          const expanded = openMap[r.key] ?? r.issues.length > 0;
          return (
            <details
              key={r.key}
              className={`diag ${r.issues.length === 0 ? "is-pass" : ""}`}
              open={expanded}
              onToggle={e => {
                // 必须在事件回调里同步取值：updater 是延迟执行的，
                // 那时候 e.currentTarget 已被 React 置空。
                const isOpen = e.currentTarget.open;
                setOpenMap(m => ({ ...m, [r.key]: isOpen }));
              }}
            >
              <summary>
                <span className={`diag-dot ${r.passed ? "ok" : "bad"}`} />
                <span className="diag-name">{r.name}</span>
                {r.fromAi && <span className="tag muted">AI</span>}
                <span className="diag-summary">{r.summary}</span>
                {r.issues.length > 0 && <span className="diag-count">{r.issues.length}</span>}
              </summary>

              <div className="diag-body">
                {r.issues.length === 0 && <p className="empty-inline">没发现问题。</p>}
                {r.issues.map(issue => (
                  <div key={issue.id} className={`issue ${issue.severity}`}>
                    <span className={`issue-dot ${issue.severity}`} />
                    <div className="issue-main">
                      <div className="issue-title">{issue.title}</div>
                      {issue.description && <div className="issue-desc">{issue.description}</div>}
                      {issue.location && <div className="issue-loc">{issue.location}</div>}
                    </div>
                    <div className="issue-actions">
                      {issue.fixId && (
                        <button className="btn sm" onClick={() => doFix(issue)}>
                          修复
                        </button>
                      )}
                      {(issue.ai || issue.aiOp) && (
                        <button className="btn sm" onClick={() => void openAiFix(issue)}>
                          {issue.aiOp?.kind === "merge"
                            ? "AI 合并"
                            : issue.aiOp?.kind === "rekey"
                              ? "AI 换关键词"
                              : issue.aiOp?.kind === "move"
                                ? "AI 搬移"
                                : issue.aiOp?.kind === "unpin"
                                  ? "AI 转触发"
                                  : "AI 改写"}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          );
        })}
      </div>

      {modal && (
        <AiDiffModal
          title={
            modal.issue.aiOp?.kind === "merge"
              ? `AI 合并 · ${modal.issue.location ?? ""}`
              : modal.issue.aiOp?.kind === "rekey"
                ? `AI 换关键词 · ${modal.issue.location ?? ""}`
                : modal.issue.aiOp?.kind === "move"
                  ? `AI 搬移 · ${modal.issue.location ?? ""}`
                  : modal.issue.aiOp?.kind === "unpin"
                    ? `AI 转关键词触发 · ${modal.issue.location ?? ""}`
                  : `AI 改写 · ${modal.issue.ai ? modal.issue.location ?? "" : ""}`
          }
          original={modal.original}
          rewritten={modal.preview}
          loading={modal.loading}
          error={modal.error}
          applyLabel="应用"
          onApply={applyResolved}
          onRegenerate={() => void regenerate()}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
