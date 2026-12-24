# GoodAIList Daily Radar

Ứng dụng web tự host (self-hosted) theo dõi `https://goodailist.com/repos` mỗi ngày, đối chiếu GitHub API qua `ETag` (`304 Not Modified`), và xuất bài phân tích kỹ thuật **tiếng Việt 7 mục** bằng LLM local (OpenAI-compatible endpoint) hoặc Host Agent Bridge (`hermes`, `agy`, `opencode`).

---

## 1. Tổng quan & Kiến trúc lai

```text
[Local Browser / Mobile]
          │ HTTP (WEB_BIND_IP:8088)
          ▼
┌────────────────────────────────────────────────────────┐
│ Docker Container: `radar` (Linux host, 172.29.0.0/24)  │
│  - Node.js + Hono API + React/Vite SPA                 │
│  - SQLite WAL (`better-sqlite3` + `schema_migrations`) │
│  - Scheduler `node-cron` (`SYNC_CRON`, `TZ`)           │
│  - Crawler: GoodAIList API JSON + fallback Playwright  │
│    + GitHub Trending/Search fallback khi nguồn lỗi     │
└──────────────┬──────────────────────────┬──────────────┘
               │ HTTP (3s / 240s)         │ HTTP + Bearer
               ▼                          ▼
  Local LLM API (:8889/v1)      radar-agent-bridge (:8991)
  (OpenAI-compatible server)    (Node.js thuần, systemd host)
                                └── spawn() mảng tham số:
                                    opencode | agy | hermes
```

### Tính năng chính
- **Repo sáng (mở mặc định):** Giao diện Bento Grid kiểu nhật báo công nghệ với ảnh hero/screenshot thật trích từ README (`Watchlist của bạn` → `Top 10 GoodAIList` → `Điểm nổi bật Fit > 80`), lịch phân tích tự động `05:30 · 12:01 · 15:01`, lọc/sort đầy đủ, nút **`Sync ngay` / `Dừng sync`** ngay trên thanh thao tác.
- **Tin tức Quốc tế & Việt Nam (2 tab riêng):**
  - **Quốc tế:** Tổng hợp đa nguồn (blog AI chính hãng, Hacker News, Reddit, YouTube, arXiv + sidecar RSSHub). Tự trích nội dung bài gốc & ảnh bìa `og:image` qua `worker/news/article-extract.ts` (SSRF-safe, `4.500` ký tự RSS / `3.500` ký tự mỗi bài gửi Strata) để AI viết lại bằng tiếng Việt dễ đọc kèm trích dẫn tên nguồn tự nhiên. Hỗ trợ **Tìm hiểu sâu + SWOT cá nhân hóa** (đơn lẻ & hàng loạt có xác nhận lịch sử) và **Tóm tắt lại AI**.
  - **Việt Nam:** Chế độ đọc tin thư giãn từ RSS/Web (GenK, Tinh tế, VnExpress, Viblo). Giữ nguyên tiêu đề & nội dung gốc (ưu tiên `<content:encoded>` và fetch trang gốc lấy `og:image`/đoạn văn khi RSS ngắn), AI Strata chỉ bổ sung **khung `Tóm tắt nhanh` dưới 100 chữ** ở đầu bài; ẩn toàn bộ yếu tố kỹ thuật (`VN Gap`, điểm số, `SWOT`).
  - **Kho tin thô (`RawItemsModal`):** Chọn thêm tin chưa gom cụm, xử lý nền tuần tự từng bài có thanh tiến độ trực tiếp & badge từng dòng; đóng/thu gọn cửa sổ bất cứ lúc nào mà không gián đoạn tiến độ.
