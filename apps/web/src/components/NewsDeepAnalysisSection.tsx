import { ExternalLink } from 'lucide-react';
import type { NewsDeepAnalysis } from '../types';

export function formatUpdatedAtVi(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export function isSafeHttpsUrl(url: string | null): url is string {
  return typeof url === 'string' && url.startsWith('https://');
}

function actionPriorityBadge(priority: NewsDeepAnalysis['hanh_dong_de_xuat'][number]['muc_uu_tien']): {
  label: string;
  cls: string;
} {
  if (priority === 'thu_ngay') {
    return {
      label: 'Thử ngay',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (priority === 'theo_doi') {
    return {
      label: 'Theo dõi',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }
  return {
    label: 'Bỏ qua',
    cls: 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-muted)]',
  };
}

export function NewsDeepAnalysisSection({ da }: { da: NewsDeepAnalysis }) {
  const deepParagraphs = da.tom_tat_sau
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const swotCards: Array<{
    title: string;
    items: string[];
    cls: string;
    titleCls: string;
  }> = [
    {
      title: 'Điểm mạnh (S)',
      items: da.swot.strengths,
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)]',
      titleCls: 'text-[var(--sem-positive)]',
    },
    {
      title: 'Điểm yếu / Rào cản (W)',
      items: da.swot.weaknesses,
      cls: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)]',
      titleCls: 'text-[var(--sem-warning)]',
    },
    {
      title: 'Cơ hội (O)',
      items: da.swot.opportunities,
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)]',
      titleCls: 'text-[var(--accent-text)]',
    },
    {
      title: 'Rủi ro / Thách thức (T)',
      items: da.swot.threats,
      cls: 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)]',
      titleCls: 'text-[var(--sem-danger)]',
    },
  ];

  return (
    <section
      aria-label="Phân tích chuyên sâu và SWOT"
      className="space-y-5 border-b border-[var(--border-hairline)] pb-5"
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="type-title font-semibold text-[var(--text-primary)]">
            Phân tích chuyên sâu &amp; SWOT
          </h3>
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <span
              className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                da.engine === 'strata'
                  ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                  : 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
              }`}
            >
              {da.engine === 'strata' ? 'Strata' : 'Dự phòng'}
            </span>
            <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
              Liên quan {da.muc_do_lien_quan}/100
            </span>
            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
              {formatUpdatedAtVi(da.analyzed_at)}
            </span>
          </div>
        </div>
        <p className="type-small text-[var(--text-secondary)]">
          {da.ly_do_lien_quan}
        </p>
      </div>

      <div className="type-body min-w-0 max-w-[70ch] space-y-3 text-[var(--text-primary)]">
        <h4 className="type-small font-semibold text-[var(--text-primary)]">
          Phân tích chuyên sâu
        </h4>
        {deepParagraphs.map((paragraph, idx) => (
          <p key={idx} className="break-words text-[var(--text-primary)]">
            {paragraph}
          </p>
        ))}
      </div>

      <div className="space-y-1.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Bối cảnh &amp; tác động
        </h4>
        <p className="text-[14px] leading-[1.6] text-[var(--text-secondary)]">
          {da.boi_canh_va_tac_dong}
        </p>
      </div>

      <div className="space-y-1.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Điểm then chốt
        </h4>
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-[1.55] text-[var(--text-primary)]">
          {da.diem_then_chot.map((point, idx) => (
            <li key={idx} className="break-words">
              {point}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Phân tích SWOT theo stack của bạn
        </h4>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {swotCards.map((card) => (
            <div
              key={card.title}
              className={`space-y-2 rounded-[8px] border p-3.5 ${card.cls}`}
            >
              <div className={`text-[13px] font-semibold ${card.titleCls}`}>
                {card.title}
              </div>
              <ul className="list-disc space-y-1.5 pl-4 text-[13px] leading-[1.5] text-[var(--text-primary)]">
                {card.items.map((item, idx) => (
                  <li key={idx} className="break-words">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Hành động đề xuất
        </h4>
        <ul className="space-y-2 text-[13px]">
          {da.hanh_dong_de_xuat.map((action, idx) => {
            const pBadge = actionPriorityBadge(action.muc_uu_tien);
            return (
              <li key={idx} className="space-y-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${pBadge.cls}`}
                  >
                    {pBadge.label}
                  </span>
                  <span className="font-medium text-[var(--text-primary)]">{action.buoc}</span>
                </div>
                <p className="text-[12px] leading-[1.5] text-[var(--text-secondary)]">
                  {action.ly_do}
                </p>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-1.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Câu hỏi cần kiểm chứng thêm
        </h4>
        <ul className="list-disc space-y-1 pl-5 text-[13px] leading-[1.55] text-[var(--text-secondary)]">
          {da.cau_hoi_mo.map((question, idx) => (
            <li key={idx} className="break-words">
              {question}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-3 text-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-[var(--text-primary)]">
            Độ tin cậy &amp; nguồn đã đọc
          </span>
          <span className="num-tabular text-[var(--text-muted)]">
            Đã đọc {da.fetched_sources.length} trang nguồn
          </span>
        </div>
        <p className="leading-[1.55] text-[var(--text-secondary)]">{da.do_tin_cay_nguon}</p>
        {da.fetched_sources.length > 0 && (
          <ul className="space-y-1 pt-1">
            {da.fetched_sources.map((src) => (
              <li key={src.url} className="flex flex-wrap items-center justify-between gap-2">
                {isSafeHttpsUrl(src.url) ? (
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-w-0 items-center gap-1 text-[var(--accent-text)] hover:underline"
                  >
                    <ExternalLink size={12} strokeWidth={1.5} className="shrink-0" />
                    <span className="truncate">{src.title || src.url}</span>
                  </a>
                ) : (
                  <span className="truncate text-[var(--text-secondary)]">
                    {src.title || src.url}
                  </span>
                )}
                <span className="num-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                  {src.chars} ký tự
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

