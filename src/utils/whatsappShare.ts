/**
 * Safe one-tap WhatsApp share URL builders.
 * Always use these with real <a href="..." target="_blank" rel="noopener noreferrer"> links
 * (never window.open) so sharing works reliably inside iframes and mobile browsers.
 */

export function getAppBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://wavelink.online';
}

export function buildWhatsAppShareUrl(message: string, url?: string): string {
  const cleanMsg = (message || '').trim();
  const cleanUrl = (url || '').trim();
  const fullText = cleanUrl ? `${cleanMsg}\n${cleanUrl}` : cleanMsg;
  return `https://wa.me/?text=${encodeURIComponent(fullText)}`;
}

export function buildDailyWaveWhatsAppUrl(params: {
  question: string;
  authorName: string;
  answerText?: string;
  answerType: 'text' | 'photo' | 'voice';
}): string {
  const snippet =
    params.answerType === 'voice'
      ? `Voice note on Today's Wave${params.answerText ? `: "${params.answerText.slice(0, 120)}"` : ''}`
      : params.answerType === 'photo'
      ? `Photo on Today's Wave${params.answerText ? `: "${params.answerText.slice(0, 120)}"` : ''}`
      : `"${(params.answerText || '').slice(0, 180)}"`;

  const text = [
    `🌊 Today's Wave on WaveLink:`,
    params.question,
    ``,
    `${params.authorName}: ${snippet}`,
    `Join and drop your answer:`
  ].join('\n');

  return buildWhatsAppShareUrl(text, getAppBaseUrl());
}

export function buildChallengeEntryWhatsAppUrl(params: {
  challengeTitle: string;
  hashtag?: string;
  authorName?: string;
  excerpt?: string;
}): string {
  const tagLine = params.hashtag ? ` (${params.hashtag})` : '';
  const bodyLines = [
    `🏆 ${params.challengeTitle}${tagLine} on WaveLink`,
    params.authorName ? `Entry by ${params.authorName}` : '',
    params.excerpt ? `"${params.excerpt.slice(0, 160)}"` : '',
    `Check it out & vote on WaveLink:`
  ].filter(Boolean);

  return buildWhatsAppShareUrl(bodyLines.join('\n'), getAppBaseUrl());
}
