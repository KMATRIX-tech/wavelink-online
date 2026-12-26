import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { collection, query, orderBy, limit, getDocs } from 'firebase/firestore';
import { UserProfile, Post, ActiveTab } from '../types';
import { useAuth } from '../context/AuthContext';
import {
  Search,
  X,
  User,
  Film,
  Hash,
  MessageSquare,
  TrendingUp,
  Eye
} from 'lucide-react';
import { CrystalBadge } from './CrystalBadge';
import { QuickSearchPreviewDrawer, QuickPreviewItem } from './QuickSearchPreviewDrawer';
import { FEED_RESET_EVENT } from '../services/postService';
import { Avatar } from './Avatar';
import { triggerHaptic } from '../utils/haptics';
import { UnifiedPostCard } from './UnifiedPostCard';
import { cleanCaption } from '../utils/cleanCaption';
import { openProfileSheet } from '../context/ProfileSheetContext';
import {
  fetchAllUsersUnfiltered,
  fetchRecentChatPartnerIds,
  getSafeUserDisplayName,
  getSafeUsernameHandle,
  splitAndRankUsersForSearch,
  splitRecentAndSuggestedUsers,
  subscribeToUsers
} from '../utils/userSearch';

interface GlobalSearchBarProps {
  onNavigateTab: (tab: ActiveTab) => void;
  onStartChat?: (userId: string) => void;
  onSelectHashtag?: (hashtag: string) => void;
  className?: string;
}

const DEFAULT_TRENDING_TAGS = [
  '#WaveLinkTZ',
  '#AirtelMoneyTZ',
  '#BongoCreatives',
  '#DarTech2026',
  '#PostBoostTZ',
  '#EastAfricaMusic',
  '#ReelsTZ'
];