- **Điều khiển dừng mọi tác vụ & tự phục hồi:** Nút **Dừng** trực tiếp cho quét tin (`POST /api/news/sync/stop`), đồng bộ repo (`POST /api/sync/stop`), dừng toàn bộ hàng đợi phân tích FIFO (`POST /api/jobs/stop-all`), và ngắt `AbortSignal` cho mọi tác vụ AI đơn lẻ/hàng loạt. Tự động dọn các dòng `sync_runs` kẹt ở trạng thái `running` khi server khởi động lại.
- **Trải nghiệm đọc ưu tiên mobile:** Thanh chỉnh cỡ chữ tỷ lệ đồng nhất toàn app (`13–24px`), phân trang `10/20/30/50`, nút cuộn lên đầu trang, header không bám cố định để tối ưu vùng đọc, 4 chủ đề sáng/tối (`Giấy`, `Sương`, `Chiều`, `Đêm` + `Tự động`).
- **Kho GoodAIList:** Bảng khám phá toàn bộ danh sách GoodAIList (lọc `Artifact Type`, `Layer`, `Category`, `Country`, `NEW only`, sắp xếp nhiều cột), liên kết trực tiếp với trạng thái RepoRadar để mở đọc hoặc đưa vào hàng đợi phân tích.
- **Split-Pane (Master–Detail):** Lọc nhanh `Mới hôm nay`, `Release mới`, `Hợp stack (≥70)`, `Chưa đọc`, `Watchlist`, `Tất cả`, `Đã bỏ qua`; phím tắt `j`/`k`, `m`, `w`, `i`, `o`; biểu đồ Stars Sparkline; lịch sử phân tích & guard khi xem bản cũ; copy nhanh lệnh Windows/Linux.
- **Cài đặt & Hệ thống & Logs:** Chỉnh cấu hình runtime lưu trong SQLite `app_settings` (che giấu toàn bộ secret dạng `••••abcd`, chỉnh `STRATA_MAX_TOKENS`, `MAX_ANALYSES_PER_RUN`, multi-cron, kéo/sắp xếp thứ tự ưu tiên & quota từng nguồn tin kèm ước lượng thời gian), test kết nối từng thành phần, theo dõi trực tiếp tiến độ từng bước của `sync_runs`.
- **Incremental Update ("Quy tắc vàng"):** Repo đã có trong DB chỉ gọi AI tạo `delta` khi phát hiện `release_tag` mới; commit thường hoặc `404 /releases/latest` chỉ cập nhật snapshot, không tốn token AI.
- **Dự phòng khi `GoodAIList` gặp sự cố:** Chỉ kích hoạt fallback GitHub Trending + GitHub Search API khi cả API JSON lẫn Playwright đều lỗi; tự lưu xoay vòng backup 30 ngày (`data/backups/`).

---

## 2. Chạy thử trên Windows (`BRIDGE_MODE=mock`)

### Yêu cầu
- Node.js `>= 22`.

### Các bước chạy local
1. Cài dependencies (nếu dùng npm 12 bị chặn install-scripts cho `esbuild` và `better-sqlite3`):
   ```powershell
   npm install
   npm install-scripts approve esbuild better-sqlite3
   npm rebuild esbuild better-sqlite3
   ```
2. Tạo `.env` từ mẫu:
   ```powershell
   Copy-Item .env.example .env
   ```
   Cập nhật `STRATA_BASE_URL` và `STRATA_MODEL` theo LLM server local của bạn (ví dụ `http://<YOUR_SERVER_IP>:8889/v1`).
3. Chạy chế độ dev (API `:8088` + Vite SPA `:5173` có proxy `/api`):
   ```powershell
   npm run dev
   ```
   Hoặc build và chạy single-port tại `http://localhost:8088`:
   ```powershell
   npm run build
   npm --workspace=@radar/api run start
   ```
4. Các lệnh kiểm tra chất lượng:
   ```powershell
   npm run typecheck
   npm test
   npm run build
   ```

---

## 3. Triển khai lên Linux Ubuntu Server (Docker + Host Agent Bridge)

1. **Kiểm tra CLI trên host Ubuntu:**
   ```bash
   chmod +x scripts/probe-agents.sh scripts/install-linux.sh
   ./scripts/probe-agents.sh
   ```
   Đối chiếu kết quả `--version` và `--help` để cập nhật lệnh tương ứng trong `agent-bridge/engines.json` nếu cần.

