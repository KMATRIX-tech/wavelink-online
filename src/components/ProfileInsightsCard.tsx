import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Eye, Film, Lock, TrendingUp, Users } from 'lucide-react';
import { Post } from '../types';
import {
  fetchOwnerInsightsAndPrune,
  formatViewCount,
  getPostViewCount,
  OwnerInsightsSummary
} from '../services/viewCountService';
import { isFirestoreQuotaError, notifyQuotaExceeded } from '../firebase';
import { EmptyState, ErrorState, Skeleton } from './ui/FeedbackStates';
import { deriveVideoPosterUrl, resolveMediaUrl } from '../utils/mediaUrl';

interface ProfileInsightsCardProps {
  ownerUid: string;
  ownerPosts: Post[];
  language?: 'en' | 'sw';
  onSelectPost?: (postId: string) => void;
}

export const ProfileInsightsCard: React.FC<ProfileInsightsCardProps> = ({
  ownerUid,
  ownerPosts,
  language = 'en',
  onSelectPost
}) => {
  const [summary, setSummary] = useState<OwnerInsightsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; isQuota: boolean } | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (!ownerUid) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetchOwnerInsightsAndPrune(ownerUid)
      .then((res) => {
        if (!cancelled) {
          setSummary(res);
        }
      })
      .catch((err) => {
        const isQuota = isFirestoreQuotaError(err);
        if (isQuota) notifyQuotaExceeded(err);
        if (!cancelled) {
          setError({
            isQuota,
            message: isQuota
              ? 'Firestore quota limit reached while loading your insights.'
              : 'Could not load your insights right now.'
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ownerUid, retryNonce]);

  const totalPostViews = useMemo(
    () => ownerPosts.reduce((sum, p) => sum + getPostViewCount(p), 0),
    [ownerPosts]
  );

  const top3Posts = useMemo(() => {
    return [...ownerPosts]
      .sort((a, b) => getPostViewCount(b) - getPostViewCount(a))
      .filter((p) => getPostViewCount(p) > 0)
      .slice(0, 3);
  }, [ownerPosts]);

  const maxChartVal = useMemo(() => {
    if (!summary) return 1;
    const maxVal = Math.max(
      ...summary.last7DaysSeries.map((d) => d.profileViews + d.postViews),
      1
    );
    return maxVal;
  }, [summary]);

  return (
    <section
      aria-label="Profile Insights"
      className="w-full rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 sm:p-5 space-y-4 shadow-2xs overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-blue-500/10 text-[#2563EB] dark:text-sky-400 flex items-center justify-center shrink-0">
            <BarChart3 size={20} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] leading-tight">
              {language === 'sw' ? 'Takwimu Zako (Insights)' : 'Insights'}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1 mt-0.5">
              <Lock size={11} className="shrink-0" />
              <span>
                {language === 'sw'
                  ? 'Wewe pekee unaona idadi hizi — hakuna majina ya watazamaji.'
                  : 'Private to you — counts only, never who viewed.'}
              </span>
            </p>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading insights">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-16 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-28 w-full rounded-2xl" />
        </div>
      ) : error ? (
        <ErrorState
          compact
          isQuotaExceeded={error.isQuota}
          message={error.message}
          onRetry={() => setRetryNonce((n) => n + 1)}
        />
      ) : summary ? (
        <>
          {/* KPI Grid: Profile views (Today, 7d, 30d, All-time) + Total post views */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <StatTile
              label={language === 'sw' ? 'Leo (Wasifu)' : 'Profile · Today'}
              value={formatViewCount(summary.todayProfileViews)}
              icon={<Users size={13} className="text-[#2563EB]" />}
            />
            <StatTile
              label={language === 'sw' ? 'Siku 7' : 'Profile · 7d'}
              value={formatViewCount(summary.last7DaysProfileViews)}
              icon={<TrendingUp size={13} className="text-teal-600" />}
            />
            <StatTile
              label={language === 'sw' ? 'Siku 30' : 'Profile · 30d'}
              value={formatViewCount(summary.last30DaysProfileViews)}
              icon={<Users size={13} className="text-indigo-500" />}
            />
            <StatTile
              label={language === 'sw' ? 'Jumla Wasifu' : 'Profile · All-time'}
              value={formatViewCount(summary.allTimeProfileViews)}
              icon={<Eye size={13} className="text-amber-600" />}
            />
            <StatTile
              label={language === 'sw' ? 'Maoni ya Machapisho' : 'Total post views'}
              value={formatViewCount(totalPostViews)}
              icon={<Eye size={13} className="text-emerald-600" />}
              highlight
            />
          </div>

          {/* 7-Day Bar Chart */}
          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-extrabold text-[var(--text-primary)]">
                {language === 'sw' ? 'Mwenendo wa siku 7' : 'Last 7 days'}
              </span>
              <div className="flex items-center gap-3 text-[11px] font-bold text-[var(--text-secondary)]">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#2563EB]" />
                  <span>{language === 'sw' ? 'Wasifu' : 'Profile'}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#0D9488]" />
                  <span>{language === 'sw' ? 'Machapisho' : 'Posts'}</span>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 sm:gap-2 items-end h-28 pt-3">
              {summary.last7DaysSeries.map((day) => {
                const total = day.profileViews + day.postViews;
                const totalPct = total > 0 ? Math.max(10, Math.round((total / maxChartVal) * 100)) : 4;
                const profileShare = total > 0 ? Math.round((day.profileViews / total) * 100) : 0;
                const postShare = total > 0 ? 100 - profileShare : 0;

                return (
                  <div
                    key={day.dateKey}
                    title={`${day.dateKey}: ${day.profileViews} profile views, ${day.postViews} post views`}
                    className="flex flex-col items-center justify-end h-full gap-1 min-w-0"
                  >
                    <span className="text-[10px] font-bold text-[var(--text-secondary)] tabular-nums">
                      {total > 0 ? formatViewCount(total) : ''}
                    </span>
                    <div className="w-full max-w-[32px] flex-1 flex items-end">
                      <div
                        style={{ height: `${totalPct}%` }}
                        className="w-full rounded-t-lg overflow-hidden bg-[var(--border-hairline)] flex flex-col justify-end"
                      >
                        {day.postViews > 0 && (
                          <div
                            style={{ height: `${postShare}%` }}
                            className="w-full bg-[#0D9488] min-h-[3px]"
                          />
                        )}
                        {day.profileViews > 0 && (
                          <div
                            style={{ height: `${profileShare}%` }}
                            className="w-full bg-[#2563EB] min-h-[3px]"
                          />
                        )}
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-[var(--text-secondary)] truncate">
                      {day.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Top 3 Posts by Views */}
          <div className="space-y-2">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
              {language === 'sw' ? 'Machapisho 3 bora kwa kutazamwa' : 'Top 3 posts by views'}
            </h4>

            {top3Posts.length === 0 ? (
              <EmptyState
                compact
                icon={<Eye size={18} />}
                title={language === 'sw' ? 'Bado hakuna mitazamo' : 'No post views yet'}
                message={
                  language === 'sw'
                    ? 'Watu wakitazama machapisho yako, machapisho 3 bora yataonekana hapa.'
                    : 'Once others view your posts, your top 3 posts will appear here.'
                }
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {top3Posts.map((post, idx) => {
                  const isVideo = Boolean(
                    post.videoUrl || post.hasVideoChunks || post.mediaType === 'video'
                  );
                  const thumb = isVideo
                    ? deriveVideoPosterUrl(post)
                    : resolveMediaUrl(post.imageUrls?.[0] || post.imageUrl || post.mediaUrl);
                  const excerpt = (post.text || post.content || post.caption || '').trim();
                  const views = getPostViewCount(post);

                  return (
                    <button
                      key={post.id}
                      type="button"
                      onClick={() => onSelectPost?.(post.id)}
                      className="min-h-[64px] p-2.5 rounded-2xl bg-[var(--bg-subtle)] hover:opacity-95 border border-[var(--border-hairline)] flex items-center gap-3 text-left transition cursor-pointer"
                    >
                      <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-hairline)] shrink-0 flex items-center justify-center">
                        {thumb ? (
                          <img
                            src={thumb}
                            alt=""
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-xs font-extrabold text-[var(--accent-primary,#2563EB)]">
                            #{idx + 1}
                          </span>
                        )}
                        {isVideo && (
                          <span className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded-full bg-black/70 text-white flex items-center justify-center">
                            <Film size={9} />
                          </span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-[var(--text-primary)] line-clamp-2 leading-snug">
                          {excerpt || (isVideo ? 'Video post' : 'Photo post')}
                        </p>
                        <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-extrabold text-[var(--accent-primary,#2563EB)] tabular-nums">
                          <Eye size={12} />
                          <span>
                            {formatViewCount(views)} {views === 1 ? 'view' : 'views'}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
};

const StatTile: React.FC<{
  label: string;
  value: string;
  icon: React.ReactNode;
  highlight?: boolean;
}> = ({ label, value, icon, highlight = false }) => (
  <div
    className={`rounded-2xl p-3 border flex flex-col justify-between gap-1 min-w-0 ${
      highlight
        ? 'bg-emerald-500/8 border-emerald-500/25'
        : 'bg-[var(--bg-subtle)] border-[var(--border-hairline)]'
    }`}
  >
    <div className="flex items-center gap-1 text-[11px] font-bold text-[var(--text-secondary)] truncate">
      {icon}
      <span className="truncate">{label}</span>
    </div>
    <div className="text-lg sm:text-xl font-black text-[var(--text-primary)] tabular-nums leading-none">
      {value}
    </div>
  </div>
);
