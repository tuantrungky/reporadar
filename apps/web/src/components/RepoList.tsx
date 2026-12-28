import { ArrowDown, ArrowUp, Bookmark, Check, Minus, Star, TriangleAlert } from 'lucide-react';
import type { RepoSummary } from '../types';
import { formatDateOnly } from '../utils/format';

interface RepoListProps {
  repos: RepoSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  loading: boolean;
}

function getStatusBadge(repo: RepoSummary) {
  if (repo.release_status === 'new') {
    return {
      label: 'Mới',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (repo.release_status === 'new_release') {
    return {
      label: repo.latest_release_tag ? `Release ${repo.latest_release_tag}` : 'Release mới',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }
  if (repo.release_status === 'no_release') {
    return {
      label: 'Chưa có release',
      cls: 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-muted)]',
    };
  }
  return {
    label: 'Không đổi',
    cls: 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-muted)]',
  };
}

function scoreTone(score: number) {
  if (score >= 80) return 'text-[var(--sem-positive)]';
  if (score >= 60) return 'text-[var(--accent-text)]';
  return 'text-[var(--text-muted)]';
}

function riskFlagTone(flag: string) {
  if (flag === 'Early/Unstable') {
    return 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]';
  }
  return 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]';
}

function rankDeltaTitle(delta: number) {
  if (delta > 0) return `Tăng ${delta} hạng so với kỳ trước`;
  if (delta < 0) return `Giảm ${Math.abs(delta)} hạng so với kỳ trước`;
  return 'Hạng giữ nguyên';
}

export function RepoList({ repos, selectedId, onSelect, loading }: RepoListProps) {
  if (loading && repos.length === 0) {
    return (
      <div className="p-4 text-[13px] text-[var(--text-muted)]">Đang tải danh sách repo…</div>
    );
  }

  if (repos.length === 0) {
    return (
      <div className="p-6 text-[13px] text-[var(--text-muted)]">
        Không tìm thấy repo phù hợp với bộ lọc hiện tại.
      </div>
    );
  }

  return (
    <ul className="divide-y divide-[var(--border-hairline)]" role="listbox" aria-label="Danh sách repository">
      {repos.map((repo) => {
        const selected = repo.id === selectedId;
        const badge = getStatusBadge(repo);
        const isUnread = repo.user_status === 'unread';
        const isRead = repo.user_status === 'read';
        const isWatchlist = repo.user_status === 'watchlist';

        return (
          <li key={repo.id} className="min-w-0">
            <button
              type="button"
              role="option"
              aria-selected={selected}
              onClick={() => onSelect(repo.id)}
              className={`radar-transition-surface relative block w-full min-w-0 border-l-2 px-4 py-3 text-left ${
                selected
                  ? 'border-l-[var(--accent)] bg-[var(--bg-raised)]'
                  : 'border-l-transparent bg-transparent hover:bg-[var(--bg-hover)]'
              } ${isRead && !selected ? 'opacity-80' : ''}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="num-tabular inline-flex shrink-0 items-center gap-0.5 text-[12px] text-[var(--text-muted)]"
                    title={rankDeltaTitle(repo.rank_delta)}
                  >
                    <span>#{repo.rank}</span>
                    {repo.rank_delta > 0 ? (
                      <ArrowUp size={12} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
                    ) : repo.rank_delta < 0 ? (
                      <ArrowDown size={12} strokeWidth={1.5} className="text-[var(--sem-danger)]" />
                    ) : (
                      <Minus size={12} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                    )}
                  </span>

                  <span
                    className={`truncate text-[14px] ${
                      isUnread
                        ? 'font-semibold text-[var(--text-primary)]'
                        : isRead
                          ? 'font-normal text-[var(--text-secondary)]'
                          : 'font-medium text-[var(--text-primary)]'
                    }`}
                  >
                    {repo.full_name}
                  </span>

                  {isRead && (
                    <span title="Đã đọc" className="shrink-0 text-[var(--text-muted)]">
                      <Check size={13} strokeWidth={1.5} />
                    </span>
                  )}
                  {isWatchlist && (
                    <span title="Trong Watchlist" className="shrink-0 text-[var(--accent-text)]">
                      <Bookmark size={13} strokeWidth={1.5} />
                    </span>
                  )}
                </div>

                <span
                  className={`num-tabular shrink-0 text-[13px] font-semibold ${scoreTone(
                    repo.relevance_score,
                  )}`}
                  title="Điểm phù hợp workflow"
                >
                  {repo.relevance_score}/100
                </span>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px]">
                <span className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}>
                  {badge.label}
                </span>

                <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-secondary)]">
                  <Star size={12} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                  {repo.stars.toLocaleString('en-US')}
                </span>

                <span className="num-tabular text-[var(--sem-positive)]">
                  +{repo.stars_1d} (1d)
                </span>
                <span className="num-tabular text-[var(--text-muted)]">
                  +{repo.stars_7d} (7d)
                </span>
                <span className="text-[var(--text-muted)]">{repo.artifact_type}</span>
                {(repo.latest_analysis_at || repo.last_seen_at) && (
                  <span
                    className="num-tabular text-[11px] text-[var(--text-muted)]"
                    title={
                      repo.latest_analysis_at
                        ? `Phân tích gần nhất: ${repo.latest_analysis_at}`
                        : `Cập nhật gần nhất: ${repo.last_seen_at}`
                    }
                  >
                    Cập nhật {formatDateOnly(repo.latest_analysis_at || repo.last_seen_at)}
                  </span>
                )}
              </div>

              <p className="mt-1.5 line-clamp-2 text-[13px] leading-[1.45] text-[var(--text-secondary)]">
                {repo.tldr}
              </p>

              {(repo.compatibility_tags.length > 0 || repo.risk_flags.length > 0) && (
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  {repo.compatibility_tags.slice(0, 5).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                    >
                      {tag}
                    </span>
                  ))}
                  {repo.risk_flags.map((flag) => (
                    <span
                      key={flag}
                      className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[11px] ${riskFlagTone(
                        flag,
                      )}`}
                    >
                      <TriangleAlert size={11} strokeWidth={1.5} />
                      {flag}
                    </span>
                  ))}
                </div>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
