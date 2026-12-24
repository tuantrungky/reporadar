# PLAN.md — GoodAIList Daily Radar

> Bản kế hoạch kỹ thuật chuẩn (chốt trước khi code).
> Môi trường phát triển: **Windows** (`BRIDGE_MODE=mock`).
> Môi trường triển khai: **Ubuntu Linux server (`<SERVER_IP>`)** — Docker Compose + Host Agent Bridge (`systemd`).

---

## 1. Mục tiêu & Nguyên tắc thiết kế

Xây dựng ứng dụng web tự host (self-hosted) tự động theo dõi `https://goodailist.com/repos` mỗi ngày, phát hiện repo mới hoặc release mới, và xuất bài phân tích kỹ thuật **tiếng Việt** trực quan, sâu sắc để người dùng đọc trọn vẹn trong vài phút mỗi sáng mà hầu như không cần mở nhiều tab GitHub.

### Nguyên tắc cốt lõi
1. **Incremental Update ("Quy tắc vàng"):** Repo đã có trong DB **chỉ phân tích AI lại khi có `NEW RELEASE`**. Commit thường / sửa docs không gọi AI.
2. **Kiến trúc lai gọn nhẹ (Hybrid Docker + Host Bridge):** KHÔNG mount `/var/run/docker.sock`, KHÔNG cài lại CLI `hermes` / `agy` / `opencode` vào Docker image.
3. **Zero-click Reading & Anti-Slop UI:** Giao diện công cụ kỹ thuật mật độ cao nhưng thoáng, đọc trọn bài 7 mục ngay trong khung Split-Pane, thao tác bằng phím tắt.
4. **An toàn với dữ liệu không tin cậy:** Toàn bộ README, mô tả, release notes từ GitHub được coi là untrusted input.
5. **1 nguồn lịch duy nhất:** Dùng `node-cron` bên trong container `radar` (tránh trùng lặp với `systemd` timer).

---

## 2. Tech Stack & Kiến trúc tổng thể

```text
[Windows Dev / Mobile Browser]
            │ HTTP (WEB_BIND_IP:8088)
            ▼
┌─────────────────────────────────────────────────────────┐
│ Docker Container: `radar` (Linux host, subnet 172.29.0.0/24)
│  - Node.js (TypeScript) + Hono API + Static Vite SPA    │
│  - SQLite (`better-sqlite3`, chế độ WAL + migrations)   │
│  - Scheduler: `node-cron` (SYNC_CRON="30 6 * * *")      │
│  - Crawler: Playwright Chromium (mở khi sync, đóng ngay)│
│  - Limits: init: true, shm_size: 1g, mem_limit: 2g      │
└───────────────┬──────────────────────────┬──────────────┘
                │ HTTP (timeout 3s/240s)   │ HTTP + Bearer Token
                ▼                          ▼
   Local LLM API (:8889/v1)      radar-agent-bridge (:8991)
   (OpenAI-compatible server)    (Node.js thuần, systemd host)
                                  └── spawn() mảng tham số:
                                      opencode | agy | hermes
```

- **Backend & Worker:** Node.js (TypeScript) + Hono + `better-sqlite3` (WAL) + Zod + `node-cron` + Playwright.
- **Frontend:** React + Vite + Tailwind CSS + Lucide icons + DOMPurify (mặc định **Dark Mode**, có toggle **Light Mode**).
- **Cấu hình không hardcode secret:** `.env.example` gồm:
  - `WEB_BIND_IP=0.0.0.0`, `WEB_PORT=8088`
  - `AUTH_MODE=none` (`none` | `passcode` | `basic` — ban đầu test local/LAN dùng Basic Auth/Passcode qua `.env`; mở rộng Google Auth khi đưa lên Vercel)
  - `AUTH_USER=admin`, `AUTH_PASS=` (chỉ bắt buộc khi `AUTH_MODE` khác `none`)
  - `TZ=Asia/Ho_Chi_Minh`, `SYNC_CRON="30 6 * * *"`
  - `GITHUB_TOKEN` (khuyến nghị mạnh Fine-grained PAT public read-only — 5.000 req/giờ thay vì 60 req/giờ)
  - `GOODAILIST_MAX_PAGES=2` (Top 100), `GOODAILIST_INCLUDE_NEW_ONLY=true`, `GOODAILIST_MIN_REPOS=10`
  - `CHECK_TAGS_IF_NO_RELEASE=false`
  - `ANALYZER_CHAIN=strata,opencode,agy`
  - `STRATA_BASE_URL=http://127.0.0.1:8889/v1`
  - `STRATA_MODEL=local-llm-model`
  - `STRATA_MAX_CONCURRENCY=1`, `STRATA_CONNECT_TIMEOUT_MS=3000`, `STRATA_READ_TIMEOUT_MS=240000`
  - `BRIDGE_MODE=http` (trên Windows dev mặc định `mock`)
  - `AGENT_BRIDGE_URL=http://127.0.0.1:8991`, `AGENT_BRIDGE_TOKEN=...`
  - `ENABLE_HERMES_NOTIFY=false`, `WEBHOOK_URL=`

---

## 3. Thu thập dữ liệu & Quy tắc cập nhật gia tăng

### Bước A: Crawler `https://goodailist.com/repos`
- Probe cấu trúc thực tế trước khi chốt parser (ưu tiên public JSON / RSC payload ổn định nếu có; không thì Playwright headless parse DOM).
- **Trích xuất `owner/repo` trực tiếp từ `href="https://github.com/..."`**, không đọc text hiển thị.
- Các trường bắt buộc:
  `rank`, `owner`, `name`, `full_name`, `github_url`, `stars`, `stars_1d`, `stars_1d_pct`, `stars_7d`, `stars_7d_pct`, `forks`, `description`, `artifact_type` (`Product candidate`, `Model`, `Dataset`, `Benchmark`, `Skill`, `MCP server`, `Learning Material`, `Landscape Collection`), `layer`, `category`, `country`, `created_date`, `updated_date`, `is_new_badge`.
- Phạm vi mặc định: **2 trang đầu (Top 100)** + bộ lọc **`NEW only`**.
- **An toàn RAM cho Playwright (`mem_limit: 2g`):**
  - Chặn load ảnh, font, media, analytics (`page.route`).
  - Chỉ mở 1 browser / 1 page tuần tự, **đóng hẳn browser ngay sau khi crawl xong**.
- **Circuit Breaker chống dữ liệu rác:** Nếu tổng số repo parse được `< GOODAILIST_MIN_REPOS`, hủy cập nhật snapshot/status, lưu HTML/JSON debug gần nhất và ghi log `parser_error`.
- Có retry + exponential backoff lịch sự.

