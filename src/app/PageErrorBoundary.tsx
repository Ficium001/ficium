/**
 * The last line of defence: what the client sees when a page, or the app around it, breaks. Without it React
 * removes everything and leaves a blank screen. A part of a page that may fail alone uses core/error-boundary.
 */
import { Component, type ReactNode } from "react";
import { isChunkError, reloadForNewVersion } from "./chunkReload";

export class PageErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) { return { error }; }

  componentDidCatch(error: Error) {
    if (isChunkError(error)) reloadForNewVersion();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="min-h-screen bg-paper flex flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-ink font-semibold">Something went wrong loading this page.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="min-h-11 px-4 py-2 bg-ficium text-white rounded-xl text-sm font-semibold"
        >
          Reload
        </button>
        {/* Shown so a screenshot says what broke. Browser error text only, no data. */}
        <p className="text-[11px] text-muted max-w-xs break-words">{String(error.message).slice(0, 160)}</p>
      </div>
    );
  }
}
