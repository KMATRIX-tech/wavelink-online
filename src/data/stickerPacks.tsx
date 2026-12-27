import React from 'react';

export type BuiltInStickerPackId = 'reactions' | 'greetings' | 'christmas';

export interface BuiltInStickerItem {
  id: string;
  pack: BuiltInStickerPackId;
  label: string;
}

export const STICKER_PACK_META: Array<{ id: BuiltInStickerPackId; label: string }> = [
  { id: 'reactions', label: 'Reactions' },
  { id: 'greetings', label: 'Greetings' },
  { id: 'christmas', label: 'Christmas' }
];

export const BUILT_IN_STICKERS: BuiltInStickerItem[] = [
  // Reactions
  { id: 'rx_heart', pack: 'reactions', label: 'Heart' },
  { id: 'rx_thumbs', pack: 'reactions', label: 'Nice!' },
  { id: 'rx_laugh', pack: 'reactions', label: 'Haha' },
  { id: 'rx_fire', pack: 'reactions', label: 'Fire' },
  { id: 'rx_spark', pack: 'reactions', label: 'Wow' },
  { id: 'rx_clap', pack: 'reactions', label: 'Bravo' },
  // Greetings
  { id: 'gr_hi', pack: 'greetings', label: 'Hi!' },
  { id: 'gr_morning', pack: 'greetings', label: 'Morning' },
  { id: 'gr_night', pack: 'greetings', label: 'Goodnight' },
  { id: 'gr_thanks', pack: 'greetings', label: 'Thanks' },
  { id: 'gr_cheers', pack: 'greetings', label: 'Cheers' },
  { id: 'gr_hug', pack: 'greetings', label: 'Hug' },
  // Christmas
  { id: 'xm_tree', pack: 'christmas', label: 'Tree' },
  { id: 'xm_gift', pack: 'christmas', label: 'Gift' },
  { id: 'xm_snowman', pack: 'christmas', label: 'Snowman' },
  { id: 'xm_candy', pack: 'christmas', label: 'Candy' },
  { id: 'xm_bell', pack: 'christmas', label: 'Bell' },
  { id: 'xm_flake', pack: 'christmas', label: 'Snowflake' }
];

