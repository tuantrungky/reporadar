import { describe, expect, it } from 'vitest';
import { sanitizeCardContent } from '../apps/vercel-digest/src/lib/content-sanitizer.js';
import { sanitizeCardContent as sanitizeWorkerContent } from '../worker/publish/content-sanitizer.js';
import middleware from '../apps/vercel-digest/middleware.js';

describe('Playbook v4: [DATA-1] content-sanitizer', () => {
  it('xóa tiền tố lặp X: X:', () => {
    const res = sanitizeCardContent(
      'ARTEX: ARTEX: Hệ thống kiểm thử xâm nhập bằng AI',
      'Công cụ quét lỗ hổng tự động chạy trong Docker nội bộ.',
    );
    expect(res.title).toBe('ARTEX: Hệ thống kiểm thử xâm nhập bằng AI');
    expect(res.flags).toContain('DUPLICATE_PREFIX');
    expect(sanitizeWorkerContent('ARTEX: ARTEX: Hệ thống kiểm thử xâm nhập bằng AI', 'Mô tả khác.').title)
      .toBe('ARTEX: Hệ thống kiểm thử xâm nhập bằng AI');
  });

  it('xóa dấu hai chấm và dấu chấm lửng thừa cuối chuỗi', () => {
    const res = sanitizeCardContent(
      'agent-sprite-forge: Bộ kỹ năng tạo đồ họa 2D:',
      'Tạo GIF và sprite sheet từ mô tả văn bản....',
    );
    expect(res.title.endsWith(':')).toBe(false);
    expect(res.summary.endsWith('....')).toBe(false);
    expect(res.flags).toContain('TRAILING_PUNCTUATION');
  });

  it('chặn tóm tắt lặp lại tiêu đề (> 60%)', () => {
    const res = sanitizeCardContent(
      'freefall: Công cụ thay thế mã nguồn mở cho OpenAI Skydive',
      'freefall: Công cụ thay thế mã nguồn mở cho OpenAI Skydive',
    );
    expect(res.flags).toContain('SUMMARY_REPEATS_TITLE');
    expect(res.summary).toBe('');
  });

  it('gắn cờ tiêu đề tiếng Anh thô chưa dịch', () => {
    const res = sanitizeCardContent(
      'Agent skills that turn a request into 2D game art',
      'Dùng trên máy cục bộ.',
    );
    expect(res.flags).toContain('RAW_ENGLISH_TITLE');
  });
});

describe('Playbook v4: [SEC-1] Edge middleware real HTTP 404', () => {
  it('trả HTTP 404 + X-Robots-Tag noindex cho đường dẫn không tồn tại', () => {
    const res = middleware(new Request('https://rradarr.vercel.app/non-existent-test-404'));
    expect(res).toBeDefined();
    expect(res?.status).toBe(404);
    expect(res?.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('cho qua các route hợp lệ và static/API routes', () => {
    for (const p of [
      '/',
      '/feed.xml',
      '/news-feed.xml',
      '/llms.txt',
      '/api/edition',
      '/assets/index-abc.js',
      '/r/acme/tool',
      '/tin/clu-123',
      '/e/2026-12-31',
    ]) {
      const res = middleware(new Request(`https://rradarr.vercel.app${p}`));
      expect(res, `Expected passthrough for ${p}`).toBeUndefined();
    }
  });
});
