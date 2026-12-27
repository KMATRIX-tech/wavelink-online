import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

/**
 * NOTE ON SCREENSHOTS:
 * A web application running inside a browser CANNOT fully prevent OS-level or
 * hardware screenshots, screen recordings, or photos taken with another device.
 * This viewer applies all practical web-side deterrents (no plain <img> tag,
 * canvas/CSS-background rendering, contextmenu/drag/callout blocking, a faint
 * moving viewer @username watermark, and hiding the photo when the tab/window
 * loses visibility or focus).
 */

export interface ProfilePhotoViewerTarget {
  src: string;
  alt?: string;
  displayName?: string;
}

interface ProfilePhotoViewerContextValue {
  openPhotoViewer: (target: ProfilePhotoViewerTarget) => void;
  closePhotoViewer: () => void;
}

const ProfilePhotoViewerContext = createContext<ProfilePhotoViewerContextValue>({
  openPhotoViewer: () => {},
  closePhotoViewer: () => {}
});

export function useProfilePhotoViewer(): ProfilePhotoViewerContextValue {
  return useContext(ProfilePhotoViewerContext);
}

interface ProfilePhotoViewerProviderProps {
  viewerUsername?: string;
  children: React.ReactNode;
}

const WATERMARK_SLOTS = [0, 1, 2, 3, 4, 5];

export const ProfilePhotoViewerProvider: React.FC<ProfilePhotoViewerProviderProps> = ({
  viewerUsername,
  children
}) => {
  const [target, setTarget] = useState<ProfilePhotoViewerTarget | null>(null);
  const openPhotoViewer = useCallback((next: ProfilePhotoViewerTarget) => {
    if (!next?.src) return;
    setTarget(next);
  }, []);
  const closePhotoViewer = useCallback(() => {
    setTarget(null);
  }, []);

  const watermarkLabel = (() => {
    const clean = String(viewerUsername || '').trim().replace(/^@+/, '');
    return clean ? `@${clean}` : '@kelyx';
  })();

  return (
    <ProfilePhotoViewerContext.Provider value={{ openPhotoViewer, closePhotoViewer }}>
      {children}
      {target && (
        <ProtectedPhotoOverlay
          target={target}
          watermarkLabel={watermarkLabel}
          onClose={closePhotoViewer}
        />
      )}
    </ProfilePhotoViewerContext.Provider>
  );
};

interface ProtectedPhotoOverlayProps {
  target: ProfilePhotoViewerTarget;
  watermarkLabel: string;
  onClose: () => void;
}

