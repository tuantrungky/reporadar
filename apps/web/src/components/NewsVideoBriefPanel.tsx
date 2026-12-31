import { Check, ChevronUp, Copy, Download, Film } from 'lucide-react';
import type { CineticVideoBrief } from '../types';

export interface NewsVideoBriefPanelProps {
  videoBrief: CineticVideoBrief;
  copiedPrompt: boolean;
  handleDownloadSrt: () => void;
  handleCopyCineticPrompt: () => void | Promise<void>;
  setVideoBriefOpen: (open: boolean) => void;
}

export function NewsVideoBriefPanel({
  videoBrief,
  copiedPrompt,
  handleDownloadSrt,
  handleCopyCineticPrompt,
  setVideoBriefOpen,
}: NewsVideoBriefPanelProps) {
  return (
            <section
              aria-label="Kịch bản Video Cinetic (VI)"
              className="space-y-3 rounded-[10px] border border-[var(--accent-border)] bg-[var(--bg-card)] p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Film size={15} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                    <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                      {videoBrief.titleVi}
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                    <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-medium text-[var(--text-primary)]">
                      {videoBrief.totalDurationSec}s
                    </span>
                    <span className="rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[var(--accent-text)]">
                      {videoBrief.engine}
                    </span>
                    <span>TTS: {videoBrief.recommendedTts}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleDownloadSrt}
                    className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                  >
                    <Download size={13} strokeWidth={1.5} />
                    <span>Tải file .srt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVideoBriefOpen(false)}
                    aria-label="Thu gọn bảng Video Cinetic"
                    className="radar-transition-surface inline-flex h-8 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    <ChevronUp size={14} strokeWidth={1.5} />
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                  Timeline phân cảnh ({videoBrief.scenes.length})
                </div>
                <ol className="space-y-2">
                  {videoBrief.scenes.map((scene) => (
                    <li
                      key={scene.id}
                      className="space-y-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-[12px]"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="num-tabular rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent-text)]">
                          [{scene.startSec}s–{scene.endSec}s]
                        </span>
                        <span className="font-semibold text-[var(--text-primary)]">{scene.label}</span>
                        {scene.onScreenTextVi && (
                          <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                            Text: {scene.onScreenTextVi}
                          </span>
                        )}
                      </div>
                      <p className="leading-[1.5] text-[var(--text-primary)]">{scene.narrationVi}</p>
                      {scene.visualHint && (
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Visual: {scene.visualHint}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                    Prompt Cinetic (VI)
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCineticPrompt}
                    className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    {copiedPrompt ? (
                      <Check size={12} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
                    ) : (
                      <Copy size={12} strokeWidth={1.5} className="text-[var(--text-secondary)]" />
                    )}
                    <span>{copiedPrompt ? 'Đã copy' : 'Copy prompt'}</span>
                  </button>
                </div>
                <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-[12px] leading-[1.5] text-[var(--text-primary)]">
                  <code>{videoBrief.cineticPromptVi}</code>
                </pre>
              </div>
            </section>
  );
}
