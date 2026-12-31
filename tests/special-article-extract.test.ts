import { describe, expect, it } from 'vitest';
import { extractArticleFromHtml } from '../worker/news/article-extract.js';

describe('Special article format extraction & sidebar anti-pollution', () => {
  it('extracts embedded interactive eMagazine stories and rejects <main> hot-daily sidebar pollution', () => {
    const pageUrl = 'https://genk.vn/2026-ai-year-in-review-123.chn';
    const html = `
      <html>
        <head>
          <meta property="og:image" content="https://genk.mediacdn.vn/cover.png" />
        </head>
        <body>
          <main>
            <div class="knc-content detail-content">
              <div id="flai26" data-ready="1">
                <p class="flai-sapo">Năm 2026 chứng kiến AI bước ra khỏi khung chat và thay đổi cách con người làm việc.</p>
                <h2>AI không còn chờ câu hỏi</h2>
                <div class="flai-tile-title">OpenClaw: AI cá nhân gây sốt</div>
                <img src="https://magazine.mediacdn.vn/genk_165/assets/openclaw.jpg" width="800" height="450" />
                <img src="https://magazine.mediacdn.vn/genk_165/assets/codex.jpg" width="800" height="450" />
                <script>
                  (function(){
                    var stories = {
                      openclaw: {
                        tag: '01 &#183; C&#244;ng vi&#7879;c',
                        title: 'OpenClaw: AI c&#225; nh&#226;n g&#226;y s&#7889;t',
                        metrics: ['2 tri&#7879;u l&#432;&#7907;t truy c&#7853;p', '100.000 sao GitHub'],
                        body: '<p>&#272;&#7847;u n&#259;m 2026, OpenClaw cho ph&#233;p AI t&#7921; thao t&#225;c tr&#236;nh duy&#7879;t v&#224; x&#7917; l&#253; email.</p>',
                        source: [['Reuters', 'https://www.reuters.com/tech/openclaw-2026']]
                      },
                      codex: {
                        tag: '01 &#183; C&#244;ng vi&#7879;c',
                        title: 'Codex vi&#7871;t 30.000 d&#242;ng code trong 25 gi&#7901;',
                        metrics: ['25 gi&#7901; li&#234;n t&#7909;c'],
                        body: '<p>Codex ch&#7841;y t&#7921; &#273;&#7897;ng qua h&#417;n 13 nghi&#7879;m thu li&#234;n t&#7909;c m&#224; kh&#244;ng c&#7847;n can thi&#7879;p.</p>',
                        source: [['OpenAI', 'https://openai.com/blog/codex-25h']]
                      }
                    };
                  })();
                </script>
              </div>
            </div>
            <div class="kds-hot-daily">
              <p>NỔI BẬT TRANG CHỦ</p>
              <div class="klwfnswn first">
                <h3>Nếu không có Apple, 2026 đã là một năm buồn của điện thoại gập</h3>
                <p>Chiếc iPhone Duo chỉ góp mặt trong hơn hai tháng cuối năm nhưng đủ để đổi dấu trừ thành dấu cộng. Đây là bài hoàn toàn khác nằm ở sidebar.</p>
                <img src="https://genk.mediacdn.vn/sidebar-iphone-duo.jpg" width="465" height="290" />
              </div>
            </div>
          </main>
        </body>
      </html>
    `;

    const res = extractArticleFromHtml(html, pageUrl);
    expect(res.specialFormat).toBe('interactive');
    expect(res.text).toContain('Bài đặc thù (Đồ họa tương tác / Interactive)');
    expect(res.text).toContain('OpenClaw: AI cá nhân gây sốt');
    expect(res.text).toContain('Codex viết 30.000 dòng code trong 25 giờ');
    expect(res.text).toContain('2 triệu lượt truy cập');
    expect(res.text).toContain('Đầu năm 2026, OpenClaw cho phép AI tự thao tác trình duyệt');
    expect(res.text).toContain('[Reuters](https://www.reuters.com/tech/openclaw-2026)');
    expect(res.text).not.toContain('iPhone Duo');
    expect(res.text).not.toContain('NỔI BẬT TRANG CHỦ');
    expect(res.imageUrls?.some((u) => u.includes('assets/openclaw.jpg'))).toBe(true);
    expect(res.imageUrls?.some((u) => u.includes('sidebar-iphone-duo.jpg'))).toBe(false);
  });

  it('extracts leaf div cards on div-heavy eMagazine pages without inline story script', () => {
    const pageUrl = 'https://example.vn/emagazine-2026-ai-trends';
    const html = `
      <html>
        <body>
          <div class="emag-content">
            <div class="section-title">Toàn cảnh trí tuệ nhân tạo năm 2026</div>
            <div class="card">
              <div class="card-title">Làn sóng tác nhân AI tự hành trong doanh nghiệp</div>
              <div class="card-desc">Hàng trăm công ty Việt Nam bắt đầu thử nghiệm AI agent tự động hóa quy trình hỗ trợ khách hàng và tổng hợp báo cáo nội bộ hàng ngày.</div>
            </div>
            <div class="card">
              <div class="card-title">Chi phí suy luận giảm mạnh trên phần cứng cục bộ</div>
              <div class="card-desc">Các mô hình 30B nén lượng tử chạy mượt trên GPU gia đình, giúp doanh nghiệp nhỏ tự chủ dữ liệu mà không phải gửi lên đám mây nước ngoài.</div>
            </div>
            <div class="card">
              <div class="card-title">Tiêu chuẩn an toàn và bảo mật trở thành yêu cầu bắt buộc</div>
              <div class="card-desc">Các tổ chức tài chính yêu cầu nhật ký kiểm toán đầy đủ trước khi cho phép tác nhân AI truy cập cơ sở dữ liệu sản xuất nhạy cảm.</div>
            </div>
          </div>
        </body>
      </html>
    `;

    const res = extractArticleFromHtml(html, pageUrl);
    expect(res.specialFormat).toBe('emagazine');
    expect(res.text).toContain('Bài đặc thù (eMagazine / Longform)');
    expect(res.text).toContain('Làn sóng tác nhân AI tự hành trong doanh nghiệp');
    expect(res.text).toContain('Chi phí suy luận giảm mạnh trên phần cứng cục bộ');
  });

  it('keeps normal articles with specialFormat null', () => {
    const pageUrl = 'https://example.com/news/regular-article';
    const html = `
      <html>
        <body>
          <article class="post-content">
            <h2>Introducing the new runtime</h2>
            <p>Today we are releasing a faster JavaScript runtime with built-in SQLite support and zero configuration tooling for web teams.</p>
            <p>Benchmarks across real production workloads show lower memory usage and faster cold starts compared with previous releases.</p>
            <p>Developers can upgrade in minutes by updating their package manifest and running the existing test suite without breaking changes.</p>
          </article>
        </body>
      </html>
    `;

    const res = extractArticleFromHtml(html, pageUrl);
    expect(res.specialFormat).toBeNull();
    expect(res.text).not.toContain('Bài đặc thù');
    expect(res.text).toContain('## Introducing the new runtime');
  });
});
