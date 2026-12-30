import { useEffect, useState } from 'react';
import { Check, Copy, Heart, Loader2, Rss, Send, X } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

const VCB_BANK = 'Vietcombank (VCB)';
const VCB_ACCOUNT = '9372836666';
const VCB_NAME = 'HÀ MẠNH TUẤN';
const VIETQR_URL =
  'https://img.vietqr.io/image/VCB-9372836666-compact2.png?accountName=HA%20MANH%20TUAN&addInfo=Ung%20ho%20T-Radar';

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function SiteFooter({
  endpoint = '/api/shoutout',
  page = 'home',
  showRssLinks = false,
  showDonate = true,
  showShoutout = true,
  maxWidthClass = 'max-w-[1280px]',
}: {
  endpoint?: string;
  page?: string;
  showRssLinks?: boolean;
  showDonate?: boolean;
  showShoutout?: boolean;
  maxWidthClass?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [qrZoom, setQrZoom] = useState(false);
  const [qrFailed, setQrFailed] = useState(false);

  const [author, setAuthor] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!qrZoom) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQrZoom(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [qrZoom]);

  const handleCopyAccount = () => {
    void copyTextSafe(VCB_ACCOUNT).then((ok) => {
      if (ok) {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      }
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (trimmed.length < 2) {
      setStatus({ kind: 'error', text: 'Vui lòng nhập tối thiểu 2 ký tự.' });
      return;
    }
    setSubmitting(true);
    setStatus(null);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          author: author.trim() || undefined,
          message: trimmed,
          page,
          website,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setStatus({ kind: 'error', text: json.error || `Gửi thất bại (HTTP ${res.status}).` });
        return;
      }
      setMessage('');
      setStatus({ kind: 'ok', text: 'Cảm ơn bạn! Góp ý nhanh đã được gửi tới tác giả.' });
    } catch {
      setStatus({ kind: 'error', text: 'Không kết nối được máy chủ. Vui lòng thử lại.' });
    } finally {
      setSubmitting(false);
    }
  };

  const colCount = 1 + (showDonate ? 1 : 0) + (showShoutout ? 1 : 0);
  const gridColsClass =
    colCount === 3 ? 'md:grid-cols-3' : colCount === 2 ? 'md:grid-cols-2' : 'md:grid-cols-1';

  return (
    <footer className="mt-8 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]">
      <div className={`mx-auto grid ${maxWidthClass} grid-cols-1 gap-6 px-4 pt-6 pb-[calc(env(safe-area-inset-bottom,0px)+96px)] md:pb-6 ${gridColsClass}`}>
        <div className="space-y-2.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
            <BrandLogo size={20} />
            <span>© 2026 Radar Công Nghệ · T-Radar</span>
          </div>
          <p>
            Biên tập &amp; phát triển bởi <strong className="text-[var(--text-primary)]">{VCB_NAME}</strong>.
            Tổng hợp tin AI quốc tế, Việt Nam &amp; kho repo nguồn mở mỗi sáng.
          </p>
          <p className="inline-flex items-start gap-1.5 text-[var(--text-muted)]">
            <Heart size={13} className="mt-0.5 shrink-0 text-[var(--sem-danger)]" />
            <span>
              Cảm ơn bạn đã theo dõi và ủng hộ dự án duy trì máy chủ AI, hạ tầng quét tin miễn phí cho cộng đồng.
            </span>
          </p>
          {showRssLinks && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0 pt-1">
              <a
                href="/feed.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="-my-1.5 inline-flex min-h-[44px] min-w-[44px] items-center gap-1 px-2 text-[12px] text-[var(--accent-text)] hover:underline md:my-0 md:min-h-[32px] md:min-w-0 md:px-0"
              >
                <Rss size={13} strokeWidth={1.5} />
                <span>RSS Repo</span>
              </a>
              <a
                href="/news-feed.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="-my-1.5 inline-flex min-h-[44px] min-w-[44px] items-center gap-1 px-2 text-[12px] text-[var(--accent-text)] hover:underline md:my-0 md:min-h-[32px] md:min-w-0 md:px-0"
              >
                <Rss size={13} strokeWidth={1.5} />
                <span>RSS Tin AI</span>
              </a>
              <a
                href="/news-feed.json"
                target="_blank"
                rel="noopener noreferrer"
                className="-my-1.5 inline-flex min-h-[44px] min-w-[44px] items-center px-2 text-[12px] text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:underline md:my-0 md:min-h-[32px] md:min-w-0 md:px-0"
              >
                <span>JSON Feed</span>
              </a>
              <a
                href="/llms.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="-my-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-2.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:underline md:my-0 md:min-h-[32px] md:min-w-0 md:px-0"
              >
                <span>llms.txt</span>
              </a>
            </div>
          )}
        </div>

        {showDonate && (
        <div className="space-y-2">
          <div className="text-[13px] font-semibold text-[var(--text-primary)]">
            Ủng hộ cà phê (Donate)
          </div>
          <div className="flex items-start gap-3">
            {!qrFailed ? (
              <button
                type="button"
                onClick={() => setQrZoom(true)}
                title="Bấm để phóng to mã VietQR"
                className="shrink-0 overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-white p-1 hover:border-[var(--accent-border)]"
              >
                <img
                  src={VIETQR_URL}
                  alt={`QR Vietcombank ${VCB_ACCOUNT} - ${VCB_NAME}`}
                  loading="lazy"
                  onError={() => setQrFailed(true)}
                  className="h-[92px] w-[92px] object-contain"
                />
              </button>
            ) : (
              <div className="flex h-[100px] w-[100px] shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2 text-center text-[10.5px] text-[var(--text-muted)]">
                Mã QR tạm không tải được
              </div>
            )}

            <div className="min-w-0 space-y-1 text-[12px]">
              <div className="text-[var(--text-secondary)]">{VCB_BANK}</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="num-tabular text-[14px] font-bold text-[var(--text-primary)]">
                  {VCB_ACCOUNT}
                </span>
                <button
                  type="button"
                  onClick={handleCopyAccount}
                  aria-label="Sao chép số tài khoản"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] md:min-h-[28px] md:px-2 md:text-[11px]"
                >
                  {copied ? <Check size={11} className="text-[var(--sem-positive)]" /> : <Copy size={11} />}
                  <span>{copied ? 'Đã copy' : 'Copy'}</span>
                </button>
              </div>
              <div className="font-semibold text-[var(--text-primary)]">{VCB_NAME}</div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Đóng góp duy trì hạ tầng — hoàn toàn độc lập với điểm số và xếp hạng.
              </p>
            </div>
          </div>
        </div>
        )}

        {showShoutout && (
        <form onSubmit={handleSubmit} className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`shoutout-msg-${page}`}
              className="text-[13px] font-semibold text-[var(--text-primary)]"
            >
              Shoutout · Góp ý nhanh
            </label>
            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
              {message.length}/200
            </span>
          </div>

          <input
            type="text"
            value={author}
            maxLength={40}
            onChange={(e) => setAuthor(e.target.value)}
            placeholder="Tên / biệt danh (tùy chọn)"
            aria-label="Tên hoặc biệt danh"
            className="h-11 md:h-8 w-full rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[16px] lg:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />

          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            className="hidden"
            aria-hidden="true"
          />

          <textarea
            id={`shoutout-msg-${page}`}
            rows={2}
            maxLength={200}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              if (status) setStatus(null);
            }}
            placeholder="Nhắn nhanh, báo lỗi hoặc đề xuất nguồn tin mới (tối đa 200 chữ)..."
            className="w-full resize-none rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-2 text-[16px] lg:text-[13px] leading-snug text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />

          <div className="flex items-center justify-between gap-2">
            <span
              className={`min-w-0 flex-1 truncate text-[11.5px] ${
                status?.kind === 'ok'
                  ? 'text-[var(--sem-positive)]'
                  : status?.kind === 'error'
                    ? 'text-[var(--sem-danger)]'
                    : 'text-[var(--text-muted)]'
              }`}
              title={status?.text}
            >
              {status ? status.text : 'Gửi riêng tới tác giả · Không công khai'}
            </span>
            <button
              type="submit"
              data-cta-anchor="shoutout-submit"
              disabled={submitting || message.trim().length < 2}
              className="radar-transition-surface inline-flex h-11 md:h-8 shrink-0 items-center gap-1.5 rounded-[7px] bg-[var(--btn-primary-bg)] px-4 md:px-3 text-[13px] md:text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
            >
              {submitting ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              <span>Gửi</span>
            </button>
          </div>
        </form>
        )}
      </div>

      {qrZoom && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mã VietQR Vietcombank"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQrZoom(false);
          }}
        >
          <div className="w-full max-w-xs space-y-3 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-4 text-center shadow-xl">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-semibold text-[var(--text-primary)]">{VCB_BANK}</span>
              <button
                type="button"
                onClick={() => setQrZoom(false)}
                aria-label="Đóng QR"
                className="inline-flex h-11 w-11 md:h-8 md:w-8 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              >
                <X size={16} />
              </button>
            </div>
            <div className="mx-auto w-fit rounded-[10px] bg-white p-2">
              <img src={VIETQR_URL} alt={`QR Vietcombank ${VCB_ACCOUNT}`} className="h-56 w-56 object-contain" />
            </div>
            <div className="space-y-0.5 text-[13px]">
              <div className="num-tabular text-[16px] font-bold text-[var(--text-primary)]">{VCB_ACCOUNT}</div>
              <div className="font-medium text-[var(--text-secondary)]">{VCB_NAME}</div>
            </div>
          </div>
        </div>
      )}
    </footer>
  );
}
