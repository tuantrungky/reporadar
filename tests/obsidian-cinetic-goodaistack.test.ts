import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import {
  discoverStrataModels,
  getPublicSettings,
  testSettingConnection,
  updateSettings,
} from '../apps/api/src/settings.js';
import { parseGoodAIStackHtml } from '../worker/crawler/goodaistack.js';
import {
  buildNewsObsidianNote,
  buildRepoObsidianNote,
  putObsidianVaultNote,
  testObsidianRestApi,
} from '../worker/obsidian/export.js';
import { buildCineticNewsBrief } from '../worker/video/cinetic-brief.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'none',
    authUser: 'admin',
    authPass: '',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *',
    maxAnalysesPerRun: 10,
    databasePath: ':memory:',
    githubToken: '',
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['strata'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'qwen4-strata',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 120000,
    bridgeMode: 'mock',
    agentBridgeUrl: 'http://127.0.0.1:8991',
    agentBridgeToken: '',
    enableHermesNotify: false,
    webhookUrl: '',
    vercelPublishUrl: '',
    vercelPublishToken: '',
    vercelAutoPublish: false,
    youtubeApiKey: '',
    obsidianEnabled: false,
    obsidianApiUrl: 'http://10.170.112.115:27123',
    obsidianApiKey: '',
    obsidianVaultFolder: 'RepoRadar',
    obsidianAutoSync: false,
    ...overrides,
  };
}

const SAMPLE_GOODAISTACK_HTML = `
<table class="dtable dtable-compact dtable-fit repository-list">
  <tbody>
    <tr>
      <td class="dtable-rank repo-col-rank" data-label="#">1</td>
      <td class="repo-col-flag" data-label="Country"><span class="repo-flag" title="USA" role="img" aria-label="USA">🇺🇸</span></td>
      <th scope="row" class="repo-col-name"><a href="/repositories/stablyai/orca" class="repo-name" title="stablyai/orca"><span class="repo-owner">stablyai/</span>orca</a></th>
      <td class="tnum" data-label="Stars"><span class="tnum">209,563</span></td>
      <td class="tnum" data-label="1d"><span class="delta delta-up">+2,878</span><span class="dtable-sub delta-up">+1.39%</span></td>
      <td class="tnum" data-label="7d"><span class="delta delta-up">+18,974</span><span class="dtable-sub delta-up">+9.96%</span></td>
      <td class="tnum" data-label="Forks"><span class="tnum">13,604</span></td>
      <td class="tnum" data-label="GAS score"><span class="metric-na">—</span></td>
      <td class="repo-col-desc" data-label="Description"><details><summary><span class="clamped-description-text">Orca lets you run a fleet of bots with your own subscription.</span></summary></details></td>
      <td data-label="Type"><a class="chip" href="/tools/orca">Product</a></td>
      <td data-label="Layer"><span class="chip-cell"><a class="chip" href="/repositories?layer=ai">AI engineering</a></span></td>
      <td data-label="Category"><span class="chip-cell"><a class="chip" href="/repositories?category=agents">Agent frameworks and orchestration</a></span></td>
      <td data-label="Created">2026-03-17</td>
      <td data-label="Updated">2026-12-24</td>
      <td data-label="Top Devs"></td>
      <td data-label="Contributors"><span class="tnum">100</span></td>
    </tr>
    <tr>
      <td class="dtable-rank repo-col-rank" data-label="#">2</td>
      <td class="repo-col-flag" data-label="Country"><span class="new-flag">NEW</span></td>
      <th scope="row" class="repo-col-name"><a href="/repositories/Taichu-AI/ZDTaichu5.1-4B" class="repo-name" title="Taichu-AI/ZDTaichu5.1-4B"><span class="repo-owner">Taichu-AI/</span>ZDTaichu5.1-4B</a></th>
      <td class="tnum" data-label="Stars"><span class="tnum">2,519</span></td>
      <td class="tnum" data-label="1d"><span class="delta delta-up">+1,674</span><span class="dtable-sub delta-up">+198.11%</span></td>
      <td class="tnum" data-label="7d"><span class="delta muted">-</span><span class="dtable-sub muted">-</span></td>
      <td class="tnum" data-label="Forks"><span class="tnum">2</span></td>
      <td class="tnum" data-label="GAS score">—</td>
      <td class="repo-col-desc" data-label="Description"><span class="clamped-description-text repo-desc">A Multimodal Foundation Model.</span></td>
      <td data-label="Type"><a class="chip" href="/repositories?type=model">Model</a></td>
      <td data-label="Layer"><span class="chip-cell">-</span></td>
      <td data-label="Category"><span class="chip-cell">-</span></td>
      <td data-label="Created">2026-12-18</td>
      <td data-label="Updated">2026-12-24</td>
      <td data-label="Top Devs"></td>
      <td data-label="Contributors"><span class="tnum">1</span></td>
    </tr>
  </tbody>
</table>
`;

