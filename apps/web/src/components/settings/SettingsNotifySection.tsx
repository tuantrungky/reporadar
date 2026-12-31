import type { ReactNode } from 'react';
import { Bell, Download, Globe, Loader2, Send, ShieldCheck, Sparkles } from 'lucide-react';
import type { PublicSettingsResponse, TestConnectionResult } from '../../types';
import { CollapsibleSection } from '../CollapsibleSection';
import { HelpTip } from '../HelpTip';
import {
  SecretField,
  TestButtonWithResult,
  type SectionKey,
  type TestTarget,
} from './SettingsPrimitives';

export interface SettingsNotifyProps {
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
  handleRunWeeklyAiNow: () => void | Promise<void>;
  onOpenOps?: (section?: 'sync' | 'publish' | 'weekly') => void;
  tz: string;
  enableNotify: boolean;
  setEnableNotify: (v: boolean) => void;
  webhookUrlDraft: string;
  setWebhookUrlDraft: (v: string) => void;
  clearWebhookUrl: boolean;
  setClearWebhookUrl: (updater: (v: boolean) => boolean) => void;
  vercelPublishUrl: string;
  setVercelPublishUrl: (v: string) => void;
  vercelAutoPublish: boolean;
  setVercelAutoPublish: (v: boolean) => void;
  vercelTokenDraft: string;
  setVercelTokenDraft: (v: string) => void;
  clearVercelToken: boolean;
  setClearVercelToken: (updater: (v: boolean) => boolean) => void;
  telegramBroadcastEnabled: boolean;
  setTelegramBroadcastEnabled: (v: boolean) => void;
  telegramChannelId: string;
  setTelegramChannelId: (v: string) => void;
  telegramIngestEnabled: boolean;
  setTelegramIngestEnabled: (v: boolean) => void;
  telegramAllowedUserId: string;
  setTelegramAllowedUserId: (v: string) => void;
  telegramTokenDraft: string;
  setTelegramTokenDraft: (v: string) => void;
  clearTelegramToken: boolean;
  setClearTelegramToken: (updater: (v: boolean) => boolean) => void;
  weeklyTelegramEnabled: boolean;
  setWeeklyTelegramEnabled: (v: boolean) => void;
  weeklyAiAutoEnabled: boolean;
  setWeeklyAiAutoEnabled: (v: boolean) => void;
  weeklyAiCron: string;
  setWeeklyAiCron: (v: string) => void;
  weeklyAiAutoPublish: boolean;
  setWeeklyAiAutoPublish: (v: boolean) => void;
  runningWeeklyAi: boolean;
  weeklyAiFeedback: { ok: boolean; text: string } | null;
  authMode: 'none' | 'basic' | 'passcode';
  setAuthMode: (v: 'none' | 'basic' | 'passcode') => void;
  authUser: string;
  setAuthUser: (v: string) => void;
  authPassDraft: string;
  setAuthPassDraft: (v: string) => void;
  clearAuthPass: boolean;
  setClearAuthPass: (updater: (v: boolean) => boolean) => void;
  widgetUtilityEnabled: boolean;
  setWidgetUtilityEnabled: (v: boolean) => void;
  widgetTickerEnabled: boolean;
  setWidgetTickerEnabled: (v: boolean) => void;
  footerDonateEnabled: boolean;
  setFooterDonateEnabled: (v: boolean) => void;
  footerShoutoutEnabled: boolean;
  setFooterShoutoutEnabled: (v: boolean) => void;
  shoutoutTelegramEnabled: boolean;
  setShoutoutTelegramEnabled: (v: boolean) => void;
  shoutoutTelegramMaxPerHour: number;
  setShoutoutTelegramMaxPerHour: (v: number) => void;
}