export function renderBuiltInSticker(stickerId: string, size = 72): React.ReactNode {
  const s = size;
  switch (stickerId) {
    /* ---------- REACTIONS ---------- */
    case 'rx_heart':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Heart sticker">
          <circle cx="48" cy="48" r="44" fill="#FFE4E6" />
          <path
            d="M48 73C48 73 20 55.2 20 35.5C20 26.4 27.2 19 36.2 19C41.8 19 46 21.8 48 25.8C50 21.8 54.2 19 59.8 19C68.8 19 76 26.4 76 35.5C76 55.2 48 73 48 73Z"
            fill="#F43F5E"
            stroke="#BE123C"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <path d="M31 31C33 27.5 36.5 26 40 26" stroke="#FFFFFF" strokeWidth="3.5" strokeLinecap="round" opacity="0.85" />
          <circle cx="75" cy="20" r="4" fill="#FB7185" />
          <circle cx="20" cy="70" r="3.5" fill="#FDA4AF" />
        </svg>
      );
    case 'rx_thumbs':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Thumbs up sticker">
          <circle cx="48" cy="48" r="44" fill="#FEF3C7" />
          <rect x="20" y="42" width="16" height="30" rx="5" fill="#2563EB" stroke="#1E3A8A" strokeWidth="3" />
          <path
            d="M36 44L47 22C49.5 18 55 20 55 25V39H68C73 39 76 43.2 75 48L71 66C70.2 69.8 66.8 72 63 72H36V44Z"
            fill="#F59E0B"
            stroke="#92400E"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <path d="M68 18L70 24L76 26L70 28L68 34L66 28L60 26L66 24L68 18Z" fill="#EA580C" />
        </svg>
      );
    case 'rx_laugh':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Laughing sticker">
          <circle cx="48" cy="48" r="38" fill="#FACC15" stroke="#A16207" strokeWidth="3.5" />
          <path d="M29 40L39 36L29 32" stroke="#422006" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M67 40L57 36L67 32" stroke="#422006" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M28 52C28 65 37 72 48 72C59 72 68 65 68 52H28Z" fill="#7C2D12" />
          <path d="M31 52H65V57C65 57.5 64.5 58 64 58H32C31.5 58 31 57.5 31 57V52Z" fill="#FFFFFF" />
          <path d="M20 44C15 51 11 56 15 60C19 64 25 57 25 50Z" fill="#38BDF8" stroke="#0284C7" strokeWidth="2" />
          <path d="M76 44C81 51 85 56 81 60C77 64 71 57 71 50Z" fill="#38BDF8" stroke="#0284C7" strokeWidth="2" />
        </svg>
      );
    case 'rx_fire':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Fire sticker">
          <circle cx="48" cy="48" r="44" fill="#FFEDD5" />
          <path
            d="M49 14C56 26 72 34 72 54C72 69.5 61 80 48 80C35 80 24 69.5 24 54C24 44 30 35 35 30C34 38 38 42 42 42C41 30 45 20 49 14Z"
            fill="#F97316"
            stroke="#9A3412"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <path
            d="M49 41C54 48 60 53 60 62C60 69.2 54.6 74 48 74C41.4 74 36 69.2 36 62C36 55 43 47 49 41Z"
            fill="#FDE047"
          />
        </svg>
      );
    case 'rx_spark':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Wow spark sticker">
          <circle cx="48" cy="48" r="44" fill="#EDE9FE" />
          <path
            d="M48 12L57 39L84 48L57 57L48 84L39 57L12 48L39 39L48 12Z"
            fill="#7C3AED"
            stroke="#4C1D95"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <circle cx="48" cy="48" r="10" fill="#FDE047" />
          <circle cx="76" cy="24" r="5" fill="#F472B6" />
          <circle cx="22" cy="72" r="4.5" fill="#38BDF8" />
        </svg>
      );
    case 'rx_clap':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Bravo sticker">
          <circle cx="48" cy="48" r="44" fill="#DCFCE7" />
          <rect x="20" y="34" width="56" height="32" rx="14" fill="#16A34A" stroke="#14532D" strokeWidth="3.5" />
          <text x="48" y="56" textAnchor="middle" fill="#FFFFFF" fontSize="20" fontWeight="900" fontFamily="system-ui, sans-serif">
            YAY!
          </text>
          <path d="M24 22L28 29M72 22L68 29M48 14V24" stroke="#EA580C" strokeWidth="3.5" strokeLinecap="round" />
        </svg>
      );

    /* ---------- GREETINGS ---------- */
    case 'gr_hi':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Hi sticker">
          <path
            d="M16 26C16 19.4 21.4 14 28 14H68C74.6 14 80 19.4 80 26V58C80 64.6 74.6 70 68 70H42L24 84V70H28C21.4 70 16 64.6 16 58V26Z"
            fill="#F97316"
            stroke="#9A3412"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <text x="48" y="51" textAnchor="middle" fill="#FFFFFF" fontSize="30" fontWeight="900" fontFamily="system-ui, sans-serif">
            HI!
          </text>
        </svg>
      );
    case 'gr_morning':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Good morning sticker">
          <circle cx="48" cy="48" r="44" fill="#FEF9C3" />
          <circle cx="48" cy="46" r="20" fill="#F59E0B" stroke="#B45309" strokeWidth="3" />
          <path d="M48 14V20M48 72V78M16 46H22M74 46H80M25 23L30 28M66 64L71 69M71 23L66 28M30 64L25 69" stroke="#EA580C" strokeWidth="3.5" strokeLinecap="round" />
          <path d="M18 68H78" stroke="#0284C7" strokeWidth="5" strokeLinecap="round" />
          <path d="M28 77H68" stroke="#38BDF8" strokeWidth="4" strokeLinecap="round" />
        </svg>
      );
    case 'gr_night':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Goodnight sticker">
          <circle cx="48" cy="48" r="44" fill="#1E293B" />
          <path
            d="M58 22C42 22 30 34 30 50C30 66 42 78 58 78C63.5 78 68.7 76.5 73 73.9C69 75.3 64.6 76 60 76C45.6 76 34 64.4 34 50C34 35.6 45.6 24 60 24C64 24 67.8 24.9 71.2 26.5C67.4 23.7 62.9 22 58 22Z"
            fill="#FDE047"
          />
          <circle cx="62" cy="38" r="3" fill="#FDE047" />
          <circle cx="72" cy="48" r="2.5" fill="#F8FAFC" />
          <text x="64" y="64" fill="#93C5FD" fontSize="14" fontWeight="900" fontFamily="system-ui, sans-serif">
            Zzz
          </text>
        </svg>
      );
    case 'gr_thanks':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Thanks sticker">
          <rect x="10" y="24" width="76" height="48" rx="18" fill="#0D9488" stroke="#115E59" strokeWidth="3.5" />
          <text x="48" y="55" textAnchor="middle" fill="#FFFFFF" fontSize="18" fontWeight="900" fontFamily="system-ui, sans-serif">
            THANKS
          </text>
          <path d="M48 10L51 18L59 21L51 24L48 32L45 24L37 21L45 18L48 10Z" fill="#FACC15" />
        </svg>
      );
    case 'gr_cheers':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Cheers sticker">
          <circle cx="48" cy="48" r="44" fill="#DBEAFE" />
          <rect x="26" y="34" width="22" height="32" rx="6" transform="rotate(-12 26 34)" fill="#FBBF24" stroke="#92400E" strokeWidth="3" />
          <rect x="48" y="30" width="22" height="32" rx="6" transform="rotate(12 48 30)" fill="#F59E0B" stroke="#92400E" strokeWidth="3" />
          <circle cx="48" cy="22" r="4" fill="#2563EB" />
          <circle cx="38" cy="18" r="3" fill="#EC4899" />
          <circle cx="58" cy="18" r="3" fill="#10B981" />
        </svg>
      );
    case 'gr_hug':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Hug sticker">
          <circle cx="48" cy="48" r="44" fill="#FCE7F3" />
          <circle cx="48" cy="48" r="28" fill="#FDE68A" stroke="#B45309" strokeWidth="3.5" />
          <circle cx="39" cy="42" r="3.5" fill="#78350F" />
          <circle cx="57" cy="42" r="3.5" fill="#78350F" />
          <path d="M38 54C42 59 54 59 58 54" stroke="#78350F" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M18 56C26 52 34 58 34 65C26 69 18 64 18 56Z" fill="#EC4899" stroke="#9D174D" strokeWidth="2.5" />
          <path d="M78 56C70 52 62 58 62 65C70 69 78 64 78 56Z" fill="#EC4899" stroke="#9D174D" strokeWidth="2.5" />
        </svg>
      );

    /* ---------- CHRISTMAS ---------- */
    case 'xm_tree':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Christmas tree sticker">
          <circle cx="48" cy="48" r="44" fill="#DCFCE7" />
          <rect x="42" y="68" width="12" height="14" rx="2" fill="#92400E" />
          <path d="M48 18L22 50H34L18 70H78L62 50H74L48 18Z" fill="#15803D" stroke="#14532D" strokeWidth="3" strokeLinejoin="round" />
          <path d="M48 10L51 17L58 18L53 23L54 30L48 26L42 30L43 23L38 18L45 17L48 10Z" fill="#FACC15" stroke="#CA8A04" strokeWidth="2" strokeLinejoin="round" />
          <circle cx="40" cy="45" r="4" fill="#EF4444" />
          <circle cx="57" cy="56" r="4.5" fill="#FACC15" />
          <circle cx="34" cy="61" r="4" fill="#38BDF8" />
        </svg>
      );
    case 'xm_gift':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Gift box sticker">
          <circle cx="48" cy="48" r="44" fill="#FEE2E2" />
          <rect x="20" y="38" width="56" height="40" rx="6" fill="#DC2626" stroke="#7F1D1D" strokeWidth="3.5" />
          <rect x="16" y="30" width="64" height="14" rx="5" fill="#EF4444" stroke="#7F1D1D" strokeWidth="3.5" />
          <rect x="42" y="30" width="12" height="48" fill="#FACC15" />
          <path d="M48 30C42 18 28 18 30 27C31 32 42 30 48 30Z" fill="#FACC15" stroke="#A16207" strokeWidth="2.5" />
          <path d="M48 30C54 18 68 18 66 27C65 32 54 30 48 30Z" fill="#FACC15" stroke="#A16207" strokeWidth="2.5" />
        </svg>
      );
    case 'xm_snowman':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Snowman sticker">
          <circle cx="48" cy="48" r="44" fill="#E0F2FE" />
          <circle cx="48" cy="64" r="20" fill="#FFFFFF" stroke="#64748B" strokeWidth="3" />
          <circle cx="48" cy="36" r="14" fill="#FFFFFF" stroke="#64748B" strokeWidth="3" />
          <rect x="34" y="18" width="28" height="6" rx="3" fill="#1E293B" />
          <rect x="39" y="8" width="18" height="12" rx="2" fill="#1E293B" />
          <rect x="35" y="45" width="26" height="7" rx="3.5" fill="#DC2626" />
          <circle cx="43" cy="33" r="2.2" fill="#0F172A" />
          <circle cx="53" cy="33" r="2.2" fill="#0F172A" />
          <path d="M48 37L60 40L48 42Z" fill="#F97316" />
          <circle cx="48" cy="60" r="2.5" fill="#0F172A" />
          <circle cx="48" cy="69" r="2.5" fill="#0F172A" />
        </svg>
      );
    case 'xm_candy':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Candy cane sticker">
          <circle cx="48" cy="48" r="44" fill="#F0FDF4" />
          <path
            d="M36 40V32C36 22 44 16 52 16C60 16 66 22 66 30V70C66 75.5 61.5 80 56 80C50.5 80 46 75.5 46 70V40"
            stroke="#FFFFFF"
            strokeWidth="16"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M36 40V32C36 22 44 16 52 16C60 16 66 22 66 30V70C66 75.5 61.5 80 56 80C50.5 80 46 75.5 46 70V40"
            stroke="#DC2626"
            strokeWidth="14"
            strokeDasharray="10 12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'xm_bell':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Holiday bell sticker">
          <circle cx="48" cy="48" r="44" fill="#FEF3C7" />
          <circle cx="48" cy="72" r="8" fill="#B45309" />
          <path
            d="M48 20C34 20 26 31 26 46V60L18 68H78L70 60V46C70 31 62 20 48 20Z"
            fill="#FACC15"
            stroke="#92400E"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <circle cx="48" cy="20" r="6" fill="#DC2626" stroke="#7F1D1D" strokeWidth="2.5" />
        </svg>
      );
    case 'xm_flake':
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Snowflake sticker">
          <circle cx="48" cy="48" r="44" fill="#E0F2FE" />
          <path
            d="M48 16V80M16 48H80M25 25L71 71M71 25L25 71"
            stroke="#0284C7"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path
            d="M48 26L41 19M48 26L55 19M48 70L41 77M48 70L55 77M26 48L19 41M26 48L19 55M70 48L77 41M70 48L77 55"
            stroke="#38BDF8"
            strokeWidth="4.5"
            strokeLinecap="round"
          />
          <circle cx="48" cy="48" r="8" fill="#FFFFFF" stroke="#0284C7" strokeWidth="3.5" />
        </svg>
      );
    default:
      return (
        <svg width={s} height={s} viewBox="0 0 96 96" fill="none" aria-label="Sticker">
          <circle cx="48" cy="48" r="40" fill="#F97316" />
          <text x="48" y="56" textAnchor="middle" fill="#FFFFFF" fontSize="26" fontWeight="900">★</text>
        </svg>
      );
  }
}