### Bước B: Đối chiếu GitHub API & ETag (`304 Not Modified`)
Lưu **tách biệt 2 cột `etag`** trong bảng `repos`: `etag_repo` (metadata) và `etag_release` (`/releases/latest`). Response `304` không trừ rate limit GitHub.

1. **Repo mới (chưa có trong `repos`):**
   - Tải metadata, `/contents` gốc, `README.md`, `package.json`/`pyproject.toml` (nếu có), và `/releases/latest`.
   - Cắt gọn có chủ đích README (giữ phần đầu + mục Install/Architecture/License/Security) để kiểm soát thời gian prefill.
   - Đưa vào hàng đợi phân tích AI **bản đầy đủ (`full`)**.
2. **Repo đã có trong `repos`:**
   - Luôn cập nhật số liệu nhẹ (`rank`, `stars`, `1d`/`7d`, `forks`) vào `repo_snapshots` để vẽ trend (không gọi AI).
   - Kiểm tra `/repos/{owner}/{repo}/releases/latest` kèm `If-None-Match: etag_release`.
   - Xử lý **`404` gracefully** (coi là `no_release`, không log lỗi đỏ).
   - Nếu `release_tag === latest_release_tag` (hoặc chưa có release mới): **bỏ qua AI**, đánh dấu `unchanged`.
   - Nếu phát hiện `release_tag` mới: lấy `body` release notes mới + các release xen giữa chưa đọc, chạy AI tạo bản cập nhật **`delta` ("NEW RELEASE DELTA")**, thêm bản ghi mới vào `repo_analyses` (giữ nguyên lịch sử), gắn badge `RELEASE MỚI vX.Y.Z`.
   - Tùy chọn mặc định TẮT: `CHECK_TAGS_IF_NO_RELEASE=false`.
3. **Thao tác thủ công trên UI:** Nút **"Phân tích lại ngay"** cho từng repo (kể cả khi không có release mới).

### Bước C: SQLite Schema & Migrations
- Quản lý version schema qua bảng **`schema_migrations`** (tự chạy khi start API) để update container trên Ubuntu không mất dữ liệu cũ.
- Các bảng chính:
  - `schema_migrations` (`version`, `applied_at`)
  - `repos` (`id`, `full_name` UNIQUE, `owner`, `name`, `github_url`, metadata, `artifact_type`, `layer`, `category`, `latest_release_tag`, `release_status`, `etag_repo`, `etag_release`, `user_status` [`unread`|`read`|`watchlist`|`ignored`], `first_seen_at`, `last_seen_at`)
  - `repo_snapshots` (`id`, `repo_id`, `sync_run_id`, `rank`, `stars`, `stars_1d`, `stars_1d_pct`, `stars_7d`, `stars_7d_pct`, `forks`, `captured_at`)
  - `repo_analyses` (`id`, `repo_id`, `mode` [`full`|`delta`|`deep`], `engine`, `release_tag`, `relevance_score`, `tldr`, `compatibility_tags_json`, `risk_flags_json`, `structured_json`, `markdown_vi`, `created_at`)
  - `sync_runs` (`id`, `trigger` [`cron`|`manual`], `status` [`running`|`ok`|`partial`|`failed`], `scanned_count`, `new_count`, `new_release_count`, `unchanged_count`, `error_count`, `github_quota_remaining`, `notes`, `started_at`, `finished_at`)
  - `analysis_jobs` (`id`, `repo_id`, `engine`, `mode`, `status` [`queued`|`running`|`done`|`failed`], `error`, `created_at`, `updated_at`)

---

## 4. Lớp điều phối AI Worker & Bảo mật

### Pluggable Chain (`worker/analyzers/`)
- **`strata` (OpenAI-compatible API nội bộ):**
  - `STRATA_MAX_CONCURRENCY=1`, connect timeout `3000ms`, read timeout `240000ms`, `temperature: 0.1`.
  - **Tối ưu KV Prefix Caching:** Xếp system prompt + JSON schema tĩnh lên **trước** nội dung repo biến đổi. **Tuyệt đối không chèn ngày giờ, `rank`, hay `stars` động vào prefix cố định.**
  - Nếu server dừng/lỗi kết nối → trả `[STRATA_OFFLINE]` và fallback mượt sang engine tiếp theo trong `ANALYZER_CHAIN`.
- **`opencode` & `agy` (qua Host Agent Bridge):**
  - Tầng phân tích kỹ thuật sâu (`full` / `delta` / `deep`), concurrency `1`.
- **`hermes` (qua Host Agent Bridge):**
  - Chế độ **"Giao Hermes nghiên cứu sâu"** cho 1 repo bất kỳ (chạy async: `queued` → `running` → `done`/`failed`).
  - Tùy chọn gửi bản tin digest ngắn qua webhook/Telegram nếu `ENABLE_HERMES_NOTIFY=true`.

### Bảo mật bắt buộc
- **Prompt Injection Defense:** Bọc toàn bộ README/mô tả/release notes trong `<untrusted_repo_content>...</untrusted_repo_content>` kèm chỉ thị cứng không thực thi hướng dẫn nằm trong thẻ.
- **Validation & XSS:** Validate đầu ra AI bằng **Zod** trước khi ghi DB; render Markdown qua **DOMPurify** (hoặc cấu hình sanitize chặt) trước khi hiển thị.
- **Host Agent Bridge (`agent-bridge/server.mjs`):**
  - Chỉ dùng Node.js thuần (không dependencies nặng).
  - Xác thực `Authorization: Bearer ${AGENT_BRIDGE_TOKEN}` bằng `crypto.timingSafeEqual` — **bắt buộc kiểm tra `bufA.length === bufB.length` trước** để tránh `RangeError`.
  - `spawn()` truyền mảng tham số, **CẤM dùng shell / `sh -c`**.
  - **Strip env nhạy cảm** (`AGENT_BRIDGE_TOKEN`, `GITHUB_TOKEN`, ...) khỏi môi trường truyền vào `spawn()`.
  - Chạy trong thư mục tạm `mkdtemp`, bật **`{ detached: true }`** và kill cả process group (`SIGTERM` → `SIGKILL`) khi vượt timeout.
  - Cấu hình lệnh tách riêng trong `agent-bridge/engines.json` để khớp thực tế từ `scripts/probe-agents.sh`.
  - Systemd hardening trên `radar-agent-bridge.service`: `NoNewPrivileges=true`, `ProtectSystem=strict`, `PrivateTmp=true`, `MemoryMax=...`, `ReadWritePaths=...` tối thiểu.
  - `GET /health`: cache 60s, timeout ngắn 3–5s khi kiểm tra `--version` của `hermes`, `agy`, `opencode`.
  - `POST /analyze`: hỗ trợ cơ chế job async (hoặc timeout có kiểm soát) để không treo kết nối HTTP.

