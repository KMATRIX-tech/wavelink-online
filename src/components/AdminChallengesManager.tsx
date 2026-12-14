import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Ban,
  Calendar,
  Camera,
  Check,
  ChevronLeft,
  Clock,
  Crown,
  Dices,
  Edit3,
  Eye,
  FileText,
  Flame,
  Gift,
  History,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  StopCircle,
  ThumbsUp,
  Trash2,
  Trophy,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  ChallengeEligibility,
  ChallengeEntry,
  ChallengeEntryType,
  ChallengeHostLog,
  ChallengeParticipant,
  ChallengeWinnerMode,
  CreatorChallenge,
  CustomBadge,
} from '../types';
import {
  chooseChallengeWinners,
  CURATED_BADGE_COLORS,
  CURATED_BADGE_ICON_KEYS,
  deleteCustomBadge,
  disqualifyChallengeEntryOrParticipant,
  fetchChallengeHostLogs,
  fetchChallengeParticipantsPage,
  fetchChallengesCached,
  fetchCustomBadgesCached,
  fetchParticipantEntries,
  formatCountdownParts,
  getChallengeNormalizedStatus,
  getChallengePrizeDisplay,
  resolveUnifiedBadge,
  saveChallenge,
  saveCustomBadge,
  searchAppUsersForChallengeWinner,
  updateChallengeLifecycle,
} from '../services/challengesService';
import { uploadImageToCloudinary } from '../utils/mediaStorage';
import { BadgeIconGlyph } from './BadgeIconGlyph';
import { WinnersWallView } from './WinnersWallView';

interface AdminChallengesManagerProps {
  isAdmin: boolean;
  onViewProfile?: (userId: string) => void;
  initialChallengeId?: string | null;
  onChallengesUpdated?: () => void;
}

