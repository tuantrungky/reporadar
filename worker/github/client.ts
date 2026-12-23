import { truncateReadme } from './truncate.js';

export interface GitHubClientOptions {
  token?: string;
  fetchImpl?: typeof fetch;
  checkTagsIfNoRelease?: boolean;
}

export interface GitHubRepoMetadataResult {
  status: 'ok' | 'not_modified';
  etag: string | null;
  data?: {
    description: string;
    license: string;
    stars: number;
    forks: number;
    default_branch: string;
    pushed_at: string;
    homepage: string | null;
    open_issues_count: number;
    language: string | null;
    topics: string[];
  };
}

export interface GitHubLatestReleaseResult {
  status: 'ok' | 'not_modified' | 'no_release';
  etag: string | null;
  tag: string | null;
  name: string;
  body: string;
  published_at: string | null;
}

export interface GitHubRepoContext {
  rootEntries: string[];
  readmeText: string;
  readmeTruncated: boolean;
  manifestText: string | null;
  manifestName: string | null;
}

export class GitHubClient {
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly checkTagsIfNoRelease: boolean;
  public quotaRemaining: number | null = null;
  public quotaLimit: number | null = null;

  constructor(options: GitHubClientOptions = {}) {
    this.token = options.token?.trim() || '';
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.checkTagsIfNoRelease = options.checkTagsIfNoRelease ?? false;
  }

