import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}
interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Uncaught error:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="screen" style={{ padding: 24 }}>
          <h2>Something went wrong</h2>
          <pre className="error-banner" style={{ whiteSpace: "pre-wrap" }}>
            {this.state.error.message}
          </pre>
          <button
            type="button"
            className="btn"
            onClick={() => {
              this.setState({ error: null });
              window.location.hash = "#/";
            }}
          >
            Back to sessions
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
