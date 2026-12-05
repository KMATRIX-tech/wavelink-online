import React, { useState } from 'react';
import { Award, Check, Crown, Palette, Sparkles } from 'lucide-react';
import { ProAccentColor, ProBorderEffect, UserProfile } from '../types';
import { StyledName } from './StyledName';
import { Avatar } from './Avatar';
import { ProfileBadgesRow as EarnedBadgesRow } from './ProfileBadgesRow';
import { emitAppToast } from './ui';

interface ProfileNameStylePanelProps {
  profile: UserProfile | null;
  currentUid?: string;
  isProUser: boolean;
  language: 'en' | 'sw';
  onUpdateProfile: (updates: Record<string, any>) => Promise<void>;
  onOpenPro: () => void;
}

const ACCENT_CHOICES: Array<{
  id: ProAccentColor;
  label: string;
  labelSw: string;
  swatchClass: string;
}> = [
  { id: 'purple', label: 'Royal Violet', labelSw: 'Zambarau', swatchClass: 'bg-violet-500' },
  { id: 'gold', label: 'Savanna Gold', labelSw: 'Dhahabu', swatchClass: 'bg-amber-500' },
  { id: 'emerald', label: 'Zanzibar Emerald', labelSw: 'Zumaridi', swatchClass: 'bg-emerald-500' },
  { id: 'neon', label: 'Ocean Neon', labelSw: 'Samawati', swatchClass: 'bg-cyan-500' },
  { id: 'crimson', label: 'Sunset Crimson', labelSw: 'Nyekundu', swatchClass: 'bg-rose-500' }
];

const BORDER_CHOICES: Array<{
  id: ProBorderEffect;
  label: string;
  labelSw: string;
  ringClass: string;
}> = [
  { id: 'aura-gold', label: 'Golden Aura', labelSw: 'Mwangaza wa Dhahabu', ringClass: 'ring-2 ring-amber-400' },
  { id: 'neon-pulse', label: 'Teal Breeze', labelSw: 'Upepo wa Bahari', ringClass: 'ring-2 ring-teal-400' },
  { id: 'emerald-ring', label: 'Emerald Wave', labelSw: 'Wimbi la Kijani', ringClass: 'ring-2 ring-emerald-400' },
  { id: 'cosmic-glow', label: 'Sky Glow', labelSw: 'Mwanga wa Anga', ringClass: 'ring-2 ring-[#2563EB]' },
  { id: 'none', label: 'Classic Clean', labelSw: 'Kawaida', ringClass: 'ring-1 ring-[var(--border-hairline)]' }
];