  private buildHeaders(etag?: string | null, accept = 'application/vnd.github+json'): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: accept,
      'User-Agent': 'GoodAIList-Daily-Radar/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (etag) {
      headers['If-None-Match'] = etag;
    }
    return headers;
  }

  private trackRateLimit(res: Response): void {
    const rem = res.headers.get('x-ratelimit-remaining');
    const lim = res.headers.get('x-ratelimit-limit');
    if (rem !== null && rem !== '') {
      const n = Number.parseInt(rem, 10);
      if (Number.isFinite(n)) this.quotaRemaining = n;
    }
    if (lim !== null && lim !== '') {
      const n = Number.parseInt(lim, 10);
      if (Number.isFinite(n)) this.quotaLimit = n;
    }
  }

  async fetchRepoMetadata(
    fullName: string,
    etagRepo?: string | null,
  ): Promise<GitHubRepoMetadataResult> {
    const res = await this.fetchImpl(`https://api.github.com/repos/${fullName}`, {
      headers: this.buildHeaders(etagRepo),
      signal: AbortSignal.timeout(15000),
    });
    this.trackRateLimit(res);

    if (res.status === 304) {
      return { status: 'not_modified', etag: etagRepo ?? null };
    }
    if (!res.ok) {
      throw new Error(`GitHub repo metadata HTTP ${res.status} for ${fullName}`);
    }

    const json = (await res.json()) as {
      description?: string | null;
      license?: { spdx_id?: string | null; name?: string | null } | null;
      stargazers_count?: number;
      forks_count?: number;
      default_branch?: string;
      pushed_at?: string;
      homepage?: string | null;
      open_issues_count?: number;
      language?: string | null;
      topics?: string[];
    };

    return {
      status: 'ok',
      etag: res.headers.get('etag') ?? etagRepo ?? null,
      data: {
        description: json.description ?? '',
        license: json.license?.spdx_id || json.license?.name || 'Unknown',
        stars: Number(json.stargazers_count ?? 0),
        forks: Number(json.forks_count ?? 0),
        default_branch: json.default_branch || 'main',
        pushed_at: json.pushed_at || '',
        homepage: json.homepage?.trim() || null,
        open_issues_count: Number(json.open_issues_count ?? 0),
        language: json.language?.trim() || null,
        topics: Array.isArray(json.topics) ? json.topics.slice(0, 15) : [],
      },
    };
  }

  async fetchLatestRelease(
    fullName: string,
    etagRelease?: string | null,
  ): Promise<GitHubLatestReleaseResult> {
    const res = await this.fetchImpl(`https://api.github.com/repos/${fullName}/releases/latest`, {
      headers: this.buildHeaders(etagRelease),
      signal: AbortSignal.timeout(15000),
    });
    this.trackRateLimit(res);

    if (res.status === 304) {
      return {
        status: 'not_modified',
        etag: etagRelease ?? null,
        tag: null,
        name: '',
        body: '',
        published_at: null,
      };
    }

    if (res.status === 404) {
      if (this.checkTagsIfNoRelease) {
        const tag = await this.fetchLatestTag(fullName);
        if (tag) {
          return {
            status: 'ok',
            etag: null,
            tag,
            name: tag,
            body: '',
            published_at: null,
          };
        }
      }
      return {
        status: 'no_release',
        etag: null,
        tag: null,
        name: '',
        body: '',
        published_at: null,
      };
    }

    if (!res.ok) {
      throw new Error(`GitHub latest release HTTP ${res.status} for ${fullName}`);
    }

    const json = (await res.json()) as {
      tag_name?: string | null;
      name?: string | null;
      body?: string | null;
      published_at?: string | null;
    };

    return {
      status: 'ok',
      etag: res.headers.get('etag') ?? etagRelease ?? null,
      tag: json.tag_name?.trim() || null,
      name: json.name?.trim() || json.tag_name?.trim() || '',
      body: json.body ?? '',
      published_at: json.published_at ?? null,
    };
  }

  private async fetchLatestTag(fullName: string): Promise<string | null> {
    const res = await this.fetchImpl(`https://api.github.com/repos/${fullName}/tags?per_page=1`, {
      headers: this.buildHeaders(null),
      signal: AbortSignal.timeout(10000),
    });
    this.trackRateLimit(res);
    if (!res.ok) return null;
    const tags = (await res.json()) as Array<{ name?: string }>;
    return tags[0]?.name?.trim() || null;
  }

  async fetchInterveningReleases(
    fullName: string,
    previousTag: string | null,
    latestTag: string | null,
  ): Promise<Array<{ tag: string; body: string }>> {
    if (!latestTag) return [];
    const res = await this.fetchImpl(`https://api.github.com/repos/${fullName}/releases?per_page=8`, {
      headers: this.buildHeaders(null),
      signal: AbortSignal.timeout(15000),
    });
    this.trackRateLimit(res);
    if (!res.ok) return [];

    const releases = (await res.json()) as Array<{ tag_name?: string; body?: string | null }>;
    const collected: Array<{ tag: string; body: string }> = [];
    for (const rel of releases) {
      const tag = rel.tag_name?.trim();
      if (!tag) continue;
      if (previousTag && tag === previousTag) break;
      collected.push({ tag, body: (rel.body ?? '').slice(0, 3000) });
      if (collected.length >= 4) break;
    }
    return collected;
  }

  async fetchRepoContextFiles(fullName: string): Promise<GitHubRepoContext> {
    let rootEntries: string[] = [];
    let manifestName: string | null = null;
    let manifestText: string | null = null;

    const contentsRes = await this.fetchImpl(`https://api.github.com/repos/${fullName}/contents`, {
      headers: this.buildHeaders(null),
      signal: AbortSignal.timeout(15000),
    });
    this.trackRateLimit(contentsRes);

    if (contentsRes.ok) {
      const entries = (await contentsRes.json()) as Array<{ name?: string; type?: string }>;
      if (Array.isArray(entries)) {
        rootEntries = entries
          .slice(0, 40)
          .map((e) => (e.type === 'dir' ? `${e.name}/` : e.name || ''))
          .filter(Boolean);

        if (entries.some((e) => e.name === 'package.json')) {
          manifestName = 'package.json';
        } else if (entries.some((e) => e.name === 'pyproject.toml')) {
          manifestName = 'pyproject.toml';
        }
      }
    }

    const readmeRes = await this.fetchImpl(`https://api.github.com/repos/${fullName}/readme`, {
      headers: this.buildHeaders(null, 'application/vnd.github.raw+json'),
      signal: AbortSignal.timeout(15000),
    });
    this.trackRateLimit(readmeRes);

    let readmeText = '';
    let readmeTruncated = false;
    if (readmeRes.ok) {
      const rawReadme = await readmeRes.text();
      const trunc = truncateReadme(rawReadme, { maxChars: 9000, introChars: 2200 });
      readmeText = trunc.text;
      readmeTruncated = trunc.truncated;
    }

    if (manifestName) {
      const manRes = await this.fetchImpl(
        `https://api.github.com/repos/${fullName}/contents/${manifestName}`,
        {
          headers: this.buildHeaders(null, 'application/vnd.github.raw+json'),
          signal: AbortSignal.timeout(10000),
        },
      );
      this.trackRateLimit(manRes);
      if (manRes.ok) {
        manifestText = (await manRes.text()).slice(0, 4000);
      }
    }

    return {
      rootEntries,
      readmeText,
      readmeTruncated,
      manifestText,
      manifestName,
    };
  }
}
