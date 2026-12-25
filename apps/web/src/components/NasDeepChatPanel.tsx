import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
  TriangleAlert,
  User,
} from 'lucide-react';

import { renderSafeMarkdown } from '../sanitize';
import type { DeepChatMessage, DeepChatResponse } from '../types';

export interface NasDeepChatPanelProps {
  id?: string;
  documentTitle: string;
  documentKindLabel?: string;
  resetKey: string;
  onSend: (messages: DeepChatMessage[], question: string) => Promise<DeepChatResponse>;
  quickPrompts?: string[];
  className?: string;
}

interface AssistantMeta {
  model?: string;
  latencyMs?: number;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta?: AssistantMeta;
}

const DEFAULT_QUICK_PROMPTS: string[] = [
  'Tóm tắt ý cốt lõi',
  'Phản biện & rủi ro?',
  'Áp dụng thế nào cho stack của tôi?',
];

let entryCounter = 0;

function nextEntryId(prefix: string): string {
  entryCounter += 1;
  return `${prefix}-${entryCounter}`;
}

function formatLatency(latencyMs: number): string {
  if (latencyMs < 1000) {
    return `${Math.round(latencyMs)}ms`;
  }
  return `${(latencyMs / 1000).toFixed(1)}s`;
}

export function NasDeepChatPanel(props: NasDeepChatPanelProps) {
  const {
    id,
    documentTitle,
    documentKindLabel = 'Tài liệu',
    resetKey,
    onSend,
    quickPrompts = DEFAULT_QUICK_PROMPTS,
    className,
  } = props;

  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [draft, setDraft] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const history = useMemo<DeepChatMessage[]>(
    () =>
      entries.map((entry) => ({
        role: entry.role,
        content: entry.content,
      })),
    [entries],
  );

  const resetConversation = useCallback((): void => {
    setEntries([]);
    setPendingQuestion(null);
    setDraft('');
    setError(null);
    setLoading(false);
  }, []);

  useEffect(() => {
    resetConversation();
  }, [resetKey, resetConversation]);

  useEffect(() => {
    const node = scrollRef.current;
    if (node === null) {
      return;
    }
    node.scrollTop = node.scrollHeight;
  }, [entries, pendingQuestion, loading]);

  const sendQuestion = useCallback(
    async (rawQuestion: string): Promise<void> => {
      const question = rawQuestion.trim();
      if (question.length === 0 || loading) {
        return;
      }

      setError(null);
      setLoading(true);
      setPendingQuestion(question);
      if (rawQuestion === draft) {
        setDraft('');
      }

      const snapshot = history;

      try {
        const response = await onSend(snapshot, question);

        if (response.ok === false) {
          const message =
            typeof response.error === 'string' && response.error.length > 0
              ? response.error
              : 'Strata không phản hồi được. Vui lòng thử lại.';
          setError(message);
          setDraft((prev) => (prev.trim().length === 0 ? question : prev));
          return;
        }

        const content =
          typeof response.reply === 'string' && response.reply.trim().length > 0
            ? response.reply
            : 'Strata không trả về nội dung nào cho câu hỏi này.';

        setEntries((prev) => [
          ...prev,
          {
            id: nextEntryId('user'),
            role: 'user',
            content: question,
          },
          {
            id: nextEntryId('assistant'),
            role: 'assistant',
            content,
            meta: {
              model: typeof response.model === 'string' ? response.model : undefined,
              latencyMs:
                typeof response.latencyMs === 'number' && Number.isFinite(response.latencyMs)
                  ? response.latencyMs
                  : undefined,
            },
          },
        ]);
      } catch (cause: unknown) {
        const message =
          cause instanceof Error && cause.message.length > 0
            ? cause.message
            : 'Không kết nối được tới Strata NAS.';
        setError(message);
        setDraft((prev) => (prev.trim().length === 0 ? question : prev));
      } finally {
        setPendingQuestion(null);
        setLoading(false);
      }
    },
    [draft, history, loading, onSend],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
      if (event.key !== 'Enter') {
        return;
      }
      if (event.shiftKey) {
        return;
      }
      if (event.nativeEvent.isComposing) {
        return;
      }
      event.preventDefault();
      void sendQuestion(draft);
    },
    [draft, sendQuestion],
  );

  const canReset = !loading && entries.length > 0;
  const canSend = !loading && draft.trim().length > 0;

  return (
    <section
      id={id}
      className={[
        'radar-transition-surface flex flex-col gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4',
        className ?? '',
      ]
        .filter((part) => part.length > 0)
        .join(' ')}
    >
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <span
              aria-hidden="true"
              className="mt-0.5 inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]"
            >
              <Sparkles size={14} />
            </span>
            <div className="flex flex-col gap-1">
              <h3 className="type-title text-[14px] font-semibold text-[var(--text-primary)]">
                Hỏi đáp chuyên sâu (Strata NAS)
              </h3>
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--sem-positive)]">
                <CheckCircle2 size={12} aria-hidden="true" />
                Đã nạp sẵn nội dung tài liệu
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (
                entries.length > 0 &&
                !window.confirm('Làm mới phiên hỏi đáp và xóa lịch sử trò chuyện hiện tại?')
              ) {
                return;
              }
              resetConversation();
            }}
            disabled={!canReset}
            className="radar-transition-surface inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-raised)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RotateCcw size={13} aria-hidden="true" />
            Làm mới phiên
          </button>
        </div>

        <p className="type-small truncate text-[var(--text-muted)]">
          <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)]">
            {documentKindLabel}: {documentTitle}
          </span>
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {quickPrompts.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={loading}
            onClick={() => {
              void sendQuestion(prompt);
            }}
            className="radar-transition-surface rounded-full border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 py-1 text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      {error !== null ? (
        <div
          role="alert"
          className="radar-transition-surface flex items-start gap-2 rounded-lg border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 py-2 text-[12px] text-[var(--sem-danger)]"
        >
          <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span className="type-body">{error}</span>
        </div>
      ) : null}

      <div
        ref={scrollRef}
        className="max-h-[420px] min-h-[160px] space-y-3 overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
      >
        {entries.length === 0 && !loading ? (
          <div className="flex h-full min-h-[136px] flex-col items-center justify-center gap-2 px-4 text-center">
            <Bot size={20} aria-hidden="true" className="text-[var(--text-muted)]" />
            <p className="type-body text-[13px] text-[var(--text-secondary)]">
              Strata đã đọc toàn bộ {documentKindLabel.toLowerCase()} này. Hãy hỏi bất cứ điều gì
              về nội dung, kiến trúc hoặc cách áp dụng.
            </p>
            <p className="type-small text-[var(--text-muted)]">
              Mẹo: Enter để gửi, Shift+Enter để xuống dòng.
            </p>
          </div>
        ) : null}

        {entries.map((entry) => {
          if (entry.role === 'user') {
            return (
              <div key={entry.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-xl border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 py-2">
                  <div className="mb-1 flex items-center justify-end gap-1.5 text-[11px] font-medium text-[var(--accent-text)]">
                    <User size={11} aria-hidden="true" />
                    Bạn
                  </div>
                  <p className="type-body whitespace-pre-wrap text-[13px] text-[var(--text-primary)]">
                    {entry.content}
                  </p>
                </div>
              </div>
            );
          }

          const meta = entry.meta;
          const footerParts: string[] = [];
          if (typeof meta?.model === 'string' && meta.model.length > 0) {
            footerParts.push(meta.model);
          }
          if (typeof meta?.latencyMs === 'number') {
            footerParts.push(formatLatency(meta.latencyMs));
          }

          return (
            <div key={entry.id} className="flex justify-start">
              <div className="max-w-[92%] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  <Bot size={11} aria-hidden="true" />
                  Strata
                </div>
                <div
                  className="radar-prose text-[13px]"
                  dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(entry.content) }}
                />
                {footerParts.length > 0 ? (
                  <div className="num-tabular mt-2 border-t border-[var(--border-hairline)] pt-1.5 text-[11px] text-[var(--text-muted)]">
                    {footerParts.join(' · ')}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}

        {pendingQuestion !== null ? (
          <div className="flex justify-end">
            <div className="max-w-[85%] rounded-xl border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 py-2">
              <div className="mb-1 flex items-center justify-end gap-1.5 text-[11px] font-medium text-[var(--accent-text)]">
                <User size={11} aria-hidden="true" />
                Bạn
              </div>
              <p className="type-body whitespace-pre-wrap text-[13px] text-[var(--text-primary)]">
                {pendingQuestion}
              </p>
            </div>
          </div>
        ) : null}

        {loading ? (
          <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
            <Loader2 size={13} aria-hidden="true" className="animate-spin" />
            Strata đang suy nghĩ…
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={handleKeyDown}
          rows={3}
          disabled={loading}
          placeholder={`Hỏi về ${documentKindLabel.toLowerCase()} này…`}
          className="radar-transition-surface type-body w-full resize-y rounded-lg border border-[var(--border-strong)] bg-[var(--bg-raised)] px-3 py-2 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none disabled:opacity-60"
        />

        <div className="flex items-center justify-between gap-3">
          <span className="type-small text-[var(--text-muted)]">
            {loading ? 'Strata đang suy nghĩ…' : 'Enter gửi · Shift+Enter xuống dòng'}
          </span>
          <button
            type="button"
            onClick={() => {
              void sendQuestion(draft);
            }}
            disabled={!canSend}
            className="radar-transition-surface inline-flex items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3 py-1.5 text-[12px] font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <Loader2 size={13} aria-hidden="true" className="animate-spin" />
            ) : (
              <Send size={13} aria-hidden="true" />
            )}
            Gửi
          </button>
        </div>
      </div>
    </section>
  );
}

export default NasDeepChatPanel;