import { Icon } from "./ui";

export function AiDiffModal({
  title,
  original,
  rewritten,
  loading,
  error,
  applyLabel = "应用",
  onApply,
  onApplyAs,
  applyAsLabel,
  onRegenerate,
  onClose,
}: {
  title: string;
  original: string;
  rewritten: string;
  loading: boolean;
  error: string | null;
  applyLabel?: string;
  onApply: () => void;
  onApplyAs?: () => void;
  applyAsLabel?: string;
  onRegenerate: () => void;
  onClose: () => void;
}) {
  return (
    <div className="modal-veil" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <strong>{title}</strong>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <Icon name="x" size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="diff-col">
            <span className="diff-label">原文</span>
            <pre className="diff-text">{original || "（空）"}</pre>
          </div>
          <div className="diff-col">
            <span className="diff-label">AI 结果</span>
            {loading ? (
              <div className="diff-loading">正在生成……</div>
            ) : (
              <pre className="diff-text">{rewritten || "（没有结果）"}</pre>
            )}
          </div>
        </div>

        {error && <p className="note red">{error}</p>}

        <div className="modal-foot">
          <button className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn" onClick={onRegenerate} disabled={loading}>
            重新生成
          </button>
          {onApplyAs && (
            <button className="btn" onClick={onApplyAs} disabled={loading || !rewritten}>
              {applyAsLabel ?? "另存一份"}
            </button>
          )}
          <button className="btn primary" onClick={onApply} disabled={loading || !rewritten}>
            {applyLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
