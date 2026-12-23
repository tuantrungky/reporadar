import { RepoAnalysisStructuredSchema, type RepoAnalysisStructured } from '../schemas.js';
import {
  STATIC_ANALYSIS_SYSTEM_PROMPT,
  StrataAnalyzer,
  type AnalyzeRepoPromptInput,
} from './strata.js';

export interface BridgeHealthResponse {
  ok: boolean;
  engines: Record<
    string,
    {
      status: 'ok' | 'degraded' | 'offline';
      version: string | null;
      detail: string;
      latencyMs?: number;
    }
  >;
  checkedAt: string;
}

export async function checkBridgeHealth(
  bridgeUrl: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ reachable: boolean; latencyMs: number; data?: BridgeHealthResponse; detail: string }> {
  const start = Date.now();
  try {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetchImpl(`${bridgeUrl.replace(/\/$/, '')}/health`, {
      headers,
      signal: AbortSignal.timeout(4500),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { reachable: false, latencyMs, detail: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as BridgeHealthResponse;
    return {
      reachable: true,
      latencyMs,
      data,
      detail: bridgeUrl,
    };
  } catch (err) {
    return {
      reachable: false,
      latencyMs: Date.now() - start,
      detail: err instanceof Error ? err.message : 'Unreachable',
    };
  }
}

function extractJsonFromStdout(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Bridge stdout did not contain valid JSON');
  }
}

export async function analyzeViaAgentBridge(options: {
  bridgeUrl: string;
  token: string;
  engine: 'opencode' | 'agy' | 'hermes';
  input: AnalyzeRepoPromptInput;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<RepoAnalysisStructured> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const helper = new StrataAnalyzer({
    baseUrl: 'http://unused',
    model: 'unused',
  });
  const fullPrompt = `${STATIC_ANALYSIS_SYSTEM_PROMPT}\n\n${helper.buildUserPrompt(options.input)}`;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetchImpl(`${options.bridgeUrl.replace(/\/$/, '')}/analyze`, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(options.timeoutMs ?? 240000),
    body: JSON.stringify({
      engine: options.engine,
      mode: options.input.mode,
      prompt: fullPrompt,
      timeoutMs: options.timeoutMs ?? 180000,
    }),
  });

  if (!res.ok) {
    throw new Error(`Agent bridge (${options.engine}) HTTP ${res.status}`);
  }

  const payload = (await res.json()) as {
    ok?: boolean;
    structured?: unknown;
    stdout?: string;
    error?: string;
  };

  if (payload.structured) {
    return RepoAnalysisStructuredSchema.parse(payload.structured);
  }

  if (!payload.stdout) {
    throw new Error(payload.error || `Agent bridge (${options.engine}) returned empty stdout`);
  }

  const parsed = extractJsonFromStdout(payload.stdout);
  return RepoAnalysisStructuredSchema.parse(parsed);
}
