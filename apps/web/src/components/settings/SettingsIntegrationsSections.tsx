import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { BookOpen, Check, Copy, KeyRound, Loader2, PlugZap, RefreshCw } from 'lucide-react';
import type { PublicSettingsResponse, TestConnectionResult } from '../../types';
import { CollapsibleSection } from '../CollapsibleSection';
import { HelpTip } from '../HelpTip';
import { copyTextToClipboard } from '../../utils/clipboard';
import {
  SecretField,
  TestButtonWithResult,
  type SectionKey,
  type TestTarget,
} from './SettingsPrimitives';

export interface SettingsIntegrationsProps {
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
  handleSyncAllToObsidian: () => void | Promise<void>;
  obsidianEnabled: boolean;
  setObsidianEnabled: (v: boolean) => void;
  obsidianApiUrl: string;
  setObsidianApiUrl: (v: string) => void;
  obsidianVaultFolder: string;
  setObsidianVaultFolder: (v: string) => void;
  obsidianAutoSync: boolean;
  setObsidianAutoSync: (v: boolean) => void;
  obsidianApiKeyDraft: string;
  setObsidianApiKeyDraft: (v: string) => void;
  clearObsidianApiKey: boolean;
  setClearObsidianApiKey: Dispatch<SetStateAction<boolean>>;
  syncingObsidian: boolean;
  obsidianSyncResult: {
    ok: boolean;
    exportedNews: number;
    exportedRepos: number;
    failed: number;
    error?: string;
  } | null;
  mcpEnabled: boolean;
  setMcpEnabled: (v: boolean) => void;
  mcpApiTokenDraft: string;
  setMcpApiTokenDraft: (v: string) => void;
  clearMcpApiToken: boolean;
  setClearMcpApiToken: Dispatch<SetStateAction<boolean>>;
  mcpTestResult: { ok: boolean; message: string } | null;
  setMcpTestResult: (v: { ok: boolean; message: string } | null) => void;
  mcpTesting: boolean;
  setMcpTesting: (v: boolean) => void;
  mcpCopied: boolean;
  setMcpCopied: (v: boolean) => void;
  mcpCopyFailed: boolean;
  setMcpCopyFailed: (v: boolean) => void;
  mcpShowSnippet: boolean;
  setMcpShowSnippet: Dispatch<SetStateAction<boolean>>;
}