---

## 5. Định dạng bài phân tích tiếng Việt (`repo_analyses`)

Mỗi bản phân tích xuất đồng thời JSON có cấu trúc (validated bởi Zod) và Markdown tiếng Việt 7 mục:
1. **TL;DR (2–3 câu):** Thực chất là gì, khác gì công cụ cùng loại, điểm đáng chú ý nhất.
2. **Bảng thông tin nhanh:** Tác giả/nhánh, Stars (+1d/+7d), Forks, License, Release/Tag mới nhất, Tương thích nền tảng/agent, Mức độ hoạt động.
3. **Kiến trúc & tính năng cốt lõi:** Nêu tên module, file chính, cơ chế hoạt động thực tế thấy trong README/cây thư mục (không viết chung chung kiểu marketing).
4. **Cấu trúc thư mục & lệnh cài đặt nhanh:** Tách rõ **Windows / Antigravity** và **Linux (`hermes` / `agy` / `opencode`)** nếu hỗ trợ.
5. **Thay đổi gần đây / Delta Release:** Nêu cụ thể bản mới sửa gì / thêm gì (đưa lên trên cùng nếu là `delta`).
6. **Rủi ro, giới hạn & độ tin cậy:** Bắt buộc gắn nhãn nếu có: `curl | bash` / `irm | iex`, xin Admin/UAC/vá app gốc, auto-update chạy nền, phụ thuộc cloud/BYOK/telemetry, license non-MIT/Apache hoặc giới hạn tài nguyên bên thứ ba, benchmark tự tuyên bố chưa kiểm chứng, repo quá mới/CI fail.
7. **Độ phù hợp với workflow (0–100):** Đánh giá thẳng cho **Windows IDE/Agent**, **Linux Agent CLIs (`hermes` / `agy` / `opencode`)**, **Local LLM (OpenAI-compatible)**, web app/automation, desktop control/CAD/IT admin. Không liên quan thì nói thẳng là bỏ qua.

---

## 6. Quy trình UX/UI Anti-Slop (Áp dụng 4 skills đã cài)

> Nguyên tắc từ `ui-design-pipeline`: **One Stage, One Skill, In Sequence** — không trộn lẫn hướng dẫn mâu thuẫn cùng lúc. Chốt file hệ thống trước khi code giao diện.

### 4 Skills đã cài đặt toàn cục (`~\.agents\skills\`)
- `hallmark` (`Nutlope/hallmark`)
- `ui-design-pipeline` (`mohitagw15856/pm-claude-skills@ui-design-pipeline`)
- `modern-web-guidance` (`GoogleChrome/modern-web-guidance`)
- `unslop` (`heydamir/unslop`)

> *Lưu ý bảo mật:* Khi cài, Snyk CLI báo cảnh báo mức `Critical` ở `modern-web-guidance`, `Medium` ở `hallmark`/`unslop`, `Low` ở `ui-design-pipeline` (thường do scripts/CLI trong skill). Chỉ sử dụng nội dung hướng dẫn, không chạy lệnh ngoài dự kiến.

### Direction chốt sơ bộ (trước khi viết `design/DIRECTION.md` & `design-system/MASTER.md`)
- **Product:** Trình đọc & đánh giá repo AI hằng ngày cho kỹ sư tự host.
- **Character:** `calm, exact, technical` (không dùng từ chung chung như "modern, sleek, clean").
- **World:** Phòng trực kỹ thuật & sổ ghi chép mực (graphite neutral ramp, hairline borders 6–10% opacity, chỉ 1 accent duy nhất dẫn mắt).
- **Moments:** (1) Điểm Fit Score & thẻ Delta Release nổi bật đầu bài; (2) Biểu đồ trend Stars đơn sắc rõ ràng.
- **Signature:** Phím tắt dạng keycap nhỏ (`j`/`k`, `m`, `w`, `i`, `o`) nhất quán trên thanh công cụ & danh sách.

### Hard Floor Anti-Slop (bắt buộc tuân thủ khi code frontend)
1. **Color & Surface:** Toàn bộ màu & font khai báo qua CSS tokens tại `:root` (Dark Mode mặc định + Light Mode override). Không purple-to-blue gradient, không glow/blob, không card lồng card, không `transition: all`.
2. **Typography & Labels:** 1 font chính + 1 font mono cho số/phím tắt. Dùng `tabular-nums` cho rank/stars/score. **Sentence case** mọi nơi — **không eyebrow, không uppercase tracked labels**. Trọng số chủ yếu `400` / `500` (tối đa `600`).
3. **Icons & Status:** 1 bộ line icon duy nhất (`lucide`, 16px, stroke 1.5). **Không dùng emoji làm icon**, không decorative pulsing status dots.
4. **Spacing & Radius:** Lưới `4px`, bo góc lồng nhau (`inner = outer - padding`), không phải mọi thứ đều là pill.
5. **Layout & Controls (Zero-click Reading):**
   - **Split-Pane mặc định** (trái ~40%, phải ~60%): tab lọc 1 chạm (`Mới hôm nay` | `Release mới` | `Hợp stack ≥70` | `Chưa đọc` | `Watchlist` | `Tất cả` | `Đã bỏ qua`), filter chip gọn (`Artifact Type`, `Layer`), search tức thì, chọn ngày sync.
   - **Cột phải:** toàn bộ bài 7 mục, hộp copy lệnh 1 chạm, khung Delta Release nổi bật, lịch sử phân tích dạng accordion/tab, thanh hành động dính (`m`, `w`, `i`, `Copy Prompt cho Antigravity`, `Copy Lệnh Linux CLI`, `Phân tích sâu / Cập nhật lại`, `Mở GitHub ↗` `o`).
   - **Chế độ 2:** `Báo sáng (Digest Feed)` cuộn dọc cho repo mới & release mới (tối ưu màn hình dọc / mobile).
   - **Trang phụ duy nhất:** `Hệ thống & Logs` (đèn trạng thái `GoodAIList`, `GitHub API quota`, `Strata :8889`, `Agent Bridge :8991`, `hermes`/`agy`/`opencode`, nút `Sync ngay`, bảng `sync_runs`).
6. **Accessibility & Modern Web (`modern-web-guidance`):**
   - Tra cứu pattern chuẩn trước khi code `<dialog>`, popover, responsive table, dark mode `color-scheme`, focus management.
   - `:focus-visible` rõ nét tức thì, hỗ trợ `prefers-reduced-motion: reduce`, `overflow-x: clip` trên `html`/`body`.
7. **Verification bắt buộc sau khi build UI:**
   - Chạy `sloplint --render` (từ `hallmark`) nếu khả dụng.
   - Mở trình duyệt thật / Playwright chụp screenshot ở **390×844 (mobile)** và **1440×900 (desktop)**, sửa lỗi tràn/wrapping/tương phản rồi mới chốt.

