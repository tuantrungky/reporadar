import { useId } from 'react';
import type { RepoSnapshot } from '../types';
import { formatDateOnly } from '../utils/format';

interface StarsSparklineProps {
  snapshots: RepoSnapshot[];
}

export function StarsSparkline({ snapshots }: StarsSparklineProps) {
  const gradId = useId();

  if (snapshots.length === 0) {
    return (
      <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--text-muted)]">
        Chưa có dữ liệu snapshot.
      </div>
    );
  }

  const width = 320;
  const height = 84;
  const padX = 8;
  const padTop = 10;
  const padBottom = 10;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;

  const values = snapshots.map((s) => s.stars);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = Math.max(1, maxVal - minVal);

  const points = snapshots.map((snap, idx) => {
    const x =
      snapshots.length === 1
        ? padX + innerW / 2
        : padX + (idx / (snapshots.length - 1)) * innerW;
    const y = padTop + innerH - ((snap.stars - minVal) / span) * innerH;
    return { x, y, snap };
  });

  const polylinePoints = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  const areaPath = `M ${first.x.toFixed(1)} ${(height - padBottom).toFixed(1)} L ${points
    .map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' L ')} L ${last.x.toFixed(1)} ${(height - padBottom).toFixed(1)} Z`;

  const gridY = [padTop, padTop + innerH / 2, padTop + innerH];
  const deltaTotal = last.snap.stars - first.snap.stars;

  return (
    <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <span className="font-medium text-[var(--text-secondary)]">
          Xu hướng Stars ({snapshots.length} mốc)
        </span>
        <div className="num-tabular flex items-center gap-3 text-[var(--text-muted)]">
          <span>Hạng #{last.snap.rank}</span>
          <span>
            {first.snap.stars.toLocaleString('en-US')} → {last.snap.stars.toLocaleString('en-US')}{' '}
            <span className="text-[var(--sem-positive)]">
              ({deltaTotal >= 0 ? `+${deltaTotal.toLocaleString('en-US')}` : deltaTotal.toLocaleString('en-US')})
            </span>
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-[84px] w-full"
        role="img"
        aria-label={`Biểu đồ tăng trưởng stars từ ${first.snap.stars} đến ${last.snap.stars}`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {gridY.map((y, idx) => (
          <line
            key={idx}
            x1={padX}
            y1={y}
            x2={width - padX}
            y2={y}
            stroke="var(--border-hairline)"
            strokeWidth="1"
          />
        ))}

        <path d={areaPath} fill={`url(#${gradId})`} />
        <polyline
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polylinePoints}
        />

        <circle cx={first.x} cy={first.y} r="3" fill="var(--bg-surface)" stroke="var(--accent)" strokeWidth="1.5" />
        <circle cx={last.x} cy={last.y} r="3.5" fill="var(--accent)" />
      </svg>

      <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--text-muted)] num-tabular">
        <span>{formatDateOnly(first.snap.captured_at)}</span>
        <span>{formatDateOnly(last.snap.captured_at)}</span>
      </div>
    </div>
  );
}
