import React, { useState, useEffect } from 'react';
import { ShieldCheck, FileText, RefreshCw, X, HelpCircle, CheckCircle2, Waves, Lock, HeartHandshake } from 'lucide-react';

export type LegalDocType = 'guidelines' | 'privacy' | 'terms' | 'refund' | 'security';

interface LegalModalProps {
  isOpen: boolean;
  initialDoc?: LegalDocType;
  onClose: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({
  isOpen,
  initialDoc = 'privacy',
  onClose
}) => {
  const [activeDoc, setActiveDoc] = useState<LegalDocType>(initialDoc);

  useEffect(() => {
    setActiveDoc(initialDoc);
  }, [initialDoc]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-stone-900/40 backdrop-blur-xs wl-modal-enter"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="WaveLink Legal and Security Center"
        className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-3xl bg-white border border-[var(--border-subtle)] text-[#1C1917] shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="p-5 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[#FAF7F2]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-[#2563EB]/10 text-[#2563EB]">
              <Waves size={20} />
            </div>
            <div>
              <h2 className="font-extrabold text-base sm:text-lg text-[#1C1917]">WaveLink Legal &amp; Security Center</h2>
              <p className="text-xs text-[#57534E] font-medium">Plain, Friendly Privacy, Terms &amp; Account Safety</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close legal center"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] p-2 rounded-xl bg-white border border-[var(--border-subtle)] hover:bg-stone-100 text-[#57534E] hover:text-[#1C1917] transition flex items-center justify-center cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-[var(--border-subtle)] bg-[#FAF7F2]/60 px-4 pt-2 gap-2 overflow-x-auto scrollbar-none">
          <button
            onClick={() => setActiveDoc('guidelines')}
            className={`px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition whitespace-nowrap ${
              activeDoc === 'guidelines'
                ? 'border-[#0D9488] text-[#0D9488] bg-[#0D9488]/5'
                : 'border-transparent text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            <HeartHandshake size={15} />
            <span>Community Guidelines</span>
          </button>
          <button
            onClick={() => setActiveDoc('privacy')}
            className={`px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition whitespace-nowrap ${
              activeDoc === 'privacy'
                ? 'border-[#2563EB] text-[#2563EB] bg-[#2563EB]/5'
                : 'border-transparent text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            <ShieldCheck size={15} />
            <span>Privacy Policy</span>
          </button>
          <button
            onClick={() => setActiveDoc('terms')}
            className={`px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition whitespace-nowrap ${
              activeDoc === 'terms'
                ? 'border-[#0D9488] text-[#0D9488] bg-[#0D9488]/5'
                : 'border-transparent text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            <FileText size={15} />
            <span>Terms of Service</span>
          </button>
          <button
            onClick={() => setActiveDoc('security')}
            className={`px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition whitespace-nowrap ${
              activeDoc === 'security'
                ? 'border-[#2563EB] text-[#2563EB] bg-[#2563EB]/5'
                : 'border-transparent text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            <Lock size={15} />
            <span>Security Guide</span>
          </button>
          <button
            onClick={() => setActiveDoc('refund')}
            className={`px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition whitespace-nowrap ${
              activeDoc === 'refund'
                ? 'border-emerald-600 text-emerald-700 bg-emerald-50'
                : 'border-transparent text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            <RefreshCw size={15} />
            <span>Refund Policy</span>
          </button>
        </div>

        {/* Scrollable Document Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 text-xs sm:text-sm text-[#57534E] leading-relaxed bg-white">
          {activeDoc === 'guidelines' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-[#F0FDFA] border border-[#0D9488]/25 text-[#0F766E] text-xs font-medium flex items-center gap-2.5">
                <HeartHandshake size={16} className="text-[#0D9488] shrink-0" />
                <span>WaveLink is built to be respectful, creative, and safe for every age across every language.</span>
              </div>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  1. Zero Tolerance for Abuse, Hate, Sexual Content &amp; Profanity
                </h3>
                <p>
                  Abusive language, hate speech, slurs, harassment, threats, sexual/explicit content, scams, and severe profanity are not allowed anywhere on WaveLink — including posts, comments, replies, chat messages, group names, usernames, bios, hashtags, Sparks, and challenge entries, in any language.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  2. Four-Layer Safety Protection
                </h3>
                <p>
                  Because no single automated filter is perfect, WaveLink combines four layers: (1) instant on-device multilingual filtering, (2) server-side verification and AI review for borderline text, (3) one-time image and video thumbnail safety screening at upload, and (4) community reporting, blocking, muting, and human moderator review.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  3. Sensitive Content &amp; Teen Safety (Under 18)
                </h3>
                <p>
                  Explicit or unsafe media is blocked at upload. Borderline media is blurred behind a &ldquo;Sensitive content &mdash; tap to view&rdquo; screen when your Sensitive Content Filter is ON (default). For accounts marked under 18, the Sensitive Content Filter stays permanently locked ON and borderline media is hidden completely.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  4. Community Reports, Strikes &amp; Fair Appeals
                </h3>
                <p>
                  Any post, comment, message, or profile can be reported in one tap (Abuse, Sexual, Hate, Spam, or Other). Content reported by 3 different members is automatically hidden pending review. Confirmed violations follow a clear strikes ladder: <strong>Strike 1: Warning</strong> &rarr; <strong>Strike 2: 24-hour Mute</strong> &rarr; <strong>Strike 3: 7-day Suspension</strong> &rarr; <strong>Strike 4: Permanent Ban</strong>. If you believe a decision was a mistake, you can submit a short appeal directly in the app for moderator review.
                </p>
              </section>
            </div>
          )}

          {activeDoc === 'privacy' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-[#EEF2FF] border border-[#2563EB]/20 text-[#1E40AF] text-xs font-medium flex items-center gap-2.5">
                <Lock size={16} className="text-[#2563EB] shrink-0" />
                <span>Written in plain language. Compliant with Tanzania Data Protection Act &amp; international privacy standards.</span>
              </div>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  1. Information We Collect
                </h3>
                <p>
                  When you register and use WaveLink, we store your profile information (display name, email address, profile photo), published content (waves, comments, Sparks, video reels), and transaction reference IDs for Mobile Money upgrades.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  2. Online / Offline Presence &amp; Typing Indicators
                </h3>
                <p>
                  To show whether friends are available to chat, WaveLink stores a minimal real-time presence flag (<code>online</code> or <code>offline</code> plus <code>lastChanged</code> timestamp) and temporary chat typing indicators in Firebase Realtime Database. We <strong>never</strong> collect or attach GPS location, IP addresses, or device telemetry to your online status. You can turn off <strong>Show my online status</strong> or <strong>Show last seen</strong>, or limit visibility to <strong>Close Friends Only</strong> or <strong>Nobody</strong> in Settings → Privacy &amp; Security.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  3. Private Chats &amp; Member-Only Access
                </h3>
                <p>
                  Direct messages and group conversations are strictly readable only by their members. Our Firebase Security Rules enforce participant checks so no outside account can read your private conversations.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  4. Zero Sale of Personal Information
                </h3>
                <p>
                  WaveLink never sells, rents, or shares your personal data with data brokers or advertisers.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  5. Google Play Store Data Safety Summary
                </h3>
                <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[var(--border-subtle)] space-y-1.5 text-xs">
                  <p><strong>Data Types:</strong> Account Info (name, @username, photo), User Content (posts, chats, Sparks), and App Activity (ephemeral online/offline status &amp; typing flag).</p>
                  <p><strong>Purpose:</strong> App functionality, messaging delivery, account security, and fraud prevention only.</p>
                  <p><strong>Data Sharing &amp; Encryption:</strong> Encrypted in transit (HTTPS/WSS). Never sold or shared with third-party advertisers.</p>
                  <p><strong>User Control:</strong> Presence visibility can be disabled or restricted in Privacy Settings; accounts can be permanently deleted anytime.</p>
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  6. Delete My Account Anytime
                </h3>
                <p>
                  You are in full control of your data. You can delete any post or comment at any time, or use the <strong>Delete My Account</strong> button in Settings → Password &amp; Security to permanently remove your profile, posts, and sparks.
                </p>
              </section>
            </div>
          )}

          {activeDoc === 'terms' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-[#F0FDFA] border border-[#0D9488]/20 text-[#0F766E] text-xs font-medium flex items-center gap-2.5">
                <FileText size={16} className="text-[#0D9488] shrink-0" />
                <span>Effective Date: 2026. Friendly rules that keep WaveLink welcoming for everyone.</span>
              </div>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#2563EB]" />
                  1. Community Standards &amp; Acceptable Use
                </h3>
                <p>
                  WaveLink is dedicated to positive creative expression. Harassment, hate speech, impersonation, or scams are not allowed. You can report or block any user or post with one tap.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#2563EB]" />
                  2. Content Ownership &amp; Intellectual Property
                </h3>
                <p>
                  You own the photos, videos, Sparks, and music mixes you create and share on WaveLink. By posting publicly, you allow WaveLink to display your content in the community feed and reels.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#2563EB]" />
                  3. Creator Tipping &amp; Platform Fees
                </h3>
                <p>
                  Supporters can send tips to creators via Mobile Money. 90% goes to the creator and a transparent 10% platform maintenance fee covers gateway and server costs.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#2563EB]" />
                  4. Account Governance &amp; Audit Logs
                </h3>
                <p>
                  Every moderation action (warnings, bans, role changes, and verifications) is recorded in a tamper-resistant Admin Audit Log.
                </p>
              </section>
            </div>
          )}

          {activeDoc === 'security' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-[#1E40AF] text-xs font-medium flex items-center gap-2.5">
                <ShieldCheck size={16} className="text-[#2563EB] shrink-0" />
                <span>How we protect your WaveLink account, chats, and payments every day.</span>
              </div>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  1. Never Share Your Password, PIN, or OTP
                </h3>
                <p>
                  WaveLink admins and our automated <strong>WaveLink Support</strong> bot will <strong>NEVER</strong> ask for your password, Mobile Money PIN, OTP code, or card details.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  2. Strong Passwords, Email Verification &amp; Login Lockout
                </h3>
                <p>
                  Accounts require strong passwords (8+ characters with letters and numbers), support email verification and instant password reset emails, and automatically lock out repeated failed login attempts to stop brute-force bots.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  3. XSS Content Sanitization &amp; Server-Verified Uploads
                </h3>
                <p>
                  All posts, comments, bios, and chat messages are sanitized against HTML/script injection. Uploaded media files are checked for safe MIME types and tier size limits (0–4 MB on Free, up to 100 MB on Pro) on both the app and server.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-[#0D9488]" />
                  4. Server-Side Secrets &amp; Rate-Limited AI
                </h3>
                <p>
                  All API keys and payment credentials stay strictly on the backend server. AI and chat routes are rate-limited per user with daily credit caps and Firebase App Check protection.
                </p>
              </section>
            </div>
          )}

          {activeDoc === 'refund' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2.5">
                <RefreshCw size={16} className="text-emerald-600 shrink-0" />
                <span>Fair &amp; Transparent Billing for Mobile Money &amp; Subscriptions.</span>
              </div>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-emerald-600" />
                  1. WaveLink Pro Subscriptions (18,000 TZS / KES 900 / UGX 25,000 per mo)
                </h3>
                <p>
                  Pro memberships unlock 100MB video uploads (compared to 0 KB – 4 MB on Free), 1080p WebRTC calling, and an ad-free experience. Payments are explained for M-Pesa, Mixx by Yas (Tigo Pesa), and Airtel Money. If your wallet was charged multiple times due to a network glitch, or if features failed to activate, we issue a 100% refund within 48 business hours upon verification.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-emerald-600" />
                  2. Post Boosts (2,000 TZS / KES 100 / UGX 2,800)
                </h3>
                <p>
                  Post boosts take effect immediately upon transaction approval via M-Pesa, Mixx by Yas, or Airtel Money, elevating your post into the featured community spotlight. If an unexpected server outage prevents the boost from delivering impressions, your account receives full replacement boost credits.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-emerald-600" />
                  3. Creator Tips (M-Pesa, Mixx by Yas &amp; Airtel Money)
                </h3>
                <p>
                  Tips sent to creators via M-Pesa, Mixx by Yas, or Airtel Money are voluntary tokens of appreciation and are disbursed in near real-time. Once delivered to the creator&apos;s wallet, tips are non-refundable unless verified as unauthorized fraudulent activity.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-extrabold text-[#1C1917] text-sm sm:text-base flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-emerald-600" />
                  4. How to Request a Refund
                </h3>
                <p>
                  Message our <strong>WaveLink Support</strong> bot in Direct Messages or submit a ticket in the Support Desk with your M-Pesa, Mixx by Yas, or Airtel Money transaction reference ID. A human administrator will follow up within 24 hours.
                </p>
              </section>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-[var(--border-subtle)] bg-[#FAF7F2] flex items-center justify-between">
          <span className="text-xs font-medium text-[#57534E]">Questions? Message WaveLink Support in Chats</span>
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0D9488] hover:opacity-95 text-white font-bold text-xs transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export const LegalFooter: React.FC<{ className?: string }> = ({ className = '' }) => {
  const [modalState, setModalState] = useState<{ isOpen: boolean; doc: LegalDocType }>({
    isOpen: false,
    doc: 'privacy'
  });

  const openDoc = (doc: LegalDocType) => {
    setModalState({ isOpen: true, doc });
  };

  return (
    <>
      <footer className={`w-full py-6 px-4 border-t border-[var(--border-subtle)] text-xs text-[#57534E] transition-colors ${className}`}>
        <div className="max-w-4xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="p-1 rounded-lg bg-gradient-to-tr from-[#2563EB] to-[#0D9488] text-white">
              <Waves size={14} />
            </div>
            <span className="font-bold text-[#1C1917]">WaveLink</span>
            <span className="text-[11px] font-bold text-[#57534E]">• Empowering African Creators</span>
          </div>

          <div className="flex items-center gap-4 flex-wrap justify-center font-medium">
            <button
              onClick={() => openDoc('guidelines')}
              className="hover:text-[#2563EB] transition hover:underline"
            >
              Community Guidelines
            </button>
            <span>•</span>
            <button
              onClick={() => openDoc('privacy')}
              className="hover:text-[#2563EB] transition hover:underline"
            >
              Privacy Policy
            </button>
            <span>•</span>
            <button
              onClick={() => openDoc('terms')}
              className="hover:text-[#2563EB] transition hover:underline"
            >
              Terms of Service
            </button>
            <span>•</span>
            <button
              onClick={() => openDoc('security')}
              className="hover:text-[#2563EB] transition hover:underline"
            >
              Security
            </button>
            <span>•</span>
            <button
              onClick={() => openDoc('refund')}
              className="hover:text-[#2563EB] transition hover:underline"
            >
              Refund Policy
            </button>
          </div>
        </div>
      </footer>

      <LegalModal
        isOpen={modalState.isOpen}
        initialDoc={modalState.doc}
        onClose={() => setModalState((prev) => ({ ...prev, isOpen: false }))}
      />
    </>
  );
};