const ProtectedPhotoOverlay: React.FC<ProtectedPhotoOverlayProps> = ({
  target,
  watermarkLabel,
  onClose
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [renderMode, setRenderMode] = useState<'canvas' | 'css-bg'>('canvas');
  const [canvasReady, setCanvasReady] = useState(false);
  const [isObscured, setIsObscured] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState !== 'visible' : false
  );

  // Transform state (pinch zoom, pan, swipe down to close)
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragDownY, setDragDownY] = useState(0);
  const [isGesturing, setIsGesturing] = useState(false);

  const pinchStartRef = useRef<{ dist: number; startScale: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);
  const swipeDownRef = useRef<{ y: number; x: number; moved: boolean } | null>(null);
  const lastTapAtRef = useRef<number>(0);

  // Draw the photo onto a <canvas> (no plain <img> in the DOM).
  // Falls back to a CSS background-image div if cross-origin headers block canvas drawing.
  useEffect(() => {
    let cancelled = false;
    setCanvasReady(false);
    setRenderMode('canvas');
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setDragDownY(0);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';

    img.onload = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) {
        setRenderMode('css-bg');
        return;
      }
      const maxDim = 1280;
      const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round((img.naturalWidth || 512) * ratio));
      const h = Math.max(1, Math.round((img.naturalHeight || 512) * ratio));
      canvas.width = w;
      canvas.height = h;
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setRenderMode('css-bg');
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        setCanvasReady(true);
      } catch {
        setRenderMode('css-bg');
      }
    };

    img.onerror = () => {
      if (!cancelled) {
        setRenderMode('css-bg');
      }
    };

    img.src = target.src;

    return () => {
      cancelled = true;
    };
  }, [target.src]);

  // Hide/obscure picture whenever the page loses visibility or window focus
  useEffect(() => {
    const handleVisibility = () => {
      setIsObscured(document.visibilityState !== 'visible');
    };
    const handleBlur = () => setIsObscured(true);
    const handleFocus = () => setIsObscured(document.visibilityState !== 'visible');
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('pagehide', handleBlur);
    window.addEventListener('keydown', handleKey);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('pagehide', handleBlur);
      window.removeEventListener('keydown', handleKey);
    };
  }, [onClose]);

  const getTouchDist = (t1: React.Touch, t2: React.Touch) =>
    Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  const handleTouchStart = (e: React.TouchEvent) => {
    setIsGesturing(true);
    if (e.touches.length === 2) {
      swipeDownRef.current = null;
      panStartRef.current = null;
      pinchStartRef.current = {
        dist: getTouchDist(e.touches[0], e.touches[1]),
        startScale: scale
      };
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      if (scale > 1.02) {
        panStartRef.current = {
          x: t.clientX,
          y: t.clientY,
          startX: offset.x,
          startY: offset.y
        };
      } else {
        swipeDownRef.current = { y: t.clientY, x: t.clientX, moved: false };
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartRef.current) {
      const nextDist = getTouchDist(e.touches[0], e.touches[1]);
      const ratio = nextDist / Math.max(1, pinchStartRef.current.dist);
      const nextScale = Math.max(1, Math.min(4, pinchStartRef.current.startScale * ratio));
      setScale(nextScale);
      if (nextScale <= 1.02) setOffset({ x: 0, y: 0 });
      return;
    }

    if (e.touches.length === 1 && panStartRef.current && scale > 1.02) {
      const t = e.touches[0];
      const dx = t.clientX - panStartRef.current.x;
      const dy = t.clientY - panStartRef.current.y;
      setOffset({
        x: Math.max(-280, Math.min(280, panStartRef.current.startX + dx)),
        y: Math.max(-280, Math.min(280, panStartRef.current.startY + dy))
      });
      return;
    }

    if (e.touches.length === 1 && swipeDownRef.current && scale <= 1.02) {
      const t = e.touches[0];
      const dy = t.clientY - swipeDownRef.current.y;
      const dx = Math.abs(t.clientX - swipeDownRef.current.x);
      if (dy > 6 || dx > 6) {
        swipeDownRef.current.moved = true;
      }
      if (dy > 0 && dy > dx * 0.8) {
        setDragDownY(Math.min(280, dy));
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length === 0) {
      setIsGesturing(false);
    }

    if (pinchStartRef.current && e.touches.length < 2) {
      pinchStartRef.current = null;
      if (scale <= 1.04) {
        setScale(1);
        setOffset({ x: 0, y: 0 });
      }
      return;
    }

    if (panStartRef.current) {
      panStartRef.current = null;
      return;
    }

    if (swipeDownRef.current) {
      const wasMoved = swipeDownRef.current.moved;
      swipeDownRef.current = null;
      if (dragDownY >= 90) {
        onClose();
        return;
      }
      setDragDownY(0);

      if (!wasMoved) {
        const now = Date.now();
        if (now - lastTapAtRef.current < 260) {
          lastTapAtRef.current = 0;
          setScale((s) => (s > 1.2 ? 1 : 2.1));
          setOffset({ x: 0, y: 0 });
        } else {
          lastTapAtRef.current = now;
        }
      }
    }
  };

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget && scale <= 1.02) {
      onClose();
    }
  };

  const opacity = Math.max(0.4, 1 - dragDownY / 360);
  const blockEvent = (e: React.SyntheticEvent) => {
    e.preventDefault();
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={target.displayName ? `${target.displayName}'s profile picture` : 'Profile picture viewer'}
      className="fixed inset-0 z-[10050] bg-black flex flex-col items-center justify-center overflow-hidden select-none touch-none"
      style={{
        opacity,
        WebkitTouchCallout: 'none',
        userSelect: 'none'
      }}
      onClick={handleBackdropClick}
      onContextMenu={blockEvent}
      onDragStart={blockEvent}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* Top close bar */}
      <div className="fixed top-0 inset-x-0 z-30 flex items-center justify-between px-4 pt-4 pb-3 safe-area-top pointer-events-none">
        <div className="min-w-0 pr-3">
          {target.displayName && (
            <p className="text-sm font-bold text-white/90 truncate drop-shadow">
              {target.displayName}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close photo viewer"
          className="pointer-events-auto w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer transition"
        >
          <X size={20} />
        </button>
      </div>

      {/* Protected image stage (Canvas or CSS background-image fallback, never a plain <img>) */}
      <div
        onClick={(e) => {
          if (scale <= 1.02) {
            e.stopPropagation();
            onClose();
          }
        }}
        className="relative w-full h-full flex items-center justify-center overflow-hidden"
        style={{
          transform: `translate3d(${offset.x}px, ${offset.y + dragDownY}px, 0) scale(${scale})`,
          transition: isGesturing ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
          WebkitTouchCallout: 'none',
          userSelect: 'none'
        }}
      >
        {renderMode === 'canvas' ? (
          <canvas
            ref={canvasRef}
            draggable={false}
            onContextMenu={blockEvent}
            onDragStart={blockEvent}
            aria-label={target.alt || 'Profile photo'}
            className={`max-w-[96vw] max-h-[82dvh] object-contain pointer-events-none transition-opacity duration-150 ${
              canvasReady && !isObscured ? 'opacity-100' : 'opacity-0'
            }`}
            style={{
              WebkitTouchCallout: 'none',
              userSelect: 'none'
            }}
          />
        ) : (
          <div
            role="img"
            aria-label={target.alt || 'Profile photo'}
            draggable={false}
            onContextMenu={blockEvent}
            onDragStart={blockEvent}
            className={`w-[94vw] h-[78dvh] bg-center bg-no-repeat bg-contain pointer-events-none transition-opacity duration-150 ${
              isObscured ? 'opacity-0' : 'opacity-100'
            }`}
            style={{
              backgroundImage: `url("${target.src.replace(/"/g, '%22')}")`,
              WebkitTouchCallout: 'none',
              userSelect: 'none'
            }}
          />
        )}

        {/* Transparent interaction shield to block long-press save menus on mobile */}
        <div
          aria-hidden="true"
          draggable={false}
          onContextMenu={blockEvent}
          onDragStart={blockEvent}
          className="absolute inset-0 z-10 pointer-events-auto"
          style={{
            background: 'transparent',
            WebkitTouchCallout: 'none',
            userSelect: 'none'
          }}
        />

        {/* Faint moving watermark of the viewer's @username */}
        {!isObscured && (
          <div
            aria-hidden="true"
            className="absolute inset-0 z-20 pointer-events-none overflow-hidden flex flex-col justify-around"
          >
            {WATERMARK_SLOTS.map((idx) => (
              <div
                key={idx}
                className="lyx-watermark-drift whitespace-nowrap text-white/[0.15] font-extrabold text-lg sm:text-2xl tracking-widest -rotate-12"
                style={{
                  animationDelay: `${idx * -2.2}s`
                }}
              >
                {`${watermarkLabel}    •    ${watermarkLabel}    •    ${watermarkLabel}    •    ${watermarkLabel}`}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Blackout curtain when tab/app loses visibility or focus */}
      {isObscured && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-black backdrop-blur-2xl flex items-center justify-center"
        />
      )}

      {/* Subtle footer hint */}
      <div className="fixed bottom-4 inset-x-0 z-30 text-center pointer-events-none safe-area-bottom">
        <p className="text-[11px] font-medium text-white/50">
          Pinch to zoom · Tap or swipe down to close
        </p>
      </div>
    </div>,
    document.body
  );
};