interface SelectedWinnerDraft {
  uid: string;
  displayName: string;
  username?: string;
  photoURL?: string;
  placement: number;
  postId?: string;
  isManualPick?: boolean;
  votesTotal?: number;
}

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const AdminChallengesManager: React.FC<AdminChallengesManagerProps> = ({
  isAdmin,
  onViewProfile,
  initialChallengeId,
  onChallengesUpdated,
}) => {
  const [subTab, setSubTab] = useState<'challenges' | 'badges'>('challenges');
  const [challenges, setChallenges] = useState<CreatorChallenge[]>([]);
  const [badges, setBadges] = useState<CustomBadge[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create / Edit Challenge Form State
  const [showChallengeForm, setShowChallengeForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [hashtag, setHashtag] = useState('');
  const [rules, setRules] = useState('');
  const [entryType, setEntryType] = useState<ChallengeEntryType>('photo');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const [startDate, setStartDate] = useState(() => toDatetimeLocalValue(new Date().toISOString()));
  const [endDate, setEndDate] = useState(() =>
    toDatetimeLocalValue(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString())
  );
  const [whoCanJoin, setWhoCanJoin] = useState<ChallengeEligibility>('everyone');
  const [maxEntriesPerUser, setMaxEntriesPerUser] = useState<string>('1');
  const [winnerSelectionMode, setWinnerSelectionMode] = useState<ChallengeWinnerMode>('most_votes');
  const [prizePoints, setPrizePoints] = useState<string>('500');
  const [selectedBadgeId, setSelectedBadgeId] = useState<string>('weekly_winner');
  const [notifyFollowers, setNotifyFollowers] = useState<boolean>(true);
  const [savingChallenge, setSavingChallenge] = useState(false);

  // Host Control Dashboard for a Selected Challenge
  const [managedChallenge, setManagedChallenge] = useState<CreatorChallenge | null>(null);
  const [participants, setParticipants] = useState<ChallengeParticipant[]>([]);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const [participantsSort, setParticipantsSort] = useState<'votes' | 'newest' | 'name'>('votes');
  const [participantsSearch, setParticipantsSearch] = useState('');
  const [participantsOffset, setParticipantsOffset] = useState(0);
  const [participantsHasMore, setParticipantsHasMore] = useState(false);

  // Host Action Logs
  const [hostLogs, setHostLogs] = useState<ChallengeHostLog[]>([]);
  const [showHostLogs, setShowHostLogs] = useState(false);

  // Selected Winners Draft (1st, 2nd, 3rd place)
  const [selectedWinners, setSelectedWinners] = useState<SelectedWinnerDraft[]>([]);
  const [selectionMethod, setSelectionMethod] = useState<string>('host_pick');
  const [announcementNote, setAnnouncementNote] = useState('');
  const [showConfirmWinnersModal, setShowConfirmWinnersModal] = useState(false);
  const [submittingWinners, setSubmittingWinners] = useState(false);

  // Inspect Participant Entries Modal
  const [inspectParticipant, setInspectParticipant] = useState<ChallengeParticipant | null>(null);
  const [inspectedEntries, setInspectedEntries] = useState<ChallengeEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(false);

  // Disqualify Modal (requires a reason)
  const [disqualifyTarget, setDisqualifyTarget] = useState<ChallengeParticipant | null>(null);
  const [disqualifyReason, setDisqualifyReason] = useState('');
  const [submittingDisqualify, setSubmittingDisqualify] = useState(false);

  // Cancel Challenge Confirmation Modal
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);

  // Random Draw Spinning Wheel / Slot Modal
  const [showRandomDrawModal, setShowRandomDrawModal] = useState(false);
  const [isSpinningDraw, setIsSpinningDraw] = useState(false);
  const [spinCandidate, setSpinCandidate] = useState<ChallengeParticipant | null>(null);
  const [drawnWinner, setDrawnWinner] = useState<ChallengeParticipant | null>(null);
  const [localRedrawUsed, setLocalRedrawUsed] = useState(false);
  const spinTimerRef = useRef<number | null>(null);

  // "Pick from people in the app" Manual Search
  const [showAppUserSearch, setShowAppUserSearch] = useState(false);
  const [appUserQuery, setAppUserQuery] = useState('');
  const [appUserResults, setAppUserResults] = useState<
    Array<{ uid: string; displayName: string; username: string; photoURL: string }>
  >([]);
  const [searchingAppUsers, setSearchingAppUsers] = useState(false);

  // Winners Wall Preview
  const [winnersWallChallenge, setWinnersWallChallenge] = useState<CreatorChallenge | null>(null);

  // Custom Badge Form
  const [badgeName, setBadgeName] = useState('');
  const [badgeDesc, setBadgeDesc] = useState('');
  const [badgeColor, setBadgeColor] = useState<string>(CURATED_BADGE_COLORS[0]);
  const [badgeIcon, setBadgeIcon] = useState<string>('trophy');
  const [badgeImageUrl, setBadgeImageUrl] = useState('');
  const [uploadingBadgeImg, setUploadingBadgeImg] = useState(false);
  const [savingBadge, setSavingBadge] = useState(false);

  const loadAll = useCallback(
    async (force = false) => {
      setLoading(true);
      try {
        const [chList, bList] = await Promise.all([
          fetchChallengesCached(force),
          fetchCustomBadgesCached(force),
        ]);
        setChallenges(chList);
        setBadges(bList);
        if (initialChallengeId) {
          const matched = chList.find((c) => c.id === initialChallengeId);
          if (matched) {
            setManagedChallenge(matched);
          }
        }
      } finally {
        setLoading(false);
      }
    },
    [initialChallengeId]
  );

  useEffect(() => {
    loadAll(false);
  }, [loadAll]);

  useEffect(() => {
    return () => {
      if (spinTimerRef.current) window.clearInterval(spinTimerRef.current);
    };
  }, []);

  const resetChallengeForm = () => {
    setEditingId(null);
    setTitle('');
    setHashtag('');
    setRules('');
    setEntryType('photo');
    setCoverImageUrl('');
    setStartDate(toDatetimeLocalValue(new Date().toISOString()));
    setEndDate(toDatetimeLocalValue(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()));
    setWhoCanJoin('everyone');
    setMaxEntriesPerUser('1');
    setWinnerSelectionMode('most_votes');
    setPrizePoints('500');
    setSelectedBadgeId('weekly_winner');
    setNotifyFollowers(true);
  };

  const openEditChallenge = (c: CreatorChallenge) => {
    setEditingId(c.id);
    setTitle(c.title || c.theme || '');
    setHashtag(c.hashtag || '');
    setRules(c.rules || c.description || '');
    setEntryType(c.type || 'photo');
    setCoverImageUrl(c.coverImageUrl || '');
    setStartDate(toDatetimeLocalValue(c.startDate || c.createdAt));
    setEndDate(toDatetimeLocalValue(c.endDate || c.deadline));
    setWhoCanJoin(c.whoCanJoin || 'everyone');
    setMaxEntriesPerUser(c.maxEntriesPerUser ? String(c.maxEntriesPerUser) : '1');
    setWinnerSelectionMode(c.winnerSelectionMode || 'most_votes');
    setPrizePoints(typeof c.prizePoints === 'number' ? String(c.prizePoints) : '500');
    setSelectedBadgeId(c.badgeId || 'weekly_winner');
    setNotifyFollowers(c.notifyFollowers !== false);
    setShowChallengeForm(true);
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCover(true);
    setFeedback(null);
    try {
      const uploaded = await uploadImageToCloudinary(file);
      const url = uploaded?.secureUrl || '';
      if (!url || !url.startsWith('http')) {
        throw new Error('Only secure https:// image links can be saved.');
      }
      setCoverImageUrl(url);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Cover image upload failed.' });
    } finally {
      setUploadingCover(false);
      e.target.value = '';
    }
  };

  const handleBadgeImgUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingBadgeImg(true);
    setFeedback(null);
    try {
      const uploaded = await uploadImageToCloudinary(file);
      const url = uploaded?.secureUrl || '';
      if (!url || !url.startsWith('http')) {
        throw new Error('Only secure https:// image links can be saved.');
      }
      setBadgeImageUrl(url);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Badge image upload failed.' });
    } finally {
      setUploadingBadgeImg(false);
      e.target.value = '';
    }
  };

  const handleSubmitChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingChallenge(true);
    setFeedback(null);
    try {
      const pts = Math.max(0, Math.min(100000, Math.floor(Number(prizePoints) || 0)));
      const autoTag =
        hashtag.trim() || `#${title.replace(/[^a-zA-Z0-9]/g, '').slice(0, 22) || 'WaveChallenge'}`;

      const saved = await saveChallenge({
        id: editingId || undefined,
        title: title.trim(),
        hashtag: autoTag,
        description: rules.trim(),
        rules: rules.trim(),
        type: entryType,
        coverImageUrl: coverImageUrl.trim(),
        startDate: startDate ? new Date(startDate).toISOString() : new Date().toISOString(),
        endDate: endDate
          ? new Date(endDate).toISOString()
          : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        whoCanJoin,
        maxEntriesPerUser: Math.max(1, Math.min(20, Number(maxEntriesPerUser) || 1)),
        winnerSelectionMode,
        prizePoints: pts,
        badgeId: selectedBadgeId || null,
        notifyFollowers,
      });
      setFeedback({
        type: 'success',
        text: `${editingId ? 'Updated' : 'Created'} challenge "${saved.title || saved.theme}".`,
      });
      setShowChallengeForm(false);
      resetChallengeForm();
      await loadAll(true);
      if (managedChallenge && managedChallenge.id === saved.id) {
        setManagedChallenge(saved);
      }
      onChallengesUpdated?.();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not save challenge.' });
    } finally {
      setSavingChallenge(false);
    }
  };

  // Load Paginated Participants (20 at a time)
  const loadParticipantsPage = useCallback(
    async (
      challengeId: string,
      sort: 'votes' | 'newest' | 'name',
      offset: number,
      search: string,
      append: boolean
    ) => {
      setParticipantsLoading(true);
      try {
        const res = await fetchChallengeParticipantsPage(challengeId, {
          sortBy: sort,
          offset,
          limit: 20,
          search,
        });
        setParticipants((prev) => (append ? [...prev, ...res.participants] : res.participants));
        setParticipantsHasMore(res.hasMore);
        setParticipantsOffset(res.nextOffset);
      } catch (err: any) {
        setFeedback({ type: 'error', text: err?.message || 'Could not load participants.' });
      } finally {
        setParticipantsLoading(false);
      }
    },
    []
  );

  const loadHostLogsForChallenge = useCallback(async (challengeId: string) => {
    try {
      const logs = await fetchChallengeHostLogs(challengeId);
      setHostLogs(logs);
    } catch {
      // ignore non-fatal
    }
  }, []);

  const openHostDashboard = (challenge: CreatorChallenge) => {
    setManagedChallenge(challenge);
    setParticipants([]);
    setParticipantsSort('votes');
    setParticipantsSearch('');
    setParticipantsOffset(0);
    setAnnouncementNote('');
    setLocalRedrawUsed(Boolean(challenge.redrawUsed));
    const existingWinners: SelectedWinnerDraft[] = Array.isArray(challenge.winners)
      ? challenge.winners.map((w) => ({
          uid: w.uid,
          displayName: w.displayName,
          username: w.username,
          photoURL: w.photoURL,
          placement: w.placement,
          postId: w.postId,
          isManualPick: w.isManualPick,
          votesTotal: w.votesTotal ?? w.likesTotal,
        }))
      : challenge.suggestedWinner
      ? [
          {
            uid: challenge.suggestedWinner.uid,
            displayName: challenge.suggestedWinner.displayName,
            username: challenge.suggestedWinner.username,
            photoURL: challenge.suggestedWinner.photoURL,
            placement: 1,
            postId: challenge.suggestedWinner.postId,
            votesTotal: challenge.suggestedWinner.votesTotal ?? challenge.suggestedWinner.likesTotal,
          },
        ]
      : [];
    setSelectedWinners(existingWinners);
    loadParticipantsPage(challenge.id, 'votes', 0, '', false);
    loadHostLogsForChallenge(challenge.id);
  };

  useEffect(() => {
    if (managedChallenge) {
      loadParticipantsPage(managedChallenge.id, participantsSort, 0, participantsSearch, false);
      loadHostLogsForChallenge(managedChallenge.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managedChallenge?.id]);

  const handleSortChange = (nextSort: 'votes' | 'newest' | 'name') => {
    if (!managedChallenge) return;
    setParticipantsSort(nextSort);
    loadParticipantsPage(managedChallenge.id, nextSort, 0, participantsSearch, false);
  };

  const handleSearchParticipants = (e: React.FormEvent) => {
    e.preventDefault();
    if (!managedChallenge) return;
    loadParticipantsPage(managedChallenge.id, participantsSort, 0, participantsSearch, false);
  };

  const handleInspectEntries = async (p: ChallengeParticipant) => {
    if (!managedChallenge) return;
    setInspectParticipant(p);
    setInspectedEntries([]);
    setLoadingEntries(true);
    try {
      const list = await fetchParticipantEntries(managedChallenge.id, p.uid);
      setInspectedEntries(list);
    } catch {
      setInspectedEntries([]);
    } finally {
      setLoadingEntries(false);
    }
  };

  // Toggle or Set 1st / 2nd / 3rd Winner Placement
  const setWinnerPlacement = (
    person: {
      uid: string;
      displayName: string;
      username?: string;
      photoURL?: string;
      votesTotal?: number;
      latestEntryId?: string;
    },
    placement: 1 | 2 | 3,
    isManualPick = false,
    methodLabel = 'host_pick'
  ) => {
    setSelectionMethod(methodLabel);
    setSelectedWinners((prev) => {
      const existingSamePlace = prev.find((w) => w.uid === person.uid && w.placement === placement);
      if (existingSamePlace) {
        return prev.filter((w) => w.uid !== person.uid);
      }
      // Remove any person currently holding this placement or this uid
      const filtered = prev.filter((w) => w.uid !== person.uid && w.placement !== placement);
      const next = [
        ...filtered,
        {
          uid: person.uid,
          displayName: person.displayName,
          username: person.username,
          photoURL: person.photoURL,
          placement,
          postId: person.latestEntryId,
          isManualPick,
          votesTotal: person.votesTotal,
        },
      ];
      return next.sort((a, b) => a.placement - b.placement);
    });
  };

  // Winner Tool 1: "Pick the most voted"
  const handlePickMostVoted = () => {
    const eligible = participants.filter((p) => !p.disqualified && p.postCount > 0);
    if (eligible.length === 0) {
      const anyEligible = participants.filter((p) => !p.disqualified);
      if (anyEligible.length === 0) {
        setFeedback({ type: 'error', text: 'No eligible participants found yet.' });
        return;
      }
      const sorted = [...anyEligible].sort(
        (a, b) => Number(b.votesTotal ?? b.likesTotal ?? 0) - Number(a.votesTotal ?? a.likesTotal ?? 0)
      );
      const top = sorted[0];
      setWinnerPlacement(top, 1, false, 'most_votes');
      setFeedback({
        type: 'success',
        text: `Selected most voted participant: ${top.displayName} (${top.votesTotal ?? top.likesTotal ?? 0} votes). Review and confirm below.`,
      });
      return;
    }
    const sorted = [...eligible].sort(
      (a, b) => Number(b.votesTotal ?? b.likesTotal ?? 0) - Number(a.votesTotal ?? a.likesTotal ?? 0)
    );
    const top = sorted[0];
    setWinnerPlacement(top, 1, false, 'most_votes');
    setFeedback({
      type: 'success',
      text: `Selected most voted entry: ${top.displayName} (${top.votesTotal ?? top.likesTotal ?? 0} votes). Confirm below to announce.`,
    });
  };

  // Winner Tool 2: "Random draw" with spinning animation & one-time re-draw
  const startRandomDrawSpin = async (isRedraw = false) => {
    if (!managedChallenge) return;
    const eligible = participants.filter((p) => !p.disqualified);
    if (eligible.length === 0) {
      setFeedback({ type: 'error', text: 'No eligible participants to draw from yet.' });
      return;
    }
    if (isRedraw && (localRedrawUsed || managedChallenge.redrawUsed)) {
      setFeedback({ type: 'error', text: 'The one-time re-draw has already been used for this challenge.' });
      return;
    }

    setShowRandomDrawModal(true);
    setIsSpinningDraw(true);
    setDrawnWinner(null);

    if (isRedraw) {
      setLocalRedrawUsed(true);
      updateChallengeLifecycle(managedChallenge.id, { action: 'mark_redraw_used' }).catch(() => {});
    }

    let ticks = 0;
    const maxTicks = 18;
    if (spinTimerRef.current) window.clearInterval(spinTimerRef.current);

    spinTimerRef.current = window.setInterval(() => {
      ticks += 1;
      const randomIdx = Math.floor(Math.random() * eligible.length);
      setSpinCandidate(eligible[randomIdx]);
      if (ticks >= maxTicks) {
        if (spinTimerRef.current) window.clearInterval(spinTimerRef.current);
        const winnerIdx = Math.floor(Math.random() * eligible.length);
        const chosen = eligible[winnerIdx];
        setSpinCandidate(chosen);
        setDrawnWinner(chosen);
        setIsSpinningDraw(false);
      }
    }, 110);
  };

  // Winner Tool 3: "Pick from people in the app" search
  useEffect(() => {
    if (!managedChallenge || !showAppUserSearch) return;
    const q = appUserQuery.trim();
    if (q.length < 2) {
      setAppUserResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearchingAppUsers(true);
      try {
        const res = await searchAppUsersForChallengeWinner(managedChallenge.id, q);
        setAppUserResults(res);
      } catch {
        setAppUserResults([]);
      } finally {
        setSearchingAppUsers(false);
      }
    }, 260);
    return () => window.clearTimeout(timer);
  }, [appUserQuery, managedChallenge, showAppUserSearch]);

  // Disqualify or Restore Participant/Entry
  const handleConfirmDisqualify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managedChallenge || !disqualifyTarget) return;
    if (disqualifyReason.trim().length < 3) {
      setFeedback({ type: 'error', text: 'Please enter a short reason for disqualification.' });
      return;
    }
    setSubmittingDisqualify(true);
    try {
      await disqualifyChallengeEntryOrParticipant(managedChallenge.id, {
        targetUid: disqualifyTarget.uid,
        reason: disqualifyReason.trim(),
        restore: false,
      });
      setParticipants((prev) =>
        prev.map((p) =>
          p.uid === disqualifyTarget.uid
            ? { ...p, disqualified: true, disqualifiedReason: disqualifyReason.trim() }
            : p
        )
      );
      setSelectedWinners((prev) => prev.filter((w) => w.uid !== disqualifyTarget.uid));
      setFeedback({
        type: 'success',
        text: `Disqualified ${disqualifyTarget.displayName}. Logged in Host Action Log.`,
      });
      setDisqualifyTarget(null);
      setDisqualifyReason('');
      loadHostLogsForChallenge(managedChallenge.id);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not disqualify entry.' });
    } finally {
      setSubmittingDisqualify(false);
    }
  };

  const handleRestoreDisqualified = async (p: ChallengeParticipant) => {
    if (!managedChallenge) return;
    try {
      await disqualifyChallengeEntryOrParticipant(managedChallenge.id, {
        targetUid: p.uid,
        reason: 'Restored by host',
        restore: true,
      });
      setParticipants((prev) =>
        prev.map((item) =>
          item.uid === p.uid ? { ...item, disqualified: false, disqualifiedReason: '' } : item
        )
      );
      setFeedback({ type: 'success', text: `Restored ${p.displayName}.` });
      loadHostLogsForChallenge(managedChallenge.id);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not restore participant.' });
    }
  };

  // Lifecycle Actions: Extend deadline, End now, Cancel challenge
  const handleLifecycleAction = async (
    action: 'extend' | 'start_voting' | 'end_now' | 'cancel' | 'reopen',
    hours?: number
  ) => {
    if (!managedChallenge) return;
    setLifecycleBusy(true);
    setFeedback(null);
    try {
      const updated = await updateChallengeLifecycle(managedChallenge.id, { action, hours });
      setManagedChallenge(updated);
      setShowCancelConfirm(false);
      await loadAll(true);
      await loadHostLogsForChallenge(managedChallenge.id);
      onChallengesUpdated?.();
      setFeedback({
        type: 'success',
        text:
          action === 'extend'
            ? `Deadline extended by ${hours || 24} hours.`
            : action === 'end_now'
            ? 'Challenge ended. Ready to announce winners!'
            : action === 'cancel'
            ? 'Challenge cancelled.'
            : 'Challenge status updated.',
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not update challenge status.' });
    } finally {
      setLifecycleBusy(false);
    }
  };

  // Final Confirmed Winner Announcement
  const handleConfirmAnnounceWinners = async () => {
    if (!managedChallenge || selectedWinners.length === 0) return;
    setSubmittingWinners(true);
    setFeedback(null);
    try {
      const res = await chooseChallengeWinners(managedChallenge.id, {
        winners: selectedWinners.map((w) => ({
          uid: w.uid,
          placement: w.placement,
          postId: w.postId,
          badgeId: managedChallenge.badgeId || 'weekly_winner',
          isManualPick: Boolean(w.isManualPick),
          displayName: w.displayName,
          username: w.username,
          photoURL: w.photoURL,
        })),
        badgeId: managedChallenge.badgeId || 'weekly_winner',
        announcementNote: announcementNote.trim(),
        markCompleted: true,
        selectionMethod,
      });
      setShowConfirmWinnersModal(false);
      setManagedChallenge(res.challenge);
      setFeedback({
        type: 'success',
        text: `Announced ${res.winners.length} winner(s)! WavePoints & badges awarded automatically.`,
      });
      await loadAll(true);
      await loadHostLogsForChallenge(managedChallenge.id);
      onChallengesUpdated?.();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not announce winners.' });
    } finally {
      setSubmittingWinners(false);
    }
  };

  const handleSaveCustomBadge = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBadge(true);
    setFeedback(null);
    try {
      const created = await saveCustomBadge({
        name: badgeName.trim(),
        description: badgeDesc.trim(),
        color: badgeColor,
        iconName: badgeIcon,
        imageUrl: badgeImageUrl.trim(),
      });
      setFeedback({ type: 'success', text: `Created badge "${created.name}".` });
      setBadgeName('');
      setBadgeDesc('');
      setBadgeImageUrl('');
      await loadAll(true);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not save badge.' });
    } finally {
      setSavingBadge(false);
    }
  };

  const handleDeleteBadge = async (badgeId: string) => {
    try {
      await deleteCustomBadge(badgeId);
      setFeedback({ type: 'success', text: 'Custom badge deleted.' });
      await loadAll(true);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not delete badge.' });
    }
  };

  // Build simple Joins-Per-Day chart data (last 7 days of the challenge)
  const joinsGraphBars = useMemo(() => {
    if (!managedChallenge) return [];
    const map = managedChallenge.joinsByDay || {};
    const entries = Object.entries(map).sort((a, b) => a[0].localeCompare(b[0]));
    if (entries.length === 0) {
      const today = new Date().toISOString().slice(0, 10);
      return [{ day: today.slice(5), count: Number(managedChallenge.participantsCount || 0) }];
    }
    return entries.slice(-7).map(([dateStr, count]) => ({
      day: dateStr.slice(5),
      count: Number(count || 0),
    }));
  }, [managedChallenge]);

  const maxJoinBar = useMemo(
    () => Math.max(1, ...joinsGraphBars.map((b) => b.count)),
    [joinsGraphBars]
  );

  if (!isAdmin) {
    return (
      <div className="wl-challenge-card p-6 text-center">
        <p className="text-sm font-semibold">Only the challenge host or an admin can open this panel.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Bar: Host Control Panel Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSubTab('challenges');
              setManagedChallenge(null);
            }}
            className="wl-challenge-tap-btn px-4 py-2.5 text-xs sm:text-sm border"
            style={{
              backgroundColor:
                subTab === 'challenges' ? 'var(--accent-primary, #8b5cf6)' : 'var(--bg-subtle)',
              borderColor:
                subTab === 'challenges' ? 'var(--accent-primary, #8b5cf6)' : 'var(--border-subtle)',
              color: subTab === 'challenges' ? '#ffffff' : 'var(--text-primary)',
            }}
          >
            <Trophy className="w-4 h-4" />
            <span>Host Challenges ({challenges.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSubTab('badges');
              setManagedChallenge(null);
            }}
            className="wl-challenge-tap-btn px-4 py-2.5 text-xs sm:text-sm border"
            style={{
              backgroundColor:
                subTab === 'badges' ? 'var(--accent-primary, #8b5cf6)' : 'var(--bg-subtle)',
              borderColor:
                subTab === 'badges' ? 'var(--accent-primary, #8b5cf6)' : 'var(--border-subtle)',
              color: subTab === 'badges' ? '#ffffff' : 'var(--text-primary)',
            }}
          >
            <Award className="w-4 h-4" />
            <span>Prize Badges ({badges.length})</span>
          </button>
        </div>

        {subTab === 'challenges' && !managedChallenge ? (
          <button
            type="button"
            onClick={() => {
              if (showChallengeForm) {
                setShowChallengeForm(false);
                resetChallengeForm();
              } else {
                resetChallengeForm();
                setShowChallengeForm(true);
              }
            }}
            className="wl-challenge-tap-btn px-4 py-2.5 text-xs sm:text-sm text-white shadow-md"
            style={{
              background:
                'linear-gradient(135deg, var(--accent-primary, #8b5cf6), var(--accent-secondary, #ec4899))',
            }}
          >
            <Plus className="w-4 h-4" />
            <span>{showChallengeForm ? 'Close Form' : 'Create challenge'}</span>
          </button>
        ) : null}
      </div>

      {/* Feedback Banner */}
      {feedback ? (
        <div
          className="rounded-2xl border px-4 py-3 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3"
          style={{
            backgroundColor:
              feedback.type === 'success' ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)',
            borderColor:
              feedback.type === 'success' ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)',
            color: feedback.type === 'success' ? '#6ee7b7' : '#fca5a5',
          }}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {/* =====================================================================
          HOST DASHBOARD FOR A SELECTED CHALLENGE
          ===================================================================== */}
      {subTab === 'challenges' && managedChallenge ? (
        <div className="wl-challenge-card p-4 sm:p-6 space-y-5">
          {/* Header & Quick Lifecycle Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setManagedChallenge(null)}
                className="wl-challenge-tap-btn px-3 border shrink-0"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <ChevronLeft className="w-4 h-4" />
                <span className="text-xs">All</span>
              </button>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold uppercase"
                    style={{
                      backgroundColor: 'var(--accent-primary)',
                      color: '#ffffff',
                    }}
                  >
                    {getChallengeNormalizedStatus(managedChallenge).toUpperCase()}
                  </span>
                  <span className="text-xs font-bold opacity-75">{managedChallenge.hashtag}</span>
                </div>
                <h3 className="text-base sm:text-xl font-extrabold truncate mt-0.5">
                  {managedChallenge.title || managedChallenge.theme}
                </h3>
              </div>
            </div>

            {/* Host Quick Lifecycle Buttons: Extend deadline, End now, Cancel challenge */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={lifecycleBusy}
                onClick={() => handleLifecycleAction('extend', 24)}
                className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <Clock className="w-3.5 h-3.5 text-sky-400" />
                <span>Extend +24h</span>
              </button>

              <button
                type="button"
                disabled={lifecycleBusy}
                onClick={() => handleLifecycleAction('end_now')}
                className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                style={{
                  backgroundColor: 'rgba(245,158,11,0.14)',
                  borderColor: 'rgba(245,158,11,0.35)',
                  color: '#fcd34d',
                }}
              >
                <StopCircle className="w-3.5 h-3.5" />
                <span>End now</span>
              </button>

              <button
                type="button"
                disabled={lifecycleBusy}
                onClick={() => setShowCancelConfirm(true)}
                className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                style={{
                  backgroundColor: 'rgba(239,68,68,0.12)',
                  borderColor: 'rgba(239,68,68,0.35)',
                  color: '#fca5a5',
                }}
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Cancel challenge</span>
              </button>

              <button
                type="button"
                onClick={() => openEditChallenge(managedChallenge)}
                className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
            </div>
          </div>

          {/* Cancel Confirmation Box */}
          {showCancelConfirm ? (
            <div
              className="rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3"
              style={{
                backgroundColor: 'rgba(239,68,68,0.12)',
                borderColor: 'rgba(239,68,68,0.4)',
              }}
            >
              <div className="space-y-0.5">
                <p className="text-sm font-extrabold text-rose-300">Cancel this challenge?</p>
                <p className="text-xs opacity-80">
                  New joins and votes will stop immediately. You can still view entries.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCancelConfirm(false)}
                  className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Keep Open
                </button>
                <button
                  type="button"
                  disabled={lifecycleBusy}
                  onClick={() => handleLifecycleAction('cancel')}
                  className="wl-challenge-tap-btn px-4 py-2 text-xs bg-rose-600 text-white"
                >
                  Yes, Cancel Challenge
                </button>
              </div>
            </div>
          ) : null}

          {/* Host Stats Row + Simple Joins Per Day Graph */}
          <div className="wl-challenge-host-stats-grid">
            <div className="wl-challenge-subtle-box p-3.5">
              <p className="text-[11px] font-bold uppercase opacity-70 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                Time Left
              </p>
              <p className="text-base sm:text-lg font-extrabold mt-1">
                {formatCountdownParts(managedChallenge.endDate || managedChallenge.deadline).compact}
              </p>
              <p className="text-[11px] opacity-70 mt-0.5">
                Prize: {getChallengePrizeDisplay(managedChallenge, badges)}
              </p>
            </div>

            <div className="wl-challenge-subtle-box p-3.5">
              <p className="text-[11px] font-bold uppercase opacity-70 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-sky-400" />
                Participants
              </p>
              <p className="text-base sm:text-lg font-extrabold mt-1 tabular-nums">
                {managedChallenge.participantsCount || participants.length || 0}
              </p>
              <p className="text-[11px] opacity-70 mt-0.5">
                Who can join: {(managedChallenge.whoCanJoin || 'everyone').toUpperCase()}
              </p>
            </div>

            <div className="wl-challenge-subtle-box p-3.5">
              <p className="text-[11px] font-bold uppercase opacity-70 flex items-center gap-1.5">
                <ThumbsUp className="w-3.5 h-3.5 text-emerald-400" />
                Entries & Votes
              </p>
              <p className="text-base sm:text-lg font-extrabold mt-1 tabular-nums">
                {managedChallenge.entriesCount || 0} entries · {managedChallenge.votesCount || 0} votes
              </p>
              <p className="text-[11px] opacity-70 mt-0.5">
                Winner mode:{' '}
                {managedChallenge.winnerSelectionMode === 'random_draw'
                  ? 'Random draw'
                  : managedChallenge.winnerSelectionMode === 'host_pick'
                  ? 'I pick'
                  : 'Most votes'}
              </p>
            </div>

            {/* Simple Joins-Per-Day Bar Graph */}
            <div className="wl-challenge-subtle-box p-3.5">
              <p className="text-[11px] font-bold uppercase opacity-70 flex items-center gap-1.5">
                <BarChart3 className="w-3.5 h-3.5 text-purple-400" />
                Joins per day
              </p>
              <div className="flex items-end gap-1.5 h-12 mt-2 pt-2">
                {joinsGraphBars.map((bar) => {
                  const pct = Math.max(16, Math.round((bar.count / maxJoinBar) * 100));
                  return (
                    <div
                      key={bar.day}
                      className="flex-1 flex flex-col items-center gap-1 min-w-0"
                      title={`${bar.day}: ${bar.count} joins`}
                    >
                      <div className="w-full h-7 flex items-end justify-center">
                        <div
                          className="w-full max-w-[18px] rounded-t-md"
                          style={{
                            height: `${pct}%`,
                            background:
                              'linear-gradient(180deg, var(--accent-primary, #8b5cf6), var(--accent-secondary, #ec4899))',
                          }}
                        />
                      </div>
                      <span className="text-[9px] font-bold opacity-70 truncate">{bar.day}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Winner Tools Bar: Pick most voted, Random draw, Pick from people in the app, Host Action Log */}
          <div className="wl-challenge-subtle-box p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold flex items-center gap-1.5">
                  <Crown className="w-4 h-4 text-amber-400" />
                  <span>Winner Tools</span>
                </h4>
                <p className="text-xs opacity-75">
                  Pick 1st, 2nd, or 3rd place below, or use a quick tool. You will always confirm before announcing.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handlePickMostVoted}
                  className="wl-challenge-tap-btn px-3.5 py-2 text-xs border"
                  style={{
                    backgroundColor: 'rgba(16,185,129,0.14)',
                    borderColor: 'rgba(16,185,129,0.4)',
                    color: '#6ee7b7',
                  }}
                >
                  <ThumbsUp className="w-3.5 h-3.5" />
                  <span>Pick the most voted</span>
                </button>

                <button
                  type="button"
                  onClick={() => startRandomDrawSpin(false)}
                  className="wl-challenge-tap-btn px-3.5 py-2 text-xs border"
                  style={{
                    backgroundColor: 'rgba(139,92,246,0.16)',
                    borderColor: 'rgba(139,92,246,0.45)',
                    color: '#c4b5fd',
                  }}
                >
                  <Dices className="w-3.5 h-3.5" />
                  <span>Random draw</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowAppUserSearch((v) => !v)}
                  className="wl-challenge-tap-btn px-3.5 py-2 text-xs border"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <UserPlus className="w-3.5 h-3.5 text-amber-400" />
                  <span>Pick from people in the app</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowHostLogs((v) => !v)}
                  className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Action Log ({hostLogs.length})</span>
                </button>
              </div>
            </div>

            {/* "Pick from people in the app" Search Drawer */}
            {showAppUserSearch ? (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-extrabold flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-amber-400" />
                    <span>Pick anyone in the app (marked as Manual pick)</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowAppUserSearch(false)}
                    className="text-xs opacity-70 hover:opacity-100"
                  >
                    Close
                  </button>
                </div>
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                  <input
                    type="text"
                    value={appUserQuery}
                    onChange={(e) => setAppUserQuery(e.target.value)}
                    placeholder="Type a name or @username..."
                    className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border text-sm bg-transparent"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                </div>
                {searchingAppUsers ? (
                  <p className="text-xs opacity-70 flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Searching people...
                  </p>
                ) : appUserResults.length > 0 ? (
                  <div className="space-y-2">
                    {appUserResults.map((u) => (
                      <div
                        key={u.uid}
                        className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-full overflow-hidden bg-purple-500/20 flex items-center justify-center font-bold text-xs shrink-0">
                            {u.photoURL ? (
                              <img src={u.photoURL} alt={u.displayName} loading="lazy" className="w-full h-full object-cover" />
                            ) : (
                              <span>{(u.displayName || 'U').slice(0, 1).toUpperCase()}</span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold truncate">{u.displayName}</p>
                            {u.username ? (
                              <p className="text-[11px] opacity-70 truncate">@{u.username}</p>
                            ) : null}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {([1, 2, 3] as const).map((place) => (
                            <button
                              key={place}
                              type="button"
                              onClick={() => {
                                setWinnerPlacement(u, place, true, 'manual_app_pick');
                                setShowAppUserSearch(false);
                              }}
                              className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold border"
                              style={{
                                backgroundColor: 'rgba(245,158,11,0.15)',
                                borderColor: 'rgba(245,158,11,0.4)',
                                color: '#fcd34d',
                              }}
                            >
                              +{place === 1 ? '1st' : place === 2 ? '2nd' : '3rd'} (Manual)
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : appUserQuery.trim().length >= 2 ? (
                  <p className="text-xs opacity-70">No matching users found.</p>
                ) : null}
              </div>
            ) : null}

            {/* Selected Winners Staging Bar */}
            {selectedWinners.length > 0 ? (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{
                  backgroundColor: 'rgba(245,158,11,0.1)',
                  borderColor: 'rgba(245,158,11,0.35)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-amber-400">
                      Ready to announce:
                    </span>
                    {selectedWinners.map((w) => (
                      <span
                        key={w.uid}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <Crown className="w-3.5 h-3.5 text-amber-400" />
                        <span>
                          #{w.placement} {w.displayName}
                        </span>
                        {w.isManualPick ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px]">
                            Manual pick
                          </span>
                        ) : null}
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedWinners((prev) => prev.filter((item) => item.uid !== w.uid))
                          }
                          className="opacity-70 hover:opacity-100 ml-1"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowConfirmWinnersModal(true)}
                    className="wl-challenge-tap-btn px-4 py-2 text-xs sm:text-sm text-white shadow-md"
                    style={{
                      background: 'linear-gradient(135deg, #f59e0b, #ec4899)',
                    }}
                  >
                    <Trophy className="w-4 h-4" />
                    <span>Review & Announce Winner(s)</span>
                  </button>
                </div>
              </div>
            ) : null}

            {/* Immutable Host Action Log Drawer */}
            {showHostLogs ? (
              <div
                className="rounded-xl border p-3.5 space-y-2 max-h-60 overflow-y-auto"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <p className="text-xs font-extrabold uppercase tracking-wider opacity-75">
                  Host Action Log (Fairness & Anti-Cheating Audit)
                </p>
                {hostLogs.length === 0 ? (
                  <p className="text-xs opacity-70">No host actions recorded yet.</p>
                ) : (
                  hostLogs.map((log) => (
                    <div
                      key={log.id}
                      className="text-xs py-1.5 border-b last:border-b-0 flex flex-wrap items-center justify-between gap-2"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div>
                        <span className="font-bold">{log.actorName}: </span>
                        <span>{log.details}</span>
                      </div>
                      <span className="text-[11px] opacity-60 tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            ) : null}
          </div>

          {/* Search & Sort Participants (Newest | Most votes | Name) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <form onSubmit={handleSearchParticipants} className="flex items-center gap-2 flex-1">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-60" />
                <input
                  type="text"
                  value={participantsSearch}
                  onChange={(e) => setParticipantsSearch(e.target.value)}
                  placeholder="Search participants by name or @handle..."
                  className="w-full min-h-[44px] pl-10 pr-3 py-2 rounded-xl border text-sm bg-transparent"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>
              <button
                type="submit"
                className="wl-challenge-tap-btn px-4 py-2 text-xs border"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                Search
              </button>
            </form>

            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'votes', label: 'Most votes' },
                  { id: 'newest', label: 'Newest' },
                  { id: 'name', label: 'Name' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSortChange(tab.id)}
                  className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                  style={{
                    backgroundColor:
                      participantsSort === tab.id ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                    borderColor:
                      participantsSort === tab.id ? 'var(--accent-primary)' : 'var(--border-subtle)',
                    color: participantsSort === tab.id ? '#ffffff' : 'var(--text-primary)',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Paginated Participants List */}
          {participantsLoading && participants.length === 0 ? (
            <div className="space-y-2.5 py-4">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-20 rounded-2xl"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                />
              ))}
            </div>
          ) : participants.length === 0 ? (
            <div className="wl-challenge-subtle-box p-8 text-center space-y-2">
              <Users className="w-8 h-8 mx-auto opacity-50" />
              <p className="text-sm font-bold">No one has joined this challenge yet.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {participants.map((p) => {
                const picked = selectedWinners.find((w) => w.uid === p.uid);
                const votes = Number(p.votesTotal ?? p.likesTotal ?? 0);
                return (
                  <div
                    key={p.uid}
                    className="wl-challenge-participant-row rounded-2xl border transition-all"
                    style={{
                      backgroundColor: p.disqualified
                        ? 'rgba(239,68,68,0.08)'
                        : picked
                        ? 'rgba(245,158,11,0.12)'
                        : 'var(--bg-subtle)',
                      borderColor: p.disqualified
                        ? 'rgba(239,68,68,0.35)'
                        : picked
                        ? 'rgba(245,158,11,0.5)'
                        : 'var(--border-subtle)',
                    }}
                  >
                    {/* Creator Picture, Name, @handle, Entry Preview & Server Votes */}
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onViewProfile?.(p.uid)}
                        className="w-11 h-11 rounded-full overflow-hidden border shrink-0 flex items-center justify-center font-bold text-sm"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: 'var(--bg-surface)',
                        }}
                      >
                        {p.photoURL ? (
                          <img src={p.photoURL} alt={p.displayName} loading="lazy" className="w-full h-full object-cover" />
                        ) : (
                          <span>{(p.displayName || 'C').slice(0, 1).toUpperCase()}</span>
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-sm truncate">{p.displayName}</span>
                          {p.username ? (
                            <span className="text-xs opacity-70 truncate">@{p.username}</span>
                          ) : null}
                          {p.disqualified ? (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-500/20 text-rose-300 border border-rose-500/40">
                              Disqualified: {p.disqualifiedReason || 'Rule violation'}
                            </span>
                          ) : null}
                          {p.suspiciousSpike ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-300">
                              <AlertTriangle className="w-3 h-3" />
                              Vote spike review
                            </span>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-xs opacity-80 mt-1">
                          <span className="font-extrabold text-emerald-400 tabular-nums">
                            {votes} {votes === 1 ? 'vote' : 'votes'}
                          </span>
                          <span className="tabular-nums">
                            {p.postCount} {p.postCount === 1 ? 'entry' : 'entries'}
                          </span>
                          {p.latestEntryExcerpt ? (
                            <span className="truncate max-w-[220px] opacity-75">
                              “{p.latestEntryExcerpt}”
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {p.latestEntryThumb ? (
                        <img
                          src={p.latestEntryThumb}
                          alt="Entry preview"
                          loading="lazy"
                          className="w-12 h-12 rounded-xl object-cover border shrink-0"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        />
                      ) : null}
                    </div>

                    {/* Row Buttons: View, Disqualify, Make winner (1st, 2nd, 3rd) */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleInspectEntries(p)}
                        className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View</span>
                      </button>

                      {p.disqualified ? (
                        <button
                          type="button"
                          onClick={() => handleRestoreDisqualified(p)}
                          className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                          style={{
                            backgroundColor: 'rgba(16,185,129,0.14)',
                            borderColor: 'rgba(16,185,129,0.4)',
                            color: '#6ee7b7',
                          }}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setDisqualifyTarget(p);
                            setDisqualifyReason('');
                          }}
                          className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                          style={{
                            backgroundColor: 'rgba(239,68,68,0.12)',
                            borderColor: 'rgba(239,68,68,0.35)',
                            color: '#fca5a5',
                          }}
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>Disqualify</span>
                        </button>
                      )}

                      {!p.disqualified ? (
                        <div className="inline-flex items-center gap-1">
                          {([1, 2, 3] as const).map((place) => {
                            const isThisPlace = picked?.placement === place;
                            return (
                              <button
                                key={place}
                                type="button"
                                onClick={() => setWinnerPlacement(p, place, false, 'host_pick')}
                                className="min-h-[44px] px-2.5 py-2 rounded-xl text-xs font-extrabold border transition-all"
                                style={{
                                  backgroundColor: isThisPlace
                                    ? '#f59e0b'
                                    : 'var(--bg-surface)',
                                  borderColor: isThisPlace ? '#f59e0b' : 'var(--border-subtle)',
                                  color: isThisPlace ? '#0f172a' : 'var(--text-primary)',
                                }}
                                title={`Make ${place === 1 ? '1st' : place === 2 ? '2nd' : '3rd'} place winner`}
                              >
                                {place === 1 ? '🥇 1st' : place === 2 ? '🥈 2nd' : '🥉 3rd'}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {participantsHasMore ? (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    disabled={participantsLoading}
                    onClick={() =>
                      loadParticipantsPage(
                        managedChallenge.id,
                        participantsSort,
                        participantsOffset,
                        participantsSearch,
                        true
                      )
                    }
                    className="wl-challenge-tap-btn px-5 py-2.5 text-xs border"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {participantsLoading ? 'Loading...' : 'Load 20 More Participants'}
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {/* =====================================================================
          CREATE / EDIT CHALLENGE FORM
          ===================================================================== */}
      {subTab === 'challenges' && showChallengeForm && !managedChallenge ? (
        <form
          onSubmit={handleSubmitChallenge}
          className="wl-challenge-card p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base sm:text-lg font-extrabold flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-400" />
              <span>{editingId ? 'Edit Challenge' : 'Create Challenge'}</span>
            </h3>
            <button
              type="button"
              onClick={() => {
                setShowChallengeForm(false);
                resetChallengeForm();
              }}
              className="wl-challenge-tap-btn px-3 text-xs opacity-75"
            >
              Cancel
            </button>
          </div>

          <div className="wl-challenge-host-form-grid">
            <div>
              <label className="block text-xs font-bold mb-1.5">Challenge Title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Golden Hour Photography"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div>
              <label className="block text-xs font-bold mb-1.5">Hashtag</label>
              <input
                type="text"
                value={hashtag}
                onChange={(e) => setHashtag(e.target.value)}
                placeholder="#GoldenHourWave (auto-filled if blank)"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div>
              <label className="block text-xs font-bold mb-1.5">Entry Type</label>
              <select
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as ChallengeEntryType)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="photo">Photo</option>
                <option value="video">Video</option>
                <option value="text">Text</option>
                <option value="any">Any (Photo, Video, or Text)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold mb-1.5">Who can join</label>
              <select
                value={whoCanJoin}
                onChange={(e) => setWhoCanJoin(e.target.value as ChallengeEligibility)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="everyone">Everyone</option>
                <option value="followers">Followers</option>
                <option value="pro">Pro members only</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold mb-1.5">Prize: WavePoints Amount</label>
              <input
                type="number"
                min={0}
                max={100000}
                step={50}
                value={prizePoints}
                onChange={(e) => setPrizePoints(e.target.value)}
                placeholder="e.g. 500"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div>
              <label className="block text-xs font-bold mb-1.5">Prize: Winner Badge</label>
              <select
                value={selectedBadgeId}
                onChange={(e) => setSelectedBadgeId(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="weekly_winner">Built-in: Challenge Champion</option>
                {badges.map((b) => (
                  <option key={b.id} value={b.id}>
                    Custom: {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold mb-1.5">Start Date</label>
              <input
                type="datetime-local"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div>
              <label className="block text-xs font-bold mb-1.5">End Date</label>
              <input
                type="datetime-local"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div>
              <label className="block text-xs font-bold mb-1.5">Max entries per person</label>
              <input
                type="number"
                min={1}
                max={20}
                value={maxEntriesPerUser}
                onChange={(e) => setMaxEntriesPerUser(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div>
              <label className="block text-xs font-bold mb-1.5">How the winner is chosen</label>
              <select
                value={winnerSelectionMode}
                onChange={(e) => setWinnerSelectionMode(e.target.value as ChallengeWinnerMode)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="most_votes">Most votes (auto-suggests top voted)</option>
                <option value="host_pick">I pick (host chooses manually)</option>
                <option value="random_draw">Random draw (fair lucky spin)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold mb-1.5">Short Rules *</label>
            <textarea
              required
              rows={3}
              value={rules}
              onChange={(e) => setRules(e.target.value)}
              placeholder="Write 2-3 simple rules so anyone can understand how to enter and win..."
              className="w-full p-3.5 rounded-xl border text-sm bg-transparent"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1">
              <input
                type="url"
                value={coverImageUrl}
                onChange={(e) => setCoverImageUrl(e.target.value)}
                placeholder="https:// cover image link (or upload)"
                className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <label
                className="wl-challenge-tap-btn px-4 py-2 text-xs border cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {uploadingCover ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                <span>Upload Cover</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleCoverUpload}
                  className="hidden"
                />
              </label>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={notifyFollowers}
                onChange={(e) => setNotifyFollowers(e.target.checked)}
                className="w-4 h-4 rounded"
              />
              <span>Notify followers when published</span>
            </label>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="submit"
              disabled={savingChallenge}
              className="wl-challenge-tap-btn px-6 py-2.5 text-sm text-white shadow-lg"
              style={{
                background:
                  'linear-gradient(135deg, var(--accent-primary, #8b5cf6), var(--accent-secondary, #ec4899))',
              }}
            >
              {savingChallenge ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              <span>{editingId ? 'Save Changes' : 'Publish Challenge'}</span>
            </button>
          </div>
        </form>
      ) : null}

      {/* =====================================================================
          CHALLENGES LIST FOR HOST
          ===================================================================== */}
      {subTab === 'challenges' && !managedChallenge ? (
        loading ? (
          <div className="space-y-3">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-28 rounded-2xl"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              />
            ))}
          </div>
        ) : challenges.length === 0 ? (
          <div className="wl-challenge-card p-8 text-center space-y-3">
            <Trophy className="w-10 h-10 mx-auto text-amber-400 opacity-80" />
            <p className="text-sm font-bold">No challenges created yet.</p>
            <button
              type="button"
              onClick={() => setShowChallengeForm(true)}
              className="wl-challenge-tap-btn px-5 py-2.5 text-sm text-white"
              style={{
                background:
                  'linear-gradient(135deg, var(--accent-primary, #8b5cf6), var(--accent-secondary, #ec4899))',
              }}
            >
              <Plus className="w-4 h-4" />
              <span>Create First Challenge</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {challenges.map((c) => {
              const st = getChallengeNormalizedStatus(c);
              const cd = formatCountdownParts(c.endDate || c.deadline);
              const prize = getChallengePrizeDisplay(c, badges);
              return (
                <div
                  key={c.id}
                  className="wl-challenge-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold uppercase"
                        style={{
                          backgroundColor:
                            st === 'open'
                              ? 'rgba(16,185,129,0.2)'
                              : st === 'voting'
                              ? 'rgba(245,158,11,0.2)'
                              : st === 'upcoming'
                              ? 'rgba(59,130,246,0.2)'
                              : 'rgba(148,163,184,0.2)',
                          color:
                            st === 'open'
                              ? '#6ee7b7'
                              : st === 'voting'
                              ? '#fcd34d'
                              : st === 'upcoming'
                              ? '#93c5fd'
                              : '#cbd5e1',
                        }}
                      >
                        {st.toUpperCase()}
                      </span>
                      <span className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
                        {c.hashtag}
                      </span>
                      <span className="text-xs opacity-70">{cd.compact}</span>
                    </div>

                    <h4 className="text-base font-extrabold truncate">{c.title || c.theme}</h4>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs opacity-80">
                      <span className="font-bold text-amber-400">Prize: {prize}</span>
                      <span>{c.participantsCount || 0} joined</span>
                      <span>{c.entriesCount || 0} entries</span>
                      <span>{c.votesCount || 0} votes</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openHostDashboard(c)}
                      className="wl-challenge-tap-btn px-4 py-2 text-xs text-white shadow-md"
                      style={{
                        background:
                          'linear-gradient(135deg, var(--accent-primary, #8b5cf6), var(--accent-secondary, #ec4899))',
                      }}
                    >
                      <Crown className="w-3.5 h-3.5" />
                      <span>Host Dashboard & Winners</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditChallenge(c)}
                      className="wl-challenge-tap-btn px-3 py-2 text-xs border"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : null}

      {/* =====================================================================
          CUSTOM PRIZE BADGES STUDIO
          ===================================================================== */}
      {subTab === 'badges' ? (
        <div className="space-y-5">
          <form onSubmit={handleSaveCustomBadge} className="wl-challenge-card p-5 space-y-4">
            <h3 className="text-base font-extrabold flex items-center gap-2">
              <Award className="w-5 h-5 text-amber-400" />
              <span>Create Custom Prize Badge</span>
            </h3>

            <div className="wl-challenge-host-form-grid">
              <div>
                <label className="block text-xs font-bold mb-1">Badge Name *</label>
                <input
                  type="text"
                  required
                  value={badgeName}
                  onChange={(e) => setBadgeName(e.target.value)}
                  placeholder="e.g. Golden Lens Winner"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>

              <div>
                <label className="block text-xs font-bold mb-1">Short Description</label>
                <input
                  type="text"
                  value={badgeDesc}
                  onChange={(e) => setBadgeDesc(e.target.value)}
                  placeholder="Won the weekly challenge"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {CURATED_BADGE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setBadgeColor(c)}
                  className="w-8 h-8 rounded-full border-2 transition-transform"
                  style={{
                    backgroundColor: c,
                    borderColor: badgeColor === c ? '#ffffff' : 'transparent',
                    transform: badgeColor === c ? 'scale(1.12)' : 'scale(1)',
                  }}
                />
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {CURATED_BADGE_ICON_KEYS.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  onClick={() => setBadgeIcon(ic)}
                  className="min-w-[40px] min-h-[40px] rounded-xl border flex items-center justify-center"
                  style={{
                    backgroundColor: badgeIcon === ic ? `${badgeColor}33` : 'var(--bg-subtle)',
                    borderColor: badgeIcon === ic ? badgeColor : 'var(--border-subtle)',
                  }}
                >
                  <BadgeIconGlyph
                    badge={{
                      id: 'preview',
                      name: badgeName || 'Badge',
                      description: '',
                      color: badgeColor,
                      iconName: ic,
                      isCustom: true,
                    }}
                    size="sm"
                  />
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between gap-3">
              <label
                className="wl-challenge-tap-btn px-3.5 py-2 text-xs border cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {uploadingBadgeImg ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ImageIcon className="w-4 h-4" />
                )}
                <span>Upload Badge Icon (optional)</span>
                <input type="file" accept="image/*" onChange={handleBadgeImgUpload} className="hidden" />
              </label>

              <button
                type="submit"
                disabled={savingBadge}
                className="wl-challenge-tap-btn px-5 py-2.5 text-xs sm:text-sm text-white"
                style={{
                  background:
                    'linear-gradient(135deg, var(--accent-primary, #8b5cf6), var(--accent-secondary, #ec4899))',
                }}
              >
                {savingBadge ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                <span>Save Badge</span>
              </button>
            </div>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {badges.map((b) => (
              <div
                key={b.id}
                className="wl-challenge-card p-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <BadgeIconGlyph
                    badge={{
                      id: b.id,
                      name: b.name,
                      description: b.description,
                      color: b.color,
                      iconName: b.iconName || 'trophy',
                      imageUrl: b.imageUrl,
                      isCustom: true,
                    }}
                    size="md"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold truncate">{b.name}</p>
                    <p className="text-xs opacity-70 truncate">{b.description}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteBadge(b.id)}
                  className="wl-challenge-tap-btn px-2.5 text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* =====================================================================
          MODAL 1: ALWAYS ASK HOST TO CONFIRM BEFORE ANNOUNCING WINNERS
          ===================================================================== */}
      {showConfirmWinnersModal && managedChallenge ? (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowConfirmWinnersModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-3xl border p-5 sm:p-6 space-y-4 shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base sm:text-lg font-extrabold flex items-center gap-2">
                <Trophy className="w-5 h-5 text-amber-400" />
                <span>Confirm Challenge Winner(s)</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowConfirmWinnersModal(false)}
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs sm:text-sm opacity-85">
              Please confirm before announcing. Our server will automatically award the{' '}
              <strong>{getChallengePrizeDisplay(managedChallenge, badges)}</strong> to the selected winner(s) and send their "You won!" notification.
            </p>

            <div className="space-y-2">
              {selectedWinners.map((w) => (
                <div
                  key={w.uid}
                  className="p-3 rounded-2xl border flex items-center justify-between gap-3"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-extrabold text-sm text-amber-400">#{w.placement}</span>
                    <span className="font-bold text-sm truncate">{w.displayName}</span>
                    {w.isManualPick ? (
                      <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                        Manual pick
                      </span>
                    ) : null}
                  </div>
                  <span className="text-xs opacity-75">
                    {typeof w.votesTotal === 'number' ? `${w.votesTotal} votes` : ''}
                  </span>
                </div>
              ))}
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">Optional Host Note</label>
              <input
                type="text"
                value={announcementNote}
                onChange={(e) => setAnnouncementNote(e.target.value)}
                placeholder="Congratulations to all participants!"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmWinnersModal(false)}
                className="wl-challenge-tap-btn px-4 py-2.5 text-xs border"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Go Back
              </button>
              <button
                type="button"
                disabled={submittingWinners}
                onClick={handleConfirmAnnounceWinners}
                className="wl-challenge-tap-btn px-5 py-2.5 text-xs sm:text-sm text-white shadow-lg"
                style={{
                  background: 'linear-gradient(135deg, #f59e0b, #ec4899)',
                }}
              >
                {submittingWinners ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>Confirm & Announce Now</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* =====================================================================
          MODAL 2: RANDOM DRAW SPINNING ANIMATION & ONE-TIME RE-DRAW
          ===================================================================== */}
      {showRandomDrawModal && managedChallenge ? (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => !isSpinningDraw && setShowRandomDrawModal(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl border p-6 text-center space-y-5 shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-extrabold bg-purple-500/20 text-purple-300">
              <Dices className="w-4 h-4" />
              <span>Fair Random Draw</span>
            </div>

            <div
              className="p-6 rounded-2xl border flex flex-col items-center justify-center gap-3 min-h-[150px]"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: drawnWinner ? '#f59e0b' : 'var(--border-subtle)',
              }}
            >
              {spinCandidate ? (
                <>
                  <div className="w-16 h-16 rounded-full overflow-hidden border-2 border-amber-400 flex items-center justify-center font-extrabold text-lg">
                    {spinCandidate.photoURL ? (
                      <img
                        src={spinCandidate.photoURL}
                        alt={spinCandidate.displayName}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span>{(spinCandidate.displayName || 'W').slice(0, 1).toUpperCase()}</span>
                    )}
                  </div>
                  <div>
                    <p className="text-lg font-extrabold">{spinCandidate.displayName}</p>
                    {spinCandidate.username ? (
                      <p className="text-xs opacity-70">@{spinCandidate.username}</p>
                    ) : null}
                  </div>
                </>
              ) : (
                <p className="text-sm opacity-75">Drawing from eligible participants...</p>
              )}
            </div>

            {!isSpinningDraw && drawnWinner ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    disabled={localRedrawUsed || Boolean(managedChallenge.redrawUsed)}
                    onClick={() => startRandomDrawSpin(true)}
                    className="wl-challenge-tap-btn px-4 py-2.5 text-xs border disabled:opacity-40"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {localRedrawUsed || managedChallenge.redrawUsed
                        ? 'Re-draw used (1 max)'
                        : 'One-time Re-draw'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setWinnerPlacement(drawnWinner, 1, false, 'random_draw');
                      setShowRandomDrawModal(false);
                      setShowConfirmWinnersModal(true);
                    }}
                    className="wl-challenge-tap-btn px-5 py-2.5 text-xs sm:text-sm text-white shadow-lg"
                    style={{
                      background: 'linear-gradient(135deg, #f59e0b, #ec4899)',
                    }}
                  >
                    <Crown className="w-4 h-4" />
                    <span>Use Winner & Confirm</span>
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs font-bold text-amber-300">
                Spinning across eligible participants...
              </p>
            )}
          </div>
        </div>
      ) : null}

      {/* =====================================================================
          MODAL 3: DISQUALIFY ENTRY / PARTICIPANT WITH REQUIRED REASON
          ===================================================================== */}
      {disqualifyTarget && managedChallenge ? (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setDisqualifyTarget(null)}
        >
          <form
            onSubmit={handleConfirmDisqualify}
            className="w-full max-w-md rounded-3xl border p-5 sm:p-6 space-y-4 shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold flex items-center gap-2 text-rose-400">
                <ShieldAlert className="w-5 h-5" />
                <span>Disqualify {disqualifyTarget.displayName}</span>
              </h3>
              <button
                type="button"
                onClick={() => setDisqualifyTarget(null)}
                className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs opacity-80">
              Enter a short reason. This will hide their entry from voting and record the action in the Host Action Log.
            </p>

            <input
              type="text"
              required
              value={disqualifyReason}
              onChange={(e) => setDisqualifyReason(e.target.value)}
              placeholder="e.g. Off-topic entry or duplicate spam"
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm bg-transparent"
              style={{ borderColor: 'var(--border-subtle)' }}
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDisqualifyTarget(null)}
                className="wl-challenge-tap-btn px-4 py-2 text-xs border"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingDisqualify}
                className="wl-challenge-tap-btn px-4 py-2 text-xs bg-rose-600 text-white"
              >
                {submittingDisqualify ? 'Saving...' : 'Confirm Disqualify'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* =====================================================================
          MODAL 4: INSPECT PARTICIPANT ENTRIES
          ===================================================================== */}
      {inspectParticipant && managedChallenge ? (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setInspectParticipant(null)}
        >
          <div
            className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-3xl border p-5 space-y-4 shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">
                {inspectParticipant.displayName}’s Entries
              </h3>
              <button
                type="button"
                onClick={() => setInspectParticipant(null)}
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {loadingEntries ? (
              <div className="py-8 text-center">
                <Loader2 className="w-6 h-6 animate-spin mx-auto" />
              </div>
            ) : inspectedEntries.length === 0 ? (
              <p className="text-xs opacity-75">
                This participant joined the challenge but has not submitted an entry post yet.
              </p>
            ) : (
              <div className="space-y-3">
                {inspectedEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-3.5 rounded-2xl border space-y-2.5"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {entry.thumbnailUrl || entry.imageUrl ? (
                      <img
                        src={entry.thumbnailUrl || entry.imageUrl}
                        alt="Entry media"
                        loading="lazy"
                        className="w-full max-h-60 object-cover rounded-xl"
                      />
                    ) : null}
                    {entry.excerpt ? <p className="text-xs">{entry.excerpt}</p> : null}
                    <div className="flex items-center justify-between text-xs opacity-80">
                      <span className="font-bold text-emerald-400">
                        {entry.votesCount ?? entry.likesCount ?? 0} server votes
                      </span>
                      <span>{new Date(entry.createdAt).toLocaleString()}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      <WinnersWallView
        challenge={winnersWallChallenge}
        onClose={() => setWinnersWallChallenge(null)}
        onViewProfile={onViewProfile}
      />
    </div>
  );
};
