import { useEffect, useMemo, useState } from 'react';

interface RepoThumbnailProps {
  primaryUrl: string;
  fallbackAvatarUrl: string;
  fullName: string;
  variant?: 'compact' | 'hero';
  aspectClass?: string;
  sizeClass?: string;
  priority?: boolean;
  hideIfUnavailable?: boolean;
  viewTransitionName?: string;
}

const PALETTES: ReadonlyArray<[string, string]> = [
  ['#1E293B', '#60A5FA'],
  ['#14332A', '#34D399'],
  ['#2E1065', '#C084FC'],
  ['#3B1F0E', '#FBBF24'],
  ['#172554', '#93C5FD'],
  ['#133337', '#2DD4BF'],
];

function hashIndex(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % PALETTES.length;
}

function getInitials(fullName: string): string {
  const clean = fullName.split('/').pop() ?? fullName;
  const letters = clean.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase();
  return letters || 'TR';
}

export function RepoThumbnail({
  primaryUrl,
  fallbackAvatarUrl,
  fullName,
  variant = 'compact',
  aspectClass = 'aspect-[16/9]',
  sizeClass = 'h-14 w-14',
  priority = false,
  hideIfUnavailable = false,
  viewTransitionName,
}: RepoThumbnailProps) {
  const initialSrc = primaryUrl || fallbackAvatarUrl;
  const [src, setSrc] = useState(initialSrc);
  const [failedAll, setFailedAll] = useState(!initialSrc);

  useEffect(() => {
    const next = primaryUrl || fallbackAvatarUrl;
    setSrc(next);
    setFailedAll(!next);
  }, [primaryUrl, fallbackAvatarUrl]);

  const [bg, fg] = useMemo(() => PALETTES[hashIndex(fullName)], [fullName]);
  const initials = useMemo(() => getInitials(fullName), [fullName]);
  const vtStyle = viewTransitionName
    ? ({ viewTransitionName } as React.CSSProperties)
    : undefined;

  const handleError = () => {
    if (src !== fallbackAvatarUrl && fallbackAvatarUrl) {
      setSrc(fallbackAvatarUrl);
    } else {
      setFailedAll(true);
    }
  };

  if (variant === 'hero') {
    if (failedAll || !src) {
      return (
        <div
          role="img"
          aria-label={fullName}
          style={{
            background: `linear-gradient(135deg, ${bg}, ${bg}dd)`,
            ...vtStyle,
          }}
          className={`grid w-full place-items-center overflow-hidden rounded-[var(--r-card)] ${aspectClass}`}
        >
          <span style={{ color: fg }} className="text-4xl font-bold tracking-tight opacity-90">
            {initials}
          </span>
        </div>
      );
    }

    return (
      <div
        style={vtStyle}
        className={`w-full overflow-hidden rounded-[var(--r-card)] bg-[var(--bg-raised)] ${aspectClass}`}
      >
        <img
          src={src}
          alt={`Ảnh minh họa ${fullName}`}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          fetchPriority={priority ? 'high' : 'auto'}
          onError={handleError}
          className="block h-full w-full object-cover"
        />
      </div>
    );
  }

  if (failedAll || !src) {
    if (hideIfUnavailable) {
      return (
        <div
          role="img"
          aria-label={fullName}
          style={{
            background: `linear-gradient(135deg, ${bg}, ${bg}dd)`,
            ...vtStyle,
          }}
          className={`grid shrink-0 place-items-center overflow-hidden rounded-[var(--r-chip)] ${sizeClass}`}
        >
          <span style={{ color: fg }} className="text-sm font-bold tracking-tight">
            {initials}
          </span>
        </div>
      );
    }
    return (
      <div
        role="img"
        aria-label={fullName}
        style={{
          background: `linear-gradient(135deg, ${bg}, ${bg}dd)`,
          ...vtStyle,
        }}
        className={`grid shrink-0 place-items-center overflow-hidden rounded-[var(--r-chip)] ${sizeClass}`}
      >
        <span style={{ color: fg }} className="text-sm font-bold tracking-tight">
          {initials}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`Ảnh minh họa ${fullName}`}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      fetchPriority={priority ? 'high' : 'auto'}
      onError={handleError}
      style={vtStyle}
      className={`block shrink-0 rounded-[var(--r-chip)] bg-[var(--bg-raised)] object-cover ${sizeClass}`}
    />
  );
}
