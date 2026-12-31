import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sanitizeCardContent } from '../apps/vercel-digest/src/lib/content-sanitizer.js';
import { sanitizeCardContent as sanitizeWorkerContent } from '../worker/publish/content-sanitizer.js';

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

describe('Playbook v4: [SEC-1] Static HTTP 404 & Hobby 12-function budget', () => {
  const vercelDir = path.resolve(process.cwd(), 'apps/vercel-digest');

  it('giữ tổng số Vercel function <= 12 (không có middleware.ts vượt quota Hobby)', () => {
    const apiFiles = fs
      .readdirSync(path.join(vercelDir, 'api'), { withFileTypes: true })
      .filter((e) => e.isFile() && /\.(ts|js)$/.test(e.name));
    const hasMiddleware = fs.existsSync(path.join(vercelDir, 'middleware.ts'));
    expect(hasMiddleware).toBe(false);
    expect(apiFiles.length).toBeLessThanOrEqual(12);
  });

  it('có static public/404.html với noindex và không có catch-all rewrite về index.html', () => {
    const notFoundHtml = fs.readFileSync(path.join(vercelDir, 'public/404.html'), 'utf8');
    expect(notFoundHtml).toContain('noindex, nofollow');

    const vercelJson = JSON.parse(fs.readFileSync(path.join(vercelDir, 'vercel.json'), 'utf8')) as {
      rewrites?: Array<{ source: string; destination: string }>;
    };
    const hasCatchAllIndex = (vercelJson.rewrites ?? []).some(
      (r) => r.destination === '/index.html' && r.source.includes('(?!'),
    );
    expect(hasCatchAllIndex).toBe(false);
  });
});
