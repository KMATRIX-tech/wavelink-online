export type UserStatus = 'active' | 'warned' | 'banned';
export type AppearanceTheme =
  | 'ocean'
  | 'hearts'
  | 'midnight'
  | 'neon'
  | 'camo'
  | 'sunset'
  | 'flowers'
  | 'racing'
  | 'galaxy'
  | 'classic'
  | 'savanna'
  | 'zanzibar'
  | 'kilimanjaro'
  | 'river'
  | 'sunrise';

export type ChatThemeId =
  | 'default'
  | 'hearts'
  | 'midnight'
  | 'neon'
  | 'camo'
  | 'ocean'
  | 'sunset'
  | 'flowers'
  | 'racing'
  | 'galaxy'
  | 'clouds'
  | 'forest'
  | 'minimal';

export interface ChatThemePreference {
  themeId: ChatThemeId;
  accentColor?: string;
  customBgUrl?: string;
  bgDarkness?: number; // 0 to 85 percentage scrim over custom background photo
  updatedAt?: string;
}

export interface CustomAppBackground {
  url: string; // Desktop 16:9 or primary Cloudinary HTTPS URL (< 500 chars)
  mobileUrl?: string; // Phone 9:16 Cloudinary HTTPS URL (< 500 chars)
  darken: number; // 0 to 70 percentage darkening scrim
  blur: number; // 0 to 12 px blur radius
  textMode: 'light' | 'dark'; // 'light' = dark ink on light backdrop; 'dark' = light text on dark backdrop
  avgLuminance?: number; // 0 to 100 average luminance of cropped photo
  updatedAt?: string;
}

export interface CustomBackgroundHistoryItem {
  id: string;
  url: string;
  mobileUrl?: string;
  darken: number;
  blur: number;
  textMode: 'light' | 'dark';
  avgLuminance?: number;
  createdAt: string;
}

export type ThemeMixCardStyle = 'glass' | 'solid' | 'outline';
export type ThemeMixCornerRoundness = 'sharp' | 'medium' | 'round';
export type ThemeMixFontFamily = 'jakarta' | 'outfit' | 'space' | 'playfair';
export type ThemeMixChatBubbleStyle = 'modern' | 'rounded' | 'minimal' | 'glass';
export type ThemeMixNavBarStyle = 'floating' | 'solid' | 'minimal' | 'bordered';

export interface CustomThemeMix {
  baseTheme: AppearanceTheme;
  accentColor: string; // Hex #RRGGBB
  cardStyle: ThemeMixCardStyle;
  cornerRoundness: ThemeMixCornerRoundness;
  fontFamily: ThemeMixFontFamily;
  chatBubbleStyle: ThemeMixChatBubbleStyle;
  navBarStyle: ThemeMixNavBarStyle;
  name?: string;
  updatedAt?: string;
}

export interface SavedThemeMix extends CustomThemeMix {
  id: string;
  name: string;
  createdAt: string;
}

export interface SharedChatThemeSuggestion {
  themeId: ChatThemeId;
  accentColor?: string;
  customBgUrl?: string;
  bgDarkness?: number;
  suggestedBy: string;
  suggestedByName: string;
  suggestedAt: string;
  acceptedBy?: string[];
  declinedBy?: string[];
}

export type KangaPatternFrame = 'none' | 'kanga-gold' | 'kitenge-teal' | 'savanna-weave';

export type AfricanCountryCode =
  | 'TZ'
  | 'KE'
  | 'UG'
  | 'RW'
  | 'BI'
  | 'ET'
  | 'CD'
  | 'NG'
  | 'GH'
  | 'ZA';

export type EastAfricanCurrency = 'TZS' | 'KES' | 'UGX';

export type PanAfricanLanguageCode = 'en' | 'sw' | 'fr' | 'rw' | 'lg' | 'am';

export type ProBorderEffect = 'aura-gold' | 'neon-pulse' | 'cosmic-glow' | 'emerald-ring' | 'none';
export type ProAccentColor = 'purple' | 'gold' | 'emerald' | 'neon' | 'crimson';

export type ProfileCoverType = 'default' | 'preset' | 'image' | 'animated' | 'video';

export type ProfileCoverPresetId =
  | 'theme-default'
  | 'ocean-waves'
  | 'cosmic-galaxy'
  | 'floral-bloom'
  | 'nitro-racing'
  | 'neon-cyber'
  | 'savanna-sunset'
  | 'aurora-pulse'
  | 'emerald-matrix';

export interface StoryHighlightItem {
  id: string;
  title: string;
  coverUrl: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'text';
  sparkId?: string;
  createdAt: string;
}

export type StaffRole = 'user' | 'support_helper' | 'moderator' | 'sub_admin' | 'admin' | 'super_admin' | 'bot';

export interface ActiveSessionDoc {
  id: string;
  userId?: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  browser: string;
  ipHint?: string;
  createdAt: string;
  lastUsedAt: string;
  isCurrent?: boolean;
}

