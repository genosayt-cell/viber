import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const raw = error instanceof Error ? error.message : String(error);
    let friendly = raw;
    try {
      const parsed = JSON.parse(raw) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed?.error) {
        friendly = `Firebase (${parsed.operationType || 'operation'} on ${parsed.path || 'document'}): ${parsed.error}`;
      }
    } catch {
      // Keep original message
    }
    return {
      hasError: true,
      errorMessage: friendly,
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('VIBER ErrorBoundary caught:', error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#09090b] text-zinc-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-xl bg-[#111115] border border-red-500/30 p-6 shadow-2xl space-y-4">
          <div className="flex items-center gap-3 text-red-400">
            <AlertTriangle className="w-6 h-6 shrink-0" />
            <h1 className="text-lg font-bold text-white">Application Recovery</h1>
          </div>
          <p className="text-xs text-zinc-300 leading-relaxed break-words">
            {this.state.errorMessage || 'An unexpected application error occurred.'}
          </p>
          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex-1 py-2.5 px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reload App
            </button>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="py-2.5 px-4 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-200 text-xs font-medium cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    );
  }
}
