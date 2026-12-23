import React from 'react';

interface KeycapProps {
  children: React.ReactNode;
  className?: string;
}

export function Keycap({ children, className = '' }: KeycapProps) {
  return (
    <kbd
      className={`num-tabular inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-raised)] px-1 text-[11px] font-medium leading-none text-[var(--text-secondary)] ${className}`}
    >
      {children}
    </kbd>
  );
}