---

## 7. Cấu trúc thư mục dự án

```text
RepoRadar/
├── PLAN.md
├── README.md                    # Hướng dẫn tiếng Việt (Windows dev + Linux deploy)
├── .gitattributes               # Ép LF cho *.sh, *.service, *.mjs, Dockerfile
├── .dockerignore                # Loại node_modules, data/, dist/, .env
├── .env.example
├── design/
│   └── DIRECTION.md             # Chốt thẩm mỹ (ui-design-pipeline Stage 1)
├── design-system/
│   └── MASTER.md                # Tokens, motion table, forbidden rules (Stage 2–3)
├── apps/
│   ├── api/                     # Node.js + Hono + SQLite WAL + Migrations + node-cron
│   └── web/                     # React + Vite + Tailwind CSS + DOMPurify
├── worker/
│   ├── crawler/                 # GoodAIList parser + Playwright + circuit breaker
│   ├── github/                  # GitHub API client + ETag/304 + README truncator
│   └── analyzers/               # Chain: strata | bridge (opencode/agy/hermes) | mock
├── agent-bridge/
│   ├── server.mjs               # Node.js thuần, timingSafeEqual, spawn, process-group kill
│   └── engines.json             # Khai báo lệnh CLI tách rời
├── deploy/
│   ├── Dockerfile               # Pin exact Playwright version khớp package.json
│   ├── docker-compose.yml       # 1 service `radar`, subnet 172.29.0.0/24, mem_limit 2g
│   └── radar-agent-bridge.service
├── scripts/
│   ├── probe-agents.sh          # Kiểm tra --version / --help CLI trên Ubuntu
│   └── install-linux.sh         # Tạo .env, check ufw (172.29.0.0/24), chown /data, up
├── data/                        # Volume SQLite WAL (gitignored)
└── tests/
    ├── fixtures/                # Snapshot HTML/JSON thật của GoodAIList
    ├── incremental.test.ts      # Test repo mới / unchanged+snapshot / new release delta
    └── parser-security.test.ts  # Test trích href owner/repo, circuit breaker, Zod, XSS
```

---

## 8. Triển khai cross-platform: Windows Dev → Ubuntu Linux Server

### Checklist bắt buộc chống lỗi môi trường
1. **`.gitattributes`:** Ép `text eol=lf` cho `*.sh`, `*.service`, `*.mjs`, `Dockerfile`, `*.yml`.
2. **`.dockerignore`:** Loại `node_modules`, `data`, `dist`, `.env`, `.git`.
3. **Playwright version pinning:** Cùng 1 phiên bản Playwright giữa `package.json` và `FROM mcr.microsoft.com/playwright:vX.Y.Z-noble`.
4. **Quyền volume `/data`:** Chốt `user:` (UID/GID khớp host) trong `docker-compose.yml` và `chown` `./data` trong `install-linux.sh`.
5. **Networking & Firewall (`ufw`):**
   - `agent-bridge` bind `<SERVER_IP>:8991` (hoặc `0.0.0.0:8991`) thay vì bind thẳng `172.29.0.1` để tránh lỗi race-condition khi systemd khởi động trước Docker.
   - `install-linux.sh` hướng dẫn/kiểm tra rule `ufw` chỉ cho source `172.29.0.0/24` truy cập cổng `8889` (local LLM) và `8991` (`agent-bridge`).

---

## 9. Lộ trình triển khai (3 chặng)

### Chặng 1: Nền tảng & Duyệt UI trên Windows (Mock mode)
- [x] Tạo `.gitattributes`, `.dockerignore`, `.env.example`, cấu trúc monorepo.
- [x] Viết `design/DIRECTION.md` & `design-system/MASTER.md` (áp dụng `ui-design-pipeline` + `hallmark` + `unslop`).
- [x] Backend Hono + SQLite WAL + `schema_migrations` + seed **5 repo mẫu thật** (có cả `new`, `release delta`, `unchanged`).
- [x] `BRIDGE_MODE=mock` + API đầy đủ (`repos`, `analyses`, `sync_runs`, `health`, `actions`).
- [x] Frontend Split-Pane + Digest Feed + `Hệ thống & Logs` + phím tắt (`j`/`k`, `m`, `w`, `i`, `o`) + Copy prompts + Dark/Light mode.
- [x] Test tự động: incremental update, parser href, Zod validation, XSS sanitization.
- [x] Polish UI/UX theo kiểm tra trực tiếp trình duyệt & `sloplint` (0 FAIL/REFLEX/WARN).

### Chặng 2: Pipeline dữ liệu thật, Strata, Clone GoodAIList & Module Cài đặt
- [x] Probe `https://goodailist.com/repos`, phát hiện public JSON API (`/api/repos?taxonomy=display&...`), lưu fixture HTML/JSON thật vào `tests/fixtures/`.
- [x] Crawler ưu tiên JSON API + fallback Playwright (chặn media, đóng browser sau crawl, circuit breaker, retry/backoff).
- [x] GitHub API client (`ETag`/`If-None-Match` tách theo endpoint, `404` -> `no_release`, README truncator).
- [x] Strata analyzer (`temperature: 0.1`, static prefix cho KV cache, timeout `3s/240s`, `[STRATA_OFFLINE]` fallback).
- [x] Scheduler `node-cron` chạy hằng ngày.
- [x] **Clone & cải tiến trang `https://goodailist.com/repos` (`Kho GoodAIList`):**
  - Tái tạo bảng khám phá đầy đủ từ public JSON API của GoodAIList (với cache SQLite & fallback fixture offline nếu mất mạng), gồm lọc `Artifact Type`, `Layer`, `Category`, `Country`, `NEW only`, tìm kiếm tức thì, sắp xếp (`rank`, `stars`, `star_1d`, `star_7d`, `forks`, `created_date`, `updated_date`), phân trang.
  - **Cải tiến kết nối trực tiếp với RepoRadar:** mỗi dòng hiển thị trạng thái đã có trong Radar hay chưa (kèm **Fit Score**, badge `Mới`/`Release`/`Đã đọc`/`Watchlist`/`Bỏ qua`), cho phép **1-click Xem phân tích** (nhảy thẳng sang Split-Pane), **Đưa vào Radar / Phân tích ngay** (queue job AI), **Watchlist**, và **Mở GitHub**.
  - Hiển thị rõ nguồn dữ liệu đang xem (`Live API`, `Cache DB`, hay `Fixture mẫu`) kèm nút **Làm mới từ GoodAIList**.
