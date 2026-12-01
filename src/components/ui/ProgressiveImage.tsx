import React, { useState } from 'react';
import { getCloudinaryTinyPlaceholderUrl } from '../../utils/mediaStorage';

export interface ProgressiveImageProps
  extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'placeholder'> {
  src: string;
  alt: string;
  aspectRatio?: string;
  placeholderSrc?: string;
  containerClassName?: string;
}

/**
 * Blur-up progressive image component that reserves aspect ratio to eliminate CLS,
 * renders a low-res placeholder immediately, and fades in the sharp image once decoded.
 */
export const ProgressiveImage: React.FC<ProgressiveImageProps> = ({
  src,
  alt,
  aspectRatio,
  placeholderSrc,
  containerClassName = '',
  className = '',
  loading = 'lazy',
  decoding = 'async',
  onLoad,
  onError,
  ...rest
}) => {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const tinyUrl = placeholderSrc || getCloudinaryTinyPlaceholderUrl(src);

  return (
    <div
      className={`relative overflow-hidden bg-[var(--bg-subtle)] ${containerClassName}`}
      style={aspectRatio ? { aspectRatio } : undefined}
    >
      {!loaded && !failed && tinyUrl && tinyUrl !== src && (
        <img
          src={tinyUrl}
          alt=""
          aria-hidden="true"
          decoding="async"
          className="absolute inset-0 w-full h-full object-cover scale-105 blur-md opacity-80 pointer-events-none"
        />
      )}
      {!loaded && !failed && (!tinyUrl || tinyUrl === src) && (
        <div className="absolute inset-0 wl-skeleton rounded-none" aria-hidden="true" />
      )}
      <img
        src={src}
        alt={alt}
        loading={loading}
        decoding={decoding}
        onLoad={(e) => {
          setLoaded(true);
          onLoad?.(e);
        }}
        onError={(e) => {
          setFailed(true);
          onError?.(e);
        }}
        className={`w-full h-full transition-opacity duration-200 ${
          loaded ? 'opacity-100' : 'opacity-0'
        } ${className}`}
        {...rest}
      />
    </div>
  );
};
