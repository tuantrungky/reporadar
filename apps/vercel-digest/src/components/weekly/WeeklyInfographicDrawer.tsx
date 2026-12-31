import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  Loader2,
  Pin,
  Plus,
  Quote,
  Scale,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
  X,
} from 'lucide-react';
import { useDrawerBackTrap } from '../../hooks/useDrawerBackTrap';
import { useSwipeToDismiss } from '../../hooks/useSwipeToDismiss';
import { EditorialMedia } from './EditorialMedia';
import type {
  WeeklyInfographicSnapshot,
  WeeklyNewsCard,
  WeeklyRepoCard,
  WeeklyStoryArc,
  WeeklyTabKey,
} from './types';

interface WeeklyInfographicDrawerProps {
  open: boolean;
  onClose: () => void;
  snapshot: WeeklyInfographicSnapshot;
  tab: WeeklyTabKey;
  onGenerateAi?: () => void;
  generating?: boolean;
}

const fmtVi = (n: number) => (Number.isFinite(n) ? Math.round(n).toLocaleString('vi-VN') : '0');

function fmtDateVi(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleDateString('vi-VN');
  } catch {
    return iso.slice(0, 10);
  }
}

function TrustBadge({ level }: { level: string }) {
  if (level === 'official') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--sem-positive)]">
        <ShieldCheck size={10} />
        Chính thức
      </span>
    );
  }
  if (level === 'multi_source') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
        <Users size={10} />
        Đa nguồn
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--sem-warning)]">
      Lưu tay
    </span>
  );
}

function DonutTopicChart({ data }: { data: Array<{ label: string; pct: number }> }) {
  const colors = ['var(--accent)', 'var(--sem-positive)', 'var(--sem-warning)', 'var(--border-strong)'];
  const R = 42;
  const C = 2 * Math.PI * R;
  let offset = 0;

  return (
    <svg viewBox="0 0 120 120" className="h-28 w-28 shrink-0" role="img" aria-label="Biểu đồ tỷ trọng chủ đề">
      <circle cx="60" cy="60" r={R} fill="none" stroke="var(--bg-raised)" strokeWidth="14" />
      {data.map((d, i) => {
        const len = (d.pct / 100) * C;
        const el = (
          <circle
            key={d.label}
            cx="60"
            cy="60"
            r={R}
            fill="none"
            stroke={colors[i % colors.length]}
            strokeWidth="14"
            strokeDasharray={`${Math.max(len - 2, 0)} ${C - Math.max(len - 2, 0)}`}
            strokeDashoffset={-offset}
            transform="rotate(-90 60 60)"
          />
        );
        offset += len;
        return el;
      })}
      <text x="60" y="57" textAnchor="middle" fill="var(--text-primary)" fontSize="16" fontWeight="700">
        100%
      </text>
      <text x="60" y="72" textAnchor="middle" fill="var(--text-muted)" fontSize="7.5" fontFamily="monospace">
        CHỦ ĐỀ TUẦN
      </text>
    </svg>
  );
}