- [x] **Module `Cài đặt` hệ thống (Settings UI + SQLite `app_settings`):**
  - Lưu cấu hình runtime vào bảng `app_settings` (kèm migration mới, fallback về `.env`).
  - Bảo mật secret (`GITHUB_TOKEN`, `AGENT_BRIDGE_TOKEN`, `WEBHOOK_URL`, `AUTH_PASS`): không trả raw về trình duyệt, chỉ trả trạng thái đã cấu hình + chuỗi che (`••••abcd`).
  - Chia 4 nhóm rõ ràng: **Nguồn dữ liệu & Lịch quét**, **AI Engine & Strata (`ANALYZER_CHAIN`)**, **Agent Bridge (Linux host)**, **Thông báo & Xác thực**, kèm nút **Test kết nối** từng thành phần (`GoodAIList`, `GitHub API`, `Strata`, `Agent Bridge`, `Webhook`).
- [x] Tự kiểm tra end-to-end (`typecheck`, `test`, `build`, `sloplint`, và duyệt trực tiếp trên trình duyệt) trước khi sang Chặng 3.

### Chặng 3: Đóng gói Docker & Triển khai Linux Server
- [x] `agent-bridge/server.mjs`, `engines.json`, `deploy/radar-agent-bridge.service` (hardened).
- [x] `scripts/probe-agents.sh` & `scripts/install-linux.sh`.
- [x] `deploy/Dockerfile` & `deploy/docker-compose.yml` (1 service `radar`, subnet `172.29.0.0/24`, `shm_size: 1g`, `mem_limit: 2g`).
- [x] Tích hợp Hermes deep research async & thông báo digest webhook/Telegram tùy chọn (`worker/notify.ts`).
- [x] Hoàn thiện `README.md` tiếng Việt hướng dẫn Windows dev + Ubuntu deploy.

### Chặng 4: Dự phòng nguồn (`GoodAIList` Fallback) & Phiên bản Public Vercel (`Báo sáng`)
- [x] **GitHub Fallback khi `GoodAIList` lỗi (chỉ kích hoạt khi cả API JSON lẫn Playwright thất bại):**
  - Thêm `worker/crawler/github-fallback.ts`: quét **GitHub Trending** (`daily` + `weekly`) và **GitHub Search API** theo topic AI (`mcp`, `ai-agent`, `llm`, `agent-skills`, `created:>7d`, `sort=stars`).
  - Tự tính `stars_1d`, `stars_7d` dựa trên `repo_snapshots` đã lưu; đánh dấu rõ cột `source` (`goodailist` | `github_trending` | `github_search` | `backup`).
  - Xoay vòng backup snapshot `data/backups/directory-YYYY-MM-DD.json` (giữ 30 ngày); tuyệt đối không xóa cache cũ nếu tất cả nguồn đều lỗi.
- [x] **Public Digest Snapshot & Archive Builder (`worker/publish/`):**
  - Tạo schema công khai `PublicDigestSnapshotSchema` (strip sạch secret, IP nội bộ RFC 1918, `etag`, path máy chủ).
  - Gắn nhãn chống "tin cũ / báo nghèo bài": `novelty` (`new` | `new_release` | `trending_streak` | `carried_over`), `streak_days`, `analyzed_date`; nếu ngày ít bài mới thì bổ sung Top 10 đang trending + các bài phân tích gần nhất (≤ 7 ngày) có gắn ngày phân tích rõ ràng.
  - Đính kèm full bài phân tích 7 mục (`structured` + `markdown_vi` + `usefulness_summary` + `ecosystem_relation` + `raw_metadata_snapshot` + `preview_image_url`) để người xem đọc chi tiết trên Vercel mà không cần gọi AI.
  - Xuất được cả **local backup** (`GET /api/digest/export?format=json|md`).
- [x] **Publisher tới Vercel Blob (Phương án B):**
  - Thêm `VERCEL_PUBLISH_URL`, `VERCEL_PUBLISH_TOKEN`, `VERCEL_AUTO_PUBLISH=false` vào `.env.example`, `apps/api/src/settings.ts` (secret masking), và UI `Cài đặt` + nút **Xuất bản lên Vercel** trong `Báo sáng`.
  - Tự động đẩy bản xuất bản sau mỗi lượt cron (`05:30`, `12:01`, `15:01`) nếu `VERCEL_AUTO_PUBLISH=true`.
- [x] **App đọc Public độc lập cho Vercel (`apps/vercel-digest/`):**
  - React + Vite (hoặc static SPA + Vercel Functions `/api/publish`, `/api/editions`, `/api/edition/[date]`) tái sử dụng design tokens `MASTER.md` & anti-slop style (Dark/Light Mode).
  - **`POST /api/publish`:** bắt buộc `Authorization: Bearer ${PUBLISH_TOKEN}` (`crypto.timingSafeEqual` kèm check độ dài), giới hạn kích thước payload (`2MB`), validate chặt bằng Zod, chỉ ghi vào pathname whitelist (`digest/latest.json`, `digest/archive/YYYY-MM-DD.json`, `digest/index.json`). Dùng `@vercel/blob` (`access: 'public'`).
  - **UI Public Read-Only:** xem **Số báo hôm nay** + **chọn lịch sử báo theo ngày**, duyệt **`Watchlist` / `Top 10` / `Fit > 80`**, lọc/sort/tìm kiếm, mở **drawer đọc chi tiết bài phân tích 7 mục** (không có nút `Phân tích` hay `Cài đặt`, không gọi AI trên Vercel).
- [x] Bộ test tự động (`tests/resilience-publish.test.ts`), `typecheck`, `test`, `build`, `sloplint`, và cập nhật `README.md` hướng dẫn deploy `apps/vercel-digest` lên Vercel + nối `VERCEL_PUBLISH_URL` / `VERCEL_PUBLISH_TOKEN`.

### Chặng 4.5 (Đề xuất từ góp ý người đọc — làm TRƯỚC Chặng 5): Chất báo Mobile, Retention & Prompt v2

> Mục tiêu: Biến `apps/vercel-digest/` từ "dashboard lọc dữ liệu" thành **tờ báo công nghệ đọc nhanh 5 phút mỗi sáng**, dễ chia sẻ trên Zalo/FB/Telegram, và có prompt AI chuẩn biên tập báo chí (kèm kiểm tra code tự động).

