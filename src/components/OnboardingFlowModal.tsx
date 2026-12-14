import React, { useEffect, useState } from 'react';
import {
  AtSign,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  Users,
  Trophy,
  PlusSquare,
  Bot,
  ChevronRight,
  ChevronLeft,
  Check,
  UserPlus,
} from 'lucide-react';
import { collection, getDocs, limit, query, doc, setDoc, deleteDoc } from 'firebase/firestore';
import { db, resolveUserAvatarUrl } from '../firebase';
import { useAuth } from '../context/AuthContext';
import {
  validateChosenUsername,
  checkUsernameAvailabilityClient,
  claimUsernameInTransaction,
  isPlaceholderUsername,
} from '../utils/usernameTransaction';
import { INTEREST_CATALOG } from './InterestPickerModal';
import { Modal, Button, Input, Chip, Avatar, emitAppToast } from './ui';
import type { UserProfile } from '../types';

const INTERESTS_DONE_STORAGE_PREFIX = 'wavelink_interests_done_';
export const ONBOARDING_DONE_PREFIX = 'wavelink_onboarding_completed_v1_';

export function hasCompletedOnboarding(uid?: string | null, profile?: UserProfile | null): boolean {
  if (!uid) return true;
  if (profile?.interestsCompleted || (Array.isArray(profile?.interests) && profile.interests.length > 0)) {
    return true;
  }
  try {
    if (localStorage.getItem(`${ONBOARDING_DONE_PREFIX}${uid}`) === '1') return true;
    if (localStorage.getItem(`${INTERESTS_DONE_STORAGE_PREFIX}${uid}`) === '1') return true;
    if (localStorage.getItem(`wavelink_first_tour_seen_${uid}`) === '1') return true;
  } catch {
    // ignore storage restriction
  }
  return false;
}

export function markOnboardingDone(uid: string): void {
  try {
    localStorage.setItem(`${ONBOARDING_DONE_PREFIX}${uid}`, '1');
    localStorage.setItem(`${INTERESTS_DONE_STORAGE_PREFIX}${uid}`, '1');
    localStorage.setItem(`wavelink_first_tour_seen_${uid}`, '1');
  } catch {
    // ignore
  }
}

interface OnboardingFlowModalProps {
  isOpen: boolean;
  onComplete: () => void;
}