describe('GoodAIStack HTML/HTMX adapter', () => {
  it('parses verbatim table.repository-list markup including NEW flag and muted deltas', () => {
    const rows = parseGoodAIStackHtml(SAMPLE_GOODAISTACK_HTML, { minRepos: 2 });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      full_name: 'stablyai/orca',
      github_url: 'https://github.com/stablyai/orca',
      rank: 1,
      stars: 209563,
      stars_1d: 2878,
      stars_1d_pct: 1.39,
      stars_7d: 18974,
      forks: 13604,
      country: 'USA',
      artifact_type: 'Product candidate',
      layer: 'AI engineering',
      category: 'Agent frameworks and orchestration',
      is_new_badge: false,
    });
    expect(rows[1]).toMatchObject({
      full_name: 'Taichu-AI/ZDTaichu5.1-4B',
      rank: 2,
      stars: 2519,
      stars_1d: 1674,
      stars_7d: 0,
      artifact_type: 'Model',
      is_new_badge: true,
    });
  });

  it('filters NEW only rows when includeNewOnly is true', () => {
    const rows = parseGoodAIStackHtml(SAMPLE_GOODAISTACK_HTML, {
      minRepos: 1,
      includeNewOnly: true,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.full_name).toBe('Taichu-AI/ZDTaichu5.1-4B');
  });
});

