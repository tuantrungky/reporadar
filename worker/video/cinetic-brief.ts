/**
 * Chặng 6 — Vietnamese Short/Reel Video Brief & Script Pack generator
 * tailored for **Cinetic** (`github.com/Leonxlnx/cinetic`, Remotion + FFmpeg)
 * paired with Vietnamese TTS (`edge-tts` / `VieNeu-TTS` / `Piper`) and `.srt` subtitles.
 */

export interface CineticScene {
  id: string;
  label: string;
  startSec: number;
  endSec: number;
  narrationVi: string;
  onScreenTextVi: string;
  visualHint: string;
}

export interface CineticVideoBrief {
  schemaVersion: 1;
  language: 'vi';
  aspectRatio: '9:16';
  resolution: '1080x1920';
  fps: 30;
  engine: 'Leonxlnx/cinetic';
  recommendedTts: string;
  sourceId: string;
  sourceUrl: string | null;
  sourceName: string | null;
  titleVi: string;
  hookVi: string;
  totalDurationSec: number;
  heroImageUrl: string | null;
  scenes: CineticScene[];
  srtVi: string;
  cineticPromptVi: string;
}

export interface BuildCineticNewsInput {
  id: string;
  headline_vi: string;
  summary_vi: string;
  key_points?: string[];
  opportunities?: string[];
  takeaway_vi?: string;
  hero_image_url?: string | null;
  source_links?: Array<{ title: string; url: string; source_name?: string }>;
  comments_discussion?: {
    tom_tat_y_kien?: string;
    phan_bien?: string[];
    meo_thuc_te?: string[];
  } | null;
}

function formatSrtTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hh = Math.floor(safe / 3600);
  const mm = Math.floor((safe % 3600) / 60);
  const ss = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)},${pad(ms, 3)}`;
}

function estimateSpeechSeconds(text: string, minSec = 4, maxSec = 18): number {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean).length;
  // Vietnamese short-form voiceover averages ~2.8 words/sec
  const est = Math.ceil(words / 2.8) + 1;
  return Math.max(minSec, Math.min(maxSec, est));
}

function buildSrtFromScenes(scenes: CineticScene[]): string {
  return scenes
    .map((scene, idx) => {
      return [
        String(idx + 1),
        `${formatSrtTime(scene.startSec)} --> ${formatSrtTime(scene.endSec)}`,
        scene.narrationVi.trim(),
      ].join('\n');
    })
    .join('\n\n')
    .concat('\n');
}

export function buildCineticNewsBrief(input: BuildCineticNewsInput): CineticVideoBrief {
  const primarySource = input.source_links?.[0];
  const sourceName = primarySource?.source_name || primarySource?.title || null;
  const sourceUrl = primarySource?.url || null;

  const hookVi = input.headline_vi.trim();
  const keyPoints = (input.key_points ?? []).filter(Boolean).slice(0, 3);
  const opportunities = (input.opportunities ?? []).filter(Boolean).slice(0, 3);
  const skeptic = input.comments_discussion?.phan_bien?.[0] || input.takeaway_vi || '';

  const draftScenes: Array<{
    id: string;
    label: string;
    narrationVi: string;
    onScreenTextVi: string;
    visualHint: string;
    minSec: number;
    maxSec: number;
  }> = [
    {
      id: 'hook',
      label: 'Hook mở đầu',
      narrationVi: `${hookVi}. Xem ngay trong 45 giây để không bỏ lỡ cơ hội thực tế.`,
      onScreenTextVi: hookVi,
      visualHint: 'Zoom-in nhẹ ảnh bìa + chữ tiêu đề lớn ở giữa khung 9:16, nhịp nhanh 0-3s.',
      minSec: 4,
      maxSec: 7,
    },
    {
      id: 'what',
      label: 'Chuyện gì vừa xảy ra?',
      narrationVi:
        keyPoints.length > 0
          ? `${input.summary_vi} Điểm đáng chú ý: ${keyPoints.join('. ')}.`
          : input.summary_vi,
      onScreenTextVi: keyPoints.length > 0 ? keyPoints.join(' · ') : input.summary_vi,
      visualHint: 'Thẻ bullet xuất hiện tuần tự theo nhịp giọng đọc (kinetic typography).',
      minSec: 10,
      maxSec: 18,
    },
    {
      id: 'opportunity',
      label: 'Cơ hội thực chiến',
      narrationVi:
        opportunities.length > 0
          ? `Bạn có thể tận dụng ngay: ${opportunities.join('. ')}.`
          : input.takeaway_vi || 'Đây là tín hiệu sớm đáng theo dõi để tự động hóa quy trình.',
      onScreenTextVi: opportunities[0] || input.takeaway_vi || 'Cơ hội áp dụng ngay',
      visualHint: 'Chuyển màu nhấn (accent), hiển thị icon cơ hội / checklist ngắn dễ đọc trên điện thoại.',
      minSec: 9,
      maxSec: 16,
    },
  ];

  if (skeptic) {
    draftScenes.push({
      id: 'caveat',
      label: 'Lưu ý & phản biện',
      narrationVi: `Tuy nhiên cần lưu ý: ${skeptic}`,
      onScreenTextVi: skeptic,
      visualHint: 'Thẻ cảnh báo gọn ở 1/3 dưới màn hình, không che phụ đề.',
      minSec: 5,
      maxSec: 10,
    });
  }

  draftScenes.push({
    id: 'cta',
    label: 'Nguồn & CTA',
    narrationVi: `${sourceName ? `Nguồn từ ${sourceName}. ` : ''}Theo dõi RepoRadar để cập nhật tin AI và công cụ mở mỗi sáng.`,
    onScreenTextVi: sourceName ? `Nguồn: ${sourceName} · RepoRadar` : 'RepoRadar · Tin AI mỗi sáng',
    visualHint: 'End card tối giản với tên nguồn và dòng ghi chú "Tổng hợp bởi AI".',
    minSec: 4,
    maxSec: 6,
  });

  let cursor = 0;
  const scenes: CineticScene[] = draftScenes.map((s) => {
    const dur = estimateSpeechSeconds(s.narrationVi, s.minSec, s.maxSec);
    const scene: CineticScene = {
      id: s.id,
      label: s.label,
      startSec: cursor,
      endSec: cursor + dur,
      narrationVi: s.narrationVi,
      onScreenTextVi: s.onScreenTextVi,
      visualHint: s.visualHint,
    };
    cursor += dur;
    return scene;
  });

  const srtVi = buildSrtFromScenes(scenes);
  const cineticPromptVi = [
    `Tạo video ngắn dọc 9:16 (1080x1920, 30fps, ~${cursor}s) bằng Cinetic (Remotion + FFmpeg) hoàn toàn bằng tiếng Việt.`,
    `Tiêu đề: "${hookVi}"`,
    input.hero_image_url ? `Ảnh bìa gợi ý: ${input.hero_image_url}` : '',
    'Phụ đề tiếng Việt (SRT) đặt ở vùng an toàn 1/3 dưới (tránh nút TikTok/Shorts), font sans-serif rõ dấu tiếng Việt (Be Vietnam Pro / Inter), highlight từ khóa nhấn.',
    'Lồng tiếng gợi ý: edge-tts giọng vi-VN-NamMinhNeural hoặc vi-VN-HoaiMyNeural (tùy chọn VieNeu-TTS local).',
    'Danh sách cảnh:',
    ...scenes.map(
      (sc) => `- [${sc.startSec}s-${sc.endSec}s] ${sc.label}: "${sc.narrationVi}" (Hình ảnh: ${sc.visualHint})`,
    ),
    sourceName ? `Bắt buộc ghi rõ nguồn "${sourceName}" và nhãn "Tổng hợp bởi AI" ở end card.` : 'Bắt buộc ghi nhãn "Tổng hợp bởi AI" ở end card.',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    schemaVersion: 1,
    language: 'vi',
    aspectRatio: '9:16',
    resolution: '1080x1920',
    fps: 30,
    engine: 'Leonxlnx/cinetic',
    recommendedTts: 'edge-tts (vi-VN-NamMinhNeural) | VieNeu-TTS local',
    sourceId: input.id,
    sourceUrl,
    sourceName,
    titleVi: hookVi,
    hookVi,
    totalDurationSec: cursor,
    heroImageUrl: input.hero_image_url ?? null,
    scenes,
    srtVi,
    cineticPromptVi,
  };
}

/**
 * Combines 2-5 news items into one multi-story morning roundup video brief
 * for Cinetic (Remotion + FFmpeg) with unified Vietnamese narration & SRT.
 */
export function buildMultiNewsCineticBrief(inputs: BuildCineticNewsInput[]): CineticVideoBrief {
  const valid = inputs.filter((it) => it && it.headline_vi?.trim()).slice(0, 5);
  if (valid.length === 0) {
    return buildCineticNewsBrief({
      id: 'roundup-empty',
      headline_vi: 'Điểm tin AI sáng nay',
      summary_vi: 'Chưa có bài tin nào để ghép kịch bản.',
    });
  }
  if (valid.length === 1) {
    return buildCineticNewsBrief(valid[0]!);
  }

  const first = valid[0]!;
  const hookVi = `Điểm tin AI sáng nay (${valid.length} tin nóng)`;
  const draftScenes: Array<{
    id: string;
    label: string;
    narrationVi: string;
    onScreenTextVi: string;
    visualHint: string;
    minSec: number;
    maxSec: number;
  }> = [
    {
      id: 'intro',
      label: 'Mở đầu tổng hợp',
      narrationVi: `${hookVi}: nổi bật nhất là ${first.headline_vi}. Xem nhanh trong 60 giây!`,
      onScreenTextVi: hookVi,
      visualHint: 'Card tiêu đề RepoRadar Clips Sáng + đếm ngược nhanh 0-3s (9:16).',
      minSec: 4,
      maxSec: 7,
    },
  ];

  const sourceNames: string[] = [];
  valid.forEach((item, idx) => {
    const srcName = item.source_links?.[0]?.source_name || item.source_links?.[0]?.title;
    if (srcName && !sourceNames.includes(srcName)) sourceNames.push(srcName);
    const point = item.key_points?.[0] || '';
    const opp = item.opportunities?.[0] || '';
    const narration = [
      `Tin số ${idx + 1}: ${item.headline_vi}.`,
      item.summary_vi,
      point ? `Chi tiết: ${point}.` : '',
      opp ? `Ứng dụng: ${opp}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    draftScenes.push({
      id: `story-${idx + 1}`,
      label: `Tin ${idx + 1}/${valid.length}`,
      narrationVi: narration,
      onScreenTextVi: item.headline_vi,
      visualHint: item.hero_image_url
        ? `Hiển thị ảnh bìa (${item.hero_image_url}) + badge số ${idx + 1} + phụ đề nhịp nhanh.`
        : `Card typography số ${idx + 1} + chuyển cảnh wipe mượt.`,
      minSec: 10,
      maxSec: 18,
    });
  });

  const srcSummary = sourceNames.slice(0, 4).join(', ');
  draftScenes.push({
    id: 'cta',
    label: 'Nguồn & CTA',
    narrationVi: `${srcSummary ? `Tổng hợp từ ${srcSummary}. ` : ''}Theo dõi RepoRadar để xem Clips Sáng AI mỗi ngày.`,
    onScreenTextVi: srcSummary ? `Nguồn: ${srcSummary} · RepoRadar` : 'RepoRadar · Clips Sáng AI',
    visualHint: 'End card tối giản với danh sách nguồn và nhãn "Tổng hợp bởi AI".',
    minSec: 4,
    maxSec: 6,
  });

  let cursor = 0;
  const scenes: CineticScene[] = draftScenes.map((s) => {
    const dur = estimateSpeechSeconds(s.narrationVi, s.minSec, s.maxSec);
    const scene: CineticScene = {
      id: s.id,
      label: s.label,
      startSec: cursor,
      endSec: cursor + dur,
      narrationVi: s.narrationVi,
      onScreenTextVi: s.onScreenTextVi,
      visualHint: s.visualHint,
    };
    cursor += dur;
    return scene;
  });

  const srtVi = buildSrtFromScenes(scenes);
  const cineticPromptVi = [
    `Tạo video bản tin tổng hợp dọc 9:16 (1080x1920, 30fps, ~${cursor}s) bằng Cinetic (Remotion + FFmpeg) hoàn toàn bằng tiếng Việt.`,
    `Chủ đề: "${hookVi}" (${valid.length} tin ghép chung)`,
    'Phụ đề tiếng Việt (SRT) đặt ở vùng an toàn 1/3 dưới, font rõ dấu (Be Vietnam Pro / Inter).',
    'Danh sách cảnh:',
    ...scenes.map(
      (sc) => `- [${sc.startSec}s-${sc.endSec}s] ${sc.label}: "${sc.narrationVi}"`,
    ),
    srcSummary ? `Ghi rõ nguồn: ${srcSummary} và nhãn "Tổng hợp bởi AI".` : 'Ghi rõ nhãn "Tổng hợp bởi AI".',
  ].join('\n');

  return {
    schemaVersion: 1,
    language: 'vi',
    aspectRatio: '9:16',
    resolution: '1080x1920',
    fps: 30,
    engine: 'Leonxlnx/cinetic',
    recommendedTts: 'edge-tts (vi-VN-NamMinhNeural) | VieNeu-TTS local',
    sourceId: valid.map((v) => v.id).join('+'),
    sourceUrl: first.source_links?.[0]?.url ?? null,
    sourceName: srcSummary || null,
    titleVi: hookVi,
    hookVi,
    totalDurationSec: cursor,
    heroImageUrl: first.hero_image_url ?? null,
    scenes,
    srtVi,
    cineticPromptVi,
  };
}
