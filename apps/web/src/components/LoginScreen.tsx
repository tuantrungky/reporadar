import { useState, type FormEvent } from 'react';
import { Lock, Radar } from 'lucide-react';

interface LoginScreenProps {
  authMode: 'basic' | 'passcode';
  onSuccess: () => void;
}

export function LoginScreen({ authMode, onSuccess }: LoginScreenProps) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(
          authMode === 'basic'
            ? { username: username.trim(), password }
            : { passcode: password },
        ),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setError(json.error || `Đăng nhập thất bại (HTTP ${res.status})`);
        return;
      }
      onSuccess();
    } catch {
      setError('Không kết nối được máy chủ RepoRadar.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-5 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-6 shadow-lg"
      >
        <div className="flex items-center gap-2.5">
          <Radar size={20} strokeWidth={1.5} className="text-[var(--accent-text)]" />
          <div>
            <h1 className="text-[16px] font-semibold text-[var(--text-primary)]">
              RepoRadar NAS
            </h1>
            <p className="text-[12px] text-[var(--text-muted)]">
              Đăng nhập để truy cập trang quản trị nội bộ
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {authMode === 'basic' && (
            <div className="space-y-1">
              <label htmlFor="login-user" className="text-[12px] font-medium text-[var(--text-secondary)]">
                Tài khoản
              </label>
              <input
                id="login-user"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="h-10 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[14px] text-[var(--text-primary)]"
              />
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="login-pass" className="text-[12px] font-medium text-[var(--text-secondary)]">
              {authMode === 'basic' ? 'Mật khẩu' : 'Mã truy cập (Passcode)'}
            </label>
            <input
              id="login-pass"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="h-10 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[14px] text-[var(--text-primary)]"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 py-2 text-[12px] text-[var(--sem-danger)]">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !password}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[13px] font-medium text-[var(--accent-text)] hover:opacity-90 disabled:opacity-50"
        >
          <Lock size={14} strokeWidth={1.5} />
          <span>{submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}</span>
        </button>
      </form>
    </div>
  );
}
