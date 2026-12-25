import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

interface CollapsibleSectionProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  className?: string;
  id?: string;
}

export function CollapsibleSection({
  title,
  description,
  icon,
  badge,
  actions,
  open,
  onToggle,
  children,
  className = '',
  id,
}: CollapsibleSectionProps) {
  return (
    <section
      id={id}
      className={`rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <span className="shrink-0 text-[var(--text-muted)]">
            {open ? <ChevronDown size={15} strokeWidth={1.75} /> : <ChevronRight size={15} strokeWidth={1.75} />}
          </span>
          {icon && <span className="shrink-0 text-[var(--accent-text)]">{icon}</span>}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
                {title}
              </h2>
              {badge}
            </div>
            {description && !open && (
              <p className="mt-0.5 truncate text-[12px] text-[var(--text-muted)]">
                {description}
              </p>
            )}
          </div>
        </button>

        {actions && (
          <div
            className="flex shrink-0 flex-wrap items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            {actions}
          </div>
        )}
      </div>

      {open && (
        <div className="space-y-4 border-t border-[var(--border-hairline)] p-4">
          {children}
        </div>
      )}
    </section>
  );
}
