import React, { Component, ErrorInfo, ReactNode } from 'react';
import {
  Waves,
  RefreshCw,
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  Check
} from 'lucide-react';
import {
  CHUNK_RELOAD_SESSION_KEY,
  clearOutdatedBrowserCaches,
  detectNewDeploymentFromIndexHtml,
  formatErrorBoundaryCode,
  isChunkLoadError,
  performCacheBustedReload,
  unregisterStaleServiceWorkersAndResetToRoot
} from '../utils/lazyWithRetry';
import { apiFetch, shouldSendFailureLog } from '../utils/apiClient';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
  activeTab?: string;
  pageName?: string;
  compact?: boolean;
  resetKey?: string | number;
  onReset?: () => void;
  onBack?: () => void;
  backLabel?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  retryEpoch: number;
  lastPath: string;
  showDetails: boolean;
  copiedDetails: boolean;
  isRetrying: boolean;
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
    lastPath: getCurrentLocationKey(),
    showDetails: false,
    copiedDetails: false,
    isRetrying: false
  };

  private copyTimerId: number | null = null;

  public static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error,
      lastPath: getCurrentLocationKey(),
      isRetrying: false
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
    if (this.copyTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.copyTimerId);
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
        lastPath: currentPath,
        showDetails: false,
        copiedDetails: false,
        isRetrying: false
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
        lastPath: currentPath,
        showDetails: false,
        copiedDetails: false,
        isRetrying: false
      }));
    }
  };

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    this.setState({ errorInfo });

    const pageContext = this.props.pageName || this.props.activeTab || 'root';

    // Always log the exact error message, stack trace, and component stack in the browser console
    console.error(`[WaveLink ErrorBoundary] Crash in "${pageContext}":`, error?.message || String(error));
    if (error?.stack) {
      console.error('[WaveLink ErrorBoundary] Error stack:\n' + error.stack);
    }
    if (errorInfo?.componentStack) {
      console.error('[WaveLink ErrorBoundary] Component stack:\n' + errorInfo.componentStack);
    }

    // Non-blocking, deduplicated report to server logging endpoint
    try {
      const logKey = `${pageContext}:${error?.name || 'Error'}:${error?.message || ''}`;
      if (shouldSendFailureLog(logKey)) {
        apiFetch('/api/auth/log-failure', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          skipRetry: true,
          body: JSON.stringify({
            reason: `ErrorBoundary (${pageContext}): ${error?.name || 'Error'}: ${
              error?.message || 'Unknown'
            }\nStack: ${error?.stack?.slice(0, 700) || ''}\nComponentStack: ${
              errorInfo?.componentStack?.slice(0, 500) || ''
            }`,
            url: typeof window !== 'undefined' ? window.location.href : '',
            timestamp: new Date().toISOString()
          })
        }).catch(() => {
          // Non-blocking
        });
      }
    } catch {
      // Non-blocking
    }
  }

  private buildDiagnosticReport(): string {
    const err = this.state.error;
    const info = this.state.errorInfo;
    const pageContext = this.props.pageName || this.props.activeTab || 'root';
    const currentUrl = typeof window !== 'undefined' ? window.location.href : '';

    return [
      `WaveLink Error Report`,
      `Page: ${pageContext}`,
      `URL: ${currentUrl}`,
      `Time: ${new Date().toISOString()}`,
      `Error: ${err?.name || 'Error'}: ${err?.message || 'Unknown error'}`,
      '',
      'Error Stack:',
      err?.stack || '(no stack available)',
      '',
      'Component Stack:',
      info?.componentStack?.trim() || '(no component stack available)'
    ].join('\n');
  }

  private handleCopyDetails = async (): Promise<void> => {
    const report = this.buildDiagnosticReport();
    let copied = false;

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(report);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = report;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      this.setState({ copiedDetails: true });
      if (this.copyTimerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(this.copyTimerId);
      }
      if (typeof window !== 'undefined') {
        this.copyTimerId = window.setTimeout(() => {
          this.setState({ copiedDetails: false });
        }, 2500);
      }
    }
  };

  /**
   * "Try again" button:
   * - If the error is a stale chunk/module fetch error after a deploy, clears stale caches and checks
   *   whether a new index.html deploy is live (if so, performs a clean cache-busted reload).
   * - Otherwise cleanly resets the ErrorBoundary, bumps retryEpoch, and invokes onReset() to remount fresh.
   */
  private handleTryAgain = async (): Promise<void> => {
    if (this.state.isRetrying) return;
    this.setState({ isRetrying: true });

    const currentError = this.state.error;
    if (isChunkLoadError(currentError)) {
      try {
        if (typeof window !== 'undefined') {
          sessionStorage.removeItem(CHUNK_RELOAD_SESSION_KEY);
          sessionStorage.removeItem('wavelink_chunk_retry_reloaded_v1');
        }
      } catch {
        // ignore
      }
      await clearOutdatedBrowserCaches();

      const hasNewDeploy = await detectNewDeploymentFromIndexHtml();
      if (hasNewDeploy) {
        performCacheBustedReload();
        return;
      }
    }

    this.setState(
      (prev) => ({
        hasError: false,
        error: null,
        errorInfo: null,
        retryEpoch: prev.retryEpoch + 1,
        lastPath: getCurrentLocationKey(),
        showDetails: false,
        copiedDetails: false,
        isRetrying: false
      }),
      () => {
        if (typeof this.props.onReset === 'function') {
          this.props.onReset();
        }
      }
    );
  };

  /**
   * "Reset" button: unregisters stale service workers, clears caches and temporary app state
   * (preserving login/auth data), and reloads cleanly to `/`.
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
      const reportText = this.buildDiagnosticReport();
      const isCompact = Boolean(this.props.compact);

      return (
        <div
          className={`${
            isCompact ? 'min-h-[60dvh] py-6' : 'min-h-[100dvh] py-6 safe-area-top safe-area-bottom'
          } w-full flex flex-col items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 text-[#0F172A] dark:text-slate-100 p-4 sm:p-6 font-sans`}
        >
          <div className="max-w-[28rem] w-full bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-800 p-6 sm:p-8 text-center flex flex-col items-center">
            {/* WaveLink Logo & Icon */}
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-tr from-blue-600 to-teal-500 flex items-center justify-center text-white shadow-lg shadow-blue-500/20 mb-4">
              <Waves size={32} />
            </div>

            <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight mb-2">
              WaveLink
            </h1>

            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold mb-3">
              <AlertTriangle size={14} className="text-amber-600 shrink-0" />
              <span>Something went wrong</span>
            </div>

            <p className="text-sm text-slate-600 dark:text-slate-300 mb-5 leading-relaxed">
              This page had a hiccup while loading. Tap Try again below to open it fresh.
            </p>

            <div className="w-full space-y-2.5">
              <button
                type="button"
                disabled={this.state.isRetrying}
                onClick={this.handleTryAgain}
                className="w-full min-h-[2.75rem] py-3 px-4 bg-gradient-to-r from-blue-600 to-teal-600 hover:from-blue-700 hover:to-teal-700 disabled:opacity-70 text-white font-bold rounded-xl shadow-md hover:shadow-lg transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer text-sm"
              >
                <RefreshCw size={16} className={this.state.isRetrying ? 'animate-spin' : ''} />
                <span>{this.state.isRetrying ? 'Trying again...' : 'Try again'}</span>
              </button>

              <div className={this.props.onBack ? 'grid grid-cols-2 gap-2' : ''}>
                {this.props.onBack && (
                  <button
                    type="button"
                    onClick={this.props.onBack}
                    className="w-full min-h-[2.75rem] py-2.5 px-4 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold rounded-xl transition-all active:scale-[0.98] cursor-pointer text-xs flex items-center justify-center gap-1.5"
                  >
                    <ArrowLeft size={14} />
                    <span>{this.props.backLabel || 'Back'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={this.handleResetAndReload}
                  className="w-full min-h-[2.75rem] py-2.5 px-4 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold rounded-xl transition-all active:scale-[0.98] cursor-pointer text-xs flex items-center justify-center gap-1.5"
                >
                  <RefreshCw size={14} />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            {/* Subtle error summary + Details toggle */}
            <p
              className="mt-4 text-[11px] font-mono text-slate-500 dark:text-slate-400 break-words max-w-full select-text"
              title={this.state.error?.message || ''}
            >
              {errorCodeLabel}
            </p>

            <div className="w-full mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  this.setState((prev) => ({ showDetails: !prev.showDetails }))
                }
                aria-expanded={this.state.showDetails}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {this.state.showDetails ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                <span>Details</span>
              </button>

              <button
                type="button"
                onClick={this.handleCopyDetails}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-blue-600 dark:text-sky-400 hover:bg-blue-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {this.state.copiedDetails ? <Check size={14} /> : <Copy size={14} />}
                <span>{this.state.copiedDetails ? 'Copied' : 'Copy details'}</span>
              </button>
            </div>

            {this.state.showDetails && (
              <div className="w-full mt-2.5 text-left rounded-xl bg-slate-900 text-slate-100 p-3 border border-slate-700 max-h-56 overflow-auto select-text">
                <pre className="text-[11px] leading-relaxed font-mono whitespace-pre-wrap break-words">
                  {reportText}
                </pre>
              </div>
            )}
          </div>

          <p className="mt-4 text-xs text-slate-400 font-medium">WaveLink</p>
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
