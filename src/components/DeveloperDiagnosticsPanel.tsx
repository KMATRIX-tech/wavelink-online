import React, { useState } from 'react';
import {
  Terminal,
  Play,
  Trash2,
  CheckCircle2,
  XCircle,
  Loader2,
  Database,
  ShieldCheck,
  MessageSquare,
} from 'lucide-react';
import { auth, firebaseConfig } from '../firebase';
import { runAdminPostSelfTest, type PostSelfTestSummary } from '../services/postService';
import { runAdminChatSelfTest, type ChatSelfTestSummary } from '../services/chatDiagnosticsService';
import { videoUploadQueue } from '../services/videoUploadQueue';

export const DeveloperDiagnosticsPanel: React.FC = () => {
  const [isRunningTest, setIsRunningTest] = useState(false);
  const [testSummary, setTestSummary] = useState<PostSelfTestSummary | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const [isRunningChatTest, setIsRunningChatTest] = useState(false);
  const [chatPeerUid, setChatPeerUid] = useState('');
  const [chatTestSummary, setChatTestSummary] = useState<ChatSelfTestSummary | null>(null);
  const [chatTestError, setChatTestError] = useState<string | null>(null);

  const [isPurgingQueue, setIsPurgingQueue] = useState(false);
  const [purgeMessage, setPurgeMessage] = useState<string | null>(null);

  const handleRunPostTest = async () => {
    setIsRunningTest(true);
    setTestError(null);
    try {
      const summary = await runAdminPostSelfTest();
      setTestSummary(summary);
    } catch (err: any) {
      setTestError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRunningTest(false);
    }
  };

  const handleRunChatTest = async () => {
    setIsRunningChatTest(true);
    setChatTestError(null);
    try {
      const summary = await runAdminChatSelfTest(chatPeerUid.trim() || undefined);
      setChatTestSummary(summary);
    } catch (err: any) {
      setChatTestError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRunningChatTest(false);
    }
  };

  const handlePurgeQueue = async () => {
    setIsPurgingQueue(true);
    setPurgeMessage(null);
    try {
      const count = await videoUploadQueue.purgeAllFailedAndStuckJobs();
      setPurgeMessage(
        count > 0
          ? `Cleared ${count} failed or stuck item(s) from the upload queue. Uploaded media in Storage was kept.`
          : 'Upload queue is already clean (0 failed or stuck items found).'
      );
    } catch (err: any) {
      setPurgeMessage(
        `Could not clear queue: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setIsPurgingQueue(false);
    }
  };

  const signedInUid = auth.currentUser?.uid || 'Not signed in';

  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-4 sm:p-6 shadow-xs space-y-5">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-2xl bg-slate-900 text-emerald-400 border border-slate-700 flex items-center justify-center shrink-0">
          <Terminal size={20} />
        </div>
        <div>
          <h2 className="font-extrabold text-[var(--text-primary)] text-base sm:text-lg">
            Developer • Post, Chat &amp; Rules Diagnostics
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Admin-only tools to verify Firestore post writes, live DM persistence, and clear old failed uploads.
          </p>
        </div>
      </div>

      {/* Active Firebase Environment */}
      <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] p-3.5 space-y-2">
        <div className="flex items-center gap-2 text-xs font-extrabold text-[var(--text-primary)]">
          <Database size={14} className="text-[var(--accent-primary)]" />
          <span>Active AI Studio Firebase Project</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
          <div className="p-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
            <span className="text-[var(--text-secondary)] block text-[10px]">projectId</span>
            <span className="font-bold text-[var(--text-primary)] break-all">
              {firebaseConfig.projectId}
            </span>
          </div>
          <div className="p-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
            <span className="text-[var(--text-secondary)] block text-[10px]">auth.currentUser.uid</span>
            <span className="font-bold text-[var(--text-primary)] break-all">{signedInUid}</span>
          </div>
          <div className="p-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
            <span className="text-[var(--text-secondary)] block text-[10px]">firestoreDatabaseId</span>
            <span className="font-bold text-[var(--text-primary)] break-all">
              {firebaseConfig.firestoreDatabaseId || '(default)'}
            </span>
          </div>
          <div className="p-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
            <span className="text-[var(--text-secondary)] block text-[10px]">storageBucket</span>
            <span className="font-bold text-[var(--text-primary)] break-all">
              {firebaseConfig.storageBucket}
            </span>
          </div>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleRunPostTest}
          disabled={isRunningTest}
          className="px-4 py-2.5 rounded-2xl bg-[var(--accent-primary)] hover:opacity-95 text-white text-xs font-extrabold flex items-center gap-2 transition disabled:opacity-50 cursor-pointer"
        >
          {isRunningTest ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
          <span>{isRunningTest ? 'Running post test...' : 'Run post test'}</span>
        </button>

        <button
          type="button"
          onClick={handleRunChatTest}
          disabled={isRunningChatTest}
          className="px-4 py-2.5 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold flex items-center gap-2 transition disabled:opacity-50 cursor-pointer"
        >
          {isRunningChatTest ? (
            <Loader2 size={15} className="animate-spin" />
          ) : (
            <MessageSquare size={15} />
          )}
          <span>{isRunningChatTest ? 'Running chat test...' : 'Run chat test'}</span>
        </button>

        <button
          type="button"
          onClick={handlePurgeQueue}
          disabled={isPurgingQueue}
          className="px-4 py-2.5 rounded-2xl bg-[var(--bg-subtle)] hover:bg-rose-500/10 text-[var(--text-primary)] border border-[var(--border-hairline)] text-xs font-extrabold flex items-center gap-2 transition disabled:opacity-50 cursor-pointer"
        >
          {isPurgingQueue ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
          <span>Clear failed &amp; stuck uploads</span>
        </button>
      </div>

      {/* Optional peer UID for Chat Self-Test */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <label className="text-[11px] font-bold text-[var(--text-secondary)] shrink-0">
          Optional friend UID for chat test:
        </label>
        <input
          type="text"
          value={chatPeerUid}
          onChange={(e) => setChatPeerUid(e.target.value)}
          placeholder="Leave blank to use a clean synthetic test peer"
          className="flex-1 px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:outline-none focus:border-[var(--accent-primary)]"
        />
      </div>

      <p className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5">
        <ShieldCheck size={14} className="text-emerald-500 shrink-0" />
        <span>
          Tests write real documents against live Firestore rules, read them back from the server (bypassing cache), and delete all test records immediately.
        </span>
      </p>

      {purgeMessage && (
        <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          {purgeMessage}
        </div>
      )}

      {testError && (
        <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-600 dark:text-rose-300">
          Post self-test error: {testError}
        </div>
      )}

      {chatTestError && (
        <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-600 dark:text-rose-300">
          Chat self-test error: {chatTestError}
        </div>
      )}

      {/* Chat Self-Test Results */}
      {chatTestSummary && (
        <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
          <div className="text-[11px] font-mono text-[var(--text-secondary)]">
            Chat test ({new Date(chatTestSummary.ranAt).toLocaleTimeString()}) · project:{' '}
            {chatTestSummary.projectId} · db: {chatTestSummary.databaseId} · convo:{' '}
            {chatTestSummary.conversationId || 'none'}
          </div>

          <div className="space-y-2.5">
            {chatTestSummary.results.map((item) => (
              <div
                key={item.id}
                className={`p-3.5 rounded-2xl border space-y-2 ${
                  item.passed
                    ? 'bg-emerald-500/10 border-emerald-500/30'
                    : 'bg-rose-500/10 border-rose-500/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {item.passed ? (
                      <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                    ) : (
                      <XCircle size={16} className="text-rose-600 shrink-0" />
                    )}
                    <span className="text-xs font-extrabold text-[var(--text-primary)]">
                      {item.label}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold uppercase tracking-wide ${
                      item.passed ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                    }`}
                  >
                    {item.passed ? 'PASS' : 'FAIL'}
                  </span>
                </div>

                <p className="text-xs text-[var(--text-primary)] leading-relaxed break-words">
                  {item.reason}
                </p>

                {item.debugDetails && (
                  <details className="pt-1 border-t border-black/10 dark:border-white/10">
                    <summary className="cursor-pointer text-[11px] font-bold text-[var(--text-secondary)] select-none">
                      Details
                    </summary>
                    <pre className="mt-1.5 p-2 rounded-xl bg-black/10 dark:bg-black/30 text-[10px] font-mono whitespace-pre-wrap break-all max-h-56 overflow-y-auto text-[var(--text-primary)]">
                      {JSON.stringify(item.debugDetails, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Post Self-Test Results */}
      {testSummary && (
        <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
          <div className="text-[11px] font-mono text-[var(--text-secondary)]">
            Post test ({new Date(testSummary.ranAt).toLocaleTimeString()}) · project:{' '}
            {testSummary.projectId} · uid: {testSummary.authUid || 'none'}
          </div>

          <div className="space-y-2.5">
            {testSummary.results.map((item) => (
              <div
                key={item.id}
                className={`p-3.5 rounded-2xl border space-y-2 ${
                  item.passed
                    ? 'bg-emerald-500/10 border-emerald-500/30'
                    : 'bg-rose-500/10 border-rose-500/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {item.passed ? (
                      <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                    ) : (
                      <XCircle size={16} className="text-rose-600 shrink-0" />
                    )}
                    <span className="text-xs font-extrabold text-[var(--text-primary)]">
                      {item.label}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold uppercase tracking-wide ${
                      item.passed
                        ? 'bg-emerald-600 text-white'
                        : 'bg-rose-600 text-white'
                    }`}
                  >
                    {item.passed ? 'PASS' : 'FAIL'}
                  </span>
                </div>

                <p className="text-xs text-[var(--text-primary)] leading-relaxed break-words">
                  {item.reason}
                </p>

                {item.debugDetails && (
                  <details className="pt-1 border-t border-black/10 dark:border-white/10">
                    <summary className="cursor-pointer text-[11px] font-bold text-[var(--text-secondary)] select-none">
                      Details
                    </summary>
                    <pre className="mt-1.5 p-2 rounded-xl bg-black/10 dark:bg-black/30 text-[10px] font-mono whitespace-pre-wrap break-all max-h-56 overflow-y-auto text-[var(--text-primary)]">
                      {JSON.stringify(item.debugDetails, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
