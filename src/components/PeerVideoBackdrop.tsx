import React from 'react';

interface PeerVideoBackdropProps {
  /** Latest blurred snapshot captured from the peer's live video feed */
  snapshotUrl: string | null;
  /** Previous snapshot kept briefly underneath for seamless crossfading */
  previousSnapshotUrl?: string | null;
  /** Fallback peer profile image URL when no video snapshot is available yet */
  fallbackPhotoUrl?: string | null;
  /** Whether the fallback photo is a real user photo (not a placeholder/errored) */
  hasRealFallbackPhoto: boolean;
  /** Fired if the fallback photo fails to load */
  onFallbackPhotoError?: () => void;
  /**
   * 'overlay' — ambient full-viewport glow behind the floating call window (desktop/tablet)
   * 'stage'   — blurred background behind the peer video / avatar inside the call stage
   */
  variant: 'overlay' | 'stage';
}

/**
 * Renders an immersive, multi-layer blurred backdrop driven primarily by a live
 * snapshot of the peer's video feed, gracefully falling back to the peer's
 * blurred avatar or the active WaveLink theme gradient before video arrives.
 */
export const PeerVideoBackdrop: React.FC<PeerVideoBackdropProps> = ({
  snapshotUrl,
  previousSnapshotUrl = null,
  fallbackPhotoUrl = null,
  hasRealFallbackPhoto,
  onFallbackPhotoError,
  variant,
}) => {
  const isOverlay = variant === 'overlay';
  const imgModifier = isOverlay
    ? 'wavelink-call-peer-backdrop-img--overlay'
    : 'wavelink-call-peer-backdrop-img--stage';
  const scrimModifier = isOverlay
    ? 'wavelink-call-peer-backdrop-scrim--overlay'
    : 'wavelink-call-peer-backdrop-scrim--stage';

  return (
    <div
      aria-hidden="true"
      className={`wavelink-call-peer-backdrop ${
        isOverlay
          ? 'wavelink-call-peer-backdrop--overlay'
          : 'wavelink-call-peer-backdrop--stage'
      }`}
    >
      {/* Base fallback layer: theme gradient or blurred peer profile photo */}
      {hasRealFallbackPhoto && fallbackPhotoUrl ? (
        <img
          src={fallbackPhotoUrl}
          alt=""
          onError={onFallbackPhotoError}
          className={`wavelink-call-peer-backdrop-img ${imgModifier}`}
        />
      ) : (
        <div className="absolute inset-0 wavelink-call-theme-gradient" />
      )}

      {/* Previous peer video snapshot kept underneath during crossfade */}
      {previousSnapshotUrl && (
        <img
          src={previousSnapshotUrl}
          alt=""
          className={`wavelink-call-peer-backdrop-img ${imgModifier}`}
        />
      )}

      {/* Active blurred peer video snapshot layer */}
      {snapshotUrl && (
        <img
          key={snapshotUrl.slice(-32)}
          src={snapshotUrl}
          alt=""
          className={`wavelink-call-peer-backdrop-img ${imgModifier} wavelink-call-peer-backdrop-img--fade-in`}
        />
      )}

      {/* Subtle cinematic vignette & readability scrim */}
      <div className={`wavelink-call-peer-backdrop-scrim ${scrimModifier}`} />
    </div>
  );
};