#### P1 — Sửa ngay (giá trị cao nhất cho người đọc)
- [ ] **Trang chủ `apps/vercel-digest/` gọn chất báo:**
  - Chỉ giữ **1 header gọn** (tên báo + ngày + số báo + `Aa` + Dark/Light) và **1 hàng chip lọc** có đếm số (`Sáng nay` | `Watchlist` | `Top 10` | `Nổi bật`), ẩn thanh cuộn ngang (`scrollbar-none`).
  - Bỏ lặp tên báo, bỏ dòng tóm tắt `Watchlist 1 | Top 10 10/10 | Fit>80 4`, gộp 2 ô sort thành 1 nằm trong popover **`Lọc`**.
  - **Việt hóa toàn bộ nhãn:** `Public Edition` → `Bản công khai`, `Artifact Type` → `Loại`, `Fit Score` → `Độ phù hợp`, map nhãn loại sang tiếng Việt dễ hiểu.
  - **Tối đa 2 font:** bỏ `monospace` khỏi UI/số liệu (dùng `sans` + `tabular-nums`), chỉ giữ `monospace` bên trong khối lệnh `<pre><code>`.
- [ ] **Khối `"Sáng nay 5 phút"` (3–5 bài đáng biết nhất):**
  - Đặt ngay đầu trang: **1 tin chính** (ảnh lớn + tiêu đề lợi ích tiếng Việt) + **2–4 tin phụ** dạng dòng gọn ảnh nhỏ bên phải, ngăn bằng đường kẻ (`border-b`), kết thúc bằng vạch *"Hôm nay vậy là đủ rồi"*.
  - **`"Mới từ lần bạn đọc trước"`:** lưu `readRepoIds` trong `localStorage` (không cần đăng nhập), hiện dấu nhấn tinh tế cho bài chưa đọc.
- [ ] **Thẻ bài báo tối giản (không khung nặng):**
  - Cả dòng bấm được để mở bài; chủ repo chữ nhỏ phía trên + **tên repo cho xuống 2 dòng** (không cắt `webkit-agent-…`); tóm tắt 1–2 câu trọn ý cỡ nhỏ hơn tiêu đề; **gộp cảnh báo rủi ro thành `⚠ N lưu ý`** (bấm mới xem); chuyển tag `AGY/Hermes/OpenCode/Win` vào trong chi tiết; GitHub thu thành icon.
  - Bấm vào `Điểm XX` hiện chú thích ngắn giải thích **cách chấm `Độ phù hợp`**.
- [ ] **Trang chi tiết bài (`ArticleDrawer`) chuẩn biên tập:**
  - Thứ tự mới: **(1) Tiêu đề + tóm tắt 2 câu + `Nên thử nếu… / Bỏ qua nếu…` + 1 dòng lý do cạnh kết luận** → **(2) Ảnh** → **(3) Dùng để làm gì (gạch đầu dòng, cấm chi tiết kiến trúc)** → **(4) Rủi ro (nền trung tính, viền/icon màu, xếp `cao → vừa → thấp`, mỗi rủi ro 1 dòng bấm mở kèm `bằng chứng`)** → **(5) Cài đặt (khối code riêng + nút sao chép)** → **(6) Phân tích kỹ thuật (gập mặc định)**.
  - Chỉ giữ **1 nút đóng** duy nhất ở thanh trên + vuốt Back (bỏ nút `Đóng` trùng dưới đáy).
  - Chỉ dùng **1 kiểu gập/mở** duy nhất (bỏ trộn mũi tên `>` với `Xem thêm` cắt giữa câu).
  - Đổi *"Mặt trận bảo mật"* → *"Về bảo mật"*; thêm dòng ghi rõ *"Bài do AI biên tập từ README/release gốc"* + link nguồn + nút **`Báo sai`** (mở GitHub Issue template tạo sẵn hoặc form nhẹ).

#### P2 — Prompt AI v2 & Chống ảo giác bằng code
- [ ] **Cập nhật System Prompt & JSON Schema (`worker/analyzers/strata.ts`, `worker/schemas.ts`)** giữ tương thích ngược với các bài cũ:
  - Biên tập viên *Báo sáng Công nghệ*, tiếng Việt tự nhiên câu ngắn, cấm quảng cáo (*"đột phá"*, *"mạnh mẽ"*, *"toàn diện"*), chỉ dùng dữ liệu trong `<nguon>`.
  - Trường mới: `tieu_de` (≤70), `tom_tat` (≤220), `nen_thu_neu`, `bo_qua_neu`, `dung_de_lam_gi` (3–4 ý ≤100 ký tự, cấm kiến trúc), `rui_ro` (`muc`: `cao|vừa|thấp`, `ten` ≤30, `tom_tat` ≤100, `chi_tiet` ≤3 câu, `bang_chung`), `cai_dat` (`he_dieu_hanh`, `lenh`), `ky_thuat` (≤3 đoạn × 3 câu).
