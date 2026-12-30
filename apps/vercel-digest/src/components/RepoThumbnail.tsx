import { useEffect, useState } from 'react';

interface RepoThumbnailProps {
  primaryUrl: string;
  fallbackAvatarUrl: string;
  fullName: string;
  variant?: 'compact' | 'hero';
  aspectClass?: string;
  sizeClass?: string;
  priority?: boolean;
  hideIfUnavailable?: boolean;
}

function getInitials(fullName: string): string {
  const parts = fullName.split('/');
  const owner = parts[0]?.[0] ?? 'R';
  const repo = parts[1]?.[0] ?? 'A';
  return `${owner}${repo}`.toUpperCase();
}

export function RepoThumbnail({
  primaryUrl,
  fallbackAvatarUrl,
  fullName,
  variant = 'compact',
  aspectClass = 'aspect-[16/9]',
  sizeClass = 'h-12 w-12',
  priority = false,
  hideIfUnavailable = false,
}: RepoThumbnailProps) {
  const hideCompactFallback = variant === 'compact' && hideIfUnavailable;
  const initialSrc = hideCompactFallback ? primaryUrl : primaryUrl || fallbackAvatarUrl;
  const [src, setSrc] = useState(initialSrc);
  const [fellBackToAvatar, setFellBackToAvatar] = useState(false);
  const [failedAll, setFailedAll] = useState(false);

  useEffect(() => {
    setSrc(hideCompactFallback ? primaryUrl : primaryUrl || fallbackAvatarUrl);
    setFellBackToAvatar(false);
    setFailedAll(false);
  }, [primaryUrl, fallbackAvatarUrl, hideCompactFallback]);

  const handleError = () => {
    if (hideCompactFallback) {
      setFailedAll(true);
      return;
    }
    if (src !== fallbackAvatarUrl && fallbackAvatarUrl) {
      setSrc(fallbackAvatarUrl);
      setFellBackToAvatar(true);
    } else {
      setFailedAll(true);
    }
  };

  const isSvg = /\.svg(?:[?#]|$)/i.test(src);

  if (variant === 'hero' && !fellBackToAvatar) {
    if (failedAll || !src) {
      return (
        <div
          aria-hidden="true"
          className={`num-tabular flex w-full items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[14px] font-semibold text-[var(--text-secondary)] ${aspectClass}`}
        >
          {getInitials(fullName)}
        </div>
      );
    }

    return (
      <div
        className={`w-full overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] ${aspectClass}`}
      >
        <img
          src={src}
          alt={`Ảnh minh họa README ${fullName}`}
          loading={priority ? 'eager' : 'lazy'}
          referrerPolicy="no-referrer"
          fetchPriority={priority ? 'high' : 'auto'}
          onError={handleError}
          className={isSvg ? 'h-full w-full object-contain p-2' : 'h-full w-full object-contain'}
        />
      </div>
    );
  }

  if (failedAll || !src) {
    if (hideCompactFallback) {
      return null;
    }
    return (
      <div
        aria-hidden="true"
        className={`num-tabular flex shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] font-semibold text-[var(--text-secondary)] ${sizeClass}`}
      >
        {getInitials(fullName)}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`Ảnh đại diện ${fullName}`}
      loading={priority ? 'eager' : 'lazy'}
      referrerPolicy="no-referrer"
      fetchPriority={priority ? 'high' : 'auto'}
      onError={handleError}
      className={`shrink-0 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] object-contain ${sizeClass}`}
    />
  );
}