export interface ContentAppeal {
  id: string;
  userId: string;
  userName: string;
  userEmail?: string;
  appealType?: string;
  targetType: 'account_ban' | 'ban' | 'post' | 'comment' | 'reel' | 'video' | 'spark' | 'chat';
  targetId: string;
  targetSummary?: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  resolutionNote?: string;
  reviewNote?: string;
  reviewNotes?: string;
  reviewedBy?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface SystemStatusBannerConfig {
  id?: string;
  enabled: boolean;
  severity?: 'info' | 'warning' | 'outage';
  level?: 'info' | 'warning' | 'outage';
  messageEn: string;
  messageSw: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface UserPrivacySettings {
  profileVisibility: 'public' | 'followers' | 'private';
  showOnlineStatus: boolean;
  showLastSeen: boolean;
  onlineStatusAudience?: 'everyone' | 'close_friends' | 'nobody';
  allowDirectMessages: 'everyone' | 'followers' | 'none';
  allowCalls: 'everyone' | 'followers' | 'none';
  whoCanFollow?: 'everyone' | 'followers' | 'none';
  sparkVisibility: 'everyone' | 'followers';
  showReadReceipts: boolean;
  showLastSeenAndReadReceipts?: boolean;
  allowSearchByEmail: boolean;
  showAchievementsAndChallenges?: boolean;
  showPublicViewCounts?: boolean;
  isTeenAccount?: boolean;
  dataSharingConsent?: boolean;
  updatedAt?: string;
}

export interface UserStatsDayBucket {
  profile?: number;
  posts?: number;
}

export interface UserStatsDoc {
  profileViews?: number;
  dayCounts?: Record<string, UserStatsDayBucket>;
  lastUpdatedDay?: string;
  updatedAt?: string;
}

export interface UserTermsAgreement {
  accepted: boolean;
  communityCodeAccepted: boolean;
  acceptedVersion: string;
  selectedSection: 'terms' | 'community' | 'creator_monetization' | 'data_protection';
  acceptedAt?: string;
}

export type AppLanguage = 'en' | 'sw';

export interface UserNotificationSettings {
  masterEnabled: boolean;
  messages: boolean;
  calls: boolean;
  followers: boolean;
  likesAndComments?: boolean;
  reactions: boolean;
  replies?: boolean;
  followedPosts?: boolean;
  dailyWave?: boolean;
  challenges?: boolean;
  announcements: boolean;
  payments?: boolean;
  soundAndVibration?: boolean;
  showMessagePreviews: boolean;
  dailyPushCap?: number;
  quietHoursEnabled: boolean;
  quietHoursExplicitlyConfigured?: boolean;
  quietHoursStart: string; // HH:mm in 24h format, e.g. "21:00"
  quietHoursEnd: string;   // HH:mm in 24h format, e.g. "07:00"
  timezoneOffsetMinutes?: number;
  updatedAt?: string;
}

export interface PushSubscriptionEntry {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  deviceId?: string;
  deviceName?: string;
  platform?: string;
  updatedAt?: string;
}

export interface FcmTokenEntry {
  token: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  createdAt: string;
  lastUsedAt: string;
}

export interface FcmDeviceTokenDoc {
  id: string;
  token: string;
  userId: string;
  deviceId?: string;
  deviceName?: string;
  platform: string;
  userAgent: string;
  isIOS?: boolean;
  isStandalone?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserChatNote {
  text: string; // max 60 chars
  createdAt: string;
  expiresAt: string; // 24 hours from createdAt
}

export interface UserProfile {
  id: string; // Auth UID
  email: string;
  emailLower?: string;
  username?: string;
  usernameLower?: string;
  usernameIsPlaceholder?: boolean;
  lastUsernameChangedAt?: string;
  previousPlaceholderUsername?: string;
  usernameRecoveredAt?: string;
  usernameRecoveredBy?: string;
  usernameRecoveredSource?: string;
  displayName: string;
  displayNameLower?: string;
  customPhotoURL?: string;
  photoURL?: string;
  avatar?: string;
  avatarUrl?: string;
  profilePicture?: string;
  picture?: string;
  googlePhotoURL?: string;
  authPhotoURL?: string;
  bio?: string;
  status: UserStatus;
  warningMessage?: string;
  isBanned: boolean;
  savedPostIds?: string[];
  followingIds?: string[];
  contactIds?: string[];
  invitedByUid?: string;
  blockedUserIds?: string[];
  mutedUserIds?: string[];
  closeFriendIds?: string[];
  mutedChannelIds?: string[];
  pinnedChannelIds?: string[];
  archivedChannelIds?: string[];
  chatNote?: UserChatNote | null;
  showChatNotes?: boolean;
  chatUnreadFirst?: boolean;
  /** Sensitive content filter (ON by default; locked ON for under-18 accounts) */
  sensitiveContentFilter?: boolean;
  /** Community Guidelines acceptance timestamp & version recorded at sign-up */
  guidelinesAcceptedAt?: string;
  guidelinesVersion?: string;
  /** 4-step Strikes moderation ladder (Admin / Server writable only) */
  strikesCount?: number;
  strikeLevel?: StrikeLevel;
  mutedUntilMs?: number;
  suspendedUntilMs?: number;
  banReason?: string;
  strikeHistory?: UserStrikeEntry[];
  fcmTokens?: FcmTokenEntry[];
  pushSubscriptions?: PushSubscriptionEntry[];
  appearanceTheme?: AppearanceTheme;
  chatThemes?: Record<string, ChatThemePreference>;
  customBackground?: CustomAppBackground | null;
  customBackgroundHistory?: CustomBackgroundHistoryItem[];
  customThemeMix?: CustomThemeMix | null;
  savedThemeMixes?: SavedThemeMix[];
  privacySettings?: UserPrivacySettings;
  notificationSettings?: UserNotificationSettings;
  termsAgreement?: UserTermsAgreement;
  // Profile Cover & Pinned Post & Story Highlights
  coverImageUrl?: string;
  coverPresetId?: ProfileCoverPresetId;
  coverType?: ProfileCoverType;
  pinnedPostId?: string;
  pinnedPostIds?: string[];
  storyHighlights?: StoryHighlightItem[];
  // Phase 1: Data Saver preference
  dataSaverEnabled?: boolean;
  // Phase 2: Language preference ('en' | 'sw') & Pan-African option
  language?: AppLanguage;
  panAfricanLanguage?: PanAfricanLanguageCode;
  // Country, Region, Currency & Kanga/Kitenge Design Preferences
  countryCode?: AfricanCountryCode;
  regionName?: string;
  preferredCurrency?: EastAfricanCurrency;
  patternFrame?: KangaPatternFrame;
  kangaBackgroundEnabled?: boolean;
  // Phase 3: Selected user interests
  interests?: string[];
  interestsCompleted?: boolean;
  hideAiGenerated?: boolean;
  // Phase 4: Weekly Challenge Winner Badge (valid until ISO timestamp)
  weeklyWinnerUntil?: string;
  weeklyWinnerChallengeTitle?: string;
  weeklyWinnerHashtag?: string;
  // Creator Spotlight of the Week
  isCreatorSpotlight?: boolean;
  spotlightNote?: string;
  // Administrative and Security Roles
  role?: StaffRole;
  isBot?: boolean;
  isSubAdmin?: boolean;
  isModerator?: boolean;
  isSupportHelper?: boolean;
  hasBlueStar?: boolean;
  isVerifiedByAdmin?: boolean;
  isOfficialPartner?: boolean;
  partnerType?: string;
  partnerBadgeTitle?: string;
  isCommunityLeader?: boolean;
  // Security Center Session & Password Reset Fields
  sessionsRevokedAfter?: string;
  forcePasswordReset?: boolean;
  lastPasswordChangedAt?: string;
  // Pro Subscription Fields
  isPro?: boolean;
  proPlan?: 'weekly' | 'monthly' | 'annual';
  proExpiresAt?: string;
  proBadge?: 'verified' | 'vip' | 'creator' | 'founder';
  proBorderEffect?: ProBorderEffect;
  proAccentColor?: ProAccentColor;
  isOnline?: boolean;
  lastSeen?: string;
  lastSeenAt?: string;
  lastSeenUpdateAt?: string;
  // Daily Login Reward & Habitual Engagement System
  points?: number;
  wavePoints?: number;
  loginStreak?: number;
  lastDailyRewardDate?: string; // YYYY-MM-DD local date
  lastDailyRewardAmount?: number;
  totalLoginDays?: number;
  pointTransactions?: PointTransaction[];
  // Gamer Profile Progression, Achievements & Challenge Summary (stored directly on /users/{uid})
  xp?: number;
  level?: number;
  streak?: number;
  longestStreak?: number;
  daysActive?: number;
  totalLikesReceived?: number;
  highlightedBadges?: string[]; // Owner-chosen up to 3 badge IDs (profile header)
  highlightedBadgeId?: string | null; // Single chosen badge icon displayed next to name on posts & comments
  badges?: Array<{ id: string; awardedAt: string }>; // Server/Admin awarded only
  pendingWinnerCelebration?: PendingWinnerCelebration | null; // Cleared to null after user sees confetti celebration
  challengeStats?: {
    joined: number;
    wins: number;
    bestPlace: number | null;
    entries: number;
  };
  recentChallenges?: Array<{
    id: string;
    title: string;
    hashtag?: string;
    date: string;
    placement?: number | null;
    participated?: boolean;
    thumbnailUrl?: string;
    badgeWonId?: string;
    likesCount?: number;
  }>;
  isUnder18?: boolean;
  // Minimal age & parental controls summary (data minimized — raw DOB never exposed publicly)
  birthYear?: number;
  birthMonth?: number;
  turns18At?: string;
  parentalLinkId?: string | null;
  parentalStatus?: ParentalLinkStatus;
  parentEmailMasked?: string | null;
  parentalSettings?: ParentalControlsConfig | null;
  hasLinkedTeens?: boolean; // Set by server on parent's user profile so Parent Dashboard appears with 0 extra reads
  // Duplicate Account Resolution & Data Preservation (30-day retention)
  mergedIntoUid?: string;
  isDuplicateDisabled?: boolean;
  disabledAt?: string;
  disabledReason?: string;
  keptUntil?: string;
  authUid?: string;
  linkedAuthUids?: string[];
  emailVerified?: boolean;
  phoneVerified?: boolean;
  isContactVerified?: boolean;
  verifiedAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export type PointTransactionType = 'earned' | 'spent';

export type PointTransactionCategory =
  | 'daily_reward'
  | 'post_boost'
  | 'tip_received'
  | 'tip_sent'
  | 'profile_perk'
  | 'community_bonus'
  | 'pro_bonus';

export interface PointTransaction {
  id: string;
  userId: string;
  type: PointTransactionType;
  category: PointTransactionCategory;
  title: string;
  description: string;
  amount: number;
  balanceAfter?: number;
  reference?: string;
  createdAt: string;
}

export type ReactionType = 'like' | 'heart' | 'fire';

export interface PostReactions {
  like?: string[];
  heart?: string[];
  fire?: string[];
}

export interface PostReactionCounts {
  like?: number;
  heart?: number;
  fire?: number;
}

export interface Post {
  id: string;
  authorId: string;
  authorEmail: string;
  authorName: string;
  authorUsername?: string;
  authorPhoto?: string;
  authorPhotoURL?: string;
  kind?: 'post' | 'reel' | 'spark';
  type?: 'image' | 'video' | 'text';
  text?: string;
  caption?: string;
  content: string;
  mediaUrl?: string;
  thumbUrl?: string;
  imageUrl?: string;
  imageUrls?: string[];
  aspectRatio?: '1:1' | '4:5' | '9:16';
  videoUrl?: string;
  thumbnailUrl?: string;
  storagePath?: string;
  duration?: number;
  videoDurationSeconds?: number;
  videoWidth?: number;
  videoHeight?: number;
  videoDisplayMode?: 'fit' | 'fill';
  hasVideoChunks?: boolean;
  videoFileName?: string;
  videoTrimStart?: number;
  videoTrimEnd?: number;
  mediaType?: 'image' | 'video' | 'text' | 'none';
  textBgColor?: string;
  songTitle?: string;
  songArtist?: string;
  songAlbumArt?: string;
  songPreviewUrl?: string;
  songAlbumName?: string;
  songStartTime?: number;
  songVolume?: number;
  audience?: 'public' | 'followers' | 'close_friends';
  locationTag?: string;
  countryCode?: AfricanCountryCode;
  commentsOn?: boolean;
  allowComments?: boolean;
  hashtags?: string[];
  mentions?: string[];
  likes: string[]; // user IDs
  likesCount: number;
  reactions?: PostReactions;
  reactionCounts?: PostReactionCounts;
  commentsCount: number;
  sharesCount?: number;
  sharedBy?: string[];
  savesCount?: number;
  viewsCount?: number;
  viewCount?: number;
  pinnedCommentId?: string | null;
  challengeId?: string;
  challengeHashtag?: string;
  authorHighlightedBadgeId?: string | null;
  isEdited?: boolean;
  // Monetization features: Boosting & Tipping
  isBoosted?: boolean;
  boostedUntil?: string;
  boostTier?: string;
  tipsCount?: number;
  tipsTotalTZS?: number;
  // In-Feed Native Ads & Smart Affiliate Tagging
  isSponsored?: boolean;
  sponsorBrand?: string;
  sponsorBadge?: string;
  affiliateProductTitle?: string;
  affiliateProductPrice?: string;
  affiliateProductUrl?: string;
  affiliateButtonText?: string;
  affiliateRating?: number;
  // Safety Automation & 4-Layer Moderation
  isHidden?: boolean;
  isArchived?: boolean;
  archivedAt?: string | null;
  moderationStatus?: 'active' | 'auto_hidden' | 'hidden_by_staff' | 'restored';
  moderationReason?: string;
  moderationChecked?: boolean;
  moderationCheckedAt?: string;
  mediaSafety?: MediaSafetyLevel;
  mediaSafetyReason?: string;
  reportCount?: number;
  reportedBy?: string[];
  // Automatic System AI Tagging (saved once at upload time — zero reads at browse/search time)
  category?:
    | 'Art'
    | 'Fashion'
    | 'Travel'
    | 'Music'
    | 'Sports'
    | 'Food'
    | 'Comedy'
    | 'Tech'
    | 'Gaming'
    | 'Education'
    | 'Lifestyle'
    | 'Other'
    | string;
  keywords?: string[];
  language?: string;
  aiGenerated?: boolean;
  aiConfidence?: number;
  taggedAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface OnlineSong {
  trackId: number | string;
  trackName: string;
  artistName: string;
  artworkUrl100: string;
  previewUrl: string;
  collectionName?: string;
  primaryGenreName?: string;
  startTime?: number;
  volume?: number;
  isCustomUpload?: boolean;
}

export interface SparkViewerEntry {
  userId: string;
  name: string;
  username?: string;
  photoURL?: string;
  viewedAt: string;
}

export interface SparkLikeEntry {
  userId: string;
  name: string;
  username?: string;
  photoURL?: string;
  likedAt: string;
}

export interface Spark {
  id: string;
  authorId: string;
  authorEmail: string;
  authorName: string;
  authorUsername?: string;
  authorPhoto?: string;
  authorPhotoURL?: string;
  kind?: 'spark';
  type?: 'image' | 'video' | 'text';
  text?: string;
  legendaryTag?: string;
  caption?: string;
  mediaUrl: string;
  thumbUrl?: string;
  storagePath?: string;
  thumbnailUrl?: string;
  mediaType: 'image' | 'video' | 'text';
  textBgColor?: string;
  duration?: number;
  audience?: 'public' | 'followers' | 'close_friends';
  commentsOn?: boolean;
  batchId?: string;
  slideIndex?: number;
  totalSlides?: number;
  sourcePostId?: string;
  hasVideoChunks?: boolean;
  videoFileName?: string;
  videoDurationSeconds?: number;
  videoWidth?: number;
  videoHeight?: number;
  videoFileSize?: number;
  videoMimeType?: string;
  songTitle?: string;
  songArtist?: string;
  songAlbumArt?: string;
  songPreviewUrl?: string;
  likes: string[];
  likesCount: number;
  likedUsers?: SparkLikeEntry[];
  viewers?: string[];
  viewersCount?: number;
  viewerUsers?: SparkViewerEntry[];
  isHidden?: boolean;
  moderationChecked?: boolean;
  moderationCheckedAt?: string;
  mediaSafety?: MediaSafetyLevel;
  reportCount?: number;
  createdAt: string;
  expiresAt: string;
}

export interface CallRecipient {
  id: string;
  name: string;
  username?: string;
  photoURL?: string;
  email?: string;
}

export interface CallSignalMessage {
  type: 'call:signal';
  callId: string;
  senderId: string;
  senderName: string;
  senderPhotoURL?: string;
  targetUserId: string;
  callType: 'video' | 'voice';
  signalType: 'offer' | 'answer' | 'candidate' | 'end' | 'ringing' | 'declined';
  sdp?: any;
  candidate?: any;
}

export type CommentReactionType = 'heart' | 'laugh' | 'wow';

export interface PostComment {
  id: string;
  postId: string;
  authorId: string;
  authorEmail: string;
  authorName: string;
  authorUsername?: string;
  authorPhotoURL?: string;
  authorHighlightedBadgeId?: string | null;
  content: string;
  createdAt: string;
  updatedAt?: string;
  parentId?: string | null;
  replyToName?: string | null;
  isHidden?: boolean;
  moderationChecked?: boolean;
  moderationCheckedAt?: string;
  reportCount?: number;
  reactions?: {
    heart?: string[];
    laugh?: string[];
    wow?: string[];
  };
  reactionCounts?: {
    heart?: number;
    laugh?: number;
    wow?: number;
  };
  /** Client-only optimistic state for instant comment rendering and retry */
  clientStatus?: 'sending' | 'sent' | 'failed';
}

export interface Announcement {
  id: string;
  authorId: string;
  authorEmail: string;
  authorName: string;
  authorUsername?: string;
  authorPhotoURL?: string;
  title: string;
  content?: string;
  body?: string;
  category?: string;
  priority?: 'normal' | 'urgent';
  createdAt: string;
  // Rich Community Notice & Event Fields
  type?: 'announcement' | 'event' | 'schedule';
  eventDate?: string;
  eventTime?: string;
  eventDateTimeIso?: string;
  eventLocation?: string;
  countryCode?: AfricanCountryCode;
  imageUrl?: string;
  rsvpUserIds?: string[];
  rsvpCount?: number;
  isPinned?: boolean;
  isOfficialPartner?: boolean;
  partnerType?: 'church' | 'community_org' | 'civic_council' | 'partner' | string;
  partnerBadgeTitle?: string;
}

export type TicketStatus = 'open' | 'in_progress' | 'resolved';

export interface SupportTicket {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  subject: string;
  topic?: string;
  summary?: string;
  message: string;
  source?: 'user' | 'support_bot';
  botConversationId?: string;
  status: TicketStatus;
  adminReply?: string;
  repliedByRole?: string;
  repliedByName?: string;
  confirmationSent?: boolean;
  confirmationReference?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ChannelMessage {
  id: string;
  channelId: string;
  conversationId?: string;
  senderId: string;
  receiverId?: string;
  participants?: string[];
  senderEmail: string;
  senderName: string;
  senderUsername?: string;
  senderPhotoURL?: string;
  text: string;
  mediaUrl?: string;
  mediaUrls?: string[];
  mediaType?: 'image' | 'video' | 'audio' | 'file' | 'none';
  fileName?: string;
  fileSize?: number;
  audioUrl?: string;
  audioDuration?: number;
  gifUrl?: string;
  replyToId?: string;
  replyToText?: string;
  replyToSenderName?: string;
  replyTo?: {
    messageId: string;
    senderId: string;
    senderName: string;
    snippet: string;
    type?: 'text' | 'image' | 'video' | 'audio' | 'file';
  };
  deletedFor?: string[];
  deletedForEveryone?: boolean;
  deletedAt?: any;
  reactions?: Record<string, string[]>;
  isEdited?: boolean;
  isDeleted?: boolean;
  isSystem?: boolean;
  isBotReply?: boolean;
  botLogId?: string;
  reportedBadReply?: boolean;
  isHidden?: boolean;
  moderationChecked?: boolean;
  moderationCheckedAt?: string;
  mediaSafety?: MediaSafetyLevel;
  reportCount?: number;
  reportedBy?: string[];
  readBy?: string[];
  deliveredAt?: any;
  readAt?: any;
  lastSeenAt?: string;
  expiresAt?: string;
  timestamp?: any;
  createdAt: any;
  clientCreatedAt?: string;
  updatedAt?: string;
  _hasPendingWrites?: boolean;
  _fromCache?: boolean;
}

export interface TypingStatusEntry {
  userId: string;
  name: string;
  photoURL?: string;
  isTyping: boolean;
  updatedAt: string;
}

export interface ChatChannelMeta {
  id: string;
  conversationId?: string;
  participants?: string[];
  initiatedBy?: string;
  acceptedBy?: string[];
  requestStatus?: 'pending' | 'accepted';
  senderMessageCount?: number;
  lastMessageText?: string;
  lastMessageMediaType?: 'image' | 'video' | 'audio' | 'file' | 'none';
  lastMessageSenderId?: string;
  lastMessageSenderName?: string;
  lastMessageSenderPhotoURL?: string;
  lastMessageAt?: string;
  unreadCounts?: Record<string, number>;
  unread?: Record<string, number>;
  lastSeen?: Record<string, string>;
  deletedAt?: Record<string, string>;
  clearedAt?: Record<string, string>;
  pinnedBy?: string[];
  archivedBy?: string[];
  typing?: Record<string, TypingStatusEntry>;
  suggestedTheme?: SharedChatThemeSuggestion | null;
  disappearingHours?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface AppSettings {
  id: string;
  videoCallsUnlocked: boolean;
  voiceCallsUnlocked: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ChatGroup {
  id: string;
  name: string;
  description?: string;
  logoUrl?: string;
  creatorId: string;
  creatorName: string;
  creatorEmail: string;
  adminIds: string[];
  memberIds: string[];
  lastMessageText?: string;
  lastMessageSenderId?: string;
  lastMessageSenderName?: string;
  lastMessageAt?: string;
  lastSeen?: Record<string, string>;
  typing?: Record<string, TypingStatusEntry>;
  suggestedTheme?: SharedChatThemeSuggestion | null;
  disappearingHours?: number;
  createdAt: string;
  updatedAt?: string;
}

export type MobileMoneyProvider = 'airtel' | 'mpesa' | 'tigopesa' | 'azampay';

export interface SubscriptionTier {
  id: 'weekly' | 'monthly' | 'annual';
  name: string;
  tagline: string;
  priceTZS: number;
  priceUSD: number;
  billingPeriod: string;
  discountBadge?: string;
  popular?: boolean;
  features: string[];
}

export interface CreatorTip {
  id: string;
  postId: string;
  postAuthorId: string;
  postAuthorName: string;
  senderId: string;
  senderName: string;
  senderEmail: string;
  grossAmountTZS: number;
  platformFeeTZS: number; // 10% processing fee
  netAmountTZS: number; // 90% creator received
  provider: MobileMoneyProvider;
  phoneNumber: string;
  reference: string;
  status: 'pending' | 'completed' | 'failed';
  createdAt: string;
}

export interface PostBoost {
  id: string;
  postId: string;
  userId: string;
  userEmail: string;
  amountTZS: number; // 2,000 TZS fixed
  provider: MobileMoneyProvider;
  phoneNumber: string;
  reference: string;
  status: 'pending' | 'completed' | 'failed';
  boostedUntil: string;
  createdAt: string;
}

export interface PaymentTransaction {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  planId: 'weekly' | 'monthly' | 'annual' | 'boost' | 'tip';
  provider: MobileMoneyProvider;
  phoneNumber: string;
  amountTZS: number;
  amountUSD: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  reference: string;
  mpesaReceiptNumber?: string;
  failureReason?: string;
  recipientId?: string;
  recipientName?: string;
  postId?: string;
  platformFeeTZS?: number;
  netAmountTZS?: number;
  createdAt: string;
  completedAt?: string;
}

export interface PaymentGatewayConfig {
  id: string;
  environment: 'sandbox' | 'live';
  // Airtel Money API
  airtelClientId?: string;
  airtelClientSecret?: string;
  airtelMerchantCode?: string;
  // Vodacom M-Pesa API
  mpesaConsumerKey?: string;
  mpesaConsumerSecret?: string;
  mpesaPasskey?: string;
  mpesaShortCode?: string;
  // Tigo Pesa / AzamPay / ClickPesa
  tigopesaApiKey?: string;
  azampayClientId?: string;
  azampaySecret?: string;
  azampayAppName?: string;
  azampayApiKey?: string;
  azampayEnv?: 'sandbox' | 'production' | 'live';
  clickpesaApiKey?: string;
  // Webhook security
  webhookSecret?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export type ThemeMode = 'light' | 'dark' | 'system';

export type ActiveTab =
  | 'feed'
  | 'trending'
  | 'studio'
  | 'videos'
  | 'announcements'
  | 'chat'
  | 'directory'
  | 'analytics'
  | 'monetization'
  | 'admin'
  | 'settings';

export type NotificationType =
  | 'message'
  | 'call'
  | 'incoming_call'
  | 'post_like'
  | 'post_reaction'
  | 'post_comment'
  | 'post_reply'
  | 'challenge_reminder'
  | 'challenge_won'
  | 'post_tip'
  | 'post_boost'
  | 'payment_verified'
  | 'spark_like'
  | 'announcement'
  | 'follow'
  | 'system';

export interface AppNotification {
  id: string;
  recipientId: string;
  actorId: string;
  actorName: string;
  actorUsername?: string;
  actorPhotoURL?: string;
  type: NotificationType;
  title: string;
  body: string;
  entityId?: string; // e.g. postId, channelId, targetUserId
  read: boolean;
  createdAt: string;
}

export interface UserFollow {
  id: string;
  followerId: string;
  followerName: string;
  followingId?: string;
  targetUserId: string;
  targetUserName?: string;
  createdAt: string;
}

export interface PendingVerification {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  userPhotoURL?: string;
  tierId: 'weekly' | 'monthly' | 'annual';
  tierName: string;
  amountTZS: number;
  carrier: 'airtel' | 'tigopesa' | 'mpesa' | 'halopesa' | string;
  transactionId: string;
  phoneNumber?: string;
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: string;
  approvedAt?: string | null;
  approvedBy?: string | null;
  notes?: string;
}

export interface SystemDomain {
  id: string;
  domain: string;
  url: string;
  status: 'active' | 'needs_auth_whitelist';
  lastSeenAt: string;
  firstSeenAt: string;
}

export interface PaymentRequest {
  id: string;
  userId: string;
  userPhone: string;
  plan: 'monthly' | 'harvest' | string;
  planName?: string;
  amountTZS?: number;
  transactionId: string;
  status: 'pending' | 'approved' | 'rejected';
  timestamp?: any;
  createdAt?: string;
  userEmail?: string;
  userName?: string;
  userPhotoURL?: string;
  approvedAt?: string | null;
  approvedBy?: string | null;
}

export interface SupportBotConfig {
  id: string;
  enabled: boolean;
  dailyGeminiCap: number;
  dailyGeminiUsed: number;
  usageDate: string;
  userRateLimitPerMinute: number;
  maxMessageLength: number;
  updatedAt: string;
  updatedBy?: string;
}

export interface SupportBotLog {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  channelId: string;
  userMessage: string;
  botReply: string;
  language?: 'en' | 'sw';
  escalatedToTicketId?: string;
  reportedBadReply?: boolean;
  reportReason?: string;
  createdAt: string;
}

export interface ScheduledBotDraft {
  id: string;
  type: 'weekly_update' | 'spark_of_the_day';
  title: string;
  content: string;
  mediaUrl?: string;
  legendaryTag?: string;
  status: 'draft' | 'approved' | 'posted';
  scheduledFor: string;
  approvedBy?: string;
  approvedAt?: string;
  postedAt?: string;
  createdAt: string;
}

export type MediaSafetyLevel = 'safe' | 'borderline' | 'unsafe';

export type ReportReasonCategory = 'abuse' | 'sexual' | 'hate' | 'spam' | 'other';

export type StrikeLevel =
  | 'none'
  | 'warning'
  | 'muted_24h'
  | 'suspended_7d'
  | 'permanent_ban';

export interface UserStrikeEntry {
  level: StrikeLevel;
  reason: string;
  actorId?: string;
  actorName?: string;
  createdAt: string;
  expiresAt?: string;
}

export interface ContentReport {
  id: string;
  reporterId: string;
  reporterEmail: string;
  reporterName?: string;
  targetType: 'user' | 'post' | 'bot_reply' | 'comment' | 'video' | 'reel' | 'spark' | 'message';
  targetId: string;
  targetAuthorId?: string;
  targetAuthorName?: string;
  postId?: string;
  channelId?: string;
  groupId?: string;
  targetSummary?: string;
  reasonCategory?: ReportReasonCategory;
  reason: string;
  details?: string;
  source?: 'user_report' | 'auto_ai' | 'image_moderation';
  status: 'open' | 'reviewed' | 'dismissed' | 'auto_hidden' | 'restored' | 'removed';
  independentReporters?: string[];
  reportCount?: number;
  autoHidden?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface ModerationQueueResponse {
  reports: ContentReport[];
  appeals: ContentAppeal[];
  recentLogs: AdminAuditLog[];
}

export type AuditActionType =
  | 'ban_user'
  | 'unban_user'
  | 'warn_user'
  | 'role_change'
  | 'verify_user'
  | 'delete_post'
  | 'hide_content'
  | 'restore_content'
  | 'auto_hide_content'
  | 'appeal_submitted'
  | 'appeal_reviewed'
  | 'ticket_replied'
  | 'status_banner_changed'
  | 'session_revoked'
  | 'delete_ticket'
  | 'delete_account'
  | 'bot_toggle'
  | 'approve_draft'
  | 'report_submitted'
  | 'upgrade_status_change'
  | 'merge_duplicate_accounts'
  | 'mfa_factor_removed'
  | 'admin_updates_post'
  | 'admin_updates_edit'
  | 'admin_updates_delete'
  | 'subadmin_add'
  | 'subadmin_remove'
  | 'mute_user_24h'
  | 'suspend_user_7d'
  | 'permanent_ban_user'
  | 'moderation_approve'
  | 'moderation_remove'
  | 'auto_ai_flag'
  | 'image_moderation_block'
  | 'challenge_created'
  | 'challenge_winners_chosen'
  | 'badge_created'
  | 'badge_awarded';

export interface AdminAuditLog {
  id: string;
  actorId: string;
  actorEmail: string;
  actorName: string;
  actorRole?: string;
  action: AuditActionType;
  targetId: string;
  targetLabel?: string;
  details: string;
  createdAt: string;
}

export type UpgradeCategory =
  | 'features'
  | 'social_features'
  | 'video_reels'
  | 'sparks'
  | 'media_sparks'
  | 'calling'
  | 'video_calls'
  | 'chat_messaging'
  | 'monetization'
  | 'monetization_pro'
  | 'ui_ux'
  | 'ui_ux_design'
  | 'performance'
  | 'performance_speed'
  | 'general_improvement'
  | 'other';

export type UpgradeSource = 'welink_ai' | 'support_bot' | 'live_talk' | 'manual_feedback' | 'user_manual';

export type UpgradeStatus = 'new' | 'reviewed' | 'planned' | 'implemented' | 'archived';

export interface UpgradeFeedbackItem {
  id: string;
  title: string;
  summary: string;
  userQuote?: string;
  category: UpgradeCategory;
  source: UpgradeSource;
  submittedByUserId?: string;
  userId?: string;
  submittedByUserName?: string;
  userName?: string;
  submittedByUserEmail?: string;
  userEmail?: string;
  status: UpgradeStatus;
  impactScore?: 'high' | 'medium' | 'low';
  impact?: 'high' | 'medium' | 'low';
  adminNotes?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

export type ChallengeEntryType = 'photo' | 'video' | 'text' | 'any';

export type ChallengeStatus =
  | 'upcoming'
  | 'open'
  | 'voting'
  | 'ended'
  | 'cancelled'
  | 'active'
  | 'completed';

export type ChallengeEligibility = 'everyone' | 'followers' | 'pro';

export type ChallengeWinnerMode = 'host_pick' | 'most_votes' | 'random_draw';

export interface ChallengeWinner {
  uid: string;
  displayName: string;
  username?: string;
  photoURL?: string;
  placement: 1 | 2 | 3 | number;
  postId?: string;
  postThumbnailUrl?: string;
  postExcerpt?: string;
  likesTotal?: number;
  votesTotal?: number;
  postCount?: number;
  badgeId?: string;
  prizePointsAwarded?: number;
  prizeLabel?: string;
  isManualPick?: boolean;
  selectionMethod?: ChallengeWinnerMode | string;
  awardedAt: string;
}

export interface PendingWinnerCelebration {
  challengeId: string;
  challengeTitle: string;
  hashtag?: string;
  placement: number;
  badgeId?: string | null;
  badgeName?: string | null;
  prizePoints?: number;
  prizeLabel?: string;
  awardedAt: string;
}

export interface CustomBadge {
  id: string;
  name: string;
  description: string;
  color: string; // Hex color e.g. #8b5cf6
  iconName?: string; // Curated Lucide icon key
  imageUrl?: string; // Optional uploaded HTTPS badge image
  challengeId?: string | null;
  challengeTitle?: string | null;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ChallengeEntry {
  id: string; // Same as postId
  postId: string;
  challengeId: string;
  uid: string;
  authorName: string;
  authorUsername?: string;
  authorPhotoURL?: string;
  mediaType?: 'image' | 'video' | 'none';
  mediaUrl?: string;
  thumbnailUrl?: string;
  imageUrl?: string;
  content?: string;
  excerpt?: string;
  likesCount: number;
  votesCount?: number;
  countedLikerIds?: string[];
  disqualified?: boolean;
  disqualifiedReason?: string;
  disqualifiedBy?: string;
  disqualifiedAt?: string;
  reportsCount?: number;
  moderationChecked: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface ChallengeParticipant {
  uid: string;
  challengeId: string;
  displayName: string;
  username?: string;
  photoURL?: string;
  postCount: number;
  likesTotal: number;
  votesTotal?: number;
  joinedAt?: string;
  lastPostAt: string;
  latestEntryId?: string;
  latestEntryThumb?: string;
  latestEntryExcerpt?: string;
  latestPostId?: string;
  latestPostContent?: string;
  latestPostThumbnail?: string;
  latestPostMediaType?: 'image' | 'video' | 'none';
  entryPostIds?: string[];
  disqualified?: boolean;
  disqualifiedReason?: string;
  disqualifiedBy?: string;
  disqualifiedAt?: string;
  suspiciousSpike?: boolean;
  spikeReasons?: string[];
  recentLikeTimestamps?: number[];
  updatedAt?: string;
}

export interface ChallengeHostLog {
  id: string;
  challengeId: string;
  actorId?: string;
  actorUid?: string;
  actorName: string;
  action: string;
  targetUid?: string;
  targetName?: string;
  entryId?: string;
  targetEntryId?: string;
  reason?: string;
  details: string;
  createdAt: string;
}

export interface CreatorChallenge {
  id: string;
  title?: string;
  theme?: string;
  themeSw?: string;
  hashtag: string;
  description: string;
  descriptionSw?: string;
  rules?: string;
  type?: ChallengeEntryType;
  coverImageUrl?: string;
  startDate?: string; // ISO date
  startDateMs?: number; // Epoch ms
  endDate?: string; // ISO date (default +7 days)
  endDateMs?: number; // Epoch ms for strict Firestore rules enforcement
  deadline: string; // ISO date (kept in sync with endDate for backward compatibility)
  maxEntriesPerUser?: number | null; // Optional anti-cheat cap (e.g. 3)
  whoCanJoin?: ChallengeEligibility;
  winnerSelectionMode?: ChallengeWinnerMode;
  prizeType?: 'points' | 'badge' | 'both';
  prizePoints?: number;
  rewardPoints?: number;
  prizeLabel?: string;
  badgeId?: string | null; // Optional linked custom or built-in badge
  status: ChallengeStatus;
  participantsCount?: number;
  entriesCount?: number;
  votesCount?: number;
  joinsByDay?: Record<string, number>;
  suggestedWinner?: ChallengeWinner | null;
  redrawUsed?: boolean;
  randomRedrawUsed?: boolean;
  notifyFollowers?: boolean;
  reminder24hSent?: boolean;
  winners?: ChallengeWinner[];
  createdBy: string;
  createdByName?: string;
  creatorId?: string;
  creatorName?: string;
  creatorPhoto?: string;
  winnerUserId?: string;
  winnerName?: string;
  winnerUsername?: string;
  winnerPhotoURL?: string;
  winnerPostId?: string;
  winnerAwardedAt?: string;
  winnerBadgeUntil?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CreatorPrivateStats {
  userId: string;
  views7d: number;
  views30d: number;
  likes7d: number;
  likes30d: number;
  comments7d: number;
  comments30d: number;
  shares7d: number;
  shares30d: number;
  followersGained7d: number;
  followersGained30d: number;
  updatedAt: string;
}

export interface CreatorSpotlight {
  id: string;
  userId: string;
  displayName: string;
  username: string;
  photoURL?: string;
  countryCode: AfricanCountryCode;
  category?: string;
  categoryLabel: string;
  headlineEn: string;
  headlineSw: string;
  bioEn?: string;
  bioSw?: string;
  featuredHashtag?: string;
  selectedByEmail?: string;
  chosenByName?: string;
  updatedAt: string;
}

export type AdminUpdateType =
  | 'new_feature'
  | 'improvement'
  | 'bug_fix'
  | 'maintenance'
  | 'announcement';

export type AdminRoleType = 'admin' | 'subadmin';

export interface AdminRoleDoc {
  uid: string;
  role: AdminRoleType;
  username?: string;
  displayName?: string;
  email?: string;
  photoURL?: string;
  assignedBy?: string;
  updatedAt: string;
}

export interface AdminUpdateItem {
  id: string;
  title: string;
  message: string;
  messageSw?: string;
  type: AdminUpdateType;
  imageUrl?: string;
  authorUid: string;
  authorName: string;
  role: AdminRoleType;
  createdAt: string;
  updatedAt?: string;
  pinned?: boolean;
  deleted: boolean;
  alsoSendPush?: boolean;
}

// ===============================================================
// PARENTAL CONTROLS & TEEN SAFETY TYPES
// ===============================================================
export type ParentalLinkStatus =
  | 'none'
  | 'unverified_teen'
  | 'pending_parent'
  | 'linked';

export type TeenMessagingPolicy = 'nobody' | 'approved_friends';

export interface ParentalControlsConfig {
  dailyLimitMinutes: number; // e.g. 30, 60, 90, 120, 180
  bedtimeEnabled: boolean;
  bedtimeStart: string; // HH:MM (24h local time, e.g. "22:00")
  bedtimeEnd: string;   // HH:MM (24h local time, e.g. "06:30")
  messagingPolicy: TeenMessagingPolicy;
  profileVisibility: 'private' | 'public';
  allowCalls: boolean;
  strictSensitiveFilter: true; // Always locked ON for teen accounts
  requireFollowerApproval: boolean;
  isPaused: boolean;
  allowLocationSharing: false; // Always OFF for teen accounts
  emailAlertsEnabled: boolean;
  updatedAt?: string;
  updatedByParentUid?: string;
}

export interface DailyScreenTimeEntry {
  date: string; // YYYY-MM-DD
  minutes: number;
}

export interface PendingFollowApproval {
  id: string;
  requesterUid: string;
  requesterName: string;
  requesterUsername?: string;
  requesterPhotoURL?: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'declined';
  decidedAt?: string;
}

export type ParentalAlertType =
  | 'teen_reported'
  | 'flagged_message'
  | 'new_chat_request'
  | 'new_follow_request'
  | 'link_verified'
  | 'deletion_requested';

export interface ParentalAlertItem {
  id: string;
  teenUid: string;
  teenName?: string;
  parentUid?: string | null;
  parentEmailLower: string;
  type: ParentalAlertType;
  title: string;
  summary: string;
  actorUid?: string;
  actorName?: string;
  read: boolean;
  createdAt: string;
}

export interface ParentalActivitySummary {
  todayMinutes: number;
  dailyScreenTime: DailyScreenTimeEntry[];
  postsCount: number;
  following: Array<{
    uid: string;
    displayName: string;
    username?: string;
    photoURL?: string;
  }>;
  followers: Array<{
    uid: string;
    displayName: string;
    username?: string;
    photoURL?: string;
  }>;
  challengesJoined: Array<{
    id: string;
    title: string;
    hashtag?: string;
    date: string;
  }>;
}

export interface ParentalLinkedTeenSummary {
  linkId: string;
  teenUid: string;
  teenDisplayName: string;
  teenUsername: string;
  teenPhotoURL?: string;
  turns18At?: string;
  status: 'pending_parent' | 'verified';
  parentEmailMasked: string;
  verifiedAt?: string;
  controls: ParentalControlsConfig;
  activity: ParentalActivitySummary;
  pendingFollowers: PendingFollowApproval[];
  alerts: ParentalAlertItem[];
  deletionRequested?: boolean;
  deletionRequestedAt?: string;
}

