import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, Cpu, Loader2, Search, Server } from 'lucide-react';
import type { PublicSettingsResponse, TestConnectionResult } from '../../types';
import { CollapsibleSection } from '../CollapsibleSection';
import { HelpTip } from '../HelpTip';
import {
  ALL_ENGINES,
  SecretField,
  TestButtonWithResult,
  type SectionKey,
  type TestTarget,
} from './SettingsPrimitives';

export interface SettingsAiBridgeProps {
  settings: PublicSettingsResponse | null;
  saving: boolean;
  testingTarget: TestTarget | null;
  testResults: Partial<Record<TestTarget, TestConnectionResult>>;
  matchSection: (keywords: string) => boolean;
  isSectionOpen: (key: SectionKey, keywords: string) => boolean;
  toggleSection: (key: SectionKey) => void;
  sectionPill: (text: string, active?: boolean) => ReactNode;
  markDirty: () => void;
  handleTest: (target: TestTarget) => void | Promise<void>;
  handleDiscoverStrataModels: () => void | Promise<void>;
  chain: string[];
  toggleChainEngine: (engine: string) => void;
  moveChainEngine: (idx: number, dir: -1 | 1) => void;
  strataUrl: string;
  setStrataUrl: (v: string) => void;
  strataModel: string;
  setStrataModel: (v: string) => void;
  strataConcurrency: number;
  setStrataConcurrency: (v: number) => void;
  strataMaxTokens: number;
  setStrataMaxTokens: (v: number) => void;
  strataConnectMs: number;
  setStrataConnectMs: (v: number) => void;
  strataReadMs: number;
  setStrataReadMs: (v: number) => void;
  strataVisionEnabled: boolean;
  setStrataVisionEnabled: (v: boolean) => void;
  enableAiFactcheck: boolean;
  setEnableAiFactcheck: (v: boolean) => void;
  discoveringModels: boolean;
  discoveredModels: string[];
  modelsDiscoveryMeta: { ok: boolean; latencyMs: number; error?: string } | null;
  bridgeMode: 'mock' | 'http';
  setBridgeMode: (v: 'mock' | 'http') => void;
  bridgeUrl: string;
  setBridgeUrl: (v: string) => void;
  bridgeTokenDraft: string;
  setBridgeTokenDraft: (v: string) => void;
  clearBridgeToken: boolean;
  setClearBridgeToken: (updater: (v: boolean) => boolean) => void;
}