export const ProfileNameStylePanel: React.FC<ProfileNameStylePanelProps> = ({
  profile,
  currentUid,
  isProUser,
  language,
  onUpdateProfile,
  onOpenPro
}) => {
  const isSw = language === 'sw';
  const [saving, setSaving] = useState(false);

  const selectedAccent: ProAccentColor = profile?.proAccentColor || 'purple';
  const selectedBorder: ProBorderEffect = profile?.proBorderEffect || 'aura-gold';
  const displayedName = profile?.displayName || profile?.username?.replace(/^@/, '') || 'Waver';

  const saveStyle = async (patch: { proAccentColor?: ProAccentColor; proBorderEffect?: ProBorderEffect }) => {
    if (saving) return;
    setSaving(true);
    try {
      await onUpdateProfile(patch);
      emitAppToast(isSw ? 'Mtindo wa jina umehifadhiwa' : 'Name style saved', 'success');
    } catch {
      emitAppToast(isSw ? 'Imeshindwa kuhifadhi mtindo' : 'Could not save style right now.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const borderClass =
    BORDER_CHOICES.find((b) => b.id === selectedBorder)?.ringClass || 'ring-1 ring-[var(--border-hairline)]';

  return (
    <div className="space-y-4">
      {/* Live Preview */}
      <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-4 shadow-2xs">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-300 flex items-center justify-center shrink-0">
              <Sparkles size={18} />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-[var(--text-primary)]">
                {isSw ? 'Muonekano wa Jina Lako' : 'Name Style Preview'}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {isSw
                  ? 'Jinsi jina lako na beji zinavyoonekana kwenye machapisho na maoni'
                  : 'How your name, badge icon, and aura appear across WaveLink'}
              </p>
            </div>
          </div>
          {!isProUser && (
            <button
              type="button"
              onClick={onOpenPro}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Crown size={13} />
              <span>{isSw ? 'Fungua Pro' : 'Unlock Pro Effects'}</span>
            </button>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center gap-3">
          <div className={`rounded-full p-0.5 ${borderClass}`}>
            <Avatar
              uid={currentUid}
              src={profile?.photoURL}
              alt={displayedName}
              fallbackName={displayedName}
              size="lg"
              showStatus={true}
              targetProfile={profile}
            />
          </div>
          <div className="min-w-0">
            <StyledName
              userId={currentUid}
              name={displayedName}
              profile={profile}
              isPro={isProUser}
              proAccentColor={selectedAccent}
              size="lg"
            />
            <p className="text-xs text-[var(--text-secondary)] font-mono mt-0.5 truncate">
              {profile?.username || '@waver'}
            </p>
          </div>
        </div>
      </div>

      {/* Name Accent Colors */}
      <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3 shadow-2xs">
        <div className="flex items-center gap-2">
          <Palette size={16} className="text-[var(--accent-primary)]" />
          <h4 className="text-sm font-extrabold text-[var(--text-primary)]">
            {isSw ? 'Rangi ya Jina (Pro Accent)' : 'Name Accent Color'}
          </h4>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {ACCENT_CHOICES.map((opt) => {
            const active = selectedAccent === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={saving}
                onClick={() => void saveStyle({ proAccentColor: opt.id })}
                className={`min-h-[46px] px-3 py-2 rounded-2xl border flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                  active
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)]/40'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-4 h-4 rounded-full shrink-0 ${opt.swatchClass}`} />
                  <span className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                    {isSw ? opt.labelSw : opt.label}
                  </span>
                </div>
                {active && <Check size={14} className="text-[var(--accent-primary)] shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Avatar Border Effect */}
      <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3 shadow-2xs">
        <div className="flex items-center gap-2">
          <Crown size={16} className="text-amber-500" />
          <h4 className="text-sm font-extrabold text-[var(--text-primary)]">
            {isSw ? 'Mwangaza wa Picha ya Wasifu' : 'Avatar Border Aura'}
          </h4>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {BORDER_CHOICES.map((opt) => {
            const active = selectedBorder === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={saving}
                onClick={() => void saveStyle({ proBorderEffect: opt.id })}
                className={`min-h-[46px] px-3 py-2 rounded-2xl border flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                  active
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)]/40'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-4 h-4 rounded-full bg-[var(--bg-surface)] shrink-0 ${opt.ringClass}`} />
                  <span className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                    {isSw ? opt.labelSw : opt.label}
                  </span>
                </div>
                {active && <Check size={14} className="text-[var(--accent-primary)] shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Highlighted Badge Next to Name */}
      <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award size={16} className="text-[var(--accent-primary)]" />
            <h4 className="text-sm font-extrabold text-[var(--text-primary)]">
              {isSw ? 'Beji Pembeni ya Jina' : 'Badge Next to Your Name'}
            </h4>
          </div>
          {profile?.highlightedBadgeId && (
            <button
              type="button"
              onClick={() => void onUpdateProfile({ highlightedBadgeId: null })}
              className="text-xs font-bold text-[var(--accent-primary)] hover:underline cursor-pointer"
            >
              {isSw ? 'Ondoa' : 'Clear'}
            </button>
          )}
        </div>
        <p className="text-xs text-[var(--text-secondary)]">
          {isSw
            ? 'Gusa beji iliyofunguliwa ili kuionyesha pembeni ya jina lako kwenye machapisho na maoni.'
            : 'Tap any earned badge below to pin its icon next to your name across WaveLink.'}
        </p>
        <EarnedBadgesRow
          profile={profile}
          isOwnProfile={true}
          language={language}
          onSelectHighlightedBadge={async (badgeId) => {
            await onUpdateProfile({ highlightedBadgeId: badgeId });
          }}
        />
      </div>
    </div>
  );
};
