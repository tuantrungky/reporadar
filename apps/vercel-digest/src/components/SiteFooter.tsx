import { useEffect, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Heart,
  Landmark,
  Loader2,
  MessageSquarePlus,
  Rss,
  Send,
  X,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';

const VCB_BANK = 'Vietcombank (VCB)';
const VCB_ACCOUNT = '9372836666';
const VCB_NAME = 'HÀ MẠNH TUẤN';
const VIETQR_URL =
  'https://img.vietqr.io/image/VCB-9372836666-compact2.png?accountName=HA%20MANH%20TUAN&addInfo=Ung%20ho%20T-Radar';

const VN_BANK_APPS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'vcb', label: 'Vietcombank' },
  { id: 'tcb', label: 'Techcombank' },
  { id: 'mb', label: 'MB Bank' },
  { id: 'bidv', label: 'BIDV' },
  { id: 'icb', label: 'VietinBank' },
  { id: 'tpb', label: 'TPBank' },
  { id: 'acb', label: 'ACB' },
  { id: 'vpb', label: 'VPBank' },
  { id: 'stb', label: 'Sacombank' },
  { id: 'momo', label: 'MoMo' },
];

function buildVietQrDeeplink(appId: string): string {
  const params = new URLSearchParams({
    app: appId,
    ba: `${VCB_ACCOUNT}@vcb`,
    tn: 'Ung ho T-Radar',
  });
  return `https://dl.vietqr.io/pay?${params.toString()}`;
}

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
  const [selectedBank, setSelectedBank] = useState<string>('vcb');

  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileSheetTab, setMobileSheetTab] = useState<'donate' | 'shoutout'>(
    showDonate ? 'donate' : 'shoutout',
  );

  const [author, setAuthor] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!qrZoom && !mobileSheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setQrZoom(false);
        setMobileSheetOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [qrZoom, mobileSheetOpen]);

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

  const bankTransferBlock = (
    <div className="space-y-2 rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5">
      <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
        <Landmark size={13} strokeWidth={1.6} />
        <span>Chuyển khoản nhanh qua app ngân hàng</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Chọn ứng dụng ngân hàng"
          value={selectedBank}
          onChange={(e) => setSelectedBank(e.target.value)}
          className="h-11 xl:h-9 min-w-[140px] flex-1 rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[15px] xl:text-[13px] text-[var(--text-primary)]"
        >
          {VN_BANK_APPS.map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </select>
        <a
          href={buildVietQrDeeplink(selectedBank)}
          target="_blank"
          rel="noopener noreferrer"
          className="radar-transition-surface inline-flex min-h-[44px] xl:min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-[var(--r-chip)] bg-[var(--btn-primary-bg)] px-3.5 text-[13px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
        >
          <span>Mở app chuyển khoản</span>
          <ExternalLink size={13} strokeWidth={1.75} />
        </a>
      </div>
    </div>
  );

  const shoutoutForm = (idSuffix: string) => (
    <form onSubmit={handleSubmit} className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={`shoutout-msg-${page}-${idSuffix}`}
          className="text-[13px] font-semibold text-[var(--text-primary)]"
        >
          Góp ý nhanh
        </label>
        <span className="tnum text-[11.5px] text-[var(--text-muted)]">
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
        className="h-11 xl:h-9 w-full rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[16px] xl:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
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
        id={`shoutout-msg-${page}-${idSuffix}`}
        rows={3}
        maxLength={200}
        value={message}
        onChange={(e) => {
          setMessage(e.target.value);
          if (status) setStatus(null);
        }}
        placeholder="Nhắn nhanh, báo lỗi hoặc đề xuất nguồn tin mới (tối đa 200 chữ)..."
        className="min-h-[84px] w-full resize-none overflow-y-auto rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2 text-[16px] xl:text-[13px] leading-snug text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={`min-w-0 flex-1 text-[11.5px] leading-snug ${
            status?.kind === 'ok'
              ? 'text-[var(--sem-positive)]'
              : status?.kind === 'error'
                ? 'text-[var(--sem-danger)]'
                : 'text-[var(--text-muted)]'
          }`}
        >
          {status ? status.text : 'Gửi riêng tới tác giả · Không công khai'}
        </span>
        <button
          type="submit"
          data-cta-anchor="shoutout-submit"
          disabled={submitting || message.trim().length < 2}
          className="radar-transition-surface inline-flex min-h-[44px] min-w-[44px] xl:min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-[var(--r-chip)] bg-[var(--btn-primary-bg)] px-4 xl:px-3 text-[13px] xl:text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
        >
          {submitting ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
          <span>Gửi</span>
        </button>
      </div>
    </form>
  );

  return (
    <footer className="mt-8 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]">
      {/* Mobile (< md): Compact 1-screen footer with single "Ủng hộ & Góp ý ›" row opening bottom sheet */}
      <div className="mx-auto max-w-[1280px] space-y-3.5 px-4 pt-5 pb-[calc(env(safe-area-inset-bottom,0px)+92px)] md:hidden">
        <div className="space-y-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
            <BrandLogo size={20} />
            <span>© 2026 Radar Công Nghệ · T-Radar</span>
          </div>
          <p className="text-[var(--text-muted)]">
            Tổng hợp tin AI quốc tế, Việt Nam &amp; kho repo nguồn mở mỗi sáng.
          </p>
        </div>

        {(showDonate || showShoutout) && (
          <button
            type="button"
            onClick={() => {
              setMobileSheetTab(showDonate ? 'donate' : 'shoutout');
              setMobileSheetOpen(true);
            }}
            className="pressable flex min-h-[48px] w-full items-center justify-between gap-3 rounded-[var(--r-card)] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-2.5 text-left"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Heart size={16} className="shrink-0 text-[var(--sem-danger)]" />
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold text-[var(--text-primary)]">
                  {showDonate && showShoutout
                    ? 'Ủng hộ & Góp ý'
                    : showDonate
                      ? 'Ủng hộ cà phê (VietQR)'
                      : 'Góp ý nhanh'}
                </span>
                <span className="block truncate text-[11.5px] text-[var(--text-muted)]">
                  Chuyển khoản nhanh, mã QR hoặc gửi tin nhắn tới tác giả
                </span>
              </span>
            </span>
            <ChevronRight size={18} className="shrink-0 text-[var(--text-muted)]" />
          </button>
        )}

        {showRssLinks && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <a
              href="/feed.xml"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 px-1.5 text-[12px] text-[var(--accent-text)] hover:underline"
            >
              <Rss size={13} strokeWidth={1.5} />
              <span>RSS Repo</span>
            </a>
            <a
              href="/news-feed.xml"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 px-1.5 text-[12px] text-[var(--accent-text)] hover:underline"
            >
              <Rss size={13} strokeWidth={1.5} />
              <span>RSS Tin AI</span>
            </a>
            <a
              href="/news-feed.json"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] min-w-[44px] items-center px-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:underline"
            >
              <span>JSON Feed</span>
            </a>
            <a
              href="/llms.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] min-w-[44px] items-center px-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:underline"
            >
              <span>llms.txt</span>
            </a>
          </div>
        )}
      </div>

      {/* Tablet/Desktop (md+): Full editorial 3-column footer with >=44px iPad touch targets */}
      <div
        className={`mx-auto hidden ${maxWidthClass} grid-cols-1 gap-6 px-4 py-6 md:grid ${gridColsClass}`}
      >
        <div className="space-y-2.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
            <BrandLogo size={20} />
            <span>© 2026 Radar Công Nghệ · T-Radar</span>
          </div>
          <p>
            Biên tập &amp; phát triển bởi <strong className="text-[var(--text-primary)]">T-Radar</strong>.
            Tổng hợp tin AI quốc tế, Việt Nam &amp; kho repo nguồn mở mỗi sáng.
          </p>
          <p className="inline-flex items-start gap-1.5 text-[var(--text-muted)]">
            <Heart size={13} className="mt-0.5 shrink-0 text-[var(--sem-danger)]" />
            <span>
              Cảm ơn bạn đã theo dõi và ủng hộ dự án duy trì máy chủ AI, hạ tầng quét tin miễn phí cho cộng đồng.
            </span>
          </p>
          {showRssLinks && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
              <a
                href="/feed.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] min-w-[44px] xl:min-h-[32px] xl:min-w-0 items-center gap-1 whitespace-nowrap text-[12px] text-[var(--accent-text)] hover:underline"
              >
                <Rss size={13} strokeWidth={1.5} />
                <span>RSS Repo</span>
              </a>
              <a
                href="/news-feed.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] min-w-[44px] xl:min-h-[32px] xl:min-w-0 items-center gap-1 whitespace-nowrap text-[12px] text-[var(--accent-text)] hover:underline"
              >
                <Rss size={13} strokeWidth={1.5} />
                <span>RSS Tin AI</span>
              </a>
              <a
                href="/news-feed.json"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] min-w-[44px] xl:min-h-[32px] xl:min-w-0 items-center whitespace-nowrap text-[12px] text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:underline"
              >
                <span>JSON Feed</span>
              </a>
              <a
                href="/llms.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] min-w-[44px] xl:min-h-[32px] xl:min-w-0 items-center whitespace-nowrap text-[12px] text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:underline"
              >
                <span>llms.txt</span>
              </a>
            </div>
          )}
        </div>

        {showDonate && (
          <div className="space-y-2.5">
            <div className="text-[13px] font-semibold text-[var(--text-primary)]">
              Ủng hộ cà phê (Donate)
            </div>
            <div className="flex items-start gap-3">
              {!qrFailed ? (
                <button
                  type="button"
                  onClick={() => setQrZoom(true)}
                  title="Bấm để phóng to mã VietQR hoặc chọn ngân hàng"
                  className="min-h-[44px] min-w-[44px] shrink-0 overflow-hidden rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-white p-1 hover:border-[var(--accent-border)]"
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
                <div className="flex h-[100px] w-[100px] shrink-0 items-center justify-center rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2 text-center text-[10.5px] text-[var(--text-muted)]">
                  Mã QR tạm không tải được
                </div>
              )}

              <div className="min-w-0 space-y-1 text-[12px]">
                <div className="text-[var(--text-secondary)]">{VCB_BANK}</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="tnum text-[14px] font-bold text-[var(--text-primary)]">
                    {VCB_ACCOUNT}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyAccount}
                    aria-label="Sao chép số tài khoản"
                    className="inline-flex min-h-[44px] min-w-[44px] xl:min-h-[30px] xl:min-w-0 items-center justify-center gap-1 rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 xl:px-2 text-[12px] xl:text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                  >
                    {copied ? <Check size={12} className="text-[var(--sem-positive)]" /> : <Copy size={12} />}
                    <span>{copied ? 'Đã copy' : 'Copy'}</span>
                  </button>
                </div>
                <div className="font-semibold text-[var(--text-primary)]">{VCB_NAME}</div>
                <button
                  type="button"
                  onClick={() => setQrZoom(true)}
                  className="inline-flex min-h-[44px] xl:min-h-[30px] items-center gap-1 text-[12px] font-medium text-[var(--accent-text)] hover:underline"
                >
                  <Landmark size={13} strokeWidth={1.6} />
                  <span>Chọn ngân hàng &amp; chuyển khoản ›</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {showShoutout && shoutoutForm('desktop')}
      </div>

      {/* Mobile Bottom Sheet: Ủng hộ (QR + Chọn ngân hàng chuyển khoản) & Góp ý */}
      {mobileSheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Ủng hộ và Góp ý"
          className="fixed inset-0 z-50 flex items-end bg-[var(--bg-overlay)] md:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileSheetOpen(false);
          }}
        >
          <div className="sheet-slide-up max-h-[88dvh] w-full overflow-y-auto rounded-t-[var(--r-sheet)] border-t border-[var(--border-strong)] bg-[var(--bg-card)] px-4 pb-[calc(env(safe-area-inset-bottom,0px)+20px)] pt-3 shadow-2xl">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]" />
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Ủng hộ &amp; Góp ý
              </h2>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                aria-label="Đóng bảng Ủng hộ và Góp ý"
                className="inline-flex h-11 w-11 items-center justify-center rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              >
                <X size={18} />
              </button>
            </div>

            {showDonate && showShoutout && (
              <div className="mb-4 grid grid-cols-2 gap-1.5 rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1">
                <button
                  type="button"
                  onClick={() => setMobileSheetTab('donate')}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] text-[13px] font-medium ${
                    mobileSheetTab === 'donate'
                      ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Heart size={14} />
                  <span>Ủng hộ cà phê</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileSheetTab('shoutout')}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] text-[13px] font-medium ${
                    mobileSheetTab === 'shoutout'
                      ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <MessageSquarePlus size={14} />
                  <span>Góp ý nhanh</span>
                </button>
              </div>
            )}

            {mobileSheetTab === 'donate' && showDonate && (
              <div className="space-y-3.5">
                <div className="flex items-center gap-3.5 rounded-[var(--r-card)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                  {!qrFailed ? (
                    <div className="shrink-0 overflow-hidden rounded-[var(--r-chip)] bg-white p-1.5">
                      <img
                        src={VIETQR_URL}
                        alt={`QR Vietcombank ${VCB_ACCOUNT} - ${VCB_NAME}`}
                        className="h-28 w-28 object-contain"
                        onError={() => setQrFailed(true)}
                      />
                    </div>
                  ) : null}
                  <div className="min-w-0 flex-1 space-y-1 text-[12.5px]">
                    <div className="text-[var(--text-secondary)]">{VCB_BANK}</div>
                    <div className="tnum text-[16px] font-bold text-[var(--text-primary)]">
                      {VCB_ACCOUNT}
                    </div>
                    <div className="font-semibold text-[var(--text-primary)]">{VCB_NAME}</div>
                    <button
                      type="button"
                      onClick={handleCopyAccount}
                      className="mt-1 inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[12.5px] font-medium text-[var(--text-primary)]"
                    >
                      {copied ? <Check size={14} className="text-[var(--sem-positive)]" /> : <Copy size={14} />}
                      <span>{copied ? 'Đã sao chép STK' : 'Sao chép STK'}</span>
                    </button>
                  </div>
                </div>

                {bankTransferBlock}

                <p className="text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  Đóng góp giúp duy trì máy chủ AI &amp; hạ tầng quét tin miễn phí — hoàn toàn độc lập với điểm số và xếp hạng.
                </p>
              </div>
            )}

            {mobileSheetTab === 'shoutout' && showShoutout && shoutoutForm('mobile')}
          </div>
        </div>
      )}

      {/* QR Zoom & Bank Transfer Dialog (Desktop / iPad) */}
      {qrZoom && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mã VietQR Vietcombank và Chuyển khoản nhanh"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQrZoom(false);
          }}
        >
          <div className="w-full max-w-sm space-y-3 rounded-[var(--r-card)] border border-[var(--border-strong)] bg-[var(--bg-card)] p-4 text-center shadow-xl">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-semibold text-[var(--text-primary)]">{VCB_BANK}</span>
              <button
                type="button"
                onClick={() => setQrZoom(false)}
                aria-label="Đóng QR"
                className="inline-flex h-11 w-11 xl:h-8 xl:w-8 items-center justify-center rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              >
                <X size={16} />
              </button>
            </div>
            <div className="mx-auto w-fit rounded-[12px] bg-white p-2">
              <img src={VIETQR_URL} alt={`QR Vietcombank ${VCB_ACCOUNT}`} className="h-52 w-52 object-contain" />
            </div>
            <div className="space-y-0.5 text-[13px]">
              <div className="tnum text-[16px] font-bold text-[var(--text-primary)]">{VCB_ACCOUNT}</div>
              <div className="font-medium text-[var(--text-secondary)]">{VCB_NAME}</div>
            </div>
            <div className="text-left">{bankTransferBlock}</div>
          </div>
        </div>
      )}
    </footer>
  );
}
