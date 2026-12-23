import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runAnalyzerChain } from '../worker/analyzers/chain.js';
import {
  STATIC_ANALYSIS_SYSTEM_PROMPT,
  StrataAnalyzer,
  StrataOfflineError,
  type AnalyzeRepoPromptInput,
} from '../worker/analyzers/strata.js';
import { parseGoodAIListApiJson, type GoodAIListApiRawRepo } from '../worker/crawler/parser.js';
import { GitHubClient } from '../worker/github/client.js';
import { RepoAnalysisStructuredSchema } from '../worker/schemas.js';

import { truncateReadme } from '../worker/github/truncate.js';

function makeResponse(init: {
  status?: number;
  headers?: Record<string, string>;
  json?: unknown;
  text?: string;
}): Response {
  const status = init.status ?? 200;
  const headers = new Headers(init.headers ?? {});
  const textBody =
    init.json !== undefined
      ? JSON.stringify(init.json)
      : init.text ?? '';
  return {
    status,
    ok: status >= 200 && status < 300,
    headers,
    json: async () => (init.json !== undefined ? init.json : JSON.parse(textBody || '{}')),
    text: async () => textBody,
  } as unknown as Response;
}

function makeSampleInput(fullName: string, stars: number): AnalyzeRepoPromptInput {
  return {
    fullName,
    mode: 'full',
    description: 'Sample repo description',
    artifactType: 'MCP server',
    layer: 'Application',
    license: 'MIT',
    stars,
    stars1d: 45,
    stars7d: 210,
    forks: 18,
    latestReleaseTag: 'v1.0.0',
    previousReleaseTag: null,
    releaseBody: '- Initial release',
    interveningReleases: [],
    rootEntries: ['src/', 'package.json', 'README.md'],
    readmeText: '# Sample\n\n## Install\n`npm i sample`',
    manifestName: 'package.json',
    manifestText: '{"name":"sample"}',
  };
}

describe('README Smart Truncator', () => {
  it('returns full text unchanged when within maxChars', () => {
    const short = '# Tool\n\nShort intro.\n\n## Install\n`npm i tool`';
    const res = truncateReadme(short, { maxChars: 500 });
    expect(res.truncated).toBe(false);
    expect(res.text).toBe(short);
    expect(res.keptSections).toEqual(['full']);
  });

  it('keeps intro and priority sections while dropping low-priority fluff', () => {
    const fluff = Array.from({ length: 40 }, (_, i) => `- Contributor ${i + 1} line of credits`).join('\n');
    const longReadme = [
      '# ToolX',
      '',
      'Local MCP tool for code search.',
      '',
      '## Contributors',
      fluff,
      '',
      '## Install',
      'pip install toolx',
      '',
      '## Architecture',
      'Uses tree-sitter and SQLite.',
      '',
      '## Security',
      'No outbound telemetry.',
      '',
      '## License',
      'MIT',
    ].join('\n');

    const res = truncateReadme(longReadme, { maxChars: 420, introChars: 120 });
    expect(res.truncated).toBe(true);
    expect(res.text.length).toBeLessThanOrEqual(420);
    expect(res.text).toContain('Local MCP tool');
    expect(res.text).toContain('## Install');
    expect(res.text).toContain('## Architecture');
    expect(res.text).not.toContain('Contributor 10');
  });
});

describe('GitHub API ETag Client', () => {
  it('sends If-None-Match, handles 304 Not Modified and 404 no_release, and tracks rate limit', async () => {
    const calls: Array<{ url: string; ifNoneMatch: string | null }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, ifNoneMatch: headers.get('if-none-match') });

      if (url.endsWith('/repos/org/tool')) {
        return makeResponse({
          status: 304,
          headers: { 'x-ratelimit-remaining': '4912', 'x-ratelimit-limit': '5000' },
        });
      }
      if (url.endsWith('/repos/org/tool/releases/latest')) {
        return makeResponse({
          status: 404,
          headers: { 'x-ratelimit-remaining': '4911', 'x-ratelimit-limit': '5000' },
        });
      }
      return makeResponse({ status: 500 });
    };

    const client = new GitHubClient({ token: 'test-pat', fetchImpl: mockFetch });
    const meta = await client.fetchRepoMetadata('org/tool', '"etag-repo-1"');
    const rel = await client.fetchLatestRelease('org/tool', '"etag-rel-1"');

    expect(meta.status).toBe('not_modified');
    expect(rel.status).toBe('no_release');
    expect(rel.tag).toBeNull();
    expect(calls[0].ifNoneMatch).toBe('"etag-repo-1"');
    expect(calls[1].ifNoneMatch).toBe('"etag-rel-1"');
    expect(client.quotaRemaining).toBe(4911);
    expect(client.quotaLimit).toBe(5000);
  });
});