2. **Chạy script cài đặt tự động:**
   ```bash
   sudo ./scripts/install-linux.sh
   ```
   Script sẽ:
   - Tạo `.env` từ `.env.example`, sinh ngẫu nhiên `AGENT_BRIDGE_TOKEN` (64 ký tự hex), đặt `BRIDGE_MODE=http`.
   - Tạo `./data` và gán quyền đúng UID/GID cho volume `/data`.
   - Cài đặt & kích hoạt `deploy/radar-agent-bridge.service` (`systemd` hardened, lắng nghe `0.0.0.0:8991`).
   - Build và khởi chạy container `radar` qua `deploy/docker-compose.yml` (Playwright pinned `v1.66.1-noble`, `mem_limit: 2g`, `shm_size: 1gb`, subnet `172.29.0.0/24`).

3. **Mở tường lửa `ufw` đúng phạm vi Docker subnet:**
   ```bash
   sudo ufw allow from 172.29.0.0/24 to any port 8889 proto tcp comment 'radar->llm'
   sudo ufw allow from 172.29.0.0/24 to any port 8991 proto tcp comment 'radar->agent-bridge'
   ```

4. **Cấu hình sau triển khai:**
   - Thêm `GITHUB_TOKEN` (Fine-grained PAT public read-only) qua `.env` hoặc trang `Cài đặt` để nâng hạn mức GitHub từ 60 lên 5.000 request/giờ.
   - Mở `http://<YOUR_SERVER_IP>:8088` → tab `Hệ thống & Logs` để xác nhận các dịch vụ đều sáng xanh.

---

## 4. Cấu hình bảo mật

- **Xác thực Web UI (`AUTH_MODE`):** Hỗ trợ `none` (chỉ dùng nội bộ tin cậy), `passcode` (`Authorization: Bearer` hoặc `X-Radar-Passcode`), hoặc `basic` (`Basic Auth`). So sánh mật khẩu dùng `crypto.timingSafeEqual` có kiểm tra độ dài byte trước.
- **Secret Masking:** Toàn bộ secret (`GITHUB_TOKEN`, `AGENT_BRIDGE_TOKEN`, `WEBHOOK_URL`, `AUTH_PASS`, `VERCEL_PUBLISH_TOKEN`) không bao giờ được trả raw qua `GET /api/settings` (chỉ trả `isSet` và chuỗi che `••••abcd`) và tự động che khỏi log lỗi.
- **Chống Prompt Injection & XSS:** Nội dung không tin cậy từ GitHub (`README.md`, mô tả, release notes) luôn được bọc trong `<untrusted_repo_content>` khi gửi AI, đầu ra AI được validate bằng Zod trước khi ghi DB, và mọi HTML/Markdown đều đi qua DOMPurify khi hiển thị.
- **Cô lập Host Agent Bridge:** Không mount `/var/run/docker.sock`. Bridge chạy process riêng qua `systemd` (`NoNewPrivileges=true`, `ProtectSystem=strict`, `PrivateTmp=true`, `MemoryMax=1G`), `spawn()` bằng mảng tham số (cấm shell), xóa các biến môi trường nhạy cảm trước khi gọi CLI, và kill cả process group khi quá timeout.

---

## 5. Troubleshooting nhanh

- **Lỗi `CRLF` khi chạy `.sh` hoặc `.service` trên Ubuntu:** `.gitattributes` đã ép `eol=lf` cho `*.sh`, `*.service`, `*.mjs`, `Dockerfile`, `*.yml`. Nếu clone sai cấu hình cũ, chạy `git rm --cached -r . && git reset --hard`.
- **Lỗi quyền ghi SQLite WAL (`SQLITE_READONLY` trong Docker):** Đảm bảo `PUID`/`PGID` trong `.env` khớp với chủ sở hữu thư mục `./data` (`chown -R 1000:1000 data`).
- **Playwright tốn RAM hoặc crash tab:** Container đã cấu hình `init: true`, `shm_size: "1gb"`, `mem_limit: "2g"`; crawler mặc định ưu tiên JSON API của GoodAIList và chỉ mở Playwright khi cần fallback.
- **`[STRATA_OFFLINE]`:** Nếu LLM server local tạm dừng hoặc timeout, hệ thống tự động fallback sang engine kế tiếp trong `ANALYZER_CHAIN`.
- **Model suy luận bị cắt cụt JSON:** Tăng `STRATA_MAX_TOKENS` trong tab `Cài đặt` (mặc định `16384`, cho phép chỉnh `1024–65536`).