export function SettingsNotifySection({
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
  handleRunWeeklyAiNow,
  onOpenOps,
  tz,
  enableNotify,
  setEnableNotify,
  webhookUrlDraft,
  setWebhookUrlDraft,
  clearWebhookUrl,
  setClearWebhookUrl,
  vercelPublishUrl,
  setVercelPublishUrl,
  vercelAutoPublish,
  setVercelAutoPublish,
  vercelTokenDraft,
  setVercelTokenDraft,
  clearVercelToken,
  setClearVercelToken,
  telegramBroadcastEnabled,
  setTelegramBroadcastEnabled,
  telegramChannelId,
  setTelegramChannelId,
  telegramIngestEnabled,
  setTelegramIngestEnabled,
  telegramAllowedUserId,
  setTelegramAllowedUserId,
  telegramTokenDraft,
  setTelegramTokenDraft,
  clearTelegramToken,
  setClearTelegramToken,
  weeklyTelegramEnabled,
  setWeeklyTelegramEnabled,
  weeklyAiAutoEnabled,
  setWeeklyAiAutoEnabled,
  weeklyAiCron,
  setWeeklyAiCron,
  weeklyAiAutoPublish,
  setWeeklyAiAutoPublish,
  runningWeeklyAi,
  weeklyAiFeedback,
  authMode,
  setAuthMode,
  authUser,
  setAuthUser,
  authPassDraft,
  setAuthPassDraft,
  clearAuthPass,
  setClearAuthPass,
  widgetUtilityEnabled,
  setWidgetUtilityEnabled,
  widgetTickerEnabled,
  setWidgetTickerEnabled,
  footerDonateEnabled,
  setFooterDonateEnabled,
  footerShoutoutEnabled,
  setFooterShoutoutEnabled,
  shoutoutTelegramEnabled,
  setShoutoutTelegramEnabled,
  shoutoutTelegramMaxPerHour,
  setShoutoutTelegramMaxPerHour,
}: SettingsNotifyProps) {
  return (
    <>
      {/* Group 4: Notifications & Auth */}
      {matchSection('thong bao vercel telegram xac thuc auth dang nhap tong ket tuan weekly infographic bien tap ai webhook widget thoi tiet vang bac usd ticker tin nong donate qr shoutout gop y chong flood') && (
      <CollapsibleSection
        title="Thông báo, Vercel, Telegram & Xác thực"
        description={`Vercel: ${vercelAutoPublish ? 'tự động' : 'thủ công'} · Telegram: ${telegramBroadcastEnabled ? 'bật' : 'tắt'} · Auth: ${settings?.values.AUTH_MODE ?? 'none'}`}
        icon={<Bell size={16} strokeWidth={1.5} />}
        badge={sectionPill(
          telegramBroadcastEnabled || vercelAutoPublish ? 'Đang bật' : 'Tắt',
          telegramBroadcastEnabled || vercelAutoPublish,
        )}
        open={isSectionOpen('notify', 'thong bao vercel telegram xac thuc auth dang nhap tong ket tuan weekly infographic bien tap ai webhook widget thoi tiet vang bac usd ticker tin nong donate qr shoutout gop y chong flood')}
        onToggle={() => toggleSection('notify')}
      >

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={enableNotify}
              onChange={(e) => {
                setEnableNotify(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Bật gửi tóm tắt sáng qua Webhook / Hermes (ENABLE_HERMES_NOTIFY)</span>
          </label>
          <HelpTip
            title="Thông báo qua Webhook"
            hint="Gửi payload JSON tóm tắt sau mỗi lượt sync hoàn tất tới Discord / n8n / Hermes webhook."
          />
        </div>

        {settings && (
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <span>Endpoint nhận POST JSON</span>
              <HelpTip
                title="WEBHOOK_URL"
                hint="Dán URL webhook đích (lưu dạng secret, được ẩn ký tự sau khi lưu)."
              />
            </div>
            <SecretField
              id="webhook-url"
              label="WEBHOOK_URL"
              secret={settings.secrets.WEBHOOK_URL}
              draftValue={webhookUrlDraft}
              markedClear={clearWebhookUrl}
              onChangeDraft={(v) => {
                setWebhookUrlDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearWebhookUrl((c) => !c);
                markDirty();
              }}
            />
          </div>
        )}

        <TestButtonWithResult
          target="webhook"
          label="Gửi thử Webhook"
          busy={testingTarget === 'webhook'}
          disabled={testingTarget !== null || saving}
          result={testResults.webhook}
          onTest={handleTest}
        />

        <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
          <div className="flex items-center gap-2">
            <Globe size={16} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Xuất bản Vercel (T-Radar Public)
            </h3>
          </div>

          <div className="space-y-1">
            <label htmlFor="vercel-publish-url" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>VERCEL_PUBLISH_URL (endpoint POST /api/publish trên Vercel)</span>
              <HelpTip
                title="Kết nối xuất bản lên Vercel"
                hint="Đường dẫn nhận snapshot Tin tức & Repo từ NAS để hiển thị công khai trên Vercel."
                steps={[
                  'Trên Vercel Dashboard, tạo Blob Store và thêm biến môi trường PUBLISH_TOKEN.',
                  'Điền URL dạng https://<ten-app>.vercel.app/api/publish vào ô này.',
                  'Dán đúng giá trị PUBLISH_TOKEN vào ô VERCEL_PUBLISH_TOKEN bên dưới rồi bấm Lưu.',
                ]}
              />
            </label>
            <input
              id="vercel-publish-url"
              type="url"
              value={vercelPublishUrl}
              onChange={(e) => {
                setVercelPublishUrl(e.target.value);
                markDirty();
              }}
              placeholder="https://bao-sang-radar.vercel.app/api/publish"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] placeholder:text-[var(--text-muted)]"
            />
          </div>

          {settings && (
            <SecretField
              id="vercel-publish-token"
              label="VERCEL_PUBLISH_TOKEN (khớp PUBLISH_TOKEN trên Vercel)"
              secret={settings.secrets.VERCEL_PUBLISH_TOKEN}
              draftValue={vercelTokenDraft}
              markedClear={clearVercelToken}
              onChangeDraft={(v) => {
                setVercelTokenDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearVercelToken((c) => !c);
                markDirty();
              }}
            />
          )}

          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={vercelAutoPublish}
              onChange={(e) => {
                setVercelAutoPublish(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Tự động xuất bản lên Vercel sau mỗi lượt cron (05:30, 12:01, 15:01)</span>
          </label>
        </div>

        <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
          <div className="flex items-center gap-2">
            <Send size={16} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Telegram (Broadcast &amp; Nạp link)
            </h3>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={telegramBroadcastEnabled}
              onChange={(e) => {
                setTelegramBroadcastEnabled(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Tự động gửi bản tin &quot;Sáng nay 5 phút&quot; mỗi sáng sau khi xuất bản Vercel</span>
          </label>

          <p className="text-[12px] text-[var(--text-muted)]">
            Mỗi sáng tự gửi 1 lần khi xuất bản Vercel đầu tiên trong ngày (chống lặp giữa các lượt trưa/chiều).
          </p>

          {settings && (
            <div className="space-y-1">
              <SecretField
                id="telegram-bot-token"
                label="TELEGRAM_BOT_TOKEN (tạo qua @BotFather)"
                secret={settings.secrets.TELEGRAM_BOT_TOKEN}
                draftValue={telegramTokenDraft}
                markedClear={clearTelegramToken}
                onChangeDraft={(v) => {
                  setTelegramTokenDraft(v);
                  markDirty();
                }}
                onToggleClear={() => {
                  setClearTelegramToken((c) => !c);
                  markDirty();
                }}
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                Mở @BotFather trên Telegram → /newbot để lấy token và thêm bot làm quản trị viên kênh.
              </p>
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="telegram-channel-id" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>TELEGRAM_CHANNEL_ID (@ten_kenh hoặc -100xxxxxxxxxx)</span>
              <HelpTip
                title="ID kênh Telegram nhận bản tin"
                hint="Kênh công khai dùng @ten_kenh. Kênh riêng tư dùng ID số bắt đầu bằng -100 (lấy bằng cách forward 1 tin sang @userinfobot)."
              />
            </label>
            <input
              id="telegram-channel-id"
              type="text"
              value={telegramChannelId}
              onChange={(e) => {
                setTelegramChannelId(e.target.value);
                markDirty();
              }}
              placeholder="@ten_kenh hoặc -100xxxxxxxxxx"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <TestButtonWithResult
            target="telegram"
            label="Gửi thử Telegram"
            busy={testingTarget === 'telegram'}
            disabled={testingTarget !== null || saving}
            result={testResults.telegram}
            onTest={handleTest}
          />

          <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={telegramIngestEnabled}
                onChange={(e) => {
                  setTelegramIngestEnabled(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>
                Nhận link FB / X / Reddit / YouTube qua tin nhắn riêng (long polling, bắt buộc điền Allowed User ID)
              </span>
            </label>

            <div className="space-y-1">
              <label htmlFor="telegram-allowed-users" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
                <span>TELEGRAM_ALLOWED_USER_ID (whitelist ID số Telegram)</span>
                <HelpTip
                  title="Danh sách tài khoản được phép nạp link"
                  hint="Chỉ những User ID Telegram liệt kê tại đây mới gửi link cho bot xử lý. Ngăn người lạ lạm dụng quota Strata."
                />
              </label>
              <input
                id="telegram-allowed-users"
                type="text"
                value={telegramAllowedUserId}
                onChange={(e) => {
                  setTelegramAllowedUserId(e.target.value);
                  markDirty();
                }}
                placeholder="123456789"
                className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                Lấy ID số qua @userinfobot, cách nhau dấu phẩy nếu có nhiều ID. Bot sẽ từ chối khởi động nếu để trống.
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck size={15} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                Xác thực &amp; Đăng nhập NAS (áp dụng ngay)
              </span>
              <HelpTip
                title="Bật đăng nhập bảo vệ NAS"
                hint="Khuyên bật basic hoặc passcode khi truy cập ngoài LAN (Tailscale / Cloudflare Tunnel / Reverse Proxy). Áp dụng ngay sau khi Lưu."
                steps={[
                  'Chọn chế độ xác thực (basic = tài khoản + mật khẩu; passcode = chỉ 1 mã truy cập).',
                  'Đặt mật khẩu/mã truy cập tối thiểu 6 ký tự vào ô AUTH_PASS.',
                  'Bấm Lưu cài đặt — phiên đăng nhập dùng cookie HttpOnly an toàn & tự khóa 10 phút nếu sai quá 5 lần.',
                ]}
              />
            </div>
            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
              Hiện tại: {authMode}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="auth-mode" className="text-[12px] font-medium text-[var(--text-secondary)]">
                Chế độ xác thực (AUTH_MODE)
              </label>
              <select
                id="auth-mode"
                value={authMode}
                onChange={(e) => {
                  setAuthMode(e.target.value as 'none' | 'basic' | 'passcode');
                  markDirty();
                }}
                className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
              >
                <option value="none">none (không yêu cầu đăng nhập — chỉ dùng LAN/dev)</option>
                <option value="basic">basic (tài khoản + mật khẩu)</option>
                <option value="passcode">passcode (1 mã truy cập duy nhất)</option>
              </select>
            </div>
            {authMode === 'basic' && (
              <div className="space-y-1">
                <label htmlFor="auth-user" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Tài khoản (AUTH_USER)
                </label>
                <input
                  id="auth-user"
                  type="text"
                  value={authUser}
                  onChange={(e) => {
                    setAuthUser(e.target.value);
                    markDirty();
                  }}
                  placeholder="admin"
                  className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                />
              </div>
            )}
          </div>

          {settings && (
            <SecretField
              id="auth-pass"
              label="AUTH_PASS (tối thiểu 6 ký tự khi bật đăng nhập)"
              secret={settings.secrets.AUTH_PASS}
              draftValue={authPassDraft}
              markedClear={clearAuthPass}
              onChangeDraft={(v) => {
                setAuthPassDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearAuthPass((c) => !c);
                markDirty();
              }}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={weeklyTelegramEnabled}
              onChange={(e) => {
                setWeeklyTelegramEnabled(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Bật tổng kết tuần qua Telegram (WEEKLY_TELEGRAM_ENABLED)</span>
            <HelpTip
              title="Tổng kết Tuần (Weekly Digest)"
              hint="Tổng hợp top tin Quốc tế, Việt Nam, top repo tăng sao 7 ngày và các tag nổi bật. Có thể gõ /tuan trên Telegram hoặc tải file .md ngay bên cạnh."
            />
          </label>
          <a
            href="/api/digest/weekly?days=7&format=md"
            target="_blank"
            rel="noopener noreferrer"
            className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)]"
          >
            <Download size={13} strokeWidth={1.5} />
            <span>Tải Tổng kết 7 ngày (.md)</span>
          </a>
        </div>

        <div className="space-y-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles size={15} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                Tự chạy Biên tập AI — Infographic Tuần
              </span>
              <HelpTip
                title="Biên tập AI theo lịch"
                hint="Tới giờ hẹn, máy chủ sẽ tổng hợp số liệu thật 7 ngày, gọi Strata local viết lại tiêu đề/đoạn dẫn/lời bình tạp chí cho 3 mục Repo, Quốc Tế và Việt Nam, lưu cache 7 ngày (và tùy chọn đẩy lên Vercel)."
              />
            </div>
            {onOpenOps ? (
              <button
                type="button"
                onClick={() => onOpenOps('weekly')}
                className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)] hover:bg-[var(--bg-hover)]"
              >
                <Sparkles size={13} strokeWidth={1.5} />
                <span>Mở trong Tác vụ</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleRunWeeklyAiNow()}
                disabled={runningWeeklyAi || saving}
                className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
              >
                {runningWeeklyAi ? (
                  <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                ) : (
                  <Sparkles size={13} strokeWidth={1.5} />
                )}
                <span>{runningWeeklyAi ? 'Đang biên tập…' : 'Chạy Biên tập AI ngay'}</span>
              </button>
            )}
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={weeklyAiAutoEnabled}
              onChange={(e) => {
                setWeeklyAiAutoEnabled(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Tự chạy Biên tập AI theo lịch (WEEKLY_AI_AUTO_ENABLED)</span>
          </label>

          <div className="space-y-1.5">
            <label htmlFor="weekly-ai-cron" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>WEEKLY_AI_CRON (múi giờ {tz})</span>
              <HelpTip
                title="Lịch chạy Biên tập AI Infographic Tuần"
                hint="Dùng cú pháp cron 5 trường. Bấm nhanh các nút gợi ý bên dưới (Chủ nhật 07:00, Thứ 2 06:30, hoặc mỗi ngày 06:00)."
              />
            </label>
            <input
              id="weekly-ai-cron"
              type="text"
              value={weeklyAiCron}
              onChange={(e) => {
                setWeeklyAiCron(e.target.value);
                markDirty();
              }}
              placeholder="0 7 * * 0"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[16px] sm:text-[13px]"
            />
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {[
                { label: 'Chủ nhật 07:00', value: '0 7 * * 0' },
                { label: 'Thứ 2 06:30', value: '30 6 * * 1' },
                { label: 'Mỗi ngày 06:00', value: '0 6 * * *' },
              ].map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => {
                    setWeeklyAiCron(preset.value);
                    markDirty();
                  }}
                  className={`radar-transition-surface num-tabular rounded-[6px] border px-2 py-0.5 text-[11px] font-medium ${
                    weeklyAiCron.trim() === preset.value
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={weeklyAiAutoPublish}
              onChange={(e) => {
                setWeeklyAiAutoPublish(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Tự đẩy bản Infographic lên Vercel sau khi biên tập (WEEKLY_AI_AUTO_PUBLISH)</span>
          </label>

          {weeklyAiFeedback && (
            <div
              role="status"
              className={`rounded-[6px] border px-2.5 py-1.5 text-[12px] ${
                weeklyAiFeedback.ok
                  ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                  : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
              }`}
            >
              {weeklyAiFeedback.text}
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                Giao diện công khai, Widgets &amp; Chống spam Shoutout
              </span>
              <HelpTip
                title="Đồng bộ công tắc giao diện"
                hint="Áp dụng ngay trên NAS và tự động đồng bộ tức thì lên Vercel (cả giao diện lẫn chặn/giới hạn Telegram Shoutout) mỗi khi bấm Lưu — không cần chỉnh biến môi trường trên Vercel."
              />
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">NAS &amp; Vercel đồng bộ tức thì</span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={widgetUtilityEnabled}
                onChange={(e) => {
                  setWidgetUtilityEnabled(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Thanh Thời tiết &amp; Vàng/Bạc/USD</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={widgetTickerEnabled}
                onChange={(e) => {
                  setWidgetTickerEnabled(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Thanh Tin nóng xuyên suốt (Top)</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={footerDonateEnabled}
                onChange={(e) => {
                  setFooterDonateEnabled(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Khối Donate QR Vietcombank</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={footerShoutoutEnabled}
                onChange={(e) => {
                  setFooterShoutoutEnabled(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Ô Shoutout góp ý nhanh (200 chữ)</span>
            </label>
          </div>

          <div className="space-y-2 border-t border-[var(--border-hairline)] pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={shoutoutTelegramEnabled}
                  onChange={(e) => {
                    setShoutoutTelegramEnabled(e.target.checked);
                    markDirty();
                  }}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                <span>Chuyển tiếp Shoutout về Telegram riêng (SHOUTOUT_TELEGRAM_ENABLED)</span>
              </label>
              <HelpTip
                title="Bảo vệ chống flood Telegram"
                hint="Chỉ gửi riêng tới ID admin trong TELEGRAM_ALLOWED_USER_ID (tuyệt đối không gửi ra kênh công khai). Tự chặn trùng 30 phút, tối đa 3 góp ý/15 phút/IP, tối đa 1 link, nghỉ 20s giữa 2 tin và cắt theo trần/giờ."
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="shoutout-tg-max" className="text-[12px] text-[var(--text-secondary)]">
                Trần thông báo Shoutout Telegram/giờ (1–30):
              </label>
              <input
                id="shoutout-tg-max"
                type="number"
                min={1}
                max={30}
                value={shoutoutTelegramMaxPerHour}
                onChange={(e) => {
                  setShoutoutTelegramMaxPerHour(Number(e.target.value));
                  markDirty();
                }}
                className="num-tabular h-8 w-20 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-center text-[13px] text-[var(--text-primary)]"
              />
            </div>
          </div>
        </div>
      </CollapsibleSection>
      )}
    </>
  );
}
