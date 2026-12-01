import React from 'react';
import { ShieldCheck, Star, Bot, Trophy } from 'lucide-react';
import { getCachedUserProfile, resolveCanonicalAdminRole } from '../firebase';
import { isSupportBotUser } from '../utils/security';
import { resolveUnifiedBadge } from '../services/challengesService';
import { BadgeIconGlyph } from './BadgeIconGlyph';
import { isUserActiveWeeklyWinner } from './CrystalBadge';
import { openProfileSheet } from '../context/ProfileSheetContext';
import { UserProfile } from '../types';

export interface StyledNameProps {
  userId?: string | null;
  username?: string | null;
  name: string;
  email?: string | null;
  profile?: Partial<UserProfile> | null;
  className?: string;
  nameClassName?: string;
  showAdminTag?: boolean;
  showUsername?: boolean;
  isPro?: boolean;
  hasBlueStar?: boolean;
  isSubAdmin?: boolean;
  isBot?: boolean;
  weeklyWinnerUntil?: string | null;
  isWeeklyWinner?: boolean;
  highlightedBadgeId?: string | null;
  role?: UserProfile['role'];
  proAccentColor?: UserProfile['proAccentColor'];
  size?: 'xs' | 'sm' | 'md' | 'lg';
  clickable?: boolean;
  onClick?: (e: React.MouseEvent) => void;
}

const PRO_ACCENT_TEXT: Record<string, string> = {
  purple: 'text-violet-600 dark:text-violet-300',
  gold: 'text-amber-600 dark:text-amber-300',
  emerald: 'text-emerald-600 dark:text-emerald-300',
  neon: 'text-cyan-600 dark:text-cyan-300',
  crimson: 'text-rose-600 dark:text-rose-300'
};

/**
 * Shared StyledName component used across WaveLink wherever a user's name appears.
 * Displays user name styling, highlighted badge icon, Admin/Pro/Bot/Winner badges,
 * and optionally opens the shared ProfileSheet on click without losing place.
 */
export const StyledName: React.FC<StyledNameProps> = ({
  userId,
  username,
  name,
  email,
  profile,
  className = '',
  nameClassName = '',
  showAdminTag = true,
  showUsername = false,
  isPro,
  hasBlueStar,
  isSubAdmin,
  isBot,
  weeklyWinnerUntil,
  isWeeklyWinner = false,
  highlightedBadgeId,
  role,
  proAccentColor,
  size = 'md',
  clickable = false,
  onClick
}) => {
  const cached = userId ? getCachedUserProfile(userId) : null;
  const merged = profile || cached || undefined;

  const resolvedEmail = email ?? merged?.email;
  const resolvedRole = role ?? merged?.role;
  const resolvedIsSubAdmin = isSubAdmin ?? merged?.isSubAdmin;
  const resolvedIsBot = Boolean(isBot || merged?.isBot || resolvedRole === 'bot' || isSupportBotUser(resolvedEmail));
  const canonicalRole = resolveCanonicalAdminRole(resolvedRole, resolvedIsSubAdmin);
  const isSuperAdmin = !resolvedIsBot && canonicalRole === 'admin';
  const isModerator = !resolvedIsBot && canonicalRole === 'sub_admin';
  const hasPro = !resolvedIsBot && Boolean(isPro ?? merged?.isPro ?? hasBlueStar ?? merged?.hasBlueStar);
  const resolvedWinnerUntil = weeklyWinnerUntil ?? merged?.weeklyWinnerUntil;
  const showWinner =
    !resolvedIsBot &&
    (isWeeklyWinner ||
      isUserActiveWeeklyWinner(userId, resolvedWinnerUntil) ||
      isUserActiveWeeklyWinner(resolvedEmail, resolvedWinnerUntil));

  const effectiveBadgeId = !resolvedIsBot
    ? highlightedBadgeId !== undefined
      ? highlightedBadgeId
      : merged?.highlightedBadgeId || null
    : null;
  const highlightedBadge = effectiveBadgeId ? resolveUnifiedBadge(effectiveBadgeId) : null;

  const accentKey = proAccentColor ?? merged?.proAccentColor;
  const accentClass = hasPro && accentKey && PRO_ACCENT_TEXT[accentKey] ? PRO_ACCENT_TEXT[accentKey] : '';

  const textSize =
    size === 'xs'
      ? 'text-xs'
      : size === 'sm'
      ? 'text-[13px]'
      : size === 'lg'
      ? 'text-lg sm:text-xl'
      : 'text-sm';

  const resolvedHandle = username || merged?.username || '';
  const displayHandle = resolvedHandle
    ? resolvedHandle.startsWith('@')
      ? resolvedHandle
      : `@${resolvedHandle}`
    : '';

  const content = (
    <span className={`inline-flex items-center gap-1.5 flex-wrap min-w-0 ${className}`}>
      <span
        className={`font-extrabold leading-tight truncate ${textSize} ${
          accentClass || 'text-[var(--text-primary)]'
        } ${nameClassName}`}
      >
        {name}
      </span>

      {highlightedBadge && (
        <BadgeIconGlyph
          badge={highlightedBadge}
          size="xs"
          title={highlightedBadge.name}
        />
      )}

      {resolvedIsBot ? (
        <span
          title="Automated WaveLink Assistant"
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide rounded-full bg-teal-50 text-teal-700 border border-teal-300 shrink-0"
        >
          <Bot size={10} />
          <span>Bot</span>
        </span>
      ) : (isSuperAdmin || isModerator) && showAdminTag ? (
        <span
          title="WaveLink Admin"
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-blue-50 text-blue-700 border border-blue-200 shrink-0"
        >
          <ShieldCheck size={10} />
          <span>Admin</span>
        </span>
      ) : hasPro ? (
        <span
          title="WaveLink Pro"
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-teal-50 text-teal-700 border border-teal-200 shrink-0"
        >
          <Star size={10} className="fill-current" />
          <span>Pro</span>
        </span>
      ) : null}

      {showWinner && (
        <span
          title="Weekly Creator Challenge Winner"
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-300 shrink-0"
        >
          <Trophy size={10} className="text-amber-600 fill-amber-400" />
          <span>Winner</span>
        </span>
      )}

      {showUsername && displayHandle && (
        <span className="text-xs font-medium text-[var(--text-secondary)] truncate">
          {displayHandle}
        </span>
      )}
    </span>
  );

  const canInteract = Boolean(onClick || (clickable && (userId || username)));
  if (!canInteract) {
    return content;
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (onClick) {
          onClick(e);
        } else if (userId || username) {
          openProfileSheet({
            uid: userId || undefined,
            username: username || undefined,
            initialProfile: profile || cached || undefined
          });
        }
      }}
      className="inline-flex items-center text-left min-w-0 max-w-full hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary,#2563EB)] rounded-md cursor-pointer"
    >
      {content}
    </button>
  );
};
