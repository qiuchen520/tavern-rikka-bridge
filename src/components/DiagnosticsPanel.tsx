import { useMemo, useRef, useState } from "react";
import type { Dispatch } from "react";
import type { WorkspaceState } from "../types/model";
import type { WorkspaceAction } from "../state/reducer";
import type { AiSettings } from "../ai/settings";
import { activeProvider } from "../ai/settings";
import { runRuleChecks } from "../diagnostics/checks";
import { applyAllFixes, applyFix } from "../diagnostics/fixes";
import { aiConsistencyCheck, aiRewrite, applyAiText, targetLabel, targetText } from "../diagnostics/aiChecks";
import { countBySeverity, scoreOf } from "../diagnostics/types";
import type { CheckResult, Issue } from "../diagnostics/types";
import { Help, Icon } from "./ui";
import { AiDiffModal } from "./AiDiffModal";

const MAX_ROUNDS = 4;
const AI_BUDGET = 6;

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

export function DiagnosticsPanel({ workspace, dispatch, ai, onOpenAiSettings }: Props) {
  const ruleResults = useMemo(() => runRuleChecks(workspace), [workspace]);
  const [aiResults, setAiResults] = useState<CheckResult[]>([]);
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});

  const [undoStack, setUndoStack] = useState<{ label: string; ws: WorkspaceState }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [aiRunning, setAiRunning] = useState(false);
  const [looping, setLooping] = useState(false);
  const [loopLog, setLoopLog] = useState<LoopRound[]>([]);
  const stopRef = useRef(false);

  const [modal, setModal] = useState<{
    issue: Issue;
    original: string;
    rewritten: string;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const results = useMemo(() => [...ruleResults, ...aiResults], [ruleResults, aiResults]);
  const score = scoreOf(results);
  const counts = countBySeverity(results);
  const fixableCount = results.reduce((n, r) => n + r.issues.filter(i => i.fixId).length, 0);
  const aiFixableCount = results.reduce((n, r) => n + r.issues.filter(i => i.ai).length, 0);

  const provider = activeProvider(ai);

  const pushUndo = (label: string) =>
    setUndoStack(u => [...u, { label, ws: workspace }].slice(-12));

  const mutate = (next: WorkspaceState, label: string) => {
    pushUndo(label);
    dispatch({ type: "REPLACE", workspace: next });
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

  const runAiCheck = async () => {
    if (!provider) {
      setError("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }
    setAiRunning(true);
    setError(null);
    try {
      const r = await aiConsistencyCheck(provider, workspace);
      setAiResults([r]);
    } catch (e) {
      setError("AI 体检失败：" + (e as Error).message);
    } finally {
      setAiRunning(false);
    }
  };

  const requestRewrite = async (issue: Issue) => {
    if (!issue.ai || !provider) return;
    const text = await aiRewrite(
      provider,
      targetText(workspace, issue.ai.target),
      targetLabel(issue.ai.target),
      issue.ai.problem,
      issue.ai.suggestion,
    );
    setModal(m => (m ? { ...m, rewritten: text, loading: false, error: null } : m));
  };

  const openAiFix = async (issue: Issue) => {
    if (!issue.ai) return;
    if (!provider) {
      setError("还没配置 AI 接口，先去「AI 设置」填一个。");
      return;
    }
    setError(null);
    setModal({
      issue,
      original: targetText(workspace, issue.ai.target),
      rewritten: "",
      loading: true,
      error: null,
    });
    try {
      await requestRewrite(issue);
    } catch (e) {
      setModal(m => (m ? { ...m, loading: false, error: (e as Error).message } : m));
    }
  };

  const regenerate = async () => {
    if (!modal) return;
    setModal({ ...modal, loading: true, rewritten: "", error: null });
    try {
      await requestRewrite(modal.issue);
    } catch (e) {
      setModal(m => (m ? { ...m, loading: false, error: (e as Error).message } : m));
    }
  };

  const applyRewrite = () => {
    if (!modal || !modal.issue.ai || !modal.rewritten) return;
    const next = applyAiText(workspace, modal.issue.ai.target, modal.rewritten);
    mutate(next, `AI 改写「${targetLabel(modal.issue.ai.target)}」`);
    setModal(null);
  };

  // ===== 自动迭代：规则修复 + AI 改写，循环到问题清干净或不再变化 =====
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
          const r = await aiConsistencyCheck(provider, cur);
          seed = r.issues;
          setAiResults([r]);
        } catch (e) {
          setError("AI 体检失败，这次只跑规则修复：" + (e as Error).message);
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

        // 2) 剩下的交给 AI 改一条，下一轮再扫
        const candidates = all.concat(seed).filter(i => i.ai && !handled.has(i.id));
        if (provider && budget > 0 && candidates.length > 0 && !stopRef.current) {
          const issue = candidates[0];
          const fix = issue.ai;
          if (fix) {
            handled.add(issue.id);
            try {
              const text = await aiRewrite(
                provider,
                targetText(cur, fix.target),
                targetLabel(fix.target),
                fix.problem,
                fix.suggestion,
              );
              cur = applyAiText(cur, fix.target, text);
              aiFixed += 1;
              budget -= 1;
            } catch (e) {
              setError("AI 改写失败：" + (e as Error).message);
            }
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
              「AI 深度体检」会把四大字段丢给模型找逻辑矛盾，然后逐条给改写建议。
              <br />
              <br />
              「自动迭代」= 规则修复 + AI 改写反复跑，直到问题清干净或者不再变化（最多 4 轮）。
              每一步都能撤销。
            </Help>
          </div>
          <p className="panel-desc">找问题 → 能自动修的直接修 → 剩下的让 AI 改 → 再扫一遍，循环。</p>
        </div>

        <div className="panel-actions">
          <button className="btn sm" onClick={doFixAll} disabled={fixableCount === 0 || looping}>
            一键修复{fixableCount > 0 ? ` (${fixableCount})` : ""}
          </button>
          <button
            className="btn sm"
            onClick={() => void runAiCheck()}
            disabled={aiRunning || looping}
          >
            {aiRunning ? "AI 体检中…" : "AI 深度体检"}
          </button>
          <button
            className="btn sm primary"
            onClick={() => void runLoop()}
            disabled={looping}
          >
            {looping ? "迭代中…" : "自动迭代"}
          </button>
          {looping && (
            <button className="btn sm ghost" onClick={() => { stopRef.current = true; }}>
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
                      {issue.ai && (
                        <button className="btn sm" onClick={() => void openAiFix(issue)}>
                          AI 改写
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
          title={`AI 改写 · ${targetLabel(modal.issue.ai!.target)}`}
          original={modal.original}
          rewritten={modal.rewritten}
          loading={modal.loading}
          error={modal.error}
          onApply={applyRewrite}
          onRegenerate={() => void regenerate()}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