export const GlobalSearchBar: React.FC<GlobalSearchBarProps> = ({
  onNavigateTab,
  onStartChat,
  onSelectHashtag,
  className = ''
}) => {
  const { currentUser, userProfile } = useAuth();
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<'all' | 'users' | 'posts' | 'hashtags'>('all');

  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [recentPartnerIds, setRecentPartnerIds] = useState<string[]>([]);
  const [allPosts, setAllPosts] = useState<Post[]>([]);
  const [allHashtags, setAllHashtags] = useState<string[]>(DEFAULT_TRENDING_TAGS);

  // Quick-Search Preview Drawer State
  const [previewItem, setPreviewItem] = useState<QuickPreviewItem | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const hasFetchedSearchData = useRef(false);
  const [isSearchingData, setIsSearchingData] = useState(false);

  // 250ms pause while typing before filtering
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  // Lazy fetch all users (without where/orderBy) + recent chat partners + recent posts
  const fetchSearchIndex = useCallback(async () => {
    if (hasFetchedSearchData.current) return;
    hasFetchedSearchData.current = true;
    setIsSearchingData(true);
    try {
      const postsQ = query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(25));

      const [usersRes, recentRes, postsRes] = await Promise.allSettled([
        fetchAllUsersUnfiltered(false),
        fetchRecentChatPartnerIds(currentUser?.uid),
        getDocs(postsQ)
      ]);

      if (usersRes.status === 'fulfilled') {
        setAllUsers(usersRes.value);
      }

      if (recentRes.status === 'fulfilled') {
        setRecentPartnerIds(recentRes.value);
      }

      if (postsRes.status === 'fulfilled') {
        const list: Post[] = [];
        const tagSet = new Set<string>(DEFAULT_TRENDING_TAGS);
        postsRes.value.forEach((d) => {
          const post = { id: d.id, ...d.data() } as Post;
          if (post.isArchived) return;
          list.push(post);
          const matches = post.content?.match(/#[a-zA-Z0-9_]+/g);
          if (matches) {
            matches.forEach((t) => tagSet.add(t));
          }
        });
        setAllPosts(list);
        setAllHashtags(Array.from(tagSet));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'searchIndex');
    } finally {
      setIsSearchingData(false);
    }
  }, [currentUser?.uid]);

  useEffect(() => {
    const handleFeedReset = () => {
      setAllPosts([]);
      setAllHashtags(DEFAULT_TRENDING_TAGS);
      hasFetchedSearchData.current = false;
    };
    window.addEventListener(FEED_RESET_EVENT, handleFeedReset);
    return () => window.removeEventListener(FEED_RESET_EVENT, handleFeedReset);
  }, []);

  useEffect(() => {
    const unsubUsers = subscribeToUsers((liveUsers) => {
      setAllUsers(liveUsers);
    });
    return () => {
      unsubUsers();
    };
  }, []);

  useEffect(() => {
    if (isOpen || searchTerm.trim().length > 0) {
      fetchSearchIndex();
    }
  }, [isOpen, searchTerm, fetchSearchIndex]);

  // Keyboard shortcut listener (Cmd/Ctrl+K or '/' opens search, 'Escape' closes)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.key === 'k' && (e.metaKey || e.ctrlKey)) ||
        (e.key === '/' &&
          document.activeElement !== inputRef.current &&
          !['INPUT', 'TEXTAREA'].includes((document.activeElement as HTMLElement)?.tagName))
      ) {
        e.preventDefault();
        inputRef.current?.focus();
        setIsOpen(true);
      } else if (e.key === 'Escape') {
        setIsOpen(false);
        inputRef.current?.blur();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Click outside listener
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Filter matching entities (after 250ms debounce)
  const cleanQuery = debouncedSearchTerm.trim().toLowerCase();
  const cleanNoSpaceQuery = cleanQuery.replace(/\s+/g, '');

  const rankedUsers = useMemo(
    () => splitAndRankUsersForSearch(allUsers, debouncedSearchTerm, currentUser?.uid),
    [allUsers, debouncedSearchTerm, currentUser?.uid]
  );

  const emptySections = useMemo(
    () =>
      splitRecentAndSuggestedUsers(
        allUsers,
        currentUser?.uid,
        recentPartnerIds,
        userProfile?.followingIds || []
      ),
    [allUsers, currentUser?.uid, recentPartnerIds, userProfile?.followingIds]
  );

  const matchedPosts = useMemo(() => {
    if (!cleanNoSpaceQuery) return [];
    return allPosts.filter((p) => {
      const cap = cleanCaption(p.content).toLowerCase();
      const cat = (p.category || '').toLowerCase();
      const authorName = (p.authorName || '').toLowerCase();
      const authorUser = (p.authorUsername || '').toLowerCase();
      return (
        cap.includes(cleanQuery) ||
        cap.replace(/\s+/g, '').includes(cleanNoSpaceQuery) ||
        cat.includes(cleanQuery) ||
        (p.keywords || []).some((kw) => kw.toLowerCase().includes(cleanQuery)) ||
        authorName.includes(cleanQuery) ||
        authorName.replace(/\s+/g, '').includes(cleanNoSpaceQuery) ||
        authorUser.includes(cleanQuery)
      );
    });
  }, [allPosts, cleanQuery, cleanNoSpaceQuery]);

  const matchedHashtags = cleanQuery
    ? allHashtags.filter((tag) => tag.toLowerCase().includes(cleanQuery.replace(/^#/, '')))
    : allHashtags.slice(0, 5);

  const totalResults = rankedUsers.matches.length + matchedPosts.length + matchedHashtags.length;

  // Open Quick-Search Preview Drawer
  const handleOpenPreview = (item: QuickPreviewItem) => {
    triggerHaptic('light');
    setPreviewItem(item);
    setIsPreviewOpen(true);
    setIsOpen(false);
  };

  const handleSelectUserDirect = (user: UserProfile) => {
    setIsOpen(false);
    triggerHaptic('tab');
    if (onStartChat) {
      onStartChat(user.id);
    } else {
      onNavigateTab('directory');
    }
  };

  const renderUserRow = (u: UserProfile) => {
    const safeName = getSafeUserDisplayName(u);
    const safeHandle = getSafeUsernameHandle(u);

    return (
      <div
        key={u.id}
        onClick={() => {
          setIsOpen(false);
          openProfileSheet({ uid: u.id, initialProfile: u });
        }}
        className="p-2 rounded-xl hover:bg-slate-50 transition cursor-pointer flex items-center justify-between gap-3 group"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar
            uid={u.id}
            src={u.photoURL}
            alt={safeName}
            fallbackName={safeName}
            size={36}
            showStatus={true}
            targetProfile={u}
            className="ring-1 ring-teal-500/20 rounded-full"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 truncate">
              <CrystalBadge
                email={u.email}
                userId={u.id}
                name={safeName}
                isPro={u.isPro}
                hasBlueStar={u.hasBlueStar || u.isPro}
                isSubAdmin={u.isSubAdmin || u.role === 'sub_admin'}
                size="sm"
              />
            </div>
            <span className="text-[11px] text-[var(--text-secondary)] block truncate font-mono">
              {safeHandle}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSelectUserDirect(u);
            }}
            className="min-h-[34px] px-3 py-1 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
          >
            <MessageSquare size={11} />
            <span>Message</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <div
        ref={containerRef}
        className={`relative w-full max-w-xs sm:max-w-sm md:max-w-md lg:max-w-lg ${className}`}
      >
        {/* Search Input Box */}
        <div className="relative flex items-center">
          <Search
            size={15}
            className="absolute left-3 text-slate-400 pointer-events-none transition-colors"
          />
          <input
            ref={inputRef}
            type="text"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              if (!isOpen) setIsOpen(true);
            }}
            onFocus={() => setIsOpen(true)}
            placeholder="Search people, posts, or #tags..."
            aria-label="Global search for people, posts, or tags"
            className="w-full pl-8.5 pr-14 py-1.5 sm:py-2 rounded-xl bg-slate-50 hover:bg-slate-100/70 focus:bg-white border border-slate-200/90 text-xs sm:text-sm text-[#0F172A] placeholder-slate-400 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/15 transition-all shadow-2xs"
          />

          <div className="absolute right-2 flex items-center gap-1">
            {searchTerm ? (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  inputRef.current?.focus();
                }}
                className="p-1 rounded-md text-slate-400 hover:text-[#0F172A] hover:bg-slate-200/60 transition cursor-pointer"
                title="Clear search"
                aria-label="Clear search input"
              >
                <X size={13} />
              </button>
            ) : (
              <span className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-white rounded border border-slate-200 shadow-2xs select-none">
                <span>/</span>
              </span>
            )}
          </div>
        </div>

        {/* Floating Results Dropdown Popover */}
        {isOpen && (
          <div className="absolute top-full left-0 right-0 mt-2 z-50 rounded-2xl bg-white border border-slate-200 shadow-[0_16px_48px_-12px_rgba(15,23,42,0.18)] overflow-hidden animate-in fade-in">
            {/* Category Filter Tabs */}
            <div className="flex border-b border-slate-100 bg-slate-50/70 px-3 pt-2 gap-1 text-[11px] font-semibold overflow-x-auto scrollbar-none">
              <button
                type="button"
                onClick={() => setActiveCategory('all')}
                className={`px-3 py-1.5 rounded-t-xl transition whitespace-nowrap flex items-center gap-1.5 border-b-2 cursor-pointer ${
                  activeCategory === 'all'
                    ? 'border-[#2563EB] text-[#2563EB] font-bold bg-white'
                    : 'border-transparent text-slate-500 hover:text-[#0F172A]'
                }`}
              >
                <span>All Results</span>
                {cleanQuery && (
                  <span className="text-[10px] opacity-75 font-mono">({totalResults})</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveCategory('users')}
                className={`px-3 py-1.5 rounded-t-xl transition whitespace-nowrap flex items-center gap-1.5 border-b-2 cursor-pointer ${
                  activeCategory === 'users'
                    ? 'border-teal-600 text-teal-700 font-bold bg-white'
                    : 'border-transparent text-slate-500 hover:text-[#0F172A]'
                }`}
              >
                <User size={12} className="text-teal-600" />
                <span>People</span>
                {cleanQuery && (
                  <span className="text-[10px] opacity-75 font-mono">({rankedUsers.matches.length})</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveCategory('posts')}
                className={`px-3 py-1.5 rounded-t-xl transition whitespace-nowrap flex items-center gap-1.5 border-b-2 cursor-pointer ${
                  activeCategory === 'posts'
                    ? 'border-[#2563EB] text-[#2563EB] font-bold bg-white'
                    : 'border-transparent text-slate-500 hover:text-[#0F172A]'
                }`}
              >
                <Film size={12} className="text-[#2563EB]" />
                <span>Posts</span>
                {cleanQuery && (
                  <span className="text-[10px] opacity-75 font-mono">({matchedPosts.length})</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveCategory('hashtags')}
                className={`px-3 py-1.5 rounded-t-xl transition whitespace-nowrap flex items-center gap-1.5 border-b-2 cursor-pointer ${
                  activeCategory === 'hashtags'
                    ? 'border-emerald-600 text-emerald-700 font-bold bg-white'
                    : 'border-transparent text-slate-500 hover:text-[#0F172A]'
                }`}
              >
                <Hash size={12} className="text-emerald-600" />
                <span>Tags</span>
                {cleanQuery && (
                  <span className="text-[10px] opacity-75 font-mono">({matchedHashtags.length})</span>
                )}
              </button>
            </div>

            {/* Results List */}
            <div className="max-h-96 overflow-y-auto p-2 space-y-3">
              {/* If query empty: show Recent Chats + Suggested People + Trending tags so list is never blank */}
              {!rankedUsers.hasQuery && (
                <div className="space-y-3">
                  {isSearchingData && allUsers.length === 0 && (
                    <div className="px-3 py-2 text-xs text-slate-500">Loading people...</div>
                  )}

                  {(activeCategory === 'all' || activeCategory === 'users') && emptySections.recentUsers.length > 0 && (
                    <div className="space-y-1">
                      <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        Recent Chats ({emptySections.recentUsers.length})
                      </div>
                      {emptySections.recentUsers.map(renderUserRow)}
                    </div>
                  )}

                  {(activeCategory === 'all' || activeCategory === 'users') && emptySections.suggestedUsers.length > 0 && (
                    <div className="space-y-1">
                      <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                        <span>Suggested People ({emptySections.suggestedUsers.length})</span>
                        <button
                          type="button"
                          onClick={() => {
                            setIsOpen(false);
                            onNavigateTab('directory');
                          }}
                          className="text-[#2563EB] hover:underline cursor-pointer"
                        >
                          View All
                        </button>
                      </div>
                      {emptySections.suggestedUsers.map(renderUserRow)}
                    </div>
                  )}

                  {(activeCategory === 'all' || activeCategory === 'hashtags') && (
                    <div className="p-2 text-xs border-t border-slate-100">
                      <div className="flex items-center gap-1.5 text-emerald-700 font-bold uppercase tracking-wider text-[10px] mb-2">
                        <TrendingUp size={13} className="text-emerald-600" />
                        <span>Trending on WaveLink</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {DEFAULT_TRENDING_TAGS.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => handleOpenPreview({ type: 'tag', tag })}
                            className="px-2.5 py-1 rounded-xl bg-blue-50/70 hover:bg-blue-100 text-[#2563EB] border border-blue-200/70 text-xs font-semibold flex items-center gap-1 transition active:scale-95 cursor-pointer"
                          >
                            <Hash size={11} className="text-emerald-600" />
                            <span>{tag.replace(/^#/, '')}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 1. People Section when typing: Matching first, then everyone else */}
              {rankedUsers.hasQuery && (activeCategory === 'all' || activeCategory === 'users') && (
                <div className="space-y-1">
                  <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                    <span>Matching People ({rankedUsers.matches.length})</span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        onNavigateTab('directory');
                      }}
                      className="text-[#2563EB] hover:underline cursor-pointer"
                    >
                      View All
                    </button>
                  </div>
                  {rankedUsers.matches.length > 0 ? (
                    rankedUsers.matches.map(renderUserRow)
                  ) : (
                    <div className="px-2 py-2 text-xs text-slate-500">
                      No direct people match for &quot;{debouncedSearchTerm.trim()}&quot; — showing everyone below.
                    </div>
                  )}

                  {rankedUsers.others.length > 0 && (
                    <>
                      <div className="px-2 pt-2 pb-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-t border-slate-100">
                        Everyone Else ({rankedUsers.others.length})
                      </div>
                      {rankedUsers.others.map(renderUserRow)}
                    </>
                  )}
                </div>
              )}

              {/* 2. Posts Section — Unified clean cards */}
              {rankedUsers.hasQuery && (activeCategory === 'all' || activeCategory === 'posts') && matchedPosts.length > 0 && (
                <div className="space-y-2 pt-1.5 border-t border-slate-100">
                  <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                    <span>Waves &amp; Reels ({matchedPosts.length})</span>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('feed')}
                      className="text-[#2563EB] hover:underline cursor-pointer"
                    >
                      Feed
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 px-1">
                    {matchedPosts.slice(0, 4).map((post) => (
                      <UnifiedPostCard
                        key={post.id}
                        post={post}
                        compact={true}
                        aspectOverride="4:5"
                        isLiked={Boolean(post.likes?.includes(currentUser?.uid || ''))}
                        onOpenVideoInReels={(videoPost) => {
                          const videoQueue = matchedPosts.filter((p) =>
                            Boolean(p.videoUrl || p.hasVideoChunks || p.mediaType === 'video')
                          );
                          setIsOpen(false);
                          onNavigateTab('videos');
                          window.setTimeout(() => {
                            window.dispatchEvent(
                              new CustomEvent('wavelink:open-reels-queue', {
                                detail: {
                                  startPost: videoPost,
                                  queue: videoQueue.length > 0 ? videoQueue : [videoPost]
                                }
                              })
                            );
                          }, 40);
                        }}
                        onOpenPostDetail={(target) => handleOpenPreview({ type: 'post', post: target })}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* 3. Hashtags Section */}
              {rankedUsers.hasQuery && (activeCategory === 'all' || activeCategory === 'hashtags') && matchedHashtags.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-slate-100">
                  <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    <span>Tags ({matchedHashtags.length})</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 px-2">
                    {matchedHashtags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => handleOpenPreview({ type: 'tag', tag })}
                        className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#2563EB] border border-blue-200 text-xs font-semibold flex items-center gap-1.5 transition active:scale-95 cursor-pointer group"
                      >
                        <Hash size={12} className="text-emerald-600" />
                        <span>{tag}</span>
                        <Eye size={10} className="text-slate-400 group-hover:text-blue-600 ml-0.5" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Quick Footer with Preview Prompt */}
            <div className="p-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400">
              <span className="flex items-center gap-1">
                <span>Click any result for</span>
                <strong className="text-slate-600">Quick Preview Drawer</strong>
              </span>
              <span>Press <strong>Esc</strong> to close</span>
            </div>
          </div>
        )}
      </div>

      {/* Slide-over Quick Search Preview Drawer */}
      <QuickSearchPreviewDrawer
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
        item={previewItem}
        onNavigateTab={onNavigateTab}
        onStartChat={onStartChat}
        onSelectHashtag={onSelectHashtag}
        onSelectPreviewItem={(item) => setPreviewItem(item)}
      />
    </>
  );
};
