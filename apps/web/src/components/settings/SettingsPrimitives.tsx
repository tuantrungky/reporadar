import { Check, Loader2, PlugZap, Trash2, XCircle } from 'lucide-react';
import type { SecretStatus, TestConnectionResult } from '../../types';

export const ALL_ENGINES = ['strata', 'opencode', 'agy', 'hermes'] as const;

export const SECTION_KEYS = ['data', 'ai', 'bridge', 'notify', 'news', 'obsidian', 'mcp'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export type TestTarget =
  | 'goodailist'
  | 'github'
  | 'strata'
  | 'bridge'
  | 'webhook'
  | 'telegram'
  | 'rsshub'
  | 'obsidian';

export function TestButtonWithResult({
  target,
  label,
  busy,
  disabled = false,
  result,
  onTest,
}: {
  target: TestTarget;
  label: string;
  busy: boolean;
  disabled?: boolean;
  result?: TestConnectionResult;
  onTest: (target: TestTarget) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => onTest(target)}
        disabled={busy || disabled}
        className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
      >
        {busy ? (
          <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
        ) : (
          <PlugZap size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
        )}
        <span>{label}</span>
      </button>

      {result && (
        <span
          className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-1 text-[12px] ${
            result.ok
              ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
              : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
          }`}
        >
          {result.ok ? (
            <Check size={13} strokeWidth={1.5} />
          ) : (
            <XCircle size={13} strokeWidth={1.5} />
          )}
          <span>{result.message}</span>
          <span className="num-tabular opacity-80">({result.latencyMs} ms)</span>
          {result.detail && <span className="text-[var(--text-secondary)]">{result.detail}</span>}
        </span>
      )}
    </div>
  );
}

export function SecretField({
  id,
  label,
  secret,
  draftValue,
  markedClear,
  onChangeDraft,
  onToggleClear,
}: {
  id: string;
  label: string;
  secret: SecretStatus;
  draftValue: string;
  markedClear: boolean;
  onChangeDraft: (val: string) => void;
  onToggleClear: () => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[12px] font-medium text-[var(--text-secondary)]">
          {label}
        </label>
        <span className="num-tabular text-[11px] text-[var(--text-muted)]">
          {markedClear
            ? 'Sẽ xóa khi lưu'
            : secret.isSet
              ? `Đã lưu (${secret.masked ?? '••••'}, ${secret.source})`
              : 'Chưa cấu hình'}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="password"
          autoComplete="new-password"
          value={draftValue}
          disabled={markedClear}
          onChange={(e) => onChangeDraft(e.target.value)}
          placeholder={
            secret.isSet ? `Nhập giá trị mới để thay (${secret.masked ?? '••••'})` : 'Nhập secret mới'
          }
          className="h-10 sm:h-8 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] disabled:opacity-50"
        />
        {secret.isSet && (
          <button
            type="button"
            onClick={onToggleClear}
            className={`radar-transition-surface inline-flex h-8 items-center gap-1 rounded-[6px] border px-2.5 text-[12px] ${
              markedClear
                ? 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Trash2 size={13} strokeWidth={1.5} />
            <span>{markedClear ? 'Hoàn tác' : 'Xóa'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
