import { Component, type ReactNode, type ErrorInfo } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

type Props = { children: ReactNode; name?: string; fallback?: ReactNode };
type State = { hasError: boolean };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.name ?? "unknown"}]`, error, info.componentStack);
  }

  reset = (): void => this.setState({ hasError: false });

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    if (this.props.fallback)  return this.props.fallback;

    return (
      <div className="flex flex-col items-center justify-center min-h-[200px] p-8 bg-white rounded-2xl border border-danger-tint text-center">
        <div className="w-12 h-12 rounded-full bg-danger-soft grid place-items-center mb-4">
          <AlertTriangle size={22} className="text-danger-bright" />
        </div>
        <p className="font-display text-[16px] font-bold text-ink mb-1">Something went wrong</p>
        <p className="text-[13px] text-muted mb-5 max-w-[280px]">
          {this.props.name ? `The ${this.props.name} section failed to load.` : "This section failed to load."}
        </p>
        <button
          onClick={this.reset}
          className="inline-flex items-center gap-2 bg-ficium text-white text-[13px] font-semibold px-4 py-2.5 rounded-xl hover:bg-ficium-deep transition-colors"
        >
          <RefreshCw size={14} /> Try again
        </button>
      </div>
    );
  }
}
