import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  isPlaceholderUsername,
  validateChosenUsername,
  checkUsernameAvailabilityClient,
  claimUsernameInTransaction
} from '../utils/usernameTransaction';
import { Sparkles, CheckCircle2, AlertCircle, Loader2, X, AtSign } from 'lucide-react';

export const ClaimUsernameBanner: React.FC = () => {
  const { currentUser, userProfile, showGlobalToast } = useAuth();
  const [dismissedForSession, setDismissedForSession] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [handleInput, setHandleInput] = useState('');
  const [availabilityStatus, setAvailabilityStatus] = useState<
    'idle' | 'checking' | 'available' | 'taken' | 'invalid'
  >('idle');
  const [validationMessage, setValidationMessage] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);

  const needsUsernameClaim = Boolean(
    currentUser?.uid &&
      userProfile &&
      isPlaceholderUsername(userProfile.username, userProfile.usernameIsPlaceholder)
  );

  // Debounced live availability check (1 doc read on /usernames/{lowercase})
  useEffect(() => {
    if (!isModalOpen) return;
    const raw = handleInput.trim();
    if (!raw) {
      setAvailabilityStatus('idle');
      setValidationMessage('');
      return;
    }

    const validation = validateChosenUsername(raw);
    if (!validation.valid) {
      setAvailabilityStatus('invalid');
      setValidationMessage(validation.error || 'Invalid username format.');
      return;
    }

    setAvailabilityStatus('checking');
    setValidationMessage('Checking availability...');

    const timer = setTimeout(async () => {
      try {
        const res = await checkUsernameAvailabilityClient(
          validation.cleanLower,
          currentUser?.uid
        );
        if (res.available) {
          setAvailabilityStatus('available');
          setValidationMessage(`@${res.cleanLower} is available!`);
        } else {
          setAvailabilityStatus('taken');
          setValidationMessage(res.error || `@${res.cleanLower} is already taken.`);
        }
      } catch {
        setAvailabilityStatus('invalid');
        setValidationMessage('Could not check availability right now.');
      }
    }, 380);

    return () => clearTimeout(timer);
  }, [handleInput, isModalOpen, currentUser?.uid]);

  if (!needsUsernameClaim || dismissedForSession) {
    return null;
  }

  const handleClaimSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser?.uid || isSaving) return;

    const validation = validateChosenUsername(handleInput);
    if (!validation.valid) {
      setAvailabilityStatus('invalid');
      setValidationMessage(validation.error || 'Please enter a valid username.');
      return;
    }

    setIsSaving(true);
    try {
      const result = await claimUsernameInTransaction({
        uid: currentUser.uid,
        rawUsername: validation.cleanLower,
        enforceCooldown: true
      });

      if (!result.success) {
        setAvailabilityStatus('invalid');
        setValidationMessage(
          result.requiresReauth
            ? 'Your sign-in session needs a refresh. Please sign out and sign back in, or edit from Settings.'
            : result.error || 'Could not claim that username. Please try another handle.'
        );
        return;
      }

      showGlobalToast?.(
        `Your username ${result.username} is now reserved and active!`
      );
      setIsModalOpen(false);
      setDismissedForSession(true);
    } catch (err: any) {
      setAvailabilityStatus('invalid');
      setValidationMessage(
        err?.message || 'Could not claim that username. Please try another handle.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      {/* Top Banner for users with a placeholder / wave#### username */}
      <div className="mx-auto max-w-5xl px-3 sm:px-6 pt-2">
        <div className="rounded-2xl bg-gradient-to-r from-[#2563EB] via-indigo-600 to-[#0D9488] text-white p-3.5 sm:px-5 shadow-md flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-white/15 shrink-0">
              <AtSign size={16} className="text-white" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-extrabold flex items-center gap-2 flex-wrap">
                <span>Choose your personal WaveLink username</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-white/20">
                  Current: {userProfile?.username || '@wave'}
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-blue-100 truncate">
                Your account currently has a temporary generated handle. Claim your real @username now for free!
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsModalOpen(true)}
              className="px-3.5 py-1.5 rounded-xl bg-white text-[#1C1917] hover:bg-blue-50 font-extrabold text-xs transition shadow-xs cursor-pointer"
            >
              Choose your username
            </button>
            <button
              type="button"
              onClick={() => setDismissedForSession(true)}
              aria-label="Remind me later"
              className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* Claim Username Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-md rounded-3xl bg-[var(--bg-surface,#FFFFFF)] border border-[var(--border-subtle,#EFECE6)] p-6 shadow-2xl space-y-5 text-[var(--text-primary,#1C1917)]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-blue-600/10 text-blue-600 flex items-center justify-center">
                  <Sparkles size={20} />
                </div>
                <div>
                  <h3 className="text-base font-extrabold">Choose Your Username</h3>
                  <p className="text-xs text-[var(--text-secondary,#57534E)]">
                    Replacing your temporary handle ({userProfile?.username}) is free.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-xl text-[var(--text-secondary,#57534E)] hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleClaimSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-extrabold mb-1.5">
                  New Username (3–30 characters)
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-3.5 text-sm font-mono font-bold text-[var(--text-secondary,#57534E)]">
                    @
                  </span>
                  <input
                    type="text"
                    value={handleInput}
                    onChange={(e) => setHandleInput(e.target.value.replace(/^@+/, ''))}
                    placeholder="your.username"
                    maxLength={30}
                    autoFocus
                    className="w-full pl-8 pr-10 py-2.5 rounded-2xl bg-[var(--bg-canvas,#FAF7F2)] border border-[var(--border-subtle,#D6D3CD)] text-sm font-mono font-bold focus:outline-none focus:border-[#2563EB]"
                  />
                  <div className="absolute right-3.5 flex items-center">
                    {availabilityStatus === 'checking' && (
                      <Loader2 size={16} className="animate-spin text-blue-600" />
                    )}
                    {availabilityStatus === 'available' && (
                      <CheckCircle2 size={16} className="text-emerald-600" />
                    )}
                    {(availabilityStatus === 'taken' ||
                      availabilityStatus === 'invalid') && (
                      <AlertCircle size={16} className="text-rose-600" />
                    )}
                  </div>
                </div>

                {validationMessage && (
                  <p
                    className={`mt-1.5 text-xs font-bold ${
                      availabilityStatus === 'available'
                        ? 'text-emerald-600'
                        : availabilityStatus === 'checking'
                        ? 'text-blue-600'
                        : 'text-rose-600'
                    }`}
                  >
                    {validationMessage}
                  </p>
                )}

                <p className="mt-2 text-[11px] text-[var(--text-secondary,#57534E)] leading-relaxed">
                  Letters, numbers, periods (<code className="font-mono">.</code>), and underscores (<code className="font-mono">_</code>) only. Once you claim your real username, future changes have a 30-day cooldown.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isSaving}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-[var(--text-secondary,#57534E)] hover:bg-stone-100 dark:hover:bg-slate-800 transition cursor-pointer"
                >
                  Later
                </button>
                <button
                  type="submit"
                  disabled={isSaving || availabilityStatus !== 'available'}
                  className="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-extrabold transition flex items-center gap-2 shadow-md disabled:opacity-45 cursor-pointer"
                >
                  {isSaving ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Reserving...</span>
                    </>
                  ) : (
                    <span>Claim Username</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
