import React, { Component, ErrorInfo, ReactNode } from 'react';
import { Waves, RefreshCw, AlertTriangle } from 'lucide-react';
import {
  CHUNK_RELOAD_SESSION_KEY,
  clearOutdatedBrowserCaches,
  formatErrorBoundaryCode,
  isChunkLoadError,
  unregisterStaleServiceWorkersAndResetToRoot
} from '../utils/lazyWithRetry';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
  activeTab?: string;
  resetKey?: string | number;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  retryEpoch: number;
  lastPath: string;
}

function getCurrentLocationKey(): string {
  if (typeof window === 'undefined') return '';
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    errorInfo: null,
    retryEpoch: 0,
    lastPath: getCurrentLocationKey()
  };

  public static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error,
      lastPath: getCurrentLocationKey()
    };
  }

  public componentDidMount(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('popstate', this.handleNavigationChange);
      window.addEventListener('hashchange', this.handleNavigationChange);
    }
  }

  public componentWillUnmount(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('popstate', this.handleNavigationChange);
      window.removeEventListener('hashchange', this.handleNavigationChange);
    }
  }

  public componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (!this.state.hasError) return;

    const currentPath = getCurrentLocationKey();
    const tabChanged = prevProps.activeTab !== this.props.activeTab;
    const resetKeyChanged = prevProps.resetKey !== this.props.resetKey;
    const pathChanged = currentPath !== this.state.lastPath;

    if (tabChanged || resetKeyChanged || pathChanged) {
      this.setState((prev) => ({
        hasError: false,
        error: null,
        errorInfo: null,
        retryEpoch: prev.retryEpoch + 1,
        lastPath: currentPath
      }));
    }
  }

  private handleNavigationChange = (): void => {
    const currentPath = getCurrentLocationKey();
    if (this.state.hasError && currentPath !== this.state.lastPath) {
      this.setState((prev) => ({
        hasError: false,
        error: null,
        errorInfo: null,
        retryEpoch: prev.retryEpoch + 1,
        lastPath: currentPath
      }));
    }
  };

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    this.setState({ errorInfo });

    // Always log the exact caught error and component stack in the browser console
    console.error('[WaveLink ErrorBoundary Caught Error]:', {
      name: error?.name || 'Error',
      message: error?.message || String(error),
      code: formatErrorBoundaryCode(error),
      activeTab: this.props.activeTab || 'root',
      url: typeof window !== 'undefined' ? window.location.href : '',
      stack: error?.stack,
      componentStack: errorInfo?.componentStack
    });
    console.error(error);

    // Non-blocking report to server logging endpoint if available
    try {
      fetch('/api/auth/log-failure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: `ErrorBoundary (${this.props.activeTab || 'root'}): ${error?.name || 'Error'}: ${
            error?.message || 'Unknown'
          }\nStack: ${error?.stack?.slice(0, 500) || ''}`,
          url: typeof window !== 'undefined' ? window.location.href : '',
          timestamp: new Date().toISOString()
        })
      }).catch(() => {
        // Non-blocking
      });
    } catch {
      // Non-blocking
    }
  }

  /**
   * "Try again" button: resets ErrorBoundary state and re-renders the active tab directly
   * (clearing stale caches in the background if the error was a ChunkLoadError).
   */
  private handleTryAgain = async (): Promise<void> => {
    const currentError = this.state.error;
    if (isChunkLoadError(currentError)) {
      try {
        if (typeof window !== 'undefined') {
          sessionStorage.removeItem(CHUNK_RELOAD_SESSION_KEY);
        }
      } catch {
        // ignore
      }
      await clearOutdatedBrowserCaches();
    }

    this.setState(
      (prev) => ({
        hasError: false,
        error: null,
        errorInfo: null,
        retryEpoch: prev.retryEpoch + 1,
        lastPath: getCurrentLocationKey()
      }),
      () => {
        if (typeof this.props.onReset === 'function') {
          this.props.onReset();
        }
      }
    );
  };

  /**
   * "Reset" button: unregisters stale service workers, clears all browser caches,
   * and reloads cleanly to `/`.
   */
  private handleResetAndReload = (): void => {
    void unregisterStaleServiceWorkersAndResetToRoot();
  };

  public render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      const errorCodeLabel = formatErrorBoundaryCode(this.state.error);

      return (
        <div className="min-h-[70dvh] w-full flex flex-col items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 text-[#0F172A] dark:text-slate-100 p-4 sm:p-6 select-none font-sans safe-area-top safe-area-bottom">
          <div className="max-w-[26rem] w-full bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-800 p-6 sm:p-8 text-center flex flex-col items-center">
            {/* WaveLink Logo & Icon */}
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-blue-600 to-teal-500 flex items-center justify-center text-white shadow-lg shadow-blue-500/20 mb-4 animate-pulse">
              <Waves size={36} />
            </div>

            <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight mb-2">
              WaveLink
            </h1>

            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold mb-4">
              <AlertTriangle size={14} className="text-amber-600 shrink-0" />
              <span>Something went wrong</span>
            </div>

            <p className="text-sm text-slate-600 dark:text-slate-300 mb-6 leading-relaxed">
              This page had a hiccup while loading. Tap Try again below to open it fresh.
            </p>

            <div className="w-full space-y-2.5">
              <button
                type="button"
                onClick={this.handleTryAgain}
                className="w-full min-h-[2.75rem] py-3 px-4 bg-gradient-to-r from-blue-600 to-teal-600 hover:from-blue-700 hover:to-teal-700 text-white font-bold rounded-xl shadow-md hover:shadow-lg transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer text-sm"
              >
                <RefreshCw size={16} />
                <span>Try again</span>
              </button>

              <button
                type="button"
                onClick={this.handleResetAndReload}
                className="w-full min-h-[2.75rem] py-2.5 px-4 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold rounded-xl transition-all active:scale-[0.98] cursor-pointer text-xs flex items-center justify-center gap-1.5"
              >
                <RefreshCw size={14} />
                <span>Reset</span>
              </button>
            </div>

            {/* Subtle error code at the bottom of the card */}
            <p
              className="mt-4 text-[10px] font-mono text-slate-400 dark:text-slate-500 break-words max-w-full select-text"
              title={this.state.error?.message || ''}
            >
              {errorCodeLabel}
            </p>
          </div>

          <p className="mt-6 text-xs text-slate-400 font-medium">
            WaveLink
          </p>
        </div>
      );
    }

    return (
      <React.Fragment key={this.state.retryEpoch}>
        {this.props.children}
      </React.Fragment>
    );
  }
}