export function SettingsAiBridgeSections({
  settings,
  saving,
  testingTarget,
  testResults,
  matchSection,
  isSectionOpen,
  toggleSection,
  sectionPill,
  markDirty,
  handleTest,
  handleDiscoverStrataModels,
  chain,
  toggleChainEngine,
  moveChainEngine,
  strataUrl,
  setStrataUrl,
  strataModel,
  setStrataModel,
  strataConcurrency,
  setStrataConcurrency,
  strataMaxTokens,
  setStrataMaxTokens,
  strataConnectMs,
  setStrataConnectMs,
  strataReadMs,
  setStrataReadMs,
  strataVisionEnabled,
  setStrataVisionEnabled,
  enableAiFactcheck,
  setEnableAiFactcheck,
  discoveringModels,
  discoveredModels,
  modelsDiscoveryMeta,
  bridgeMode,
  setBridgeMode,
  bridgeUrl,
  setBridgeUrl,
  bridgeTokenDraft,
  setBridgeTokenDraft,
  clearBridgeToken,
  setClearBridgeToken,
}: SettingsAiBridgeProps) {
  return (
    <>
      {/* Group 2: AI Engine & Strata */}
      {matchSection('ai engine strata analyzer chain model concurrency max tokens timeout vision factcheck tu kiem chung') && (
      <CollapsibleSection
        title="AI Engine & Strata"
        description={`Chuỗi: ${chain.join(' → ')} · Model: ${strataModel || 'chưa đặt'}`}
        icon={<Cpu size={16} strokeWidth={1.5} />}
        badge={sectionPill(strataModel || 'Chưa đặt', Boolean(strataModel))}
        open={isSectionOpen('ai', 'ai engine strata analyzer chain model concurrency max tokens timeout vision factcheck tu kiem chung')}
        onToggle={() => toggleSection('ai')}
      >

        <div className="space-y-2">
          <div className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
            <span>Thứ tự ưu tiên ANALYZER_CHAIN</span>
            <HelpTip
              title="Chuỗi dự phòng AI Engine"
              hint="Hệ thống thử lần lượt từ engine số 1. Nếu engine trước lỗi hoặc không phản hồi, tự chuyển sang engine kế tiếp."
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {ALL_ENGINES.map((eng) => {
              const active = chain.includes(eng);
              return (
                <button
                  key={eng}
                  type="button"
                  onClick={() => toggleChainEngine(eng)}
                  className={`radar-transition-surface h-8 rounded-[6px] border px-3 text-[12px] font-medium ${
                    active
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {active ? `Bật: ${eng}` : `Tắt: ${eng}`}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {chain.map((eng, idx) => (
              <div
                key={eng}
                className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[12px]"
              >
                <span className="num-tabular text-[var(--text-muted)]">{idx + 1}.</span>
                <span className="font-medium text-[var(--text-primary)]">{eng}</span>
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveChainEngine(idx, -1)}
                  aria-label={`Đưa ${eng} lên trước`}
                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                >
                  <ArrowUp size={12} strokeWidth={1.5} />
                </button>
                <button
                  type="button"
                  disabled={idx === chain.length - 1}
                  onClick={() => moveChainEngine(idx, 1)}
                  aria-label={`Đưa ${eng} xuống sau`}
                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                >
                  <ArrowDown size={12} strokeWidth={1.5} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="strata-url" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>STRATA_BASE_URL</span>
              <HelpTip
                title="Địa chỉ API Strata (OpenAI-compatible)"
                hint="Đường dẫn gốc kết thúc bằng /v1 (ví dụ http://10.170.112.115:8889/v1)."
              />
            </label>
            <input
              id="strata-url"
              type="url"
              value={strataUrl}
              onChange={(e) => {
                setStrataUrl(e.target.value);
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="strata-model" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>STRATA_MODEL</span>
              <HelpTip
                title="Tên model đang load trên Strata"
                hint="Bấm nút Quét model để lấy đúng ID model đang chạy trên server tránh lỗi 404 model."
              />
            </label>
            <div className="flex items-center gap-2">
              <input
                id="strata-model"
                type="text"
                value={strataModel}
                onChange={(e) => {
                  setStrataModel(e.target.value);
                  markDirty();
                }}
                className="num-tabular h-10 sm:h-8 min-w-0 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
              />
              <button
                type="button"
                onClick={handleDiscoverStrataModels}
                disabled={discoveringModels}
                className="radar-transition-surface inline-flex h-10 sm:h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
              >
                {discoveringModels ? (
                  <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                ) : (
                  <Search size={13} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                )}
                <span>{discoveringModels ? 'Đang quét…' : 'Quét model'}</span>
              </button>
            </div>

            {discoveredModels.length > 0 && (
              <select
                aria-label="Chọn model Strata đã quét"
                value={discoveredModels.includes(strataModel) ? strataModel : ''}
                onChange={(e) => {
                  if (e.target.value) {
                    setStrataModel(e.target.value);
                    markDirty();
                  }
                }}
                className="num-tabular h-9 sm:h-8 w-full rounded-[8px] border border-[var(--accent-border)] bg-[var(--bg-surface)] px-2.5 text-[13px] text-[var(--text-primary)]"
              >
                <option value="">-- Chọn từ {discoveredModels.length} model đã quét --</option>
                {discoveredModels.map((modelId) => (
                  <option key={modelId} value={modelId}>
                    {modelId}
                  </option>
                ))}
              </select>
            )}

            {modelsDiscoveryMeta && (
              <div
                className={`inline-flex flex-wrap items-center gap-1.5 rounded-[4px] border px-2 py-0.5 text-[11px] ${
                  modelsDiscoveryMeta.ok
                    ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                    : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
                }`}
              >
                {modelsDiscoveryMeta.ok ? (
                  <span>
                    Tìm thấy {discoveredModels.length} model ({modelsDiscoveryMeta.latencyMs} ms)
                  </span>
                ) : (
                  <span>
                    {modelsDiscoveryMeta.error || 'Quét model thất bại'} ({modelsDiscoveryMeta.latencyMs} ms)
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="strata-conc" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>STRATA_MAX_CONCURRENCY</span>
              <HelpTip
                title="Số request đồng thời tới Strata"
                hint="Đặt 1 nếu GPU chỉ có 1 slot xử lý tuần tự để tránh tranh VRAM và tăng tỷ lệ trúng KV cache."
              />
            </label>
            <input
              id="strata-conc"
              type="number"
              min={1}
              max={8}
              value={strataConcurrency}
              onChange={(e) => {
                setStrataConcurrency(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="strata-max-tokens" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Max tokens (Strata)</span>
              <HelpTip
                title="Giới hạn token đầu ra Strata"
                hint="Nếu model có chế độ suy luận (reasoning_content), đặt quá thấp sẽ làm bài bị rỗng hoặc cắt cụt JSON."
                steps={[
                  'Đặt 16384 cho model bình thường, hoặc 32768 nếu hay gặp lỗi hit max_tokens.',
                  'Nếu vẫn chậm timeout, tăng thêm Read timeout (ms) lên 240000.',
                ]}
              />
            </label>
            <input
              id="strata-max-tokens"
              type="number"
              min={1024}
              max={65536}
              step={1024}
              value={strataMaxTokens}
              onChange={(e) => {
                setStrataMaxTokens(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="strata-conn" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Connect timeout (ms)</span>
              <HelpTip
                title="Thời gian chờ mở kết nối"
                hint="Nếu Strata không phản hồi TCP trong thời gian này, hệ thống coi như offline để fallback nhanh (mặc định 3000 ms)."
              />
            </label>
            <input
              id="strata-conn"
              type="number"
              min={500}
              max={30000}
              value={strataConnectMs}
              onChange={(e) => {
                setStrataConnectMs(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="strata-read" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Read timeout (ms)</span>
              <HelpTip
                title="Thời gian chờ sinh xong văn bản"
                hint="Các bài phân tích dài hoặc model suy luận cần 120000–240000 ms (2–4 phút)."
              />
            </label>
            <input
              id="strata-read"
              type="number"
              min={5000}
              max={600000}
              value={strataReadMs}
              onChange={(e) => {
                setStrataReadMs(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[12px]">
          <span className="text-[var(--text-muted)]">
            Context tối đa Strata: 110,000 token · khuyến nghị 16,384 đến 32,768 cho model suy luận.
          </span>
          <div className="flex items-center gap-1.5">
            {[8192, 16384, 32768].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setStrataMaxTokens(preset);
                  markDirty();
                }}
                className={`num-tabular radar-transition-surface h-7 rounded-[6px] border px-2 text-[11px] font-medium ${
                  strataMaxTokens === preset
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center gap-2 text-[13px] text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={strataVisionEnabled}
            onChange={(e) => {
              setStrataVisionEnabled(e.target.checked);
              markDirty();
            }}
            className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
          />
          <span>Bật đọc ảnh minh họa bằng AI (STRATA_VISION_ENABLED)</span>
          <HelpTip
            title="Multimodal Vision"
            hint="Gửi kèm ảnh bài viết/Reddit để AI đọc biểu đồ, số liệu và ảnh chụp màn hình. Tắt đi nếu bạn chuyển sang model chỉ đọc văn bản hoặc muốn quét nhanh hơn."
          />
        </label>

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="flex items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={enableAiFactcheck}
              onChange={(e) => {
                setEnableAiFactcheck(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 rounded border-[var(--border-strong)]"
            />
            <span>Bật lượt tự kiểm chứng AI (ENABLE_AI_FACTCHECK) cho bài Fit từ 75 trở lên</span>
          </label>
          <HelpTip
            title="Lượt AI tự phản biện số liệu"
            hint="Chạy thêm 1 vòng rà soát số liệu và claims cho các bài repo điểm cao (>=75). Giảm ảo giác nhưng tốn gần gấp đôi thời gian phân tích bài đó."
          />
        </div>

        <TestButtonWithResult
          target="strata"
          label="Test Strata"
          busy={testingTarget === 'strata'}
          disabled={testingTarget !== null || saving}
          result={testResults.strata}
          onTest={handleTest}
        />
      </CollapsibleSection>
      )}

      {/* Group 3: Agent Bridge */}
      {matchSection('agent bridge linux host mock http token hermes agy opencode') && (
      <CollapsibleSection
        title="Agent Bridge (Linux host)"
        description={`Chế độ ${bridgeMode} · ${bridgeUrl || 'chưa đặt URL'}`}
        icon={<Server size={16} strokeWidth={1.5} />}
        badge={sectionPill(bridgeMode, bridgeMode === 'http')}
        open={isSectionOpen('bridge', 'agent bridge linux host mock http token hermes agy opencode')}
        onToggle={() => toggleSection('bridge')}
      >

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="bridge-mode" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>BRIDGE_MODE</span>
              <HelpTip
                title="Chế độ cầu nối CLI"
                hint="Chọn mock khi chạy local dev trên Windows. Chọn http khi triển khai trên NAS/Linux có chạy dịch vụ radar-agent-bridge."
              />
            </label>
            <select
              id="bridge-mode"
              value={bridgeMode}
              onChange={(e) => {
                setBridgeMode(e.target.value === 'http' ? 'http' : 'mock');
                markDirty();
              }}
              className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            >
              <option value="mock">mock (Windows dev)</option>
              <option value="http">http (Linux systemd bridge)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="bridge-url" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>AGENT_BRIDGE_URL</span>
              <HelpTip
                title="URL của Agent Bridge"
                hint="Địa chỉ nội bộ dịch vụ cầu nối chạy CLI hermes / agy / opencode (mặc định cổng 8991)."
              />
            </label>
            <input
              id="bridge-url"
              type="url"
              value={bridgeUrl}
              onChange={(e) => {
                setBridgeUrl(e.target.value);
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
        </div>

        {settings && (
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <span>Bearer token xác thực giữa API và Bridge</span>
              <HelpTip
                title="AGENT_BRIDGE_TOKEN"
                hint="Phải khớp chính xác với biến môi trường của service radar-agent-bridge trên Linux host."
              />
            </div>
            <SecretField
              id="bridge-token"
              label="AGENT_BRIDGE_TOKEN"
              secret={settings.secrets.AGENT_BRIDGE_TOKEN}
              draftValue={bridgeTokenDraft}
              markedClear={clearBridgeToken}
              onChangeDraft={(v) => {
                setBridgeTokenDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearBridgeToken((c) => !c);
                markDirty();
              }}
            />
          </div>
        )}

        <TestButtonWithResult
          target="bridge"
          label="Test Agent Bridge"
          busy={testingTarget === 'bridge'}
          disabled={testingTarget !== null || saving}
          result={testResults.bridge}
          onTest={handleTest}
        />
      </CollapsibleSection>
      )}
    </>
  );
}