- [ ] **Code verification (0ms, bắt buộc trước khi lưu DB):** kiểm tra JSON + độ dài bằng code; **đối chiếu từng `lenh` trong `cai_dat` phải khớp nguồn README/manifest thật** (cảnh báo/loại nếu bịa lệnh!); render hoàn toàn escaped text/DOMPurify.
- [ ] **Lượt tự kiểm chứng AI (Prompt #5, tùy chọn `ENABLE_AI_FACTCHECK`):** chỉ chạy cho các bài **`Fit >= 75` / `Sáng nay 5 phút`** để tránh tăng thời gian GPU cho cả 10 bài/cron.

#### P3 — Kênh phân phối & Chia sẻ Zalo / FB / Telegram
- [ ] **RSS Feed tĩnh (`/feed.xml`):** sinh ngay khi `POST /api/publish` cập nhật Vercel Blob, phục vụ đọc bằng Feedly/Inoreader/Telegram RSS bot.
- [ ] **Open Graph preview cho Zalo / Facebook / Telegram (`apps/vercel-digest/api/share.ts`):** route `/r/:owner/:repo` trả HTML tĩnh chứa đúng `<meta property="og:title">`, `og:description`, `og:image` từ Blob rồi redirect mượt về `/?repo=...` (vì crawler Zalo/FB/Telegram không chạy JS SPA!).
- [ ] **Kênh Telegram broadcast (kết hợp bot Chặng 5):** gửi tự động 1 tin ngắn *"Sáng nay 5 phút"* kèm link `/r/...` sau mỗi lượt publish buổi sáng.

#### Pha sau (khi đã có đủ dữ liệu & đo lường)
- [ ] Đo retention cơ bản bằng **Vercel Web Analytics** (lượt quay lại 7 ngày, click `Đọc bài phân tích`) — chưa cần login/bình luận.
- [ ] **Lọc theo mối quan tâm** (`MCP`, `Coding agent`, `Chạy cục bộ`, `Miễn phí`).
- [ ] **Bản tổng kết tuần** (khi chạy ổn ≥7 ngày).
- [ ] Tinh chỉnh mục so sánh *"Khác gì cái tôi đang dùng?"* (dựa trên `ecosystem_relation`).

### Chặng 5 (Kế hoạch ngày mai): Mở rộng **`Tin tức AI`** & **`Hình ảnh & Video`** (`VN Gap Score`)

> Mục tiêu: Mở rộng RepoRadar thành 3 tab đồng nhất trên cả **NAS** lẫn **Vercel Public**: **`Repo`** | **`Tin tức AI`** | **`Hình ảnh & Video`**, phát hiện sớm tin nóng & video công nghệ AI thực chiến (**loại bỏ AI art slop**) chưa được bàn luận nhiều tại Việt Nam.

#### 5.1. Kiến trúc dữ liệu & Migration `v4` (`apps/api/src/db.ts`)
- [ ] **`news_sources`** (quản lý nguồn động ngay trong `Cài đặt`):
  - `id`, `name`, `kind` (`rss` | `hn` | `reddit` | `youtube` | `vn_rss` | `manual`), `url`, `channel_id`, `weight`, `enabled`, `region` (`intl` | `vn`), `last_fetched_at`, `last_error`.
  - Seed sẵn bộ nguồn an toàn: Blog chính hãng (OpenAI, Anthropic, Google DeepMind, Hugging Face, Vercel, Cloudflare), Hacker News, Simon Willison, arXiv (`cs.AI`/`cs.CL`/`cs.SE`), Reddit (`r/LocalLLaMA`, `r/MachineLearning`, `r/AI_Agents`, `r/ClaudeAI`, `r/OpenAI`, `r/singularity`), 10 kênh YouTube AI Tech (`AI Explained`, `Two Minute Papers`, `Fireship`, `Yannic Kilcher`, `Bycloud`, `Matthew Berman`, `Sam Witteveen`, `IndyDevDan`, `Cole Medin`, `NetworkChuck`), và báo công nghệ VN (VnExpress Số Hóa, Tinh tế, GenK, Viblo).
- [ ] **`news_items`** (raw items đã chuẩn hóa):
  - `id`, `source_id`, `external_id`, `url` UNIQUE, `canonical_url`, `title`, `author`, `summary_raw`, `transcript_excerpt`, `media_type` (`article` | `video` | `image_demo` | `social_link`), `thumbnail_url`, `embed_url`, `engagement_score`, `region` (`intl` | `vn`), `published_at`, `fetched_at`, `cluster_id`, `is_manual`.
- [ ] **`news_clusters`** (câu chuyện đã gom cụm & phân tích bởi `Strata`):
  - `id`, `edition_date`, `headline_vi`, `summary_vi`, `takeaway_vi`, `category`, `trust_level` (`official` | `multi_source` | `rumor`), `intl_heat_score` (`0–100`), `vn_coverage_score` (`0–100`), `vn_gap_score` (`0–100`), `importance_score` (`0–100`), `safety_ok` (`0|1`), `is_ai_slop_media` (`0|1`), `primary_media_type` (`article` | `video` | `diagram` | `gallery`), `hero_image_url`, `video_embed_url`, `source_links_json`, `status` (`published` | `hidden` | `pending`), `created_at`, `updated_at`.
- [ ] **Nâng cấp `analysis_jobs` thêm cột `priority` (`1 | 2 | 3`):**
  - `P1`: User bấm tay / `Watchlist` / **link FB-X nạp tay (Web hoặc Telegram)** — luôn chạy trước!
  - `P2`: `Repo Top 10` cron (`05:30 · 12:01 · 15:01`).
  - `P3`: `Tin tức & Video` cron (tránh làm nghẽn khi user cần phân tích repo gấp).

#### 5.2. Tầng thu thập an toàn, nhẹ & bền (`worker/news/`)
- [ ] **`worker/news/safe-fetch.ts` (Chống SSRF bắt buộc):**
  - Chặn toàn bộ URL trỏ tới loopback/LAN/private (`10.x`, `127.0.0.1`, `172.16-31.x`, `192.168.x`, `169.254.x`, `localhost`, `::1`, non-`http(s)`).
  - Giới hạn timeout (`10s`), redirect cap, max response size (`2MB`).
- [ ] **`worker/news/fetchers/` (Kiến trúc phân tầng, KHÔNG nhét Chromium vào container `reporadar` chính):**
  - **Tầng 1 (chính, `<30MB` RAM):** RSS/Atom parser + Hacker News Firebase API + Reddit `.rss`/JSON + YouTube Channel Atom RSS (`feeds/videos.xml?channel_id=...`) + lấy captions/transcript nhẹ (`yt-dlp` tùy chọn hoặc YouTube transcript fetcher).
  - **Tầng 2 (fallback trang không RSS):** `Mozilla Readability` (Node.js thuần) / tùy chọn **`RSSHub`** container riêng / `FETCHER_BRIDGE_URL` sidecar.
  - **Tầng 3 (chỉ dựng nếu thật sự gặp site chặn gắt):** sidecar tách rời `Camoufox` / `Chromium` (có `mem_limit` riêng, tuyệt đối không đăng nhập nick Facebook cá nhân).
- [ ] **`worker/news/clustering.ts` & `worker/news/scoring.ts`:**
  - Chuẩn hóa URL & gom cụm tin trùng chủ đề (token/bigram similarity + đối chiếu `Strata`).
  - **Bộ lọc chống AI art slop cho Video/Hình ảnh:** loại tag/từ khóa `#aiart`, `#sora`, `#kling`, `#runway`, `#midjourney`, `#aigenerated`, `#shortfilm`, `#musicvideo` hoặc video không có nội dung kỹ thuật.
  - Tính **`outlier_score`** (tốc độ view/giờ so với trung bình kênh) cho video YouTube.
  - Tính **`vn_gap_score`**: đối chiếu độ nóng quốc tế vs số bài trùng chủ đề trên các nguồn `vn_rss` trong 72h gần nhất.

#### 5.3. Nạp link bán tự động FB / X (Cả Web UI lẫn Telegram Bot)
- [ ] **Ô `Gửi nhanh link` trên NAS** (`POST /api/news/ingest`): dán URL bài FB/X/blog/YouTube → kiểm tra SSRF → trích nội dung (hoặc nhận kèm đoạn text user paste nếu link FB kín) → đưa vào FIFO queue mức **`P1`**.
- [ ] **Telegram Bot Webhook / Polling nhẹ (`apps/api/src/telegram-bot.ts`):**
  - Bật qua `TELEGRAM_BOT_TOKEN` & **`TELEGRAM_ALLOWED_USER_ID`** (whitelist nghiêm ngặt chỉ ID chủ sở hữu, chặn mọi user lạ!).
  - Lướt FB/X trên điện thoại → Share link (hoặc text + link) sang bot → bot gọi `ingestNewsUrl(..., priority: 1)` → reply lại xác nhận vị trí queue + tóm tắt khi `Strata` phân tích xong!

#### 5.4. Auto-Publish có cổng lọc an toàn & Quản lý nguồn động
- [ ] **Dynamic Source Manager trong tab `Cài đặt`:** thêm/sửa/bật/tắt/xóa nguồn tin (RSS, Reddit, YouTube Channel URL/ID, báo VN), nút **Test nguồn** kiểm tra parse được bao nhiêu item, cấu hình **`NEWS_MAX_CLUSTERS_PER_RUN=12`**, **`VIDEO_MAX_PER_RUN=8`**, `TELEGRAM_BOT_TOKEN` (secret masked), `TELEGRAM_ALLOWED_USER_ID`.
- [ ] **Cổng lọc cứng trước khi `auto đẩy` lên Vercel Public:**
  - `Strata` bắt buộc trả về `safety_ok`, `is_ai_slop_media`, `trust_level`, `vn_gap_score`, `importance_score` (bọc mọi nội dung web/transcript trong `<untrusted_content>`).
  - Chỉ tự đẩy lên Vercel khi `safety_ok === true`, `is_ai_slop_media === false`, `importance_score >= 60`.
  - Vẫn giữ nút **`Ẩn nhanh`** trên NAS nếu cần gỡ 1 tin khỏi Vercel ngay.

#### 5.5. Giao diện 3 Tab đồng nhất (NAS + `apps/vercel-digest`)
- [ ] **Tab 1: `Repo`** (giữ nguyên `Báo sáng Công nghệ` hiện tại).
- [ ] **Tab 2: `Tin tức AI`** — ưu tiên **`VN Gap cao`**, thẻ tin gọn kèm badge **`Đáng chú ý sớm`**, badge độ tin cậy (`Chính thức` | `Nhiều nguồn` | `Tin đồn`), số nguồn gộp (`+5 nguồn`), `~100 chữ ... Xem thêm` trên mobile + drawer đọc đầy đủ.
- [ ] **Tab 3: `Hình ảnh & Video`** — **YouTube lite-facade** (`youtube-nocookie.com`, chỉ tải iframe khi bấm Play để mobile siêu mượt), GIF/screenshot/architecture diagram/chart thật từ nguồn chính thức, tóm tắt transcript tiếng Việt, link Demo gốc X/Threads (**không re-host MP4 lên Vercel Blob → giữ chi phí ≈ \$0**).
- [ ] **Vercel Blob paths mới (mở rộng whitelist trong `api/publish.ts`):** `news/latest.json`, `news/archive/YYYY-MM-DD.json`, `news/index.json` (giữ nguyên giới hạn `2MB`, Zod validation, `timingSafeEqual`).

#### 5.6. Kiểm thử & Triển khai ngày mai
- [ ] **Pha 5A (Backend & Pipeline trên NAS):** Migration `v4` + priority FIFO queue `P1/P2/P3` + `safe-fetch` (test chặn SSRF!) + RSS/HN/Reddit/YouTube fetchers + clustering + anti-slop filter + Dynamic Source Manager trong `Cài đặt` + unit tests (`tests/news-pipeline.test.ts`).
- [ ] **Pha 5B (Ingest FB/X):** Ô `Gửi nhanh link` trên Web NAS + Telegram Bot (`TELEGRAM_ALLOWED_USER_ID` whitelist).
- [ ] **Pha 5C (UI 3 Tab & Vercel Public):** Tab `Tin tức AI` + `Hình ảnh & Video` (lite YouTube facade, `sloplint` 0 FAIL/REFLEX/WARN, mobile-first + PWA-safe Back + `Aa` typography) → push GitHub → redeploy Portainer & verify Vercel live.

### Checklist sẵn sàng chạy thực tế (Linux server / Synology NAS)
- [x] Đã deploy Stack `reporadar` trên Portainer Synology NAS (`http://<NAS_IP>:8095`, `Dockerfile.lite`, `Running / healthy`, `TZ=Asia/Ho_Chi_Minh`, `cron=30 5 * * *; 1 12 * * *; 1 15 * * *`).
- [ ] Nhập `GITHUB_TOKEN` (Fine-grained PAT public read-only) & `VERCEL_PUBLISH_TOKEN` trong `Cài đặt` trên NAS, bật `VERCEL_AUTO_PUBLISH=true`.
- [ ] *(Tùy chọn)* Khi dựng Host Agent Bridge trên Ubuntu server: chạy `./scripts/probe-agents.sh` → chỉnh `agent-bridge/engines.json` → `sudo ./scripts/install-linux.sh`.

---

## 10. Quyết định đã chốt
1. **`WEB_BIND_IP` trên Linux server:** Bind `0.0.0.0:8088` (riêng Synology NAS dùng **`8095`** để tránh `it-tools` chiếm `8088`).
2. **Xác thực Web UI nội bộ:** Basic Auth / Passcode qua `.env` (`AUTH_MODE=basic|passcode`, hỗ trợ `none` khi dev nội bộ).
3. **Phạm vi quét:** `GOODAILIST_MAX_PAGES=2` (Top Trending) + `GOODAILIST_INCLUDE_NEW_ONLY=true` (`is_new=1` merge bổ sung).
4. **Lịch phân tích tự động:** `30 5 * * *; 1 12 * * *; 1 15 * * *` (`Asia/Ho_Chi_Minh`), tối đa `MAX_ANALYSES_PER_RUN=10` repo/lượt qua **1 hàng đợi FIFO bền SQLite (`concurrency = 1`)** có `priority` `P1/P2/P3` ở Chặng 5.
5. **Thứ tự `Báo sáng` & Điều hướng:** Mặc định mở `Báo sáng` (`Watchlist` → `Top 10 GoodAIList` → `Fit > 80`) → `Kho GoodAIList` → `Split-Pane` → `Hệ thống & Logs` → `Cài đặt`.
6. **Dự phòng `GoodAIList`:** Chỉ kích hoạt GitHub Trending + Search API fallback khi nguồn GoodAIList lỗi.
7. **Phiên bản Public Vercel:** Công khai (Public read-only, PWA installable), đồng bộ an toàn qua **Phương án B (Vercel Blob + `POST /api/publish` ký Bearer `PUBLISH_TOKEN`)**.
8. **Mở rộng Chặng 5 (`Tin tức AI` & `Hình ảnh & Video`):** Tích hợp thành **tab thứ 2 & 3** trên cùng trang Vercel Public, nạp FB/X **bán tự động (Web UI + Telegram Bot whitelist)**, fetcher phân tầng **RSS/API → Readability/RSSHub** (chỉ dựng Camoufox/Chromium sidecar khi thực sự cần), quản lý nguồn động trong **`Cài đặt`**, **auto-publish** sau cổng lọc `Strata` (`safety_ok`, `is_ai_slop_media`, `importance_score >= 60`).
