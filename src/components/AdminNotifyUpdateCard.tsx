import React, { useEffect, useState } from 'react';
import { BellRing, CheckCircle2, Clock, X } from 'lucide-react';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { db, getAuthHeaders } from '../firebase';
import { apiFetch } from '../utils/apiClient';

const ONE_HOUR_MS = 60 * 60 * 1000;
const LOCAL_COOLDOWN_KEY = 'wavelink_last_update_push_at';
const META_DOC_PATH = ['appConfig', 'updatePushMeta'] as const;

interface AdminNotifyUpdateCardProps {
  currentAdminUid?: string | null;
}

export const AdminNotifyUpdateCard: React.FC<AdminNotifyUpdateCardProps> = ({
  currentAdminUid
}) => {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [lastSentAtMs, setLastSentAtMs] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(LOCAL_COOLDOWN_KEY);
      const parsed = raw ? Number(raw) : 0;
      return Number.isFinite(parsed) ? parsed : 0;
    } catch {
      return 0;
    }
  });
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [statusMessage, setStatusMessage] = useState<{ text: string; isError?: boolean } | null>(
    null
  );

  useEffect(() => {
    let active = true;
    getDoc(doc(db, META_DOC_PATH[0], META_DOC_PATH[1]))
      .then((snap) => {
        if (!active || !snap.exists()) return;
        const data = snap.data() || {};
        const remoteMs = Number(data.lastSentAtMs || 0);
        if (Number.isFinite(remoteMs) && remoteMs > 0) {
          setLastSentAtMs((prev) => Math.max(prev, remoteMs));
          try {
            localStorage.setItem(LOCAL_COOLDOWN_KEY, String(remoteMs));
          } catch {
            // ignore storage error
          }
        }
      })
      .catch(() => {
        // Fallback to localStorage cooldown silently
      });

    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  const remainingMs = Math.max(0, lastSentAtMs + ONE_HOUR_MS - nowMs);
  const isCoolingDown = remainingMs > 0;
  const remainingMinutes = Math.ceil(remainingMs / 60_000);

  const handleConfirmSend = async () => {
    if (isSending || isCoolingDown) return;
    setIsSending(true);
    setConfirmOpen(false);
    setStatusMessage(null);

    try {
      const headers = await getAuthHeaders();
      const usersSnap = await getDocs(collection(db, 'users'));
      const targets: string[] = [];

      usersSnap.docs.forEach((docSnap) => {
        const uid = docSnap.id;
        if (!uid || uid === currentAdminUid) return;
        const data = docSnap.data() || {};
        // Skip accounts explicitly stored with an empty pushSubscriptions array
        if (Array.isArray(data.pushSubscriptions) && data.pushSubscriptions.length === 0) {
          return;
        }
        targets.push(uid);
      });

      const sentAt = Date.now();
      let sentCount = 0;
      let failedCount = 0;

      // Send in small sequential batches of 5 to keep server and low-end devices gentle
      const batchSize = 5;
      for (let i = 0; i < targets.length; i += batchSize) {
        const slice = targets.slice(i, i + batchSize);
        const results = await Promise.all(
          slice.map(async (recipientUid) => {
            try {
              const resp = await apiFetch('/api/notify', {
                method: 'POST',
                headers: {
                  ...headers,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                  type: 'announcement',
                  recipientUid,
                  title: 'Kelyx update',
                  body: 'A new version is ready. Open the app to refresh.'
                })
              });
              const json = await resp.json().catch(() => null);
              if (resp.ok && json && json.sentCount > 0) return true;
              return resp.ok;
            } catch {
              return false;
            }
          })
        );
        results.forEach((ok) => {
          if (ok) sentCount += 1;
          else failedCount += 1;
        });
      }

      setLastSentAtMs(sentAt);
      setNowMs(sentAt);
      try {
        localStorage.setItem(LOCAL_COOLDOWN_KEY, String(sentAt));
      } catch {
        // ignore storage error
      }
      setDoc(
        doc(db, META_DOC_PATH[0], META_DOC_PATH[1]),
        {
          lastSentAtMs: sentAt,
          sentCount,
          failedCount,
          sentBy: currentAdminUid || ''
        },
        { merge: true }
      ).catch(() => {});

      setStatusMessage({
        text:
          targets.length === 0
            ? 'No subscribed users found to notify.'
            : `Update notification sent to ${sentCount} user${sentCount === 1 ? '' : 's'}${
                failedCount > 0 ? ` (${failedCount} skipped)` : ''
              }.`
      });
    } catch (err: any) {
      setStatusMessage({
        text: err?.message || 'Could not send update notifications.',
        isError: true
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <>
      <div className="bg-white dark:bg-[#131927] border border-gray-200 dark:border-gray-800 rounded-2xl p-4 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-orange-500/10 text-orange-500 flex items-center justify-center shrink-0">
            <BellRing size={18} />
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-extrabold text-gray-900 dark:text-white">
              App Update Push
            </h4>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {isCoolingDown
                ? `Available again in ${remainingMinutes} minute${remainingMinutes === 1 ? '' : 's'} (limit: once per hour).`
                : 'Send one push per user asking them to open Kelyx and refresh.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isSending || isCoolingDown}
          onClick={() => setConfirmOpen(true)}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold inline-flex items-center gap-2 transition cursor-pointer shrink-0"
        >
          {isCoolingDown ? <Clock size={14} /> : <BellRing size={14} />}
          <span>{isSending ? 'Sending...' : 'Notify users about update'}</span>
        </button>

        {statusMessage && (
          <div
            className={`w-full text-xs font-semibold flex items-center gap-1.5 pt-1 ${
              statusMessage.isError ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {!statusMessage.isError && <CheckCircle2 size={14} />}
            <span>{statusMessage.text}</span>
          </div>
        )}
      </div>

      {/* In-app confirmation dialog */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-[90] bg-black/60 flex items-center justify-center p-4"
          onClick={() => setConfirmOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#131927] border border-gray-200 dark:border-gray-800 p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-gray-900 dark:text-white">
                  Notify users about update?
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">
                  This sends one push notification per user with title{' '}
                  <strong>&ldquo;Kelyx update&rdquo;</strong> and body{' '}
                  <strong>&ldquo;A new version is ready. Open the app to refresh.&rdquo;</strong>{' '}
                  Limited to once per hour.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setConfirmOpen(false)}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="min-h-[38px] px-4 rounded-xl border border-gray-200 dark:border-gray-700 text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSend}
                className="min-h-[38px] px-4 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-extrabold cursor-pointer"
              >
                Send notification
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
