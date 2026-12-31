import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Share2 } from 'lucide-react';
import { trackSafe } from '../analytics';

export type ShareChannel = 'copy' | 'facebook' | 'x' | 'linkedin' | 'telegram' | 'native';

interface SocialShareBarProps {
  url: string;
  title: string;
  summary?: string;
  compact?: boolean;
  onShared?: (channel: ShareChannel) => void;
}

function buildShareLinks(url: string, title: string, summary?: string) {
  const encUrl = encodeURIComponent(url);
  const shareText = summary ? `${title} — ${summary.slice(0, 120)}` : title;
  const encText = encodeURIComponent(shareText);
  return [
    {
      channel: 'facebook' as const,
      label: 'Facebook',
      href: `https://www.facebook.com/sharer/sharer.php?u=${encUrl}`,
    },
    {
      channel: 'x' as const,
      label: 'X / Twitter',
      href: `https://twitter.com/intent/tweet?url=${encUrl}&text=${encText}`,
    },
    {
      channel: 'linkedin' as const,
      label: 'LinkedIn',
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encUrl}`,
    },
    {
      channel: 'telegram' as const,
      label: 'Telegram',
      href: `https://t.me/share/url?url=${encUrl}&text=${encText}`,
    },
  ];
}

export function SocialShareBar({
  url,
  title,
  summary,
  compact = false,
  onShared,
}: SocialShareBarProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const notify = (channel: ShareChannel) => {
    trackSafe('share_article', { channel, url });
    onShared?.(channel);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      notify('copy');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
    setOpen(false);
  };

  const handleNativeShare = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({ title, text: summary ?? title, url });
      notify('native');
      setOpen(false);
    } catch {
      // User cancelled native share sheet
    }
  };

  const links = buildShareLinks(url, title, summary);

  if (compact) {
    return (
      <div ref={wrapRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label="Chia sẻ bài viết"
          title={copied ? 'Đã sao chép liên kết' : 'Chia sẻ bài viết'}
          className="radar-transition-surface inline-flex h-11 w-11 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] sm:h-9 sm:w-auto sm:px-2.5"
        >
          {copied ? (
            <Check size={15} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
          ) : (
            <Share2 size={15} strokeWidth={1.5} className="text-[var(--accent-text)]" />
          )}
          <span className="hidden sm:inline">{copied ? 'Đã chép' : 'Chia sẻ'}</span>
        </button>

        {open && (
          <div
            role="menu"
            aria-label="Tùy chọn chia sẻ"
            className="absolute right-0 z-50 mt-1.5 w-52 overflow-hidden rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-card)] py-1 shadow-xl"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleCopy()}
              className="flex min-h-[44px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] sm:min-h-[36px]"
            >
              {copied ? (
                <Check size={15} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
              ) : (
                <Copy size={15} strokeWidth={1.5} className="text-[var(--text-secondary)]" />
              )}
              <span>{copied ? 'Đã sao chép liên kết' : 'Sao chép liên kết'}</span>
            </button>

            {canNativeShare && (
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleNativeShare()}
                className="flex min-h-[44px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)] sm:min-h-[36px]"
              >
                <Share2 size={15} strokeWidth={1.5} />
                <span>Chia sẻ nhanh...</span>
              </button>
            )}

            <div className="my-1 border-t border-[var(--border-hairline)]" />

            {links.map((item) => (
              <a
                key={item.channel}
                role="menuitem"
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  notify(item.channel);
                  setOpen(false);
                }}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:min-h-[36px]"
              >
                <span>{item.label}</span>
                <ExternalLink size={13} strokeWidth={1.5} className="shrink-0 opacity-70" />
              </a>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Chia sẻ lên mạng xã hội">
      <button
        type="button"
        onClick={() => void handleCopy()}
        className="radar-transition-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] sm:min-h-[36px] sm:text-[12px]"
      >
        {copied ? (
          <Check size={14} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
        ) : (
          <Copy size={14} strokeWidth={1.5} className="text-[var(--text-secondary)]" />
        )}
        <span>{copied ? 'Đã chép link' : 'Copy link'}</span>
      </button>

      {links.map((item) => (
        <a
          key={item.channel}
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => notify(item.channel)}
          className="radar-transition-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:min-h-[36px] sm:text-[12px]"
        >
          <span>{item.label}</span>
        </a>
      ))}

      {canNativeShare && (
        <button
          type="button"
          onClick={() => void handleNativeShare()}
          className="radar-transition-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 text-[13px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)] sm:min-h-[36px] sm:text-[12px]"
        >
          <Share2 size={14} strokeWidth={1.5} />
          <span>Khác...</span>
        </button>
      )}
    </div>
  );
}
