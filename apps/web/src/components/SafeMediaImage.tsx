import { useEffect, useState } from 'react';

export interface SafeMediaImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  containerClassName?: string;
  proxyBase?: string;
  sourceLabel?: string | null;
  hideOnError?: boolean;
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
}

type LoadStage = 'direct' | 'proxy' | 'fallback';

function isHttpsUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^https:\/\//i.test(value.trim());
}

export function SafeMediaImage({
  src,
  alt,
  className = 'h-full w-full object-cover',
  containerClassName = 'h-full w-full',
  proxyBase = '/api/media/proxy',
  sourceLabel,
  hideOnError = false,
  loading = 'lazy',
  fetchPriority,
}: SafeMediaImageProps) {
  const cleanSrc = src?.trim() || '';
  const [stage, setStage] = useState<LoadStage>(() => (cleanSrc ? 'direct' : 'fallback'));

  useEffect(() => {
    setStage(cleanSrc ? 'direct' : 'fallback');
  }, [cleanSrc]);

  if (!cleanSrc || stage === 'fallback') {
    if (hideOnError) return null;
    const label = (sourceLabel || '').trim();
    return (
      <div
        role="img"
        aria-label={alt}
        className={`relative flex select-none flex-col items-center justify-center gap-1.5 overflow-hidden bg-[var(--bg-surface)] text-[var(--text-muted)] ${containerClassName}`}
        style={{
          backgroundImage:
            'radial-gradient(circle at 80% 20%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 62%), linear-gradient(135deg, var(--bg-surface), var(--bg-raised))',
        }}
      >
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="opacity-60"
        >
          <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.25" strokeOpacity="0.45" />
          <path d="M12 12L17.2 6.8" stroke="var(--accent-text)" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M17.2 6.8A7.4 7.4 0 0 0 6.8 6.8" stroke="var(--accent-text)" strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.8" />
          <circle cx="12" cy="12" r="1.75" fill="currentColor" />
        </svg>
        {label && (
          <span className="max-w-[90%] truncate rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)]/80 px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-secondary)]">
            {label}
          </span>
        )}
      </div>
    );
  }

  const resolvedSrc =
    stage === 'proxy' && isHttpsUrl(cleanSrc)
      ? `${proxyBase}?url=${encodeURIComponent(cleanSrc)}`
      : cleanSrc;

  return (
    <div className={`relative overflow-hidden bg-[var(--bg-surface)] ${containerClassName}`}>
      <img
        src={resolvedSrc}
        alt={alt}
        loading={loading}
        decoding="async"
        referrerPolicy="no-referrer"
        fetchPriority={fetchPriority}
        onError={() => {
          if (stage === 'direct' && isHttpsUrl(cleanSrc)) {
            setStage('proxy');
          } else {
            setStage('fallback');
          }
        }}
        className={`block ${className}`}
      />
    </div>
  );
}