describe('Obsidian Local REST API exporter & neuron graph', () => {
  it('builds Markdown with YAML frontmatter and [[wikilinks]] and routes folders properly', () => {
    const news = buildNewsObsidianNote({
      id: 'clu-abc123',
      region: 'intl',
      is_interest: true,
      submitted_via: 'telegram',
      headline_vi: 'Cinetic kết hợp Remotion và FFmpeg để tạo video bằng code',
      summary_vi: 'Một framework mở cho AI agent tạo video ngắn.',
      key_points: ['Xuất TypeScript có thể chỉnh sửa', 'Chạy local với FFmpeg'],
      opportunities: ['Tự động render Short tiếng Việt mỗi sáng'],
      created_at: '2026-12-25T05:00:00Z',
    });
    expect(news.path).toContain('RepoRadar/04_Interests/2026-12-25__');
    expect(news.entities).toEqual(expect.arrayContaining(['Cinetic', 'Remotion', 'FFmpeg']));
    expect(news.markdown).toContain('[[Cinetic]]');
    expect(news.markdown).toContain('## Cơ hội ứng dụng');

    const repo = buildRepoObsidianNote({
      full_name: 'Leonxlnx/cinetic',
      owner: 'Leonxlnx',
      name: 'cinetic',
      github_url: 'https://github.com/Leonxlnx/cinetic',
      description: 'Code-first video studio using Remotion and FFmpeg.',
      artifact_type: 'Skill',
      layer: 'AI engineering',
      category: 'Video',
      stars: 1200,
      stars_1d: 85,
      fit_score: 90,
      updated_at: '2026-12-25T05:00:00Z',
    });
    expect(repo.path).toBe('RepoRadar/01_Repos/Leonxlnx__cinetic.md');
    expect(repo.markdown).toContain('fit_score: 90');
  });

  it('sends PUT /vault/<path> and tests connectivity via Local REST API', async () => {
    const calls: Array<{ url: string; method?: string; auth?: string }> = [];
    const fakeFetch: typeof fetch = vi.fn(async (url, init) => {
      calls.push({
        url: String(url),
        method: init?.method,
        auth: (init?.headers as Record<string, string> | undefined)?.Authorization,
      });
      return new Response(JSON.stringify({ authenticated: true, versions: { obsidian: '1.8.0' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const testRes = await testObsidianRestApi({
      apiUrl: 'http://10.170.112.115:27123',
      apiKey: 'obs-secret',
      fetchImpl: fakeFetch,
    });
    expect(testRes.ok).toBe(true);
    expect(testRes.detail).toContain('Obsidian 1.8.0');

    const putRes = await putObsidianVaultNote(
      { apiUrl: 'http://10.170.112.115:27123', apiKey: 'obs-secret', fetchImpl: fakeFetch },
      'RepoRadar/01_Repos/Leonxlnx__cinetic.md',
      '# Hello',
    );
    expect(putRes.ok).toBe(true);
    expect(calls[1]?.method).toBe('PUT');
    expect(calls[1]?.auth).toBe('Bearer obs-secret');
  });
});

describe('Chặng 6 Cinetic Vietnamese video brief generator', () => {
  it('generates vertical 9:16 timeline, SRT subtitles, and Cinetic prompt in Vietnamese', () => {
    const brief = buildCineticNewsBrief({
      id: 'clu-vid1',
      headline_vi: 'Cinetic giúp dựng video AI bằng code',
      summary_vi: 'Chuyển bản tin RepoRadar thành video dọc chỉnh sửa được.',
      key_points: ['Dùng Remotion và FFmpeg', 'Xuất mã nguồn TypeScript'],
      opportunities: ['Tạo kênh Shorts điểm tin AI tiếng Việt tự động'],
      takeaway_vi: 'Nên chạy render trên AISSUbuntu để giữ NAS nhẹ.',
      source_links: [{ title: 'GitHub Cinetic', url: 'https://github.com/Leonxlnx/cinetic', source_name: 'GitHub' }],
      comments_discussion: { phan_bien: ['Cần kiểm tra font tiếng Việt khi render FFmpeg.'] },
    });
    expect(brief.language).toBe('vi');
    expect(brief.engine).toBe('Leonxlnx/cinetic');
    expect(brief.resolution).toBe('1080x1920');
    expect(brief.scenes.length).toBeGreaterThanOrEqual(4);
    expect(brief.srtVi).toContain('00:00:00,000 -->');
    expect(brief.cineticPromptVi).toContain('Cinetic');
    expect(brief.cineticPromptVi).toContain('edge-tts');
  });
});

describe('Strata model discovery & masked YOUTUBE_API_KEY / OBSIDIAN_API_KEY', () => {
  it('discovers models from OpenAI-compatible /models endpoint', async () => {
    const fakeFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ data: [{ id: 'qwen4-strata' }, { id: 'qwen4-35b-a3b-gsq-rco-q3_k_xl' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as unknown as typeof fetch;

    const res = await discoverStrataModels('http://10.170.112.115:8889/v1', 3000, fakeFetch);
    expect(res.ok).toBe(true);
    expect(res.models).toEqual(['qwen4-strata', 'qwen4-35b-a3b-gsq-rco-q3_k_xl']);
  });

  it('masks YOUTUBE_API_KEY and OBSIDIAN_API_KEY in public settings and supports obsidian test target', async () => {
    const db = openDatabase(':memory:');
    const base = makeConfig();
    updateSettings(db, base, {
      YOUTUBE_API_KEY: { value: 'AIzaSyTEST1234567890ABCD' },
      OBSIDIAN_ENABLED: true,
      OBSIDIAN_API_URL: 'http://10.170.112.115:27123',
      OBSIDIAN_API_KEY: { value: 'obs_key_secret_9876' },
      OBSIDIAN_VAULT_FOLDER: 'RepoRadar',
    });

    const pub = getPublicSettings(db, base);
    expect(pub.values.STRATA_MODEL).toBe('qwen4-strata');
    expect(pub.secrets.YOUTUBE_API_KEY.isSet).toBe(true);
    expect(pub.secrets.YOUTUBE_API_KEY.masked).toBe('••••ABCD');
    expect(pub.secrets.OBSIDIAN_API_KEY.isSet).toBe(true);
    expect(pub.secrets.OBSIDIAN_API_KEY.masked).toBe('••••9876');

    const fakeFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ authenticated: true, versions: { obsidian: '1.8.0' } }), { status: 200 }),
    ) as unknown as typeof fetch;
    const check = await testSettingConnection(db, base, 'obsidian', fakeFetch);
    expect(check.ok).toBe(true);
    db.close();
  });
});