export const OnboardingFlowModal: React.FC<OnboardingFlowModalProps> = ({
  isOpen,
  onComplete,
}) => {
  const { currentUser, userProfile, updateUserProfile } = useAuth();
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);

  // Step 1: Username
  const hasRealUsername = Boolean(
    userProfile?.username &&
      !isPlaceholderUsername(userProfile.username, userProfile.usernameIsPlaceholder)
  );
  const [handleInput, setHandleInput] = useState(
    hasRealUsername ? String(userProfile?.username || '').replace(/^@/, '') : ''
  );
  const [availability, setAvailability] = useState<
    'idle' | 'checking' | 'available' | 'taken' | 'invalid'
  >('idle');
  const [availabilityMsg, setAvailabilityMsg] = useState('');
  const [savingUsername, setSavingUsername] = useState(false);

  // Step 2: Interests
  const [selectedInterests, setSelectedInterests] = useState<string[]>(
    Array.isArray(userProfile?.interests) ? userProfile!.interests : []
  );

  // Step 3: Suggested People (fetched ONLY when Step 3 opens, bounded limit(6))
  const [suggestedPeople, setSuggestedPeople] = useState<UserProfile[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [suggestionsLoaded, setSuggestionsLoaded] = useState(false);
  const [followedSet, setFollowedSet] = useState<Set<string>>(
    () => new Set(userProfile?.followingIds || [])
  );
  const [savingFinish, setSavingFinish] = useState(false);

  // Debounced live username check
  useEffect(() => {
    if (!isOpen || step !== 0) return;
    const raw = handleInput.trim().replace(/^@/, '');
    const currentClean = String(userProfile?.username || '').replace(/^@/, '').toLowerCase();
    if (!raw || (hasRealUsername && raw.toLowerCase() === currentClean)) {
      setAvailability('idle');
      setAvailabilityMsg(hasRealUsername ? `Current username: @${currentClean}` : '');
      return;
    }

    const validation = validateChosenUsername(raw);
    if (!validation.valid) {
      setAvailability('invalid');
      setAvailabilityMsg(validation.error || 'Use 3–20 letters, numbers, or underscores.');
      return;
    }

    setAvailability('checking');
    setAvailabilityMsg('Checking availability…');
    const timer = window.setTimeout(async () => {
      try {
        const res = await checkUsernameAvailabilityClient(validation.cleanLower, currentUser?.uid);
        if (res.available) {
          setAvailability('available');
          setAvailabilityMsg(`@${res.cleanLower} is available!`);
        } else {
          setAvailability('taken');
          setAvailabilityMsg(res.error || `@${res.cleanLower} is already taken.`);
        }
      } catch {
        setAvailability('invalid');
        setAvailabilityMsg('Could not check right now — you can skip and set it later.');
      }
    }, 360);

    return () => window.clearTimeout(timer);
  }, [handleInput, isOpen, step, currentUser?.uid, userProfile?.username, hasRealUsername]);

  // Load up to 6 suggested creators ONLY when user reaches Step 3
  useEffect(() => {
    if (!isOpen || step !== 2 || suggestionsLoaded || !currentUser?.uid) return;
    setSuggestionsLoaded(true);
    setLoadingSuggestions(true);
    getDocs(query(collection(db, 'users'), limit(8)))
      .then((snap) => {
        const list: UserProfile[] = [];
        snap.forEach((d) => {
          if (d.id === currentUser.uid) return;
          const data = d.data() as UserProfile;
          if (!data.isBanned && (data.displayName || data.username)) {
            list.push({ ...data, id: d.id });
          }
        });
        setSuggestedPeople(list.slice(0, 6));
      })
      .catch(() => {
        setSuggestedPeople([]);
      })
      .finally(() => setLoadingSuggestions(false));
  }, [isOpen, step, suggestionsLoaded, currentUser?.uid]);

  if (!isOpen || !currentUser) return null;

  const handleSkipAll = () => {
    markOnboardingDone(currentUser.uid);
    onComplete();
  };

  const handleSaveUsernameAndContinue = async () => {
    const raw = handleInput.trim().replace(/^@/, '');
    const currentClean = String(userProfile?.username || '').replace(/^@/, '').toLowerCase();
    if (!raw || (hasRealUsername && raw.toLowerCase() === currentClean)) {
      setStep(1);
      return;
    }
    if (availability === 'taken' || availability === 'invalid') return;

    setSavingUsername(true);
    try {
      const res = await claimUsernameInTransaction({
        uid: currentUser.uid,
        rawUsername: raw,
        enforceCooldown: false,
      });
      if (!res.success) {
        setAvailability('invalid');
        setAvailabilityMsg(
          res.requiresReauth
            ? 'Please confirm your sign-in session, then try claiming your username again.'
            : res.error || 'Could not save username. Try another or Skip.'
        );
        return;
      }
      emitAppToast(`Username ${res.username} reserved!`, 'success');
      setStep(1);
    } catch (err: any) {
      setAvailability('invalid');
      setAvailabilityMsg(err?.message || 'Could not save username. Try another or Skip.');
    } finally {
      setSavingUsername(false);
    }
  };

  const toggleInterest = (id: string) => {
    setSelectedInterests((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleToggleFollow = async (targetUid: string) => {
    const next = new Set(followedSet);
    const willFollow = !next.has(targetUid);
    if (willFollow) next.add(targetUid);
    else next.delete(targetUid);
    setFollowedSet(next);

    try {
      await updateUserProfile({ followingIds: Array.from(next) });
      const followDocId = `${currentUser.uid}_${targetUid}`;
      const legacyFollowDocId = `follow_${currentUser.uid}_${targetUid}`;
      if (willFollow) {
        await setDoc(
          doc(db, 'follows', followDocId),
          {
            id: followDocId,
            followerId: currentUser.uid,
            followingId: targetUid,
            targetUserId: targetUid,
            createdAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {});
      } else {
        await Promise.all([
          deleteDoc(doc(db, 'follows', followDocId)).catch(() => {}),
          deleteDoc(doc(db, 'follows', legacyFollowDocId)).catch(() => {}),
        ]);
      }
    } catch {
      // keep non-blocking
    }
  };

  const handleFinish = async () => {
    setSavingFinish(true);
    try {
      if (selectedInterests.length > 0) {
        await updateUserProfile({
          interests: selectedInterests,
          interestsCompleted: true,
        }).catch(() => {});
      }
      markOnboardingDone(currentUser.uid);
      emitAppToast('Welcome to WaveLink!', 'success');
      onComplete();
    } finally {
      setSavingFinish(false);
    }
  };

  const stepsCount = 4;

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleSkipAll}
      title="Welcome to WaveLink"
      description={`Quick setup • Step ${step + 1} of ${stepsCount}`}
      size="md"
    >
      <div className="space-y-5">
        {/* Progress Bar + Skip */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-1">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className={`h-1.5 flex-1 rounded-full transition-colors ${
                  idx <= step ? 'bg-[var(--accent-primary)]' : 'bg-[var(--bg-subtle)]'
                }`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={handleSkipAll}
            className="text-xs font-extrabold text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2 py-1 rounded-lg cursor-pointer"
          >
            Skip
          </button>
        </div>

        {/* STEP 1: Choose Username */}
        {step === 0 && (
          <div className="space-y-4 wl-item-enter">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] flex items-center justify-center shrink-0">
                <AtSign size={20} />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                  Choose your username
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Pick a unique @handle so friends can mention and find you.
                </p>
              </div>
            </div>

            <Input
              label="Username"
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value.replace(/\s+/g, ''))}
              placeholder="e.g. aisha_creates"
              leftIcon={<AtSign size={15} />}
              maxLength={20}
            />

            {availabilityMsg && (
              <div
                className={`flex items-center gap-2 text-xs font-bold px-3 py-2 rounded-xl border ${
                  availability === 'available'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                    : availability === 'taken' || availability === 'invalid'
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
                    : 'bg-[var(--bg-subtle)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                }`}
              >
                {availability === 'checking' && <Loader2 size={14} className="animate-spin shrink-0" />}
                {availability === 'available' && <CheckCircle2 size={14} className="shrink-0" />}
                {(availability === 'taken' || availability === 'invalid') && (
                  <AlertCircle size={14} className="shrink-0" />
                )}
                <span>{availabilityMsg}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <Button variant="ghost" size="sm" onClick={() => setStep(1)}>
                Decide later
              </Button>
              <Button
                variant="primary"
                loading={savingUsername}
                disabled={availability === 'checking' || availability === 'taken' || availability === 'invalid'}
                onClick={handleSaveUsernameAndContinue}
                rightIcon={<ChevronRight size={16} />}
              >
                {handleInput.trim() && !hasRealUsername ? 'Claim & Continue' : 'Continue'}
              </Button>
            </div>
          </div>
        )}

        {/* STEP 2: Pick Interests */}
        {step === 1 && (
          <div className="space-y-4 wl-item-enter">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-purple-500/15 text-purple-600 flex items-center justify-center shrink-0">
                <Sparkles size={20} />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                  Pick a few interests
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  We personalize your Home feed &amp; Explore reels around what you love.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 max-h-56 overflow-y-auto py-1">
              {INTEREST_CATALOG.map((interest) => {
                const isSelected = selectedInterests.includes(interest.id);
                return (
                  <Chip
                    key={interest.id}
                    selected={isSelected}
                    onClick={() => toggleInterest(interest.id)}
                  >
                    <span>{interest.emoji}</span>
                    <span>{interest.labelEn}</span>
                  </Chip>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-2">
              <Button variant="ghost" size="sm" leftIcon={<ChevronLeft size={15} />} onClick={() => setStep(0)}>
                Back
              </Button>
              <Button
                variant="primary"
                onClick={() => setStep(2)}
                rightIcon={<ChevronRight size={16} />}
              >
                Continue {selectedInterests.length > 0 ? `(${selectedInterests.length})` : ''}
              </Button>
            </div>
          </div>
        )}

        {/* STEP 3: Follow Suggested People */}
        {step === 2 && (
          <div className="space-y-4 wl-item-enter">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-teal-500/15 text-[#0D9488] flex items-center justify-center shrink-0">
                <Users size={20} />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                  Follow creators on WaveLink
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Follow a couple of people to make your feed come alive immediately.
                </p>
              </div>
            </div>

            {loadingSuggestions ? (
              <div className="space-y-2.5">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-14 rounded-2xl wl-skeleton" />
                ))}
              </div>
            ) : suggestedPeople.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] text-center py-4">
                You can discover creators anytime from the People directory or Explore.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {suggestedPeople.map((person) => {
                  const isFollowing = followedSet.has(person.id);
                  return (
                    <div
                      key={person.id}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          uid={person.id}
                          src={resolveUserAvatarUrl(person.id, person.photoURL, person as Record<string, any>)}
                          alt={person.displayName || 'Creator'}
                          fallbackName={person.displayName || 'Creator'}
                          size={40}
                          targetProfile={person}
                        />
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] truncate">
                            {person.displayName || 'WaveLink Creator'}
                          </p>
                          <p className="text-[11px] text-[var(--text-secondary)] truncate">
                            {person.username || 'Creator'}
                          </p>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={isFollowing ? 'secondary' : 'primary'}
                        onClick={() => handleToggleFollow(person.id)}
                        leftIcon={isFollowing ? <Check size={14} /> : <UserPlus size={14} />}
                      >
                        {isFollowing ? 'Following' : 'Follow'}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <Button variant="ghost" size="sm" leftIcon={<ChevronLeft size={15} />} onClick={() => setStep(1)}>
                Back
              </Button>
              <Button
                variant="primary"
                onClick={() => setStep(3)}
                rightIcon={<ChevronRight size={16} />}
              >
                Next
              </Button>
            </div>
          </div>
        )}

        {/* STEP 4: Quick Tour of Assistant, Challenges & Create */}
        {step === 3 && (
          <div className="space-y-4 wl-item-enter">
            <div className="space-y-2.5">
              <div className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-500/15 text-[#2563EB] flex items-center justify-center shrink-0">
                  <Bot size={20} />
                </div>
                <div>
                  <p className="text-sm font-extrabold text-[var(--text-primary)]">
                    WELINK Assistant
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    Tap the floating sparkle button anytime for caption ideas, study help, Swahili/English translation, and tips.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 flex items-center justify-center shrink-0">
                  <Trophy size={20} />
                </div>
                <div>
                  <p className="text-sm font-extrabold text-[var(--text-primary)]">
                    Weekly Challenges
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    Join themed community challenges, vote for your favorite entries, and win exclusive profile badges &amp; prizes.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-teal-500/15 text-[#0D9488] flex items-center justify-center shrink-0">
                  <PlusSquare size={20} />
                </div>
                <div>
                  <p className="text-sm font-extrabold text-[var(--text-primary)]">
                    Create &amp; Share (+)
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    Tap the + button in the bottom bar to publish crisp adaptive HD videos, photos, and Sparks in their true aspect ratio.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <Button variant="ghost" size="sm" leftIcon={<ChevronLeft size={15} />} onClick={() => setStep(2)}>
                Back
              </Button>
              <Button
                variant="primary"
                loading={savingFinish}
                onClick={handleFinish}
                leftIcon={<CheckCircle2 size={16} />}
              >
                Start Exploring
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
