import React from 'react';
import { ShieldCheck, Bot, Trophy } from 'lucide-react';
import { getCachedUserProfile, resolveCanonicalAdminRole } from '../firebase';
import { isSupportBotUser } from '../utils/security';
import { resolveUnifiedBadge } from '../services/challengesService';
import { BadgeIconGlyph } from './BadgeIconGlyph';

// Lightweight client registry of active Weekly Challenge Winner UIDs/emails synced from challenges/users
const activeWeeklyWinnerSet = new Set<string>();

export function registerActiveWeeklyWinner(uidOrEmail?: string | null, untilIso?: string | null): void {
  if (!uidOrEmail) return;
  if (untilIso) {
    const exp = new Date(untilIso).getTime();
    if (Number.isFinite(exp) && exp > Date.now()) {
      activeWeeklyWinnerSet.add(uidOrEmail.trim().toLowerCase());
    }
  } else {
    activeWeeklyWinnerSet.add(uidOrEmail.trim().toLowerCase());
  }
}

export function isUserActiveWeeklyWinner(uidOrEmail?: string | null, weeklyWinnerUntil?: string | null): boolean {
  if (weeklyWinnerUntil) {
    const exp = new Date(weeklyWinnerUntil).getTime();
    if (Number.isFinite(exp) && exp > Date.now()) return true;
  }
  if (uidOrEmail && activeWeeklyWinnerSet.has(uidOrEmail.trim().toLowerCase())) {
    return true;
  }
  return false;
}

interface CrystalBadgeProps {
  email?: string | null;
  userId?: string | null;
  name: string;
  className?: string;
  showAdminTag?: boolean;
  isPro?: boolean;
  hasBlueStar?: boolean;
  isSubAdmin?: boolean;
  isBot?: boolean;
  weeklyWinnerUntil?: string | null;
  isWeeklyWinner?: boolean;
  highlightedBadgeId?: string | null;
  role?: 'admin' | 'super_admin' | 'sub_admin' | 'moderator' | 'support_helper' | 'user' | 'bot';
  proBadge?: 'verified' | 'vip' | 'creator' | 'founder';
  size?: 'sm' | 'md' | 'lg';
}

export const CrystalBadge: React.FC<CrystalBadgeProps> = ({
  email,
  userId,
  name,
  className = '',
  showAdminTag = true,
  isPro = false,
  hasBlueStar = false,
  isSubAdmin = false,
  isBot = false,
  weeklyWinnerUntil,
  isWeeklyWinner = false,
  highlightedBadgeId,
  role,
  size = 'md'
}) => {
  const isAutomatedBot = Boolean(isBot || role === 'bot' || isSupportBotUser(email));
  const canonicalRole = resolveCanonicalAdminRole(role, isSubAdmin);
  const isSuperAdmin = !isAutomatedBot && canonicalRole === 'admin';
  const isModerator = !isAutomatedBot && canonicalRole === 'sub_admin';
  const showWinnerBadge =
    !isAutomatedBot &&
    (isWeeklyWinner ||
      isUserActiveWeeklyWinner(userId, weeklyWinnerUntil) ||
      isUserActiveWeeklyWinner(email, weeklyWinnerUntil));

  // Resolve the user's single chosen highlighted badge with 0 extra Firestore reads
  const cachedProfile = userId ? getCachedUserProfile(userId) : undefined;
  const effectiveBadgeId = !isAutomatedBot
    ? highlightedBadgeId !== undefined
      ? highlightedBadgeId
      : cachedProfile?.highlightedBadgeId || null
    : null;
  const highlightedBadge = effectiveBadgeId ? resolveUnifiedBadge(effectiveBadgeId) : null;

  const textSize = size === 'sm' ? 'text-xs' : size === 'lg' ? 'text-lg' : 'text-sm sm:text-base';

  if (isAutomatedBot) {
    return (
      <span className={`inline-flex items-center gap-1.5 flex-wrap ${className}`}>
        <span className={`font-bold text-[var(--text-primary)] ${textSize}`}>
          {name}
        </span>
        <span
          title="Automated WaveLink Support Assistant (No Admin Powers)"
          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide rounded-full bg-teal-500/15 text-[#0D9488] dark:text-teal-300 border border-teal-500/30"
        >
          <Bot size={11} className="text-[#0D9488] dark:text-teal-300" />
          <span>Bot</span>
        </span>
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-1.5 flex-wrap ${className}`}>
      <span className={`font-bold text-[var(--text-primary)] ${textSize}`}>
        {name}
      </span>

      {/* Single chosen highlighted badge icon next to author name on posts & comments */}
      {highlightedBadge && (
        <BadgeIconGlyph
          badge={highlightedBadge}
          size="xs"
          title={highlightedBadge.name}
        />
      )}

      {(isSuperAdmin || isModerator) && showAdminTag && (
        <span
          title="WaveLink Admin"
          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded-full bg-blue-500/15 text-[#2563EB] dark:text-blue-300 border border-blue-500/30"
        >
          <ShieldCheck size={11} className="text-[#2563EB] dark:text-blue-300" />
          <span>Admin</span>
        </span>
      )}

      {showWinnerBadge && (
        <span
          title="Weekly Creator Challenge Winner Badge"
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-700 border border-amber-300 shadow-2xs"
        >
          <Trophy size={10} className="text-amber-500 fill-amber-400" />
          <span>Weekly Winner</span>
        </span>
      )}
    </span>
  );
};