---

## 6. Phiên bản Public Vercel (`apps/vercel-digest`)

Để đọc `Báo sáng Công nghệ` công khai ở mọi nơi (không cần mở cổng LAN ra Internet và không lộ API AI hay token nội bộ), RepoRadar cung cấp ứng dụng đọc công khai độc lập tại `apps/vercel-digest/` (hỗ trợ **PWA installable** trên mobile/desktop) theo kiến trúc **Vercel Blob + `POST /api/publish`**:

1. **Tạo Project trên Vercel:**
   - Import repository vào Vercel, đặt **Root Directory** là `apps/vercel-digest`.
   - Framework Preset: **Vite** (`npm run build`, Output Directory: `dist`).
2. **Gắn Vercel Blob Store:**
   - Trong Vercel Project → tab **Storage** → **Create Database / Store** → chọn **Blob (Public)** → gắn vào Project (`BLOB_READ_WRITE_TOKEN` được cấp tự động).
3. **Cấu hình `PUBLISH_TOKEN` trên Vercel:**
   - Tạo chuỗi bí mật ngẫu nhiên (`openssl rand -hex 32`).
   - Thêm biến môi trường `PUBLISH_TOKEN=<chuỗi bí mật>` trong **Settings → Environment Variables**, rồi bấm **Redeploy**.
4. **Kết nối từ máy chủ nội bộ:**
   - Mở tab **Cài đặt** → mục **Xuất bản Vercel (Báo sáng Public)**:
     - **`VERCEL_PUBLISH_URL`:** `https://<YOUR_VERCEL_DOMAIN>.vercel.app/api/publish`
     - **`VERCEL_PUBLISH_TOKEN`:** nhập đúng giá trị `PUBLISH_TOKEN` vừa tạo.
     - Bật **`Tự động xuất bản lên Vercel`** nếu muốn mỗi lượt cron tự đẩy số báo mới nhất lên Vercel.
   - Bấm **Lưu cài đặt**, sau đó quay lại tab **Báo sáng** bấm **Xuất bản Vercel** (hoặc **Xuất JSON** / **Xuất MD**).

> **Nguyên tắc an toàn:** Bản snapshot gửi lên Vercel được lọc bỏ toàn bộ secret, IP nội bộ (RFC 1918), ETag và đường dẫn máy chủ. Endpoint `POST /api/publish` kiểm tra Bearer token bằng `crypto.timingSafeEqual`, giới hạn payload 2MB, validate qua Zod và chỉ ghi vào các đường dẫn cho phép trên Blob (`digest/latest.json`, `digest/archive/YYYY-MM-DD.json`, `digest/index.json`, `digest/feed.xml`).
>
> **Chia sẻ & RSS công khai:**
> - **RSS 2.0 Feed:** `/feed.xml` (tự động cập nhật sau mỗi lượt xuất bản, phục vụ Feedly / Inoreader / Telegram RSS bot).
> - **Rich Open Graph Preview:** `/r/<owner>/<repo>` (hỗ trợ `?date=YYYY-MM-DD` cho số báo cũ) trả HTML tĩnh chứa `og:title`, `og:description`, `og:image` cho Zalo / Facebook / Telegram rồi chuyển hướng về đúng bài trong giao diện đọc.

---

## 7. Đo lường (Vercel Web Analytics) & Kênh Telegram Broadcast

