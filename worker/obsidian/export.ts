/**
 * RepoRadar → Obsidian Vault exporter via Local REST API plugin
 * (supports AISSUbuntu LAN host e.g. http://10.170.112.115:27123 or HTTPS 27124).
 *
 * Generates clean Markdown notes with YAML frontmatter, Vietnamese content,
 * structured opportunities, community comment takeaways, and [[wikilinks]]
 * to build a connected knowledge graph ("hệ nơ-ron tri thức") in Obsidian.
 */

export interface ObsidianClientConfig {
  apiUrl: string;
  apiKey: string;
  vaultFolder?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface ObsidianWriteResult {
  ok: boolean;
  path: string;
  error?: string;
  status?: number;
}

export interface ObsidianNewsInput {
  id: string;
  region: 'intl' | 'vn';
  is_interest?: boolean;
  submitted_via?: string | null;
  headline_vi: string;
  summary_vi: string;
  detail_vi?: string;
  key_points?: string[];
  opportunities?: string[];
  takeaway_vi?: string;
  category?: string;
  trust_level?: string;
  importance_score?: number;
  source_links?: Array<{ title: string; url: string; source_name?: string; kind?: string }>;
  comments_discussion?: {
    tom_tat_y_kien?: string;
    dong_thuan?: string[];
    phan_bien?: string[];
    meo_thuc_te?: string[];
  } | null;
  created_at?: string;
  updated_at?: string;
}

export interface ObsidianRepoInput {
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  license?: string;
  stars: number;
  stars_1d: number;
  latest_release_tag?: string | null;
  fit_score?: number | null;
  tldr?: string | null;
  markdown_vi?: string | null;
  compatibility_tags?: string[];
  updated_at?: string;
}

const KNOWN_ENTITIES = [
  'OpenAI',
  'Anthropic',
  'Claude',
  'Google',
  'Gemini',
  'DeepMind',
  'Hugging Face',
  'Qwen',
  'Strata',
  'MCP',
  'Cloudflare',
  'Vercel',
  'GitHub',
  'Remotion',
  'Cinetic',
  'FFmpeg',
  'Obsidian',
  'Ollama',
  'RAG',
  'Agent',
  'Docker',
  'SQLite',
  'Next.js',
  'TypeScript',
  'Python',
  'Playwright',
  'arXiv',
];

function slugifyFilePart(input: string, maxLen = 70): string {
  const folded = String(input ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const trimmed = folded.slice(0, maxLen).replace(/-+$/, '');
  return trimmed || 'note';
}

function escapeYamlString(value: string): string {
  return JSON.stringify(String(value ?? '').replace(/\r?\n/g, ' ').trim());
}

function datePrefix(iso?: string): string {
  if (iso && /^\d{4}-\d{2}-\d{2}/.test(iso)) return iso.slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function encodeVaultPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => seg.trim())
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function extractObsidianEntities(text: string): string[] {
  const haystack = String(text ?? '').toLowerCase();
  const found: string[] = [];
  for (const entity of KNOWN_ENTITIES) {
    const needle = entity.toLowerCase();
    const re = new RegExp(`(^|[^a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
    if (re.test(haystack)) {
      found.push(entity);
    }
  }
  return found.slice(0, 12);
}

export function buildNewsObsidianNote(
  item: ObsidianNewsInput,
  vaultFolder = 'RepoRadar',
): { path: string; markdown: string; entities: string[] } {
  const root = vaultFolder.replace(/^\/+|\/+$/g, '') || 'RepoRadar';
  const folder = item.is_interest
    ? '04_Interests'
    : item.region === 'vn'
      ? '03_News_VN'
      : '02_News_Intl';
  const date = datePrefix(item.created_at || item.updated_at);
  const fileName = `${date}__${slugifyFilePart(item.headline_vi || item.id)}__${item.id.slice(-6)}.md`;
  const path = `${root}/${folder}/${fileName}`;

  const combinedText = [
    item.headline_vi,
    item.summary_vi,
    item.detail_vi ?? '',
    ...(item.key_points ?? []),
    ...(item.opportunities ?? []),
  ].join('\n');
  const entities = extractObsidianEntities(combinedText);

  const tags = [
    'reporadar',
    item.region === 'vn' ? 'tin-vn' : 'tin-quoc-te',
    item.is_interest ? 'quan-tam' : null,
    item.category ? slugifyFilePart(item.category, 30) : null,
  ].filter((t): t is string => Boolean(t));

  const frontmatter = [
    '---',
    `id: ${escapeYamlString(item.id)}`,
    'type: news',
    `region: ${escapeYamlString(item.region)}`,
    `is_interest: ${Boolean(item.is_interest)}`,
    item.submitted_via ? `submitted_via: ${escapeYamlString(item.submitted_via)}` : null,
    item.category ? `category: ${escapeYamlString(item.category)}` : null,
    item.trust_level ? `trust_level: ${escapeYamlString(item.trust_level)}` : null,
    typeof item.importance_score === 'number' ? `importance_score: ${Math.round(item.importance_score)}` : null,
    `created: ${date}`,
    item.source_links?.[0]?.url ? `url: ${escapeYamlString(item.source_links[0].url)}` : null,
    `tags: [${tags.join(', ')}]`,
    entities.length > 0
      ? `entities: [${entities.map((e) => escapeYamlString(`[[${e}]]`)).join(', ')}]`
      : 'entities: []',
    '---',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const sections: string[] = [
    frontmatter,
    '',
    `# ${item.headline_vi}`,
    '',
    `> ${item.summary_vi}`,
  ];

  if (entities.length > 0) {
    sections.push('', `**Thực thể liên kết:** ${entities.map((e) => `[[${e}]]`).join(' · ')}`);
  }

  if (item.takeaway_vi?.trim()) {
    sections.push('', '## Điểm cần biết', item.takeaway_vi.trim());
  }

  if (item.key_points && item.key_points.length > 0) {
    sections.push('', '## Điểm chính', ...item.key_points.map((p) => `- ${p}`));
  }

  if (item.opportunities && item.opportunities.length > 0) {
    sections.push('', '## Cơ hội ứng dụng', ...item.opportunities.map((o) => `- ${o}`));
  }

  if (item.detail_vi?.trim()) {
    sections.push('', '## Nội dung chi tiết', item.detail_vi.trim());
  }

  if (item.comments_discussion?.tom_tat_y_kien) {
    sections.push('', '## Thảo luận cộng đồng (Comment)', item.comments_discussion.tom_tat_y_kien);
    if (item.comments_discussion.dong_thuan?.length) {
      sections.push('', '**Đồng thuận:**', ...item.comments_discussion.dong_thuan.map((x) => `- ${x}`));
    }
    if (item.comments_discussion.phan_bien?.length) {
      sections.push('', '**Phản biện:**', ...item.comments_discussion.phan_bien.map((x) => `- ${x}`));
    }
    if (item.comments_discussion.meo_thuc_te?.length) {
      sections.push('', '**Mẹo thực tế:**', ...item.comments_discussion.meo_thuc_te.map((x) => `- ${x}`));
    }
  }

  if (item.source_links && item.source_links.length > 0) {
    sections.push(
      '',
      '## Nguồn tham khảo',
      ...item.source_links.map(
        (s) => `- [${s.source_name || s.title}](${s.url})`,
      ),
    );
  }

  return { path, markdown: `${sections.join('\n')}\n`, entities };
}

export function buildRepoObsidianNote(
  repo: ObsidianRepoInput,
  vaultFolder = 'RepoRadar',
): { path: string; markdown: string; entities: string[] } {
  const root = vaultFolder.replace(/^\/+|\/+$/g, '') || 'RepoRadar';
  const safeName = `${repo.owner}__${repo.name}`.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `${root}/01_Repos/${safeName}.md`;
  const date = datePrefix(repo.updated_at);

  const combinedText = [
    repo.full_name,
    repo.description,
    repo.tldr ?? '',
    repo.markdown_vi ?? '',
    ...(repo.compatibility_tags ?? []),
  ].join('\n');
  const entities = extractObsidianEntities(combinedText);

  const tags = [
    'reporadar',
    'repo',
    repo.artifact_type ? slugifyFilePart(repo.artifact_type, 30) : null,
    ...(repo.compatibility_tags ?? []).map((t) => slugifyFilePart(t, 24)),
  ].filter((t): t is string => Boolean(t));

  const frontmatter = [
    '---',
    `id: ${escapeYamlString(`repo:${repo.full_name}`)}`,
    'type: repo',
    `repo: ${escapeYamlString(repo.full_name)}`,
    `artifact_type: ${escapeYamlString(repo.artifact_type)}`,
    `layer: ${escapeYamlString(repo.layer)}`,
    `category: ${escapeYamlString(repo.category)}`,
    repo.license ? `license: ${escapeYamlString(repo.license)}` : null,
    `stars: ${repo.stars}`,
    `stars_1d: ${repo.stars_1d}`,
    repo.latest_release_tag ? `release: ${escapeYamlString(repo.latest_release_tag)}` : null,
    typeof repo.fit_score === 'number' ? `fit_score: ${Math.round(repo.fit_score)}` : null,
    `updated: ${date}`,
    `url: ${escapeYamlString(repo.github_url)}`,
    `tags: [${Array.from(new Set(tags)).join(', ')}]`,
    entities.length > 0
      ? `entities: [${entities.map((e) => escapeYamlString(`[[${e}]]`)).join(', ')}]`
      : 'entities: []',
    '---',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const sections: string[] = [
    frontmatter,
    '',
    `# ${repo.full_name}`,
    '',
    `> ${repo.tldr || repo.description}`,
    '',
    `- **GitHub:** ${repo.github_url}`,
    `- **Stars:** ${repo.stars} (+${repo.stars_1d}/1d) | **Fit:** ${repo.fit_score ?? 'Chưa chấm'}/100`,
    entities.length > 0 ? `- **Thực thể liên kết:** ${entities.map((e) => `[[${e}]]`).join(' · ')}` : '',
  ].filter((line) => line !== '');

  if (repo.markdown_vi?.trim()) {
    sections.push('', '## Phân tích 7 mục', repo.markdown_vi.trim());
  }

  return { path, markdown: `${sections.join('\n')}\n`, entities };
}

export async function putObsidianVaultNote(
  config: ObsidianClientConfig,
  relPath: string,
  markdown: string,
): Promise<ObsidianWriteResult> {
  const apiUrl = (config.apiUrl ?? '').trim().replace(/\/+$/, '');
  const apiKey = (config.apiKey ?? '').trim();
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 8000;

  if (!apiUrl || !apiKey) {
    return {
      ok: false,
      path: relPath,
      error: 'Thiếu OBSIDIAN_API_URL hoặc OBSIDIAN_API_KEY.',
    };
  }

  const endpoint = `${apiUrl}/vault/${encodeVaultPath(relPath)}`;
  try {
    const res = await fetchImpl(endpoint, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'text/markdown; charset=utf-8',
      },
      body: markdown,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        path: relPath,
        status: res.status,
        error: `Obsidian REST API HTTP ${res.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`,
      };
    }

    return { ok: true, path: relPath, status: res.status };
  } catch (err) {
    return {
      ok: false,
      path: relPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function testObsidianRestApi(
  config: ObsidianClientConfig,
): Promise<{ ok: boolean; latencyMs: number; message: string; detail: string }> {
  const apiUrl = (config.apiUrl ?? '').trim().replace(/\/+$/, '');
  const apiKey = (config.apiKey ?? '').trim();
  const fetchImpl = config.fetchImpl ?? fetch;
  const start = Date.now();

  if (!apiUrl || !apiKey) {
    return {
      ok: false,
      latencyMs: 0,
      message: 'Chưa cấu hình Obsidian',
      detail: 'Nhập OBSIDIAN_API_URL (ví dụ http://10.170.112.115:27123) và OBSIDIAN_API_KEY.',
    };
  }

  try {
    const res = await fetchImpl(`${apiUrl}/`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(config.timeoutMs ?? 5000),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return {
        ok: false,
        latencyMs,
        message: `HTTP ${res.status}`,
        detail: res.status === 401 ? 'API Key không đúng.' : `Obsidian phản hồi lỗi tại ${apiUrl}`,
      };
    }
    const json = (await res.json().catch(() => null)) as {
      authenticated?: boolean;
      versions?: { self?: string; obsidian?: string };
    } | null;
    const ver = json?.versions?.obsidian ? `Obsidian ${json.versions.obsidian}` : 'Local REST API';
    return {
      ok: true,
      latencyMs,
      message: 'Kết nối Obsidian thành công',
      detail: `${ver} · ${apiUrl}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      message: 'Không kết nối được',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}
