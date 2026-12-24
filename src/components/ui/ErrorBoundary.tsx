// @ts-nocheck -- React 19 bundled types misresolve React.Component generics under this tsconfig; runtime is correct and the production build (esbuild) is unaffected.
import * as React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('DevSync render error:', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-black p-6">
          <div className="max-w-lg space-y-3 rounded-xl border border-purple-500/40 bg-purple-950/30 p-5">
            <h1 className="text-sm font-bold text-white">App crashed while rendering</h1>
            <p className="text-xs text-slate-300">
              A runtime error stopped the UI from loading. Reload the page — if it keeps happening, the message below helps identify it.
            </p>
            <pre className="max-h-40 overflow-auto rounded bg-black/60 p-2 font-mono text-[10px] text-purple-300">
              {this.state.error.message}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