### Vercel Web Analytics (`apps/vercel-digest`)
- Ứng dụng đọc công khai đã tích hợp `@vercel/analytics` (`<Analytics />` và các sự kiện `read_article`, `share_article`, `open_github` được bọc `try/catch` an toàn).
- Để bật thu thập số liệu lượt truy cập, tỷ lệ quay lại 7 ngày và sự kiện đọc bài: mở Project trên Vercel Dashboard → tab **Analytics** → bấm **Enable** (gói miễn phí không cần cookie hay đăng nhập).

### Kênh Telegram Broadcast ("Sáng nay 5 phút")
1. Mở **`@BotFather`** trên Telegram → chạy `/newbot` để tạo bot và lấy `TELEGRAM_BOT_TOKEN`.
2. Thêm bot làm **Administrator** (quyền đăng bài) vào kênh Telegram của bạn; lấy `TELEGRAM_CHANNEL_ID` dạng `@ten_kenh` (kênh công khai) hoặc `-100xxxxxxxxxx` (kênh riêng tư).
3. Trong RepoRadar nội bộ → tab **Cài đặt** → **Kênh Telegram Broadcast**:
   - Dán `TELEGRAM_BOT_TOKEN` (được lưu dạng secret masked) và `TELEGRAM_CHANNEL_ID`.
   - Bấm **Gửi thử Telegram** để xác nhận kết nối.
   - Bật **`Tự động gửi bản tin "Sáng nay 5 phút" mỗi sáng sau khi xuất bản Vercel`** và bấm **Lưu cài đặt**.
4. Hệ thống chỉ gửi **1 lần mỗi ngày** (lưu dấu `TELEGRAM_LAST_BROADCAST_DATE` theo `edition_date`) sau lượt xuất bản Vercel tự động thành công đầu tiên trong ngày; lỗi Telegram không làm ảnh hưởng kết quả xuất bản Vercel.

### Telegram Nạp link tay & Gửi nhanh link trên NAS (Chặng 5B)
- **Trên Web NAS (`Quốc tế` / `Việt Nam` → `Gửi nhanh link`):** dán URL (kèm đoạn trích nếu là link Facebook/X) để tóm tắt và đưa vào mục **`Chờ duyệt`** (`status = pending`, không tự đẩy lên Vercel khi chưa duyệt).
- **Qua Telegram Bot (Outbound Long Polling):**
  1. Lấy ID số Telegram cá nhân qua `@userinfobot`.
  2. Vào **Cài đặt → Telegram (Broadcast & Nạp link)**, điền `TELEGRAM_BOT_TOKEN` và `TELEGRAM_ALLOWED_USER_ID` (bắt buộc — bot từ chối chạy nếu thiếu whitelist), bật **`Nhận link FB / X / Reddit / YouTube qua tin nhắn riêng`** rồi lưu.
  3. Nhắn link (có thể kèm đoạn trích cho FB/X) tới bot; mọi tin nhắn từ tài khoản ngoài whitelist đều bị bỏ qua im lặng.

### RSSHub + Redis Sidecar (Portainer Stack)
- File `deploy/docker-compose.portainer.yml` tích hợp sẵn cặp container nội bộ **`rsshub`** (`diygod/rsshub:latest`, `512m`) và **`rsshub-redis`** (`redis:7-alpine`, `128m`, cache RAM thuần không ghi đĩa trên Synology NAS).
- Cả hai chỉ giao tiếp trên mạng nội bộ Docker (không mở cổng ra LAN), mặc định truyền `RSSHUB_BASE_URL=http://rsshub:1200` vào `radar` để giảm tải/tránh chặn khi lấy feed YouTube và Reddit; nếu RSSHub lỗi sẽ tự động fallback về nguồn gốc.
- Có thể khai báo thêm biến môi trường tùy chọn `YOUTUBE_API_KEY` (hoặc `RSSHUB_CACHE_EXPIRE`, mặc định `1800` giây) trong Portainer Stack Environment variables để RSSHub lấy dữ liệu YouTube ổn định hơn.
