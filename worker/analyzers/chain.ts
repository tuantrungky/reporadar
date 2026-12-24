import {
  RepoAnalysisStructuredSchema,
  type AnalysisEngine,
  type RepoAnalysisStructured,
} from '../schemas.js';
import { analyzeViaAgentBridge } from './bridge.js';
import {
  runEditorialFactCheck,
  StrataAnalyzer,
  StrataOfflineError,
  type AnalyzeRepoPromptInput,
} from './strata.js';
import { verifyEditorialV2AgainstSource } from './verify.js';

export interface AnalyzerChainConfig {
  chain: string[];
  bridgeMode: 'mock' | 'http';
  strataBaseUrl: string;
  strataModel: string;
  strataMaxConcurrency: number;
  strataMaxTokens?: number;
  strataConnectTimeoutMs: number;
  strataReadTimeoutMs: number;
  enableAiFactcheck?: boolean;
  agentBridgeUrl?: string;
  agentBridgeToken?: string;
  fetchImpl?: typeof fetch;
}

export interface AnalyzerChainResult {
  engine: AnalysisEngine;
  structured: RepoAnalysisStructured;
  warnings: string[];
}

export function buildDeterministicMockAnalysis(
  input: AnalyzeRepoPromptInput,
  engine: AnalysisEngine = 'mock',
): RepoAnalysisStructured {
  const isMcpOrSkill =
    input.artifactType === 'MCP server' || input.artifactType === 'Skill';
  const baseScore = isMcpOrSkill ? 84 : input.artifactType === 'Benchmark' ? 42 : 68;
  const recommendation = baseScore >= 75 ? 'install' : baseScore >= 55 ? 'watch' : 'skip';

  const hasCurl = /\b(curl\s+[^|\n]*\|\s*(?:ba)?sh|irm\s+[^|\n]*\|\s*iex)\b/i.test(input.readmeText);
  const flags: Array<'Curl script' | 'Non-MIT'> = [];
  if (hasCurl) flags.push('Curl script');
  if (input.license && !/mit|apache/i.test(input.license)) flags.push('Non-MIT');

  return RepoAnalysisStructuredSchema.parse({
    tldr: `${input.fullName} là ${input.artifactType} thuộc nhóm ${input.layer}. ${input.description || 'Repository mã nguồn mở trên GitHub.'}`,
    usefulness_summary: {
      what_it_does: input.description || `${input.fullName} cung cấp thành phần ${input.artifactType} thuộc lớp ${input.layer}.`,
      why_useful:
        engine === 'mock-fallback'
          ? 'Đây là bản tóm tắt dự phòng do Strata/Bridge đang ngoại tuyến; hãy chạy Phân tích lại khi Strata sẵn sàng.'
          : 'Phân tích nhanh dựa trên metadata GitHub.',
      practical_use_cases: ['Kiểm tra mã nguồn thực tế trước khi tích hợp.'],
    },
    ecosystem_relation: {
      duplicates_or_overlaps: [],
      combine_with: [],
      upgrade_opportunity: 'Chưa đánh giá sâu vì đang ở chế độ dự phòng.',
    },
    quick_info: {
      author_or_org: input.fullName.split('/')[0] || 'unknown',
      stars: input.stars,
      stars_1d: input.stars1d,
      stars_7d: input.stars7d,
      forks: input.forks,
      license: input.license || 'Unknown',
      latest_release: input.latestReleaseTag,
      activity_level: input.stars1d > 50 ? 'Tích cực' : 'Ổn định',
      platforms: ['Windows', 'Linux'],
    },
    architecture_and_features: {
      overview: input.description || `Cấu trúc mã nguồn chính của ${input.fullName}.`,
      key_modules: input.rootEntries.slice(0, 5).map((entry) => ({
        path: entry,
        role: entry.endsWith('/') ? 'Thư mục thành phần' : 'Tệp cấu hình / entrypoint gốc',
      })),
      core_mechanisms: [
        input.readmeText
          ? 'Đã trích xuất hướng dẫn và cấu trúc thư mục từ README.'
          : 'Chưa có README chi tiết.',
      ],
    },
    setup_and_structure: {
      directory_tree: `${input.fullName.split('/')[1] ?? input.fullName}/\n${input.rootEntries
        .slice(0, 6)
        .map((e) => `├── ${e}`)
        .join('\n')}`,
      windows_antigravity_cmd: `git clone https://github.com/${input.fullName}.git`,
      linux_cli_cmd: `git clone https://github.com/${input.fullName}.git`,
      antigravity_prompt: `Đánh giá và tích hợp ${input.fullName} (${input.artifactType}) cho workspace hiện tại.`,
    },
    release_delta: {
      version: input.latestReleaseTag,
      summary:
        input.mode === 'delta'
          ? `Phát hiện bản phát hành mới ${input.latestReleaseTag ?? ''} (trước đó: ${input.previousReleaseTag ?? 'chưa có'}).`
          : `Phân tích chế độ ${input.mode} tại mốc ${input.latestReleaseTag ?? 'main'}.`,
      highlights: input.releaseBody
        ? input.releaseBody
            .split('\n')
            .map((l) => l.trim().replace(/^[-*]\s*/, ''))
            .filter(Boolean)
            .slice(0, 4)
        : ['Cập nhật dữ liệu snapshot và cấu trúc thư mục gốc.'],
    },
    risks_and_trust: {
      flags,
      details:
        flags.length > 0
          ? flags.map((f) => `Phát hiện tín hiệu rủi ro: ${f}.`)
          : ['Không phát hiện script cài đặt từ xa hay license hạn chế trong kiểm tra nhanh.'],
    },
    workflow_fit: {
      score: baseScore,
      recommendation,
      targets: [
        {
          target: 'Antigravity 2.0 (Windows)',
          fit: baseScore >= 75 ? 'high' : 'medium',
          note: `Phân tích từ ${engine} (${input.mode}).`,
        },
        {
          target: 'Hermes + agy + opencode (Linux)',
          fit: baseScore >= 75 ? 'high' : 'medium',
          note: 'Tương thích CLI tiêu chuẩn.',
        },
      ],
      rationale:
        recommendation === 'skip'
          ? 'Độ phù hợp thấp với workflow vận hành agent hằng ngày, nên bỏ qua.'
          : 'Phù hợp để đánh giá sâu hơn khi cần mở rộng công cụ.',
    },
    compatibility_tags: isMcpOrSkill
      ? ['AGY', 'Hermes', 'OpenCode', 'Win', 'Linux', input.artifactType === 'MCP server' ? 'MCP' : 'Skill']
      : ['AGY', 'Win', 'Linux'],
    editorial_v2: {
      tieu_de: input.description
        ? `${input.fullName.split('/')[1] ?? input.fullName}: ${input.description}`.slice(0, 70)
        : input.fullName,
      tom_tat:
        input.description ||
        `${input.fullName} là ${input.artifactType} thuộc nhóm ${input.layer}, hỗ trợ kiểm thử trong workflow agent.`,
      nen_thu_neu:
        recommendation === 'install'
          ? `Nên thử nếu bạn đang tìm ${input.artifactType} cho quy trình ${input.layer}.`
          : 'Nên theo dõi nếu bạn đang quan tâm nhóm công cụ này.',
      bo_qua_neu:
        recommendation === 'skip'
          ? 'Bỏ qua nếu không khớp quy trình làm việc hằng ngày.'
          : 'Bỏ qua nếu bạn đã có công cụ tương tự đang chạy ổn định.',
      dung_de_lam_gi: [
        input.description || `Cung cấp thành phần ${input.artifactType} thuộc lớp ${input.layer}.`,
        'Kiểm tra mã nguồn và cấu trúc lệnh cài đặt trước khi tích hợp.',
      ],
      rui_ro: flags.map((f) => ({
        muc: f === 'Curl script' ? ('cao' as const) : ('vua' as const),
        ten: f,
        tom_tat: `Phát hiện tín hiệu rủi ro ${f} khi rà soát nhanh.`,
        chi_tiet: `Về bảo mật: phát hiện tín hiệu ${f} từ dữ liệu nguồn của ${input.fullName}.`,
        bang_chung: null,
      })),
      cai_dat: [
        {
          he_dieu_hanh: 'Chung',
          lenh: `git clone https://github.com/${input.fullName}.git`,
        },
      ],
      ky_thuat:
        input.rootEntries.length > 0
          ? `Các tệp gốc ghi nhận: ${input.rootEntries.slice(0, 6).join(', ')}.`
          : 'Chưa ghi nhận cây thư mục chi tiết từ nguồn.',
    },
    markdown_vi: [
      `### 1. TL;DR`,
      `${input.fullName} là ${input.artifactType} thuộc lớp ${input.layer}. ${input.description}`,
      '',
      `### 2. Bảng thông tin nhanh`,
      `- **Stars:** \`${input.stars}\` (+${input.stars1d}/1d) · **License:** \`${input.license}\``,
      '',
      `### 3. Kiến trúc & tính năng cốt lõi`,
      input.rootEntries.length > 0
        ? `Các thành phần gốc ghi nhận: ${input.rootEntries.slice(0, 6).map((e) => `\`${e}\``).join(', ')}.`
        : 'Chưa ghi nhận cây thư mục chi tiết.',
      '',
      `### 4. Cấu trúc thư mục & lệnh cài đặt nhanh`,
      `Dùng \`git clone https://github.com/${input.fullName}.git\` để kiểm tra cục bộ.`,
      '',
      `### 5. Thay đổi gần đây / Delta Release`,
      input.latestReleaseTag
        ? `Phiên bản hiện tại: \`${input.latestReleaseTag}\`.`
        : 'Chưa có release chính thức trên GitHub.',
      '',
      `### 6. Rủi ro, giới hạn & độ tin cậy`,
      flags.length > 0 ? `Cảnh báo: ${flags.join(', ')}.` : 'Chưa thấy cảnh báo nổi bật.',
      '',
      `### 7. Độ phù hợp với workflow (${baseScore}/100)`,
      recommendation === 'skip' ? 'Khuyên bỏ qua.' : 'Có thể cân nhắc thử nghiệm.',
    ].join('\n'),
  });
}