export interface EmojiEntry {
  e: string;
  k: string; // search keywords
}

export interface EmojiCategory {
  id: string;
  label: string;
  icon: string;
  items: EmojiEntry[];
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: '😀',
    items: [
      { e: '😀', k: 'smile happy grin' },
      { e: '😁', k: 'grin teeth happy' },
      { e: '😂', k: 'laugh cry funny lol' },
      { e: '🤣', k: 'rofl laugh floor' },
      { e: '😊', k: 'blush smile warm' },
      { e: '😍', k: 'love heart eyes' },
      { e: '🥰', k: 'love adore hearts' },
      { e: '😘', k: 'kiss heart' },
      { e: '😎', k: 'cool sunglasses' },
      { e: '🤩', k: 'star excited wow' },
      { e: '🥳', k: 'party celebrate birthday' },
      { e: '🤗', k: 'hug warm' },
      { e: '🤔', k: 'think hmm' },
      { e: '😅', k: 'sweat nervous smile' },
      { e: '😇', k: 'angel halo good' },
      { e: '🙃', k: 'upside down silly' },
      { e: '😉', k: 'wink' },
      { e: '😌', k: 'relieved calm' },
      { e: '😴', k: 'sleep tired zzz' },
      { e: '😢', k: 'sad cry tear' },
      { e: '😭', k: 'cry sob loud' },
      { e: '😤', k: 'proud huff angry' },
      { e: '😮', k: 'wow surprise oh' },
      { e: '🤯', k: 'mind blown shock' },
      { e: '🙏', k: 'pray please thanks' }
    ]
  },
  {
    id: 'gestures',
    label: 'Hands',
    icon: '👋',
    items: [
      { e: '👋', k: 'wave hi hello bye' },
      { e: '👍', k: 'thumbs up yes good ok' },
      { e: '👎', k: 'thumbs down no bad' },
      { e: '👏', k: 'clap bravo applause' },
      { e: '🙌', k: 'hands up celebrate yay' },
      { e: '🤝', k: 'handshake deal agree' },
      { e: '✌️', k: 'peace victory two' },
      { e: '🤞', k: 'fingers crossed luck' },
      { e: '👌', k: 'ok nice perfect' },
      { e: '🫶', k: 'heart hands love' },
      { e: '💪', k: 'strong muscle gym' },
      { e: '🤙', k: 'call me chill' },
      { e: '✍️', k: 'write note' },
      { e: '👀', k: 'eyes look watch' },
      { e: '🫡', k: 'salute respect' }
    ]
  },
  {
    id: 'hearts',
    label: 'Hearts',
    icon: '❤️',
    items: [
      { e: '❤️', k: 'red heart love' },
      { e: '🧡', k: 'orange heart kelyx' },
      { e: '💛', k: 'yellow heart' },
      { e: '💚', k: 'green heart' },
      { e: '💙', k: 'blue heart' },
      { e: '💜', k: 'purple heart' },
      { e: '🖤', k: 'black heart' },
      { e: '🤍', k: 'white heart' },
      { e: '💖', k: 'sparkle heart' },
      { e: '💕', k: 'two hearts love' },
      { e: '💔', k: 'broken heart sad' },
      { e: '❣️', k: 'heart exclamation' },
      { e: '✨', k: 'sparkles shine magic' },
      { e: '🔥', k: 'fire hot lit' },
      { e: '💯', k: 'hundred 100 perfect' }
    ]
  },
  {
    id: 'party',
    label: 'Celebration',
    icon: '🎉',
    items: [
      { e: '🎉', k: 'party confetti celebrate' },
      { e: '🎊', k: 'confetti ball party' },
      { e: '🎂', k: 'birthday cake' },
      { e: '🎁', k: 'gift present box' },
      { e: '🎄', k: 'christmas tree holiday' },
      { e: '⛄', k: 'snowman winter christmas' },
      { e: '❄️', k: 'snowflake winter cold' },
      { e: '🔔', k: 'bell notification christmas' },
      { e: '🌟', k: 'star glow' },
      { e: '🎈', k: 'balloon party' },
      { e: '🎵', k: 'music note song' },
      { e: '🏆', k: 'trophy win champ' },
      { e: '🥇', k: 'gold medal first' },
      { e: '🚀', k: 'rocket launch fast' },
      { e: '📸', k: 'camera photo' }
    ]
  },
  {
    id: 'nature',
    label: 'Food & Nature',
    icon: '☀️',
    items: [
      { e: '☀️', k: 'sun morning bright' },
      { e: '🌙', k: 'moon night' },
      { e: '🌈', k: 'rainbow color' },
      { e: '🌸', k: 'flower bloom' },
      { e: '🌹', k: 'rose love flower' },
      { e: '☕', k: 'coffee morning drink' },
      { e: '🍵', k: 'tea drink' },
      { e: '🍕', k: 'pizza food' },
      { e: '🍔', k: 'burger food' },
      { e: '🍰', k: 'cake sweet dessert' },
      { e: '🍓', k: 'strawberry fruit' },
      { e: '🍉', k: 'watermelon fruit' },
      { e: '🥤', k: 'soda drink cup' },
      { e: '🍫', k: 'chocolate sweet' },
      { e: '🍿', k: 'popcorn movie' }
    ]
  }
];
