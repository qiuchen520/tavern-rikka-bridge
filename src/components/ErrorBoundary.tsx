import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** 兜底：任何面板渲染炸了，都显示错误而不是整页白屏。 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[TRB] 面板出错:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="panel">
          <div className="card">
            <div className="card-head">
              <span className="card-title">这个页面出错啦</span>
              <span className="spacer" />
              <button className="btn sm primary" onClick={() => this.setState({ error: null })}>
                重试
              </button>
            </div>
            <p className="note red">{String(this.state.error.message || this.state.error)}</p>
            {this.state.error.stack && (
              <pre className="diff-text">{this.state.error.stack}</pre>
            )}
            <p className="note">把上面的报错发给我就行，其他页面不受影响。</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