describe('Strata Analyzer KV Prefix Caching & Offline Fallback', () => {
  it('keeps static system prompt free of dynamic repo metrics and identical across calls', async () => {
    expect(STATIC_ANALYSIS_SYSTEM_PROMPT).not.toMatch(/stars=|rank=|2026-/);

    const userPrompts: string[] = [];
    const systemPrompts: string[] = [];
    let capturedMaxTokens = 0;
    let capturedResponseFormat: unknown = undefined;
    const validResponse = {
      tldr: 'MCP server hỗ trợ phân tích mã nguồn cục bộ nhanh và an toàn.',
      usefulness_summary: {
        what_it_does: 'Index codebase cục bộ bằng tree-sitter.',
        why_useful: 'Giảm lượng token gửi LLM.',
        practical_use_cases: ['Tìm symbol trong monorepo'],
      },
      ecosystem_relation: {
        duplicates_or_overlaps: [{ repo: 'astral-ai/codebase-context-mcp', reason: 'Cùng nhóm index AST' }],
        combine_with: [{ target: 'Antigravity', how: 'Gắn qua stdio MCP' }],
        upgrade_opportunity: 'Thay thế việc đọc thủ công toàn file.',
      },
      quick_info: {
        author_or_org: 'org',
        stars: 100,
        stars_1d: 10,
        stars_7d: 50,
        forks: 5,
        license: 'MIT',
        latest_release: 'v1.0.0',
        activity_level: 'Tích cực',
        platforms: ['Windows', 'Linux'],
      },
      architecture_and_features: {
        overview: 'Chia tách parser và cache.',
        key_modules: [{ path: 'src/index.ts', role: 'Entrypoint' }],
        core_mechanisms: ['Local SQLite cache'],
      },
      setup_and_structure: {
        directory_tree: 'repo/\n└── src/',
        windows_antigravity_cmd: 'npm i -g repo',
        linux_cli_cmd: 'npx repo',
        antigravity_prompt: 'Cài đặt MCP server này.',
      },
      release_delta: { version: 'v1.0.0', summary: 'Phát hành đầu tiên.', highlights: ['MVP'] },
      risks_and_trust: { flags: [], details: ['An toàn'] },
      workflow_fit: {
        score: 85,
        recommendation: 'install',
        targets: [{ target: 'Antigravity', fit: 'high', note: 'Stdio ready' }],
        rationale: 'Phù hợp tốt.',
      },
      compatibility_tags: ['AGY', 'Win', 'Linux', 'MCP'],
      markdown_vi: '### 1. TL;DR\nMCP server chạy cục bộ ổn định cho Antigravity và Hermes.',
    };

    const mockFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      systemPrompts.push(body.messages[0].content);
      userPrompts.push(body.messages[1].content);
      capturedMaxTokens = body.max_tokens;
      capturedResponseFormat = body.response_format;
      return makeResponse({
        status: 200,
        json: { choices: [{ message: { content: JSON.stringify(validResponse) } }] },
      });
    };

    const analyzer = new StrataAnalyzer({
      baseUrl: 'http://127.0.0.1:8889/v1',
      model: 'test-local-model',
      maxTokens: 24576,
      fetchImpl: mockFetch,
    });

    await analyzer.analyze({
      ...makeSampleInput('org/alpha', 120),
      existingRadarRepos: [
        {
          fullName: 'astral-ai/codebase-context-mcp',
          category: 'Developer Tooling',
          artifactType: 'MCP server',
          summary: 'Tree-sitter context packer',
        },
      ],
    });
    await analyzer.analyze(makeSampleInput('org/beta', 9800));

    expect(systemPrompts).toHaveLength(2);
    expect(systemPrompts[0]).toBe(systemPrompts[1]);
    expect(systemPrompts[0]).toBe(STATIC_ANALYSIS_SYSTEM_PROMPT);
    expect(systemPrompts[0]).not.toContain('astral-ai/codebase-context-mcp');
    expect(userPrompts[0]).toContain('astral-ai/codebase-context-mcp');
    expect(capturedMaxTokens).toBe(24576);
    expect(capturedResponseFormat).toBeUndefined();

    // Legacy analysis without new optional fields still validates cleanly
    const legacyParse = RepoAnalysisStructuredSchema.safeParse({
      ...validResponse,
      usefulness_summary: undefined,
      ecosystem_relation: undefined,
      raw_metadata_snapshot: undefined,
    });
    expect(legacyParse.success).toBe(true);
  });

  it('throws StrataOfflineError [STRATA_OFFLINE] and falls back visibly to mock-fallback when BRIDGE_MODE=mock', async () => {
    const offlineFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };

    const analyzer = new StrataAnalyzer({
      baseUrl: 'http://127.0.0.1:8889/v1',
      model: 'test-local-model',
      fetchImpl: offlineFetch,
    });

    await expect(analyzer.analyze(makeSampleInput('org/alpha', 100))).rejects.toBeInstanceOf(
      StrataOfflineError,
    );

    const chainRes = await runAnalyzerChain(makeSampleInput('org/alpha', 100), {
      chain: ['strata', 'opencode', 'agy'],
      bridgeMode: 'mock',
      strataBaseUrl: 'http://127.0.0.1:8889/v1',
      strataModel: 'test-local-model',
      strataMaxConcurrency: 1,
      strataConnectTimeoutMs: 500,
      strataReadTimeoutMs: 2000,
      fetchImpl: offlineFetch,
    });

    expect(chainRes.engine).toBe('mock-fallback');
    expect(chainRes.warnings.join(' | ')).toContain('[STRATA_OFFLINE]');
    expect(chainRes.warnings.join(' | ')).toContain('[MOCK_FALLBACK]');
    expect(chainRes.structured.risks_and_trust.details[0]).toContain('[STRATA_OFFLINE]');
    expect(chainRes.structured.markdown_vi).toContain('### 1. TL;DR');
  });

  it('surfaces explicit diagnostic errors on finish_reason=length and reasoning_content budget exhaustion', async () => {
    const lengthFetch: typeof fetch = async () =>
      makeResponse({
        status: 200,
        json: {
          choices: [{ finish_reason: 'length', message: { content: '{"tldr":"cut off...' } }],
          usage: { completion_tokens_details: { reasoning_tokens: 4000 } },
        },
      });

    const a1 = new StrataAnalyzer({
      baseUrl: 'http://127.0.0.1:8889/v1',
      model: 'test-local-model',
      maxTokens: 4096,
      fetchImpl: lengthFetch,
    });
    await expect(a1.analyze(makeSampleInput('org/alpha', 100))).rejects.toThrow(
      /hit max_tokens \(4096\).*reasoning_tokens=4000/,
    );

    const reasoningOnlyFetch: typeof fetch = async () =>
      makeResponse({
        status: 200,
        json: {
          choices: [
            {
              finish_reason: 'stop',
              message: { content: '', reasoning_content: 'Thinking deeply about JSON...' },
            },
          ],
          usage: { completion_tokens_details: { reasoning_tokens: 16384 } },
        },
      });

    const a2 = new StrataAnalyzer({
      baseUrl: 'http://127.0.0.1:8889/v1',
      model: 'test-local-model',
      maxTokens: 16384,
      fetchImpl: reasoningOnlyFetch,
    });
    await expect(a2.analyze(makeSampleInput('org/alpha', 100))).rejects.toThrow(
      /reasoning_content consumed the token budget/,
    );
  });
});

describe('GoodAIList Real API JSON Fixture Parser', () => {
  it('parses real goodailist.com/api/repos fixture rows including null star_7d fields', () => {
    const raw = JSON.parse(
      readFileSync(new URL('./fixtures/goodailist-api-sample.json', import.meta.url), 'utf8'),
    ) as { repos: GoodAIListApiRawRepo[] };

    const rows = parseGoodAIListApiJson(raw.repos, { minRepos: 10, includeNewOnly: false });
    expect(rows).toHaveLength(10);
    expect(rows[0].full_name).toBe('stablyai/orca');
    expect(rows[0].artifact_type).toBe('Product candidate');
    expect(rows[1].full_name).toBe('NVIDIA/NOCA');
    expect(rows[1].stars_7d).toBe(0);
  });
});
