export interface DigestNotificationInput {
  webhookUrl: string;
  scannedCount: number;
  newCount: number;
  newReleaseCount: number;
  highlights: Array<{ fullName: string; score: number; status: string }>;
  fetchImpl?: typeof fetch;
}

function scrubUrl(text: string, secretUrl: string): string {
  if (!secretUrl || secretUrl.length < 6) return text;
  return text.split(secretUrl).join('[REDACTED_WEBHOOK]');
}

/**
 * Sends a concise morning digest notification to WEBHOOK_URL (Telegram/Slack/Discord compatible)
 * with a short timeout and secret-safe error reporting.
 */
export async function sendDigestNotification(
  input: DigestNotificationInput,
): Promise<{ ok: boolean; error?: string }> {
  const url = input.webhookUrl.trim();
  if (!url) return { ok: false, error: 'WEBHOOK_URL is empty' };

  const lines = [
    `GoodAIList Daily Radar: quet ${input.scannedCount} repos (${input.newCount} moi, ${input.newReleaseCount} release moi).`,
    ...input.highlights
      .slice(0, 5)
      .map((h) => `- ${h.fullName} [${h.status}] · Fit ${h.score}/100`),
  ];
  const text = lines.join('\n');

  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        text,
        content: text,
        source: 'goodailist-daily-radar',
        summary: {
          scanned: input.scannedCount,
          new: input.newCount,
          new_release: input.newReleaseCount,
        },
      }),
    });
    if (!res.ok) {
      return { ok: false, error: `Webhook HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'Webhook request failed';
    return { ok: false, error: scrubUrl(raw, url) };
  }
}