/**
 * Runs ANALYZER_CHAIN in order.
 * - `strata` ALWAYS runs live regardless of `BRIDGE_MODE=mock` (BRIDGE_MODE only mocks Linux CLI bridge).
 * - Only falls back to `mock-fallback` if `strata`/bridges are unreachable AND `bridgeMode === 'mock'`.
 */
export async function runAnalyzerChain(
  input: AnalyzeRepoPromptInput,
  config: AnalyzerChainConfig,
): Promise<AnalyzerChainResult> {
  const warnings: string[] = [];
  let sawStrataOffline = false;

  for (const rawEngine of config.chain) {
    const engine = rawEngine.trim().toLowerCase();

    if (engine === 'mock') {
      const mockRes = buildDeterministicMockAnalysis(input, 'mock');
      const verified = verifyEditorialV2AgainstSource(mockRes, input);
      return {
        engine: 'mock',
        structured: verified.structured,
        warnings,
      };
    }

    if (engine === 'strata') {
      const strata = new StrataAnalyzer({
        baseUrl: config.strataBaseUrl,
        model: config.strataModel,
        maxConcurrency: config.strataMaxConcurrency,
        maxTokens: config.strataMaxTokens,
        connectTimeoutMs: config.strataConnectTimeoutMs,
        readTimeoutMs: config.strataReadTimeoutMs,
        fetchImpl: config.fetchImpl,
      });

      try {
        const rawStructured = await strata.analyze(input);
        const verified = verifyEditorialV2AgainstSource(rawStructured, input);
        for (const w of verified.diagnostics.warnings) {
          warnings.push(w);
        }
        let finalStructured = verified.structured;
        if (
          config.enableAiFactcheck &&
          finalStructured.editorial_v2 &&
          finalStructured.workflow_fit.score >= 75
        ) {
          finalStructured = await runEditorialFactCheck(input, finalStructured, {
            baseUrl: config.strataBaseUrl,
            model: config.strataModel,
            maxConcurrency: config.strataMaxConcurrency,
            maxTokens: config.strataMaxTokens,
            connectTimeoutMs: config.strataConnectTimeoutMs,
            readTimeoutMs: config.strataReadTimeoutMs,
            fetchImpl: config.fetchImpl,
          });
        }
        return { engine: 'strata', structured: finalStructured, warnings };
      } catch (err) {
        if (err instanceof StrataOfflineError) {
          sawStrataOffline = true;
          warnings.push(err.message);
          continue;
        }
        warnings.push(`strata error: ${err instanceof Error ? err.message : 'unknown error'}`);
        continue;
      }
    }

    if (engine === 'opencode' || engine === 'agy' || engine === 'hermes') {
      if (config.bridgeMode === 'mock') {
        // BRIDGE_MODE=mock skips Linux host CLI calls; keep searching unless fallback is needed.
        warnings.push(`${engine} skipped (BRIDGE_MODE=mock)`);
        continue;
      }

      if (!config.agentBridgeUrl) {
        warnings.push(`${engine} skipped (AGENT_BRIDGE_URL not set)`);
        continue;
      }

      try {
        const rawStructured = await analyzeViaAgentBridge({
          bridgeUrl: config.agentBridgeUrl,
          token: config.agentBridgeToken ?? '',
          engine,
          input,
          fetchImpl: config.fetchImpl,
        });
        const verified = verifyEditorialV2AgainstSource(rawStructured, input);
        return { engine, structured: verified.structured, warnings };
      } catch (err) {
        warnings.push(
          `${engine} bridge error: ${err instanceof Error ? err.message : 'offline'}`,
        );
        continue;
      }
    }
  }

  if (config.bridgeMode === 'mock' && (sawStrataOffline || config.chain.some((e) => e !== 'strata'))) {
    warnings.push('[MOCK_FALLBACK] Strata không hoàn tất được phân tích và BRIDGE_MODE=mock đang bật; dùng phân tích dự phòng.');
    const fallback = buildDeterministicMockAnalysis(input, 'mock-fallback');
    const detailReason = warnings.join(' | ');
    fallback.risks_and_trust.details = [
      `Lý do fallback: ${detailReason}`,
      ...fallback.risks_and_trust.details,
    ];
    if (fallback.usefulness_summary) {
      fallback.usefulness_summary.why_useful = `Bản phân tích dự phòng (${detailReason}).`;
    }
    return {
      engine: 'mock-fallback',
      structured: fallback,
      warnings,
    };
  }

  throw new Error(
    `All analyzers in chain [${config.chain.join(', ')}] failed. Warnings: ${warnings.join(' | ')}`,
  );
}