function StoryArcSection({
  arcs,
  title,
  eyebrow,
}: {
  arcs: WeeklyStoryArc[];
  title: string;
  eyebrow: string;
}) {
  const [activeIdx, setActiveIdx] = useState(0);
  const current = arcs[activeIdx] ?? arcs[0];
  if (!current) return null;

  return (
    <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--accent-text)]">
            {eyebrow}
          </p>
          <h2 className="mt-1.5 text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            {title}
          </h2>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {arcs.map((arc, idx) => (
            <button
              key={arc.id}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`num-tabular inline-flex min-h-[44px] xl:min-h-[32px] cursor-pointer items-center rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                idx === activeIdx
                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)] font-semibold'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {arc.step}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
        <div className="lg:sticky lg:top-20 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <EditorialMedia
            src={current.image_url}
            alt={current.title}
            motif={current.motif}
            aspect="16/9"
            badge={`Mạch ${current.step} · ${current.theme}`}
          />
          <p className="num-tabular mt-4 text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl">
            {current.stat}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{current.stat_label}</p>
          <blockquote className="mt-4 border-l-2 border-[var(--accent)] pl-3.5 text-sm italic leading-relaxed text-[var(--text-secondary)]">
            “{current.pull_quote}”
          </blockquote>
        </div>

        <div className="flex flex-col gap-4">
          {arcs.map((arc, idx) => {
            const active = idx === activeIdx;
            return (
              <article
                key={arc.id}
                onClick={() => setActiveIdx(idx)}
                className={`cursor-pointer rounded-[14px] border p-5 transition-colors ${
                  active
                    ? 'border-[var(--accent-border)] bg-[var(--bg-surface)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] opacity-85 hover:opacity-100'
                }`}
              >
                <div className="flex items-center gap-2 text-xs">
                  <span className="num-tabular font-mono font-semibold text-[var(--accent-text)]">
                    {arc.step}
                  </span>
                  <span className="text-[var(--text-muted)]">{arc.theme}</span>
                </div>
                <h3 className="mt-2 text-lg font-semibold leading-snug text-[var(--text-primary)]">
                  {arc.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                  {arc.narrative}
                </p>
                {arc.stories.length > 0 && (
                  <ul className="mt-4 space-y-2 border-t border-[var(--border-hairline)] pt-3">
                    {arc.stories.map((st) => (
                      <li key={st.id} className="flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-[var(--text-primary)]">{st.headline}</p>
                          <p className="mt-0.5 text-[var(--text-muted)]">
                            {st.source_name} · {st.importance_score}/100
                          </p>
                        </div>
                        {st.url && (
                          <a
                            href={st.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex shrink-0 items-center gap-1 text-[var(--accent-text)] hover:underline"
                          >
                            Mở
                            <ExternalLink size={11} />
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function RepoCompareSection({ items }: { items: WeeklyRepoCard[] }) {
  const [cat, setCat] = useState('Tất cả');
  const [metric, setMetric] = useState<'stars_7d' | 'fit_score' | 'stars_1d' | 'stars'>('stars_7d');
  const [pinned, setPinned] = useState<string[]>([]);

  const categories = useMemo(() => ['Tất cả', ...new Set(items.map((i) => i.category))], [items]);
  const rows = useMemo(() => {
    const filtered = cat === 'Tất cả' ? items : items.filter((i) => i.category === cat);
    return [...filtered].sort((a, b) => (b.metrics[metric] ?? 0) - (a.metrics[metric] ?? 0));
  }, [items, cat, metric]);

  const maxVal = metric === 'fit_score' ? 100 : Math.max(1, ...rows.map((r) => r.metrics[metric] ?? 0));
  const pinnedItems = pinned.map((id) => items.find((i) => i.id === id)).filter(Boolean) as WeeklyRepoCard[];

  const togglePin = (id: string) => {
    setPinned((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 3 ? [...prev, id] : prev));
  };

  if (items.length === 0) return null;

  return (
    <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]">
            <BarChart3 size={17} />
          </span>
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--accent-text)]">
              So sánh tương tác
            </p>
            <h2 className="mt-0.5 text-xl font-bold text-[var(--text-primary)]">
              Tốc độ tăng sao & độ phù hợp stack
            </h2>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCat(c)}
              className={`inline-flex min-h-[44px] xl:min-h-[32px] cursor-pointer items-center rounded-full border px-3 py-1 text-xs ${
                c === cat
                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap gap-1 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-1">
          {[
            { k: 'stars_7d', label: '+Stars 7 ngày' },
            { k: 'fit_score', label: 'Fit Score' },
            { k: 'stars_1d', label: '+Stars 24h' },
            { k: 'stars', label: 'Tổng Stars' },
          ].map((m) => (
            <button
              key={m.k}
              type="button"
              onClick={() => setMetric(m.k as typeof metric)}
              className={`inline-flex min-h-[44px] xl:min-h-[32px] flex-1 cursor-pointer items-center justify-center whitespace-nowrap rounded-[var(--r-chip)] px-2.5 py-1.5 text-xs font-medium transition-colors ${
                metric === m.k
                  ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)] border border-[var(--accent-border)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {pinnedItems.length > 0 && (
          <div className="mt-4 overflow-x-auto rounded-[12px] border border-[var(--accent-border)] bg-[var(--bg-canvas)] p-3">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <Scale size={14} className="text-[var(--accent-text)]" />
                So sánh trực tiếp ({pinnedItems.length}/3)
              </span>
              <button type="button" onClick={() => setPinned([])} className="inline-flex min-h-[44px] xl:min-h-[32px] cursor-pointer items-center px-2 text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Xóa chọn
              </button>
            </div>
            <div className="grid min-w-[440px] gap-2" style={{ gridTemplateColumns: `110px repeat(${pinnedItems.length}, minmax(130px, 1fr))` }}>
              <div />
              {pinnedItems.map((r) => (
                <div key={r.id} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2">
                  <div className="truncate text-xs font-semibold text-[var(--text-primary)]">{r.short_name}</div>
                  <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">{r.release_tag || r.category}</div>
                </div>
              ))}
              {([
                ['stars_7d', '+7 ngày'],
                ['fit_score', 'Fit Score'],
                ['stars_1d', '+24 giờ'],
                ['stars', 'Tổng ★'],
              ] as const).map(([key, label]) => (
                <div key={key} className="contents">
                  <div className="flex items-center text-xs text-[var(--text-secondary)]">{label}</div>
                  {pinnedItems.map((r) => (
                    <div key={`${key}-${r.id}`} className="num-tabular rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-text)]">
                      {key === 'fit_score' ? `${r.metrics[key]}/100` : key === 'stars' ? fmtVi(r.metrics[key]) : `+${fmtVi(r.metrics[key])}`}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}

        <ul className="mt-5 space-y-2.5">
          {rows.map((r, idx) => {
            const val = r.metrics[metric] ?? 0;
            const pct = Math.max(2, Math.min(100, Math.round((val / maxVal) * 100)));
            const isPinned = pinned.includes(r.id);
            return (
              <li key={r.id} className="flex flex-col gap-2.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 sm:flex-row sm:items-center">
                <div className="w-full shrink-0 sm:w-[112px]">
                  <EditorialMedia src={r.image_url} alt={r.name} motif={r.motif} aspect="16/10" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="num-tabular font-mono text-xs font-semibold text-[var(--accent-text)]">#{idx + 1}</span>
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] xl:min-h-[32px] items-center truncate text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent-text)]">
                      {r.name}
                    </a>
                    {r.release_tag && (
                      <span className="rounded-full border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--sem-positive)]">
                        {r.release_tag}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-raised)]">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${pct}%`, background: 'var(--accent)' }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-xs">
                    <span className="num-tabular font-semibold text-[var(--accent-text)]">
                      {metric === 'fit_score' ? `${val}/100` : metric === 'stars' ? `${fmtVi(val)} ★` : `+${fmtVi(val)} ★`}
                    </span>
                    <span className="text-[var(--text-muted)]">{r.category}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => togglePin(r.id)}
                  disabled={!isPinned && pinned.length >= 3}
                  className={`inline-flex min-h-[44px] xl:min-h-[32px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[var(--r-chip)] border px-3 text-xs font-medium disabled:opacity-40 ${
                    isPinned
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  {isPinned ? <Check size={13} /> : <Plus size={13} />}
                  <span>{isPinned ? 'Đã chọn' : 'So sánh'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

function NewsArticlesLens({ articles }: { articles: WeeklyNewsCard[] }) {
  const [cat, setCat] = useState('Tất cả');
  const [expanded, setExpanded] = useState<string[]>([]);
  const [pinned, setPinned] = useState<string[]>([]);

  const categories = useMemo(() => ['Tất cả', ...new Set(articles.map((a) => a.category))], [articles]);
  const filtered = cat === 'Tất cả' ? articles : articles.filter((a) => a.category === cat);
  const pinnedItems = pinned.map((id) => articles.find((a) => a.id === id)).filter(Boolean) as WeeklyNewsCard[];

  const toggleExpand = (id: string) => setExpanded((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const togglePin = (id: string) => setPinned((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 2 ? [p[1]!, id] : [...p, id]));

  return (
    <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--accent-text)]">
            Điểm tin & đối chiếu
          </p>
          <h2 className="mt-1 text-2xl font-bold text-[var(--text-primary)]">
            Tin chọn lọc trong tuần (ảnh thật + minh họa SVG)
          </h2>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCat(c)}
              className={`inline-flex min-h-[44px] xl:min-h-[32px] cursor-pointer items-center rounded-full border px-3 py-1 text-xs ${
                c === cat
                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {pinnedItems.length > 0 && (
        <div className="mb-6 rounded-[14px] border border-[var(--accent-border)] bg-[var(--bg-surface)] p-4">
          <div className="mb-3 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <Scale size={14} className="text-[var(--accent-text)]" />
              Đối chiếu 2 góc nhìn ({pinnedItems.length}/2)
            </span>
            <button type="button" onClick={() => setPinned([])} className="inline-flex min-h-[44px] xl:min-h-[32px] cursor-pointer items-center px-2 text-[var(--text-muted)] hover:text-[var(--text-primary)]">
              Bỏ ghim
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {pinnedItems.map((it) => (
              <div key={it.id} className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
                <p className="text-xs font-semibold text-[var(--text-primary)]">{it.headline}</p>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">{it.summary}</p>
                {it.takeaway && <p className="mt-2 border-l-2 border-[var(--accent)] pl-2 text-xs text-[var(--text-primary)]">{it.takeaway}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {filtered.map((a) => {
          const isOpen = expanded.includes(a.id);
          const isPinned = pinned.includes(a.id);
          return (
            <article key={a.id} className={`flex flex-col overflow-hidden rounded-[14px] border bg-[var(--bg-card)] ${isPinned ? 'border-[var(--accent-border)]' : 'border-[var(--border-hairline)]'}`}>
              <div className="p-4 pb-0">
                <EditorialMedia src={a.image_url} alt={a.headline} motif={a.motif} aspect="16/9" badge={`${a.category} · ${a.importance_score}/100`} />
              </div>
              <div className="flex flex-1 flex-col p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <TrustBadge level={a.trust_level} />
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {a.source_name} · {fmtDateVi(a.updated_at)}
                  </span>
                </div>
                <h3 className="mt-2.5 text-[16px] font-semibold leading-snug text-[var(--text-primary)]">
                  {a.headline}
                </h3>
                <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">{a.summary}</p>
                {a.takeaway && (
                  <p className="mt-3 rounded-[8px] border-l-2 border-[var(--accent)] bg-[var(--accent-subtle)] px-3 py-2 text-xs leading-relaxed text-[var(--text-primary)]">
                    {a.takeaway}
                  </p>
                )}
                {a.key_points.length > 0 && (
                  <div className="mt-3">
                    <button type="button" onClick={() => toggleExpand(a.id)} className="inline-flex min-h-[44px] xl:min-h-[32px] cursor-pointer items-center gap-1 px-1.5 text-xs font-medium text-[var(--accent-text)]">
                      {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      {isOpen ? 'Thu gọn ý chính' : 'Xem ý chính'}
                    </button>
                    {isOpen && (
                      <ul className="mt-2 space-y-1.5 text-xs text-[var(--text-secondary)]">
                        {a.key_points.map((kp, ki) => (
                          <li key={ki} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                            <span>{kp}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <div className="mt-auto flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3 mt-4">
                  {a.url ? (
                    <a href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] xl:min-h-[32px] items-center gap-1 px-1.5 text-xs font-medium text-[var(--accent-text)] hover:underline">
                      <ExternalLink size={12} />
                      Đọc bài gốc
                    </a>
                  ) : (
                    <span />
                  )}
                  <button
                    type="button"
                    onClick={() => togglePin(a.id)}
                    className={`inline-flex min-h-[44px] xl:min-h-[32px] cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-xs ${
                      isPinned
                        ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <Pin size={11} />
                    {isPinned ? 'Đã ghim' : 'Đối chiếu'}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function WeeklyInfographicDrawer({
  open,
  onClose,
  snapshot,
  tab,
  onGenerateAi,
  generating = false,
}: WeeklyInfographicDrawerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [progress, setProgress] = useState(0);

  const { requestClose, panelStyle, swipeHandlers } = useDrawerBackTrap({
    drawerKey: open ? `weekly-${tab}` : null,
    isDeepLink: false,
    urlParam: 'weekly',
    urlValue: open ? tab : null,
    onClose,
  });

  const { panelStyleY, handleProps: dismissHandleProps } = useSwipeToDismiss({
    onDismiss: requestClose,
  });

  useEffect(() => {
    if (!open) return;
    setProgress(0);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [open, tab]);

  if (!open) return null;

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setProgress(max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0);
  };

  const ed = snapshot.editions[tab];
  const topicColors = ['var(--accent)', 'var(--sem-positive)', 'var(--sem-warning)', 'var(--border-strong)'];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Infographic tuần - ${ed.tab_label}`}
      style={panelStyleY ?? panelStyle}
      {...swipeHandlers}
      className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {/* Reading progress bar */}
      <div className="h-[3px] w-full shrink-0 bg-[var(--bg-raised)]">
        <div
          className="h-full origin-left transition-transform duration-75"
          style={{ transform: `scaleX(${progress})`, background: 'var(--accent)' }}
        />
      </div>

      {/* Sticky reader header (supports swipe-down drag to close on touch) */}
      <header
        {...dismissHandleProps}
        className="flex min-h-[56px] shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 sm:px-6"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={requestClose}
            className="inline-flex h-11 md:h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)]"
          >
            <ArrowLeft size={15} />
            <span>Quay lại</span>
          </button>
          <span className="truncate text-xs text-[var(--text-muted)]">
            Infographic tuần · <strong className="text-[var(--text-primary)]">{ed.tab_label}</strong> ({snapshot.period.label})
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {snapshot.generated_by === 'strata' && (
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--sem-positive)]">
              <Sparkles size={11} />
              Strata AI
            </span>
          )}
          {onGenerateAi && (
            <button
              type="button"
              disabled={generating}
              onClick={onGenerateAi}
              aria-label="Biên tập AI"
              className="inline-flex h-11 w-11 md:h-9 md:w-auto cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] md:px-2.5 text-xs font-medium text-[var(--accent-text)] disabled:opacity-50"
            >
              {generating ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              <span className="hidden md:inline">{generating ? 'Đang biên tập…' : 'Biên tập AI'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={requestClose}
            aria-label="Đóng"
            className="inline-flex h-11 w-11 md:h-9 md:w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      {/* Scrollable article body */}
      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto overflow-x-clip">
        {/* ==================== TEMPLATE A: REPO ==================== */}
        {ed.template === 'repo' && (
          <>
            <section className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:px-8 lg:py-14">
                <div>
                  <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--accent-text)]">
                    {ed.eyebrow}
                  </span>
                  <h1 className="mt-3 text-3xl font-bold leading-tight tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-[46px]">
                    {ed.headline}
                  </h1>
                  <p className="mt-4 text-[15px] leading-relaxed text-[var(--text-secondary)]">{ed.lead}</p>
                </div>
                <EditorialMedia
                  src={ed.cover_image_url}
                  alt={ed.headline}
                  motif={ed.cover_motif}
                  aspect="16/9"
                  badge="Ảnh preview / SVG fallback"
                />
              </div>
            </section>

            <section className="border-b border-[var(--border-hairline)]">
              <div className="mx-auto grid max-w-6xl grid-cols-2 gap-px bg-[var(--border-hairline)] lg:grid-cols-4">
                {ed.kpis.map((k) => (
                  <div key={k.id} className="bg-[var(--bg-canvas)] p-5">
                    <p className="text-xs text-[var(--text-muted)]">{k.label}</p>
                    <p className="num-tabular mt-2 text-2xl font-bold text-[var(--text-primary)] sm:text-3xl">{k.value}</p>
                    <p className="mt-1 text-xs font-medium text-[var(--sem-positive)]">{k.delta}</p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{k.note}</p>
                  </div>
                ))}
              </div>
            </section>

            <StoryArcSection arcs={ed.story_arcs} eyebrow="Chuyển động chính" title="Phân lớp theo loại artifact" />
            <RepoCompareSection items={ed.items} />
          </>
        )}

        {/* ==================== TEMPLATE B: NEWS (INTL / VN) ==================== */}
        {ed.template === 'news' && (
          <>
            <section className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <div className="mx-auto grid max-w-6xl grid-cols-1 items-start gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[1.15fr_0.85fr] lg:px-8 lg:py-14">
                <div>
                  <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--accent-text)]">
                    {ed.eyebrow}
                  </span>
                  <h1 className="mt-3 text-3xl font-bold leading-tight tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-[48px]">
                    {ed.headline}
                  </h1>
                  <p className="mt-4 text-[15px] leading-relaxed text-[var(--text-secondary)]">{ed.lead}</p>
                  <div className="mt-6">
                    <EditorialMedia src={ed.cover_image_url} alt={ed.headline} motif={ed.cover_motif} aspect="16/9" badge="Ảnh bìa nổi bật" />
                  </div>
                </div>

                <aside className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5">
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">Tỷ trọng chủ đề tuần</h2>
                  <div className="mt-4 flex flex-col items-center gap-4">
                    <DonutTopicChart data={ed.topic_share} />
                    <ul className="w-full space-y-2">
                      {ed.topic_share.map((t, i) => (
                        <li key={t.label} className="flex items-center justify-between gap-2 text-sm">
                          <span className="flex items-center gap-2">
                            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: topicColors[i % topicColors.length] }} />
                            <span className="text-[var(--text-secondary)]">{t.label}</span>
                          </span>
                          <span className="num-tabular font-mono font-medium text-[var(--text-primary)]">{t.pct}%</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  {snapshot.trending_tags.length > 0 && (
                    <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
                      <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--text-muted)]">
                        Chủ đề nóng tuần qua
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {snapshot.trending_tags.slice(0, 6).map((t) => (
                          <span key={t.tag} className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-xs text-[var(--text-secondary)]">
                            #{t.tag} <span className="num-tabular font-mono text-[10px] text-[var(--text-muted)]">{t.count}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </aside>
              </div>
            </section>

            <section className="border-b border-[var(--border-hairline)]">
              <div className="mx-auto grid max-w-6xl grid-cols-2 gap-px bg-[var(--border-hairline)] lg:grid-cols-4">
                {ed.kpis.map((k) => (
                  <div key={k.id} className="bg-[var(--bg-canvas)] p-5">
                    <p className="text-xs text-[var(--text-muted)]">{k.label}</p>
                    <p className="num-tabular mt-2 text-2xl font-bold text-[var(--text-primary)] sm:text-3xl">{k.value}</p>
                    <p className="mt-1 text-[11px] text-[var(--text-muted)]">{k.note}</p>
                  </div>
                ))}
              </div>
            </section>

            <StoryArcSection arcs={ed.story_arcs} eyebrow="Mạch sự kiện lớn" title={`Các câu chuyện chính · ${ed.tab_label}`} />
            <NewsArticlesLens articles={ed.articles} />

            {ed.quick_explainers.length > 0 && (
              <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
                <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--accent-text)]">Đọc nhanh</p>
                <h2 className="mt-1 text-2xl font-bold text-[var(--text-primary)]">Hiểu nhanh trong 60 giây</h2>
                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
                  {ed.quick_explainers.map((ex) => (
                    <article key={ex.id} className="flex flex-col rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5">
                      <span className="inline-flex w-fit items-center gap-1 rounded-full border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 py-0.5 font-mono text-[10px] text-[var(--accent-text)]">
                        <BookOpen size={10} />
                        {ex.tag}
                      </span>
                      <h3 className="mt-3 text-base font-semibold leading-snug text-[var(--text-primary)]">{ex.title}</h3>
                      <p className="mt-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">{ex.what_happened}</p>
                      <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                        <strong className="text-[var(--text-primary)]">Vì sao đáng chú ý:</strong> {ex.why_it_matters}
                      </p>
                      <div className="mt-auto grid grid-cols-2 overflow-hidden rounded-[8px] border border-[var(--border-hairline)] mt-4 text-xs">
                        <div className="border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2">
                          <div className="font-mono text-[9px] uppercase text-[var(--text-muted)]">{ex.contrast_left.label}</div>
                          <div className="mt-0.5 font-medium text-[var(--text-secondary)]">{ex.contrast_left.value}</div>
                        </div>
                        <div className="bg-[var(--accent-subtle)] p-2">
                          <div className="font-mono text-[9px] uppercase text-[var(--accent-text)]">{ex.contrast_right.label}</div>
                          <div className="mt-0.5 font-medium text-[var(--text-primary)]">{ex.contrast_right.value}</div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {/* ==================== TEMPLATE C: INTERESTS ==================== */}
        {ed.template === 'interests' && (
          <>
            <section className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
                <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--accent-text)]">{ed.eyebrow}</span>
                <h1 className="mt-3 text-3xl font-bold leading-tight text-[var(--text-primary)] sm:text-4xl">{ed.headline}</h1>
                <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[var(--text-secondary)]">{ed.lead}</p>

                <div className="mt-7 flex h-3 w-full overflow-hidden rounded-full border border-[var(--border-hairline)] bg-[var(--bg-raised)]">
                  {ed.topic_mix.map((t, i) => (
                    <div key={t.label} style={{ width: `${t.pct}%`, background: topicColors[i % topicColors.length] }} />
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {ed.topic_mix.map((t, i) => (
                    <div key={t.label}>
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="h-2 w-2 rounded-full" style={{ background: topicColors[i % topicColors.length] }} />
                        <span className="num-tabular font-mono font-semibold text-[var(--text-primary)]">{t.pct}%</span>
                        <span className="truncate text-[var(--text-secondary)]">{t.label}</span>
                      </div>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">{t.note}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {ed.watchlist_repos.length > 0 && (
              <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
                <h2 className="text-xl font-bold text-[var(--text-primary)]">Biến động Watchlist ({ed.watchlist_repos.length} repo)</h2>
                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {ed.watchlist_repos.map((r) => (
                    <article key={r.id} className="flex flex-col overflow-hidden rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
                      <div className="p-3.5 pb-0">
                        <EditorialMedia src={r.image_url} alt={r.name} motif={r.motif} aspect="16/10" badge={r.release_tag || r.category} />
                      </div>
                      <div className="flex flex-1 flex-col p-4">
                        <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">{r.name}</h3>
                        <div className="mt-2 flex items-center gap-2 text-xs">
                          <span className="num-tabular rounded-full border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 py-0.5 font-mono text-[10px] text-[var(--accent-text)]">
                            Fit {r.metrics.fit_score}
                          </span>
                          <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-secondary)]">
                            <Star size={12} className="text-[var(--sem-warning)]" />+{fmtVi(r.metrics.stars_7d)}/7d
                          </span>
                        </div>
                        <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-[var(--text-secondary)]">{r.summary}</p>
                        <a href={r.url} target="_blank" rel="noopener noreferrer" className="mt-auto inline-flex min-h-[44px] xl:min-h-[32px] items-center gap-1 pt-2 text-xs font-medium text-[var(--accent-text)] hover:underline">
                          Mở GitHub <ExternalLink size={11} />
                        </a>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {ed.saved_news.length > 0 && (
              <section className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
                <h2 className="text-xl font-bold text-[var(--text-primary)]">Mạch tin đã đánh dấu Quan tâm</h2>
                <div className="mt-4 divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
                  {ed.saved_news.map((n) => (
                    <article key={n.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                      <div className="w-full shrink-0 sm:w-[140px]">
                        <EditorialMedia src={n.image_url} alt={n.headline} motif={n.motif} aspect="16/10" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                          <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5">{n.category}</span>
                          <span className="num-tabular font-mono">{n.importance_score}/100</span>
                          <span>{n.source_name} · {fmtDateVi(n.updated_at)}</span>
                        </div>
                        <h3 className="mt-1.5 text-sm font-semibold text-[var(--text-primary)]">{n.headline}</h3>
                        <p className="mt-1 line-clamp-2 text-xs text-[var(--text-secondary)]">{n.summary}</p>
                      </div>
                      {n.url && (
                        <a href={n.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] min-w-[44px] xl:min-h-[32px] xl:min-w-0 shrink-0 items-center justify-center gap-1 px-2 text-xs font-medium text-[var(--accent-text)] hover:underline">
                          Mở <ExternalLink size={12} />
                        </a>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            )}

            <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                  <h3 className="inline-flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                    <CheckCircle2 size={17} className="text-[var(--sem-positive)]" />
                    Đáng thử tay cuối tuần
                  </h3>
                  <ul className="mt-4 space-y-3">
                    {ed.action_shelf.try_this_weekend.length === 0 ? (
                      <li className="text-xs text-[var(--text-muted)]">Chưa có mục Fit ≥ 70 trong Watchlist.</li>
                    ) : (
                      ed.action_shelf.try_this_weekend.map((it) => (
                        <li key={it.title} className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-[var(--text-primary)]">{it.title}</span>
                            <span className="shrink-0 font-mono text-[10px] text-[var(--sem-positive)]">{it.badge}</span>
                          </div>
                          <p className="mt-1 text-xs text-[var(--text-secondary)]">{it.reason}</p>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
                <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                  <h3 className="inline-flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                    <Eye size={17} className="text-[var(--sem-warning)]" />
                    Tiếp tục theo dõi
                  </h3>
                  <ul className="mt-4 space-y-3">
                    {ed.action_shelf.keep_watching.length === 0 ? (
                      <li className="text-xs text-[var(--text-muted)]">Chưa có mục theo dõi thêm.</li>
                    ) : (
                      ed.action_shelf.keep_watching.map((it) => (
                        <li key={it.title} className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-[var(--text-primary)]">{it.title}</span>
                            <span className="shrink-0 font-mono text-[10px] text-[var(--sem-warning)]">{it.badge}</span>
                          </div>
                          <p className="mt-1 text-xs text-[var(--text-secondary)]">{it.reason}</p>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              </div>
            </section>
          </>
        )}

        {/* Shared editor note + footer */}
        <footer className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
            <div className="flex items-start gap-3 rounded-[12px] border border-[var(--border-hairline)] border-l-[3px] border-l-[var(--accent)] bg-[var(--bg-card)] p-4">
              <Quote size={16} className="mt-0.5 shrink-0 text-[var(--accent-text)]" />
              <p className="text-sm italic leading-relaxed text-[var(--text-secondary)]">{ed.editor_note}</p>
            </div>
            <p className="mt-4 text-[11px] text-[var(--text-muted)]">
              Nguồn: Radar Công Nghệ (T-Radar) · Chu kỳ {snapshot.period.label} · Ưu tiên ảnh thật từ nguồn, tự động hiển thị minh họa SVG theo theme khi thiếu ảnh.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
