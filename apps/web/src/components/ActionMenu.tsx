import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';

export interface ActionMenuItem {
  key: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  disabled?: boolean;
  busy?: boolean;
  danger?: boolean;
  active?: boolean;
  title?: string;
  href?: string;
  download?: boolean;
  external?: boolean;
  separatorBefore?: boolean;
  onSelect?: () => void;
}

interface ActionMenuProps {
  label?: string;
  icon?: ReactNode;
  items: ActionMenuItem[];
  align?: 'left' | 'right';
  size?: 'sm' | 'md';
  tone?: 'default' | 'accent';
  hideChevron?: boolean;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  menuClassName?: string;
}

export function ActionMenu({
  label,
  icon,
  items,
  align = 'right',
  size = 'md',
  tone = 'default',
  hideChevron = false,
  ariaLabel,
  disabled = false,
  className = '',
  menuClassName = '',
}: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (items.length === 0) return null;

  const heightCls = size === 'sm' ? 'h-8 sm:h-7 px-2 text-[12px]' : 'h-8 px-2.5 text-[12px]';
  const toneCls =
    tone === 'accent'
      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)] hover:opacity-90'
      : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]';

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel ?? label}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`radar-transition-surface inline-flex items-center gap-1.5 whitespace-nowrap rounded-[8px] border font-medium disabled:cursor-not-allowed disabled:opacity-40 ${heightCls} ${toneCls}`}
      >
        {icon}
        {label && <span>{label}</span>}
        {!hideChevron && (
          <ChevronDown
            size={12}
            strokeWidth={1.75}
            className={`opacity-70 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        )}
      </button>

      {open && (
        <div
          role="menu"
          onClick={(e) => e.stopPropagation()}
          className={`absolute z-40 mt-1.5 min-w-[220px] rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-1 shadow-lg ${
            align === 'left' ? 'left-0' : 'right-0'
          } ${menuClassName}`}
        >
          {items.map((item) => {
            const rowCls = `flex w-full items-start gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12px] transition-colors ${
              item.disabled
                ? 'cursor-not-allowed opacity-45'
                : item.danger
                  ? 'text-[var(--sem-danger)] hover:bg-[var(--sem-danger-bg)]'
                  : item.active
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`;
            const content = (
              <>
                <span className="mt-0.5 shrink-0 opacity-85">
                  {item.busy ? (
                    <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                  ) : (
                    item.icon
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium leading-[1.3]">{item.label}</span>
                  {item.description && (
                    <span className="mt-0.5 block text-[11px] font-normal leading-[1.3] text-[var(--text-muted)]">
                      {item.description}
                    </span>
                  )}
                </span>
              </>
            );

            return (
              <div key={item.key}>
                {item.separatorBefore && (
                  <div className="my-1 border-t border-[var(--border-hairline)]" />
                )}
                {item.href ? (
                  <a
                    role="menuitem"
                    href={item.href}
                    download={item.download}
                    target={item.external ? '_blank' : undefined}
                    rel={item.external ? 'noopener noreferrer' : undefined}
                    title={item.title}
                    onClick={() => setOpen(false)}
                    className={rowCls}
                  >
                    {content}
                  </a>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled || item.busy}
                    title={item.title}
                    onClick={() => {
                      setOpen(false);
                      item.onSelect?.();
                    }}
                    className={rowCls}
                  >
                    {content}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