export function SettingsIntegrationsSections({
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
  handleSyncAllToObsidian,
  obsidianEnabled,
  setObsidianEnabled,
  obsidianApiUrl,
  setObsidianApiUrl,
  obsidianVaultFolder,
  setObsidianVaultFolder,
  obsidianAutoSync,
  setObsidianAutoSync,
  obsidianApiKeyDraft,
  setObsidianApiKeyDraft,
  clearObsidianApiKey,
  setClearObsidianApiKey,
  syncingObsidian,
  obsidianSyncResult,
  mcpEnabled,
  setMcpEnabled,
  mcpApiTokenDraft,
  setMcpApiTokenDraft,
  clearMcpApiToken,
  setClearMcpApiToken,
  mcpTestResult,
  setMcpTestResult,
  mcpTesting,
  setMcpTesting,
  mcpCopied,
  setMcpCopied,
  mcpCopyFailed,
  setMcpCopyFailed,
  mcpShowSnippet,
  setMcpShowSnippet,
}: SettingsIntegrationsProps) {
  return (
    <>
      {/* Group 6: Obsidian (AISSUbuntu · Local REST API) */}
      {matchSection('obsidian vault rest api aissubuntu graph note') && (
      <CollapsibleSection
        title="Obsidian (AISSUbuntu · Local REST API)"
        description={obsidianApiUrl || 'Chưa cấu hình URL Local REST API'}
        icon={<BookOpen size={16} strokeWidth={1.5} />}
        badge={sectionPill(obsidianEnabled ? 'Đang bật' : 'Tắt', obsidianEnabled)}
        open={isSectionOpen('obsidian', 'obsidian vault rest api aissubuntu graph note')}
        onToggle={() => toggleSection('obsidian')}
        actions={
          <button
            type="button"
            onClick={handleSyncAllToObsidian}
            disabled={!obsidianEnabled || saving || syncingObsidian}
            className="radar-transition-surface inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {syncingObsidian ? (
              <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
            ) : (
              <RefreshCw size={12} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            )}
            <span>{syncingObsidian ? 'Đang đồng bộ…' : 'Đồng bộ ngay'}</span>
          </button>
        }
      >

        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={obsidianEnabled}
            onChange={(e) => {
              setObsidianEnabled(e.target.checked);
              markDirty();
            }}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          <span>Bật xuất ghi chú sang Obsidian Vault (OBSIDIAN_ENABLED)</span>
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="obsidian-api-url" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>OBSIDIAN_API_URL</span>
              <HelpTip
                title="Kết nối Obsidian Local REST API"
                hint="Lưu các bài đã duyệt thành ghi chú Markdown có [[wikilinks]] để tạo đồ thị tri thức trên AISSUbuntu."
                steps={[
                  'Cài plugin "Local REST API" trong Obsidian trên máy AISSUbuntu (10.170.112.115).',
                  'Bật HTTP server cổng 27123 (hoặc HTTPS 27124) và sao chép API Key.',
                  'Điền URL + API Key vào đây, bấm Lưu rồi bấm "Test Obsidian".',
                ]}
              />
            </label>
            <input
              id="obsidian-api-url"
              type="url"
              value={obsidianApiUrl}
              onChange={(e) => {
                setObsidianApiUrl(e.target.value);
                markDirty();
              }}
              placeholder="http://10.170.112.115:27123"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="obsidian-vault-folder" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>OBSIDIAN_VAULT_FOLDER</span>
              <HelpTip
                title="Thư mục gốc trong Obsidian Vault"
                hint="Mọi ghi chú tin tức và repo xuất sang Obsidian sẽ nằm gọn trong thư mục con này (mặc định RepoRadar)."
              />
            </label>
            <input
              id="obsidian-vault-folder"
              type="text"
              value={obsidianVaultFolder}
              onChange={(e) => {
                setObsidianVaultFolder(e.target.value);
                markDirty();
              }}
              placeholder="RepoRadar"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>

        {settings && (
          <SecretField
            id="obsidian-api-key"
            label="OBSIDIAN_API_KEY (Bearer token từ plugin Local REST API)"
            secret={settings.secrets.OBSIDIAN_API_KEY}
            draftValue={obsidianApiKeyDraft}
            markedClear={clearObsidianApiKey}
            onChangeDraft={(v) => {
              setObsidianApiKeyDraft(v);
              markDirty();
            }}
            onToggleClear={() => {
              setClearObsidianApiKey((c) => !c);
              markDirty();
            }}
          />
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={obsidianAutoSync}
              onChange={(e) => {
                setObsidianAutoSync(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Tự động đồng bộ tin &amp; repo mới sang Obsidian sau mỗi lượt quét (OBSIDIAN_AUTO_SYNC)</span>
          </label>
          <HelpTip
            title="Đồng bộ tự động Obsidian"
            hint="Khi bật, mỗi lần hoàn tất quét tin hoặc repo mới hệ thống sẽ tự đẩy note Markdown sang máy chủ Obsidian."
          />
        </div>

        <TestButtonWithResult
          target="obsidian"
          label="Test Obsidian"
          busy={testingTarget === 'obsidian'}
          disabled={testingTarget !== null || saving}
          result={testResults.obsidian}
          onTest={handleTest}
        />

        {obsidianSyncResult && (
          <div
            role="status"
            className={`rounded-[8px] border px-3 py-2 text-[12px] ${
              obsidianSyncResult.ok && obsidianSyncResult.failed === 0
                ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                : obsidianSyncResult.ok
                  ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                  : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
            }`}
          >
            {obsidianSyncResult.ok
              ? `Đã xuất ${obsidianSyncResult.exportedNews} tin và ${obsidianSyncResult.exportedRepos} repo sang Obsidian${
                  obsidianSyncResult.failed > 0 ? ` (${obsidianSyncResult.failed} lỗi${obsidianSyncResult.error ? `: ${obsidianSyncResult.error}` : ''})` : '.'
                }`
              : obsidianSyncResult.error || 'Đồng bộ Obsidian thất bại.'}
          </div>
        )}
      </CollapsibleSection>
      )}

      {/* Group 7: MCP Server API */}
      {matchSection('mcp server api agent token claude antigravity') && (
      <CollapsibleSection
        title="MCP Server API (AI Agents)"
        description="Cho phép Antigravity / Claude Code tra cứu thẳng tin tức, repo, tổng kết tuần & kịch bản video"
        icon={<KeyRound size={16} strokeWidth={1.5} />}
        badge={sectionPill(mcpEnabled ? 'Đang bật' : 'Đã tắt', mcpEnabled)}
        open={isSectionOpen('mcp', 'mcp server api agent token claude antigravity')}
        onToggle={() => toggleSection('mcp')}
      >
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={mcpEnabled}
              onChange={(e) => {
                setMcpEnabled(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Bật endpoint MCP Server (MCP_ENABLED)</span>
          </label>
          <HelpTip
            title="Cách kết nối AI Agent vào T-Radar MCP"
            hint="Chuẩn JSON-RPC 2.0 Streamable HTTP gồm 6 tools chỉ đọc & sinh kịch bản."
            steps={[
              'Bật MCP_ENABLED và bấm "Tạo token" (hoặc tự nhập MCP_API_TOKEN) rồi bấm Lưu cài đặt.',
              'Bấm "Copy JSON cho Agent" để lấy cấu hình sẵn sàng.',
              'Dán vào mcp_config.json của Antigravity / Claude Code và thay <MCP_API_TOKEN> bằng token vừa lưu.',
            ]}
          />
        </div>

        <div className="space-y-1">
          <label className="text-[12px] font-medium text-[var(--text-secondary)]">
            MCP Endpoint URL
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly
              value={`${typeof window !== 'undefined' ? window.location.origin : ''}/api/mcp`}
              className="num-tabular h-9 min-w-[220px] flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 font-mono text-[12px] text-[var(--text-primary)]"
            />
            <button
              type="button"
              onClick={() => {
                const url = `${window.location.origin}/api/mcp`;
                const snippet = JSON.stringify(
                  {
                    mcpServers: {
                      reporadar: {
                        url,
                        headers: {
                          Authorization: `Bearer ${mcpApiTokenDraft.trim() || '<MCP_API_TOKEN>'}`,
                        },
                      },
                    },
                  },
                  null,
                  2,
                );
                void copyTextToClipboard(snippet).then((ok) => {
                  if (ok) {
                    setMcpCopyFailed(false);
                    setMcpCopied(true);
                    window.setTimeout(() => setMcpCopied(false), 2000);
                  } else {
                    setMcpCopied(false);
                    setMcpCopyFailed(true);
                    setMcpShowSnippet(true);
                  }
                });
              }}
              className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)]"
            >
              {mcpCopied ? <Check size={13} strokeWidth={1.75} className="text-[var(--sem-positive)]" /> : <Copy size={13} strokeWidth={1.5} />}
              <span>{mcpCopied ? 'Đã copy JSON!' : 'Copy JSON cho Agent'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMcpShowSnippet((prev) => !prev)}
              className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              <span>{mcpShowSnippet ? 'Ẩn JSON' : 'Xem JSON'}</span>
            </button>
            <button
              type="button"
              disabled={mcpTesting}
              onClick={() => {
                setMcpTesting(true);
                setMcpTestResult(null);
                void fetch('/api/mcp', { credentials: 'same-origin' })
                  .then(async (res) => {
                    const data = (await res.json().catch(() => ({}))) as { tools?: Array<{ name: string }> };
                    setMcpTestResult(
                      res.ok
                        ? { ok: true, message: `Sẵn sàng (${data.tools?.length ?? 0} tools)` }
                        : { ok: false, message: `HTTP ${res.status}` },
                    );
                  })
                  .catch(() => setMcpTestResult({ ok: false, message: 'Lỗi kết nối /api/mcp' }))
                  .finally(() => setMcpTesting(false));
              }}
              className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              <PlugZap size={13} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              <span>{mcpTesting ? 'Đang test…' : 'Test MCP'}</span>
            </button>
          </div>
          {mcpCopyFailed && (
            <p className="text-[12px] text-[var(--sem-warning)]">
              Trình duyệt trên HTTP LAN không cho phép tự copy — hãy bôi đen và copy thủ công khung JSON bên dưới.
            </p>
          )}
          {mcpShowSnippet && (
            <pre className="mt-2 select-all overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--text-primary)]">
              {JSON.stringify(
                {
                  mcpServers: {
                    reporadar: {
                      url: `${typeof window !== 'undefined' ? window.location.origin : ''}/api/mcp`,
                      headers: {
                        Authorization: `Bearer ${mcpApiTokenDraft.trim() || '<MCP_API_TOKEN>'}`,
                      },
                    },
                  },
                },
                null,
                2,
              )}
            </pre>
          )}
          {mcpTestResult && (
            <p className={`text-[12px] ${mcpTestResult.ok ? 'text-[var(--sem-positive)]' : 'text-[var(--sem-danger)]'}`}>
              {mcpTestResult.message}
            </p>
          )}
        </div>

        {settings && (
          <div className="space-y-2">
            <SecretField
              id="mcp-api-token"
              label="MCP_API_TOKEN (Bearer token riêng cho AI Agent)"
              secret={settings.secrets.MCP_API_TOKEN ?? { isSet: false, masked: null, source: 'none' }}
              draftValue={mcpApiTokenDraft}
              markedClear={clearMcpApiToken}
              onChangeDraft={(v) => {
                setMcpApiTokenDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearMcpApiToken((c) => !c);
                markDirty();
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const bytes = new Uint8Array(18);
                  crypto.getRandomValues(bytes);
                  const tok = `rr_mcp_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
                  setMcpApiTokenDraft(tok);
                  setClearMcpApiToken(false);
                  markDirty();
                }}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)]"
              >
                <span>Tạo token ngẫu nhiên</span>
              </button>
              <HelpTip
                title="Bảo mật MCP_API_TOKEN"
                hint="Bắt buộc đặt token riêng khi mở T-Radar ngoài LAN. Trình client gửi qua header Authorization: Bearer <token>."
              />
            </div>
          </div>
        )}
      </CollapsibleSection>
      )}
    </>
  );
}
