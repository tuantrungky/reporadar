# PLAN.md — Radar Công Nghệ (T-Radar) *(trước đây: GoodAIList Daily Radar)*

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
- [x] **Trang chủ `apps/vercel-digest/` gọn chất báo:**
  - Chỉ giữ **1 header gọn** (tên báo + ngày + số báo + `Aa` + Dark/Light) và **1 hàng chip lọc** có đếm số (`Sáng nay` | `Watchlist` | `Top 10` | `Nổi bật`), ẩn thanh cuộn ngang (`scrollbar-none`).
  - Bỏ lặp tên báo, bỏ dòng tóm tắt `Watchlist 1 | Top 10 10/10 | Fit>80 4`, gộp 2 ô sort thành 1 nằm trong popover **`Lọc`**.
  - **Việt hóa toàn bộ nhãn:** `Public Edition` → `Bản công khai`, `Artifact Type` → `Loại`, `Fit Score` → `Độ phù hợp`, map nhãn loại sang tiếng Việt dễ hiểu.
  - **Tối đa 2 font:** bỏ `monospace` khỏi UI/số liệu (dùng `sans` + `tabular-nums`), chỉ giữ `monospace` bên trong khối lệnh `<pre><code>`.
- [x] **Khối `"Sáng nay 5 phút"` (3–5 bài đáng biết nhất):**
  - Đặt ngay đầu trang: **1 tin chính** (ảnh lớn + tiêu đề lợi ích tiếng Việt) + **2–4 tin phụ** dạng dòng gọn ảnh nhỏ bên phải, ngăn bằng đường kẻ (`border-b`), kết thúc bằng vạch *"Hôm nay vậy là đủ rồi"*.
  - **`"Mới từ lần bạn đọc trước"`:** lưu `readRepoIds` trong `localStorage` (không cần đăng nhập), hiện dấu nhấn tinh tế cho bài chưa đọc.
- [x] **Thẻ bài báo tối giản (không khung nặng):**
  - Cả dòng bấm được để mở bài; chủ repo chữ nhỏ phía trên + **tên repo cho xuống 2 dòng** (không cắt `webkit-agent-…`); tóm tắt 1–2 câu trọn ý cỡ nhỏ hơn tiêu đề; **gộp cảnh báo rủi ro thành `⚠ N lưu ý`** (bấm mới xem); chuyển tag `AGY/Hermes/OpenCode/Win` vào trong chi tiết; GitHub thu thành icon.
  - Bấm vào `Điểm XX` hiện chú thích ngắn giải thích **cách chấm `Độ phù hợp`**.
- [x] **Trang chi tiết bài (`ArticleDrawer`) chuẩn biên tập:**
  - Thứ tự mới: **(1) Tiêu đề + tóm tắt 2 câu + `Nên thử nếu… / Bỏ qua nếu…` + 1 dòng lý do cạnh kết luận** → **(2) Ảnh** → **(3) Dùng để làm gì (gạch đầu dòng, cấm chi tiết kiến trúc)** → **(4) Rủi ro (nền trung tính, viền/icon màu, xếp `cao → vừa → thấp`, mỗi rủi ro 1 dòng bấm mở kèm `bằng chứng`)** → **(5) Cài đặt (khối code riêng + nút sao chép)** → **(6) Phân tích kỹ thuật (gập mặc định)**.
  - Chỉ giữ **1 nút đóng** duy nhất ở thanh trên + vuốt Back (bỏ nút `Đóng` trùng dưới đáy).
  - Chỉ dùng **1 kiểu gập/mở** duy nhất (bỏ trộn mũi tên `>` với `Xem thêm` cắt giữa câu).
  - Đổi *"Mặt trận bảo mật"* → *"Về bảo mật"*; thêm dòng ghi rõ *"Bài do AI biên tập từ README/release gốc"* + link nguồn + nút **`Báo sai`** (mở GitHub Issue template tạo sẵn hoặc form nhẹ).

#### P2 — Prompt AI v2 & Chống ảo giác bằng code
- [x] **Cập nhật System Prompt & JSON Schema (`worker/analyzers/strata.ts`, `worker/schemas.ts`)** giữ tương thích ngược với các bài cũ:
  - Biên tập viên *Báo sáng Công nghệ*, tiếng Việt tự nhiên câu ngắn, cấm quảng cáo (*"đột phá"*, *"mạnh mẽ"*, *"toàn diện"*), chỉ dùng dữ liệu trong `<nguon>`.
  - Trường mới: `tieu_de` (≤70), `tom_tat` (≤220), `nen_thu_neu`, `bo_qua_neu`, `dung_de_lam_gi` (3–4 ý ≤100 ký tự, cấm kiến trúc), `rui_ro` (`muc`: `cao|vừa|thấp`, `ten` ≤30, `tom_tat` ≤100, `chi_tiet` ≤3 câu, `bang_chung`), `cai_dat` (`he_dieu_hanh`, `lenh`), `ky_thuat` (≤3 đoạn × 3 câu).
- [x] **Code verification (0ms, bắt buộc trước khi lưu DB):** kiểm tra JSON + độ dài bằng code; **đối chiếu từng `lenh` trong `cai_dat` phải khớp nguồn README/manifest thật** (cảnh báo/loại nếu bịa lệnh!); render hoàn toàn escaped text/DOMPurify.
- [x] **Lượt tự kiểm chứng AI (Prompt #5, tùy chọn `ENABLE_AI_FACTCHECK`):** chỉ chạy cho các bài **`Fit >= 75` / `Sáng nay 5 phút`** để tránh tăng thời gian GPU cho cả 10 bài/cron.

#### P3 — Kênh phân phối & Chia sẻ Zalo / FB / Telegram
- [x] **RSS Feed tĩnh (`/feed.xml`):** sinh ngay khi `POST /api/publish` cập nhật Vercel Blob, phục vụ đọc bằng Feedly/Inoreader/Telegram RSS bot.
- [x] **Open Graph preview cho Zalo / Facebook / Telegram (`apps/vercel-digest/api/share.ts`):** route `/r/:owner/:repo` trả HTML tĩnh chứa đúng `<meta property="og:title">`, `og:description`, `og:image` từ Blob rồi redirect mượt về `/?repo=...` (vì crawler Zalo/FB/Telegram không chạy JS SPA!).
- [x] **Kênh Telegram broadcast (kết hợp bot Chặng 5):** gửi tự động 1 tin ngắn *"Sáng nay 5 phút"* kèm link `/r/...` sau mỗi lượt publish buổi sáng.

#### Pha sau (khi đã có đủ dữ liệu & đo lường)
- [ ] Đo retention cơ bản bằng **Vercel Web Analytics** (lượt quay lại 7 ngày, click `Đọc bài phân tích`) — chưa cần login/bình luận.
- [x] **Lọc theo mối quan tâm** (`Quan tâm` tab + `#tag` filter trên cả NAS và Vercel).
- [x] **Bản tổng kết tuần** (`worker/publish/weekly.ts`, `GET /api/digest/weekly`, lệnh Telegram `/tuan`, MCP tool `reporadar_weekly_digest`).
- [ ] Tinh chỉnh mục so sánh *"Khác gì cái tôi đang dùng?"* (dựa trên `ecosystem_relation`).

### Chặng 4.6 (Làm trước): Đo lường & kênh Telegram broadcast

> Mục tiêu: có số liệu thật và kênh phân phối nhẹ trước khi mở rộng nội dung. Ước lượng ~nửa ngày.

- [x] **Đo lường:** bật Vercel Web Analytics cho `apps/vercel-digest/` (chưa cần đăng nhập, chưa cần bình luận). Theo dõi: người quay lại sau 7 ngày, lượt bấm `Đọc bài phân tích`, lượt mở bài từ link chia sẻ `/r/...`.
- [x] **Telegram broadcast (chỉ gửi, chưa nhận link):**
  - Cấu hình mới: `TELEGRAM_BOT_TOKEN` (secret, masked), `TELEGRAM_CHANNEL_ID`, `TELEGRAM_BROADCAST_ENABLED=false`.
  - Sau lượt publish buổi sáng thành công, gửi 1 tin "Sáng nay 5 phút" (3 đến 5 dòng tiêu đề + link `/r/...`) bằng Bot API `sendMessage`. Kết nối chỉ đi ra ngoài, không mở cổng vào NAS.
  - Nút **Gửi thử** trong `Cài đặt`; lỗi Telegram không được làm hỏng lượt publish Vercel.
- [ ] **Đồng hồ quan sát:** chạy 1 đến 2 tuần rồi mới quyết định mức đầu tư cho Chặng 5C.

### Chặng 4.7: Hoàn thiện vận hành & giữ trạng thái URL (Final Stage 4 Polish)
- [x] **Lưu trạng thái URL (`replaceState`):** F5 giữ nguyên `view`, `tab`, `repo` trên NAS Web (`apps/web`) và `filter`, `date`, `repo` trên Vercel Public (`apps/vercel-digest`), bảo toàn nút Back PWA.
- [x] **Tối ưu lịch quét & Bù rảnh (`IDLE_BACKFILL_COUNT=5`):** Bỏ qua gọi GitHub `/releases/latest` cho repo tĩnh đã có phân tích trong 24h (`rank_delta === 0`); tự động lấy tối đa `IDLE_BACKFILL_COUNT` repo chưa phân tích hạng cao nhất từ `goodailist_cache` khi không có ứng viên mới.
- [x] **Hủy job chờ trong hàng đợi FIFO:** Thêm `cancelQueuedJob`, `DELETE /api/jobs/:id` và bảng **Hàng đợi phân tích (FIFO)** kèm nút **`Hủy`** trong `Hệ thống & Logs`.
- [x] **Theo dõi dung lượng DB & 1-click sao lưu:** Mở rộng `GET /api/health` với `storage` (không lộ đường dẫn tuyệt đối) và hiển thị dải **`Dữ liệu & Sao lưu`** kèm nút **`Tải backup JSON`** trong `Hệ thống & Logs`.

---

### Chặng 5 (đã đánh giá lại, tách 3 pha): Mở rộng **`Tin tức AI`**

> Quyết định: bỏ tab 3 riêng ở giai đoạn đầu, gộp video vào tab `Tin tức`. Không đưa trình duyệt ẩn vào phạm vi. `VN Gap` chỉ là chỉ báo ước lượng.

#### Ràng buộc chung cho cả 3 pha
- **Strata có hạn mức:** mỗi lượt tối đa **8 cụm tin + 4 video**, tin tức chỉ chạy **2 trong 3 lượt/ngày** (`05:30` và `15:01`), ưu tiên `P3` sau repo. Cấu hình `NEWS_MAX_CLUSTERS_PER_RUN=8`, `VIDEO_MAX_PER_RUN=4`, `NEWS_CRON` riêng.
- **Mỗi cụm một lượt gọi Strata**, nội dung bọc `<untrusted_content>`, cắt ngắn đầu vào (không đưa toàn văn vào prompt).
- **Container `reporadar` không thêm công cụ nặng** (không trình duyệt, không Python) vì giới hạn 768MB.
- **Bản quyền:** chỉ lưu tiêu đề, tóm tắt do hệ thống viết, link gốc, `og:image` và link nhúng chính thức. Không sao chép toàn văn, không lưu video.
- **Tin hết hạn:** tin quá 7 ngày tự ẩn khỏi trang chính; mỗi thẻ có nhãn `Cập nhật lúc …`.
- **Trách nhiệm biên tập:** gắn "Bài do AI tổng hợp", link nguồn và nút `Báo sai` (GitHub Issue điền sẵn), giống phần repo.

#### Pha 5A-lite: Tin tức dạng văn bản (một tab)
- [x] **Migration `v4` (`apps/api/src/db.ts`):**
  - `news_sources`: `id`, `name`, `kind` (`rss` | `hn` | `reddit` | `youtube` | `vn_rss` | `manual`), `url`, `channel_id`, `weight`, `enabled`, `region` (`intl` | `vn`), `last_fetched_at`, `last_error`.
  - `news_items`: `id`, `source_id`, `external_id`, `url` UNIQUE, `canonical_url`, `title`, `summary_raw`, `media_type` (`article` | `video` | `social_link`), `thumbnail_url`, `embed_url`, `engagement_score`, `region`, `published_at`, `fetched_at`, `cluster_id`, `is_manual`.
  - `news_clusters`: `id`, `headline_vi`, `summary_vi`, `takeaway_vi`, `category`, `trust_level` (`official` | `multi_source` | `rumor`), `importance_score`, `vn_gap_estimate` (`0–100`, ước lượng), `safety_ok`, `is_ai_slop_media`, `primary_media_type`, `hero_image_url`, `video_embed_url`, `source_links_json`, `status` (`published` | `hidden` | `pending`), `expires_at`, `created_at`, `updated_at`.
  - Thêm cột `priority` (`1 | 2 | 3`) cho `analysis_jobs`: `P1` bấm tay / `Watchlist` / link nạp tay; `P2` repo cron; `P3` tin tức cron. Hàng đợi vẫn FIFO `concurrency = 1`, xếp theo `priority` rồi thời gian.
- [x] **`worker/news/safe-fetch.ts` (bắt buộc):** chặn SSRF (loopback, `10.x`, `172.16-31.x`, `192.168.x`, `169.254.x`, `localhost`, `::1`, giao thức khác `http(s)`), kiểm tra lại sau redirect, timeout `10s`, giới hạn kích thước `2MB`.
- [x] **Fetcher tầng 1 (`worker/news/fetchers/`):** RSS/Atom, Hacker News API, Reddit `.rss`, YouTube Channel RSS (**chỉ metadata**: tiêu đề, ngày, thumbnail, link nhúng), báo công nghệ VN. Bộ nguồn seed: blog chính hãng (OpenAI, Anthropic, Google DeepMind, Hugging Face, Vercel, Cloudflare), Hacker News, Simon Willison, arXiv (`cs.AI`, `cs.CL`, `cs.SE`), các subreddit kỹ thuật, 10 kênh YouTube AI kỹ thuật, VnExpress Số Hóa, Tinh tế, GenK, Viblo.
- [x] **Gom cụm & chấm điểm (`worker/news/`):** chuẩn hóa URL, gom cụm theo độ giống tiêu đề/từ khóa; lọc video "do AI tạo" bằng luật đơn giản (hashtag, từ khóa, danh sách kênh) chứ chưa dùng Strata; `vn_gap_estimate` = độ nóng quốc tế so với số bài VN cùng chủ đề trong 72 giờ, **luôn gắn nhãn "ước lượng"**.
- [x] **Strata tóm tắt mỗi cụm:** trả `headline_vi`, `summary_vi`, `takeaway_vi`, `trust_level`, `importance_score`, `safety_ok`. Kiểm tra bằng code (độ dài, định dạng) trước khi lưu.
- [x] **Quản lý nguồn trong `Cài đặt`:** thêm/sửa/bật/tắt/xóa nguồn, nút **Test nguồn** (đếm số mục parse được), cấu hình các giới hạn ở trên.
- [x] **Cổng auto-publish:** chỉ tự đẩy cụm có `safety_ok = true`, `is_ai_slop_media = false`, `importance_score >= 60`, và **`trust_level` là `official` hoặc `multi_source`**. Cụm `rumor` và mọi cụm nạp tay từ mạng xã hội để `pending`, chỉ lên Vercel khi bạn duyệt. Nút **Ẩn nhanh** trên NAS gỡ tin khỏi Vercel ngay.
- [x] **Vercel:** tách routing trong `apps/vercel-digest/` (tab `Repo` | `Tin tức`), thêm `news/latest.json`, `news/archive/YYYY-MM-DD.json`, `news/index.json` vào danh sách đường dẫn cho phép của `api/publish.ts` (giữ giới hạn `2MB`, Zod, `timingSafeEqual`), thêm route chia sẻ `/tin/:id` có Open Graph và mục RSS cho tin.
- [x] **Kiểm thử:** `tests/news-step1.test.ts` .. `tests/news-step6-sources-vn.test.ts`, `tests/news-deep-dive.test.ts`, `tests/news-bulk-deep-dive-publish-diff.test.ts`, `tests/news-fixes-5c.test.ts`, `tests/task-cancellation.test.ts`, `tests/vn-casual-news.test.ts`, `tests/news-enrichment-prompt.test.ts` (25 file / 244 test PASS), `typecheck`, `build`, `sloplint` 0 lỗi.

#### Hạng mục hoàn thiện bổ sung đã ship (trước khi mở Pha 5C)
- [x] **Tách tab `Quốc tế` & `Việt Nam`** trên cả NAS và Vercel; quản lý thứ tự ưu tiên nguồn (`sort_order`), giới hạn tin/nguồn (`max_items_per_run`), 3 lane song song (`youtube`, `reddit`, `web`), tác giả (`author`), lọc theo nguồn & vùng.
- [x] **Chế độ đọc tin Việt Nam thư giãn:** giữ nguyên nội dung gốc RSS/Web (ưu tiên `<content:encoded>`, trích `og:image` & đoạn văn gốc qua `worker/news/article-extract.ts`), AI Strata chỉ đóng khung `Tóm tắt nhanh` tối đa 100 chữ ở đầu trang, ẩn yếu tố kỹ thuật (`VN Gap`, điểm số, `SWOT`).
- [x] **Khắc phục cắt cụt & nâng cấp prompt Quốc tế:** nâng RSS limit `600 → 4.500` ký tự (giữ `\n\n`), bắt `data-src`/`data-original`/`//...`, gửi `source_name`/`author` + `3.500` ký tự/bài (tổng `9.000`) cho Strata, viết lại prompt giọng báo chí dễ đọc kèm trích dẫn nguồn tự nhiên; áp dụng `enrichClusterDraftFromWeb` cho cả quét tin, `Kho tin thô`, và `Tóm tắt lại AI`.
- [x] **Tìm hiểu sâu + SWOT cá nhân hóa** (đơn lẻ & hàng loạt có xác nhận lịch sử) + **smart publish diff** trên Vercel Blob (chỉ ghi lại bài mới/đã cập nhật).
- [x] **Đổi tên `Báo sáng` → `Repo sáng` + nút `Sync ngay`**, sửa **Kho tin thô** chạy nền từng bài có tiến độ & luôn đóng/thu gọn được bằng `X`/`Esc`.
- [x] **Dừng mọi tác vụ dài & tự phục hồi:** `POST /api/news/sync/stop`, `POST /api/sync/stop`, `POST /api/jobs/stop-all`, `AbortSignal` cho bulk/single AI, `recoverStaleSyncRuns(db)` khi khởi động server, cập nhật `sync_runs.notes` theo từng bước.
- [x] **UX Mobile/Responsive & Typography:** thanh cỡ chữ đồng nhất toàn app (`13–24px`), phân trang `10/20/30/50`, nút lên đầu trang, bỏ sticky header, sửa triệt để lỗi swipe-back PWA trên iOS và căn chỉnh filter/header desktop.

#### Pha 5B: Nạp link tay (web + Telegram) & Bảo mật đăng nhập NAS
- [x] Ô **Gửi nhanh link** trên NAS (`POST /api/news/ingest`): kiểm tra SSRF, cho dán kèm đoạn trích khi link Facebook/X không đọc được, đưa vào hàng đợi `P1`, link web/YouTube/Reddit tự lưu vào mục **Quan tâm** (chỉ ẩn link Facebook/X rỗng).
- [x] **Telegram nhận link:** mở rộng bot ở 4.6 bằng long polling (kết nối đi ra, không mở cổng), bắt buộc `TELEGRAM_ALLOWED_USER_ID`, bỏ qua mọi người dùng khác, trả lời vị trí hàng đợi và khi phân tích xong.
- [x] **Facebook:** không cố tải trang, dùng đoạn trích bạn dán. **X:** dùng nội dung bạn dán, chỉ cân nhắc dịch vụ lấy tweet bên thứ ba sau khi kiểm tra điều khoản và độ ổn định.
- [x] **Đăng nhập & siết bảo mật NAS:**
  - Màn hình login Web UI (`LoginScreen.tsx`), session cookie **`radar_session`** ký HMAC-SHA256 (`HttpOnly; SameSite=Strict`, `Secure` khi HTTPS).
  - Rate-limit `LoginRateLimiter` (5 lần sai / 10 phút → khóa 10 phút, `HTTP 429`).
  - Kiểm tra `Origin` / CSRF cho các request ghi khi xác thực bằng cookie (`HTTP 403`).
  - Cảnh báo `[SECURITY WARNING]` khi `AUTH_MODE=none` và bind `0.0.0.0`.
  - Khuyến nghị triển khai truy cập từ xa qua **Tailscale / Cloudflare Tunnel / Synology Reverse Proxy HTTPS**, tuyệt đối không mở thẳng cổng NAS ra Internet.

### Chặng 6 (Đề xuất kiến trúc): Auto-Render Video Ngắn Đa Ngôn Ngữ & Bộ Não Obsidian
> Mục tiêu: Chuyển hóa dữ liệu **đã duyệt + đã lọc cơ hội (`opportunities`)** từ RepoRadar thành 2 tài sản dài hạn: (1) video Short/Reel đa ngôn ngữ, đa subtitle đăng YouTube Shorts & TikTok; (2) mạng lưới tri thức ("nơ-ron" liên kết) trong Obsidian chạy trên `AISSUbuntu (10.170.112.115)`.

#### 6A. Pipeline Auto-Render Short/Reel Đa Ngôn Ngữ (YouTube Shorts / TikTok)
- **Tách container render khỏi `reporadar` (bắt buộc):** Giữ container `reporadar` nhẹ (`Dockerfile.lite`, không FFmpeg/Chromium nặng). Dựng service phụ **`radar-video-worker`** chạy trên `AISSUbuntu (10.170.112.115)` (tận dụng cùng máy với Strata GPU/CPU và OpenMotion/Remotion nếu cần).
- **Nguồn đầu vào chuẩn hóa (Export JSON):**
  - Lấy từ các bài Quốc Tế / Repo đã duyệt có `importance_score >= 70` (hoặc được đánh dấu `is_interest = 1`).
  - Dùng sẵn các trường có cấu trúc đã thêm ở v9: `headline_vi`, `summary_vi`, `key_points[]`, **`opportunities[]`**, `takeaway_vi`, `hero_image_url`, `source_links[]` và kết quả `comments_discussion` (nếu là Reddit/YouTube).
- **Cấu trúc kịch bản 45–60 giây (JSON Script Pack):**
  - `0–3s` **Hook** (1 câu gây tò mò từ `headline_vi` / nghịch lý thực tế)
  - `3–15s` **Chuyện gì vừa xảy ra?** (2–3 ý ngắn từ `key_points`)
  - `15–35s` **Cơ hội thực chiến (`opportunities`)** — góc áp dụng / kiếm tiền / tự động hóa / lợi thế sớm tại VN
  - `35–50s` **Góc phản biện / lưu ý** (từ `comments_discussion` hoặc `rui_ro`)
  - `50–60s` **CTA + nguồn trích dẫn** (tên nguồn + link RepoRadar)
- **Đa ngôn ngữ & đa subtitle (chốt giai đoạn 1: Tiếng Việt + phụ đề Tiếng Việt trước):**
  - Dùng **`Leonxlnx/cinetic`** (Remotion + FFmpeg, code-first TypeScript) chạy trên `AISSUbuntu (10.170.112.115)`, kết hợp **`edge-tts`** (`vi-VN-NamMinhNeural` / `vi-VN-HoaiMyNeural`, tùy chọn **`VieNeu-TTS`** local) và **`faster-whisper`** / **`whisper.cpp`** khi cần timestamp cấp độ từ.
  - RepoRadar xuất sẵn **Cinetic Video Brief + JSON Script Pack + file `.srt` tiếng Việt** qua `POST /api/news/clusters/:id/video-brief` (`worker/video/cinetic-brief.ts`). Sau khi ổn định bản Việt mới mở rộng song ngữ `en` / `ja` / `es`.
- **Kiểm soát chất lượng & bản quyền trước khi đăng:**
  - Chặn ký tự CJK lọt vào bản `vi`/`en` (`hasCjkChars`), kiểm tra độ dài hook/subtitle, luôn ghi rõ nguồn gốc + nhãn *"Tổng hợp bởi AI"*.
  - Xuất ở trạng thái **`draft` / hàng đợi duyệt** (gửi video preview qua Telegram cho chủ sở hữu bấm Duyệt trước khi đẩy lên YouTube/TikTok).

#### 6B. Bộ Não Ghi Nhớ Obsidian ("Nơ-ron" tri thức) trên `AISSUbuntu (10.170.112.115)`
- **Lưu trữ chuẩn hóa Markdown + YAML Frontmatter + Wikilinks `[[...]]`:**
  - Mỗi bài báo/repo đã duyệt xuất thành 1 file `.md` trong vault Obsidian:
    - `01_Repos/owner__repo.md`
    - `02_News_Intl/YYYY-MM-DD__slug.md`
    - `03_News_VN/YYYY-MM-DD__slug.md`
    - `04_Interests/YYYY-MM-DD__slug.md` (các tin Telegram / đánh dấu **Quan tâm**)
    - `05_Entities/` (tự động tạo note thực thể như `[[MCP]]`, `[[OpenAI]]`, `[[Qwen]]`, `[[Cloudflare]]`, `[[Strata]]` để tạo đồ thị nơ-ron Graph View!).
- **Tối ưu cho AI & tra cứu tương lai (Dataview + Smart Connections + Strata):**
  - Frontmatter gồm `id`, `type`, `region`, `source`, `trust_level`, `importance_score`, `is_interest`, `tags`, `opportunities`, `created`, `url`.
  - Liên kết chéo tự động giữa Repo ↔ Tin Quốc Tế ↔ Tin Việt Nam ↔ Comment cộng đồng → tra cứu bằng **Graph View**, **Dataview** và tìm kiếm ngữ nghĩa (**Smart Connections** / Qdrant).
- **3 phương án kết nối RepoRadar NAS → Obsidian `AISSUbuntu (10.170.112.115)`:**
  1. **Khuyên dùng (đơn giản & real-time):** Cài plugin **Obsidian Local REST API** trên `AISSUbuntu` (chỉ mở trong LAN `10.170.112.x` + API Key) → RepoRadar gọi `PUT /vault/<path>.md` ngay khi bài được duyệt.
  2. **Đáng tin cậy cho headless/Docker:** Dùng **Syncthing** (hoặc **SSH/SFTP** mount folder vault) — RepoRadar ghi file `.md` vào thư mục `/data/obsidian-out/`, Syncthing tự đồng bộ sang vault trên `AISSUbuntu` và điện thoại.
  3. **Quản lý lịch sử & backup:** **Git repo riêng** cho Obsidian Vault — worker commit/push `.md` định kỳ, `obsidian-git` tự pull trên `AISSUbuntu`.

### Chặng 6.5 (Đã triển khai tách BXH Top 10 kiểu MTV/Billboard + Tiếp tục review sau 7 ngày)
> Đã triển khai tách 2 dải trên tab **Top 10 GoodAIList** của Vercel (`Đột phá & Mới vào BXH` mở sẵn + `Đứng vững ≥ 5 ngày` thu gọn mặc định) kèm nhãn `NEW`, `RELEASE`, `X ngày liền`.
> Lịch review: **Sau đúng 7 ngày chạy thật** (so sánh số liệu 7 `edition_date` liên tiếp).

#### A. Checklist đo lường & rà soát sau 7 ngày
1. **Tỷ lệ tin trùng (Duplicate Rate):** % tin lặp lại cùng URL/chủ đề giữa các ngày ở `Quốc tế`, `Việt Nam`, và Telegram (`telegram_sent_items`). Mục tiêu `< 5%`.
2. **Độ biến động Top 10 Repo (Churn Rate):** Bao nhiêu repo trong Top 10 không thay đổi suốt 5–7 ngày? Nếu `> 5/10` repo đứng yên → kích hoạt chế độ tách BXH phía dưới.
3. **Chất lượng AI & Fallback:** Đếm số lần `strata` rơi về `fallback`, số bài bị `"Cần làm lại"`, số bài dính ký tự CJK hoặc đứt câu.
4. **Hiệu quả nguồn tin:** Nguồn nào quá ồn (nhiều tin bị ẩn/bỏ qua), nguồn nào lỗi liên tục (`last_error`), tỷ lệ **Video Việt Nam** so với bài viết ở tab `Việt Nam`.
5. **Mức độ đọc & lưu (`Quan tâm`):** Số bài được người dùng mở sâu, chat NotebookLM, tải Comment, hoặc gửi sang Obsidian / Video Brief Cinetic.

#### B. Thiết kế Top 10 kiểu MTV / Billboard Hot 100 (chống nhàm chán)
1. **Tách 2 dải rõ ràng trên trang chủ:**
   - **🔥 Đột phá & Mới vào BXH (mở sẵn trên đầu):** chỉ hiện repo `NEW ENTRY` (lần đầu lọt Top 10), repo **có release mới**, hoặc repo **tăng vọt bậc / % sao 24h cao nhất**.
   - **⏳ Đứng vững trên BXH (thu gọn mặc định):** các repo đã nằm trong Top 10 liên tiếp **≥ 5 ngày** mà không có `release_tag` mới — vẫn xem được khi bấm mở, không chiếm chỗ sáng nào cũng giống sáng nào.
2. **Nhãn chuyển động chuẩn Billboard:**
   - `NEW` (tân binh), `▲ +4` (leo 4 bậc), `▼ -2` (tụt 2 bậc), `—` (giữ hạng)
   - `Tuần 1` / `5 ngày liền` (hoặc `Peak #1`) — giúp người đọc lướt 2 giây biết ngay *cái gì mới* vs *tên quen thuộc*.
3. **Xoay vòng "Spotlight / Hạng mục phụ" theo ngày trong tuần:**
   - Thứ 2: *MCP & Agent nổi bật tuần trước*; Thứ 4: *Tăng sao nhanh nhất dưới 2k stars (hidden gem)*; Thứ 6: *Tổng kết Top 5 release đáng cài cuối tuần*.
4. **Chốt chặn "đã đọc / đã gửi":**
   - Telegram tuyệt đối không gửi lại repo đã có trong `telegram_sent_items` (đã triển khai ở v9).
   - Trên web, repo cũ người đọc đã mở và không có release mới sẽ mờ nhẹ & xếp sau repo chưa đọc / `NEW ENTRY`.

### Chặng 7 (đã hoàn thành phần Transcript & đang mở rộng `Clips sáng` 7.1)
- [x] Transcript video YouTube (`worker/news/youtube-transcript.ts`) + tóm tắt AI cho video Việt Nam + chạy lại hàng loạt kèm comments.
- [x] **MCP Server API (`POST /api/mcp`)**: JSON-RPC 2.0 Streamable HTTP gồm 6 tools (`reporadar_search_news`, `reporadar_get_news`, `reporadar_list_repos`, `reporadar_get_repo`, `reporadar_weekly_digest`, `reporadar_build_video_brief`) xác thực Bearer token.
- [x] **Obsidian Local REST API** (`worker/obsidian/export.ts`, nút gửi 1-click trên NAS, lệnh Telegram `/obsidian`).
- [ ] **Chặng 7.1 — Tab `Clips sáng`** *(chờ chủ sở hữu bổ sung thêm thông tin trước khi triển khai)*:
  - Quyết định đã chốt: Hosting **YouTube Channel + Cloudflare R2** (Vercel Blob chỉ lưu metadata JSON); **chuẩn nén H.264 (`libx264`, `yuv420p`, `-movflags +faststart`)** thay vì H.265 để tương thích 100% trình duyệt/Telegram; bổ sung **Audio Podcast Sáng** (MP3 gửi Telegram); hỗ trợ **ghép Short các tin tức liên quan cùng chủ đề**.
- [ ] Chèn tối đa 1 đến 2 tin nổi bật vào "Sáng nay 5 phút", giữ nguyên điểm kết thúc "đủ rồi".

### Chặng 8 (Đã hoàn thành): Kho Tri thức Tầng 1, Weekly Infographic, MSN UX, Widgets, SEO/AI Search, Rebrand `T-Radar` & Audit Đợt 1
- [x] **Kho Tri thức Tầng 1 (Archive + SQLite FTS5):** Lưu trữ dài hạn nhiều tháng/năm, tìm kiếm tức thì toàn văn không dấu tiếng Việt (`Ctrl+K`). *(Xem kế hoạch Tầng 2 Vector RAG tại `docs/PLAN-TIER2-VECTOR-RAG.md`.)*
- [x] **Weekly Editorial Infographic (4 mục + AI Cron):** Infographic scrollytelling tương tác cho `Repo / Quốc tế / Việt Nam / Quan tâm`, fallback minh họa SVG theo theme, lịch tự biên tập AI (`WEEKLY_AI_*`) và vuốt Back trên mobile (NAS + Vercel).
- [x] **Giao diện MSN News & Tiện ích Thị trường/Thời tiết:**
  - Layout Bento Hero + lưới đa cột + chuyển đổi `MSN | Danh sách`, Top `HotNewsTicker`, `SiteFooter` (bản quyền, VietQR, Shoutout 200 chữ).
  - Thị trường: **SJC** (`SJC XML → SJC JSON → vang.today → BTMC`), **Vàng/Bạc TG** (`goldprice.org → gold-api.com`), **Bạc Phú Quý VN** (`giabac.phuquygroup.vn → giabac.vn`, hỗ trợ decode HTML hex entities), **VCB USD/EUR/JPY**, **Bitcoin (BTC/USD)** (`Binance → CoinGecko`), **VN-Index** (`SSI iBoard → Yahoo ^VNINDEX.VN → CafeF → VNDirect`), **Xăng dầu Petrolimex** (`Petrolimex → api.nhipso.vn → webgia.com`).
  - Thời tiết (`GPS → Vercel Geo → IP → Hà Nội` + `Open-Meteo` với cache stale-while-revalidate 6h, không bắn `502` ra client).
- [x] **Đồng bộ chính sách UI & chống flood Shoutout (NAS → Vercel):** 6 công tắc giao diện & Telegram anti-flood tự đồng bộ qua `config/ui-policy.json` trên Vercel Blob ngay khi bấm Lưu trên NAS; 4 lớp bảo vệ DM admin Telegram (`3/15 phút/IP` kèm `Retry-After`, dedupe 30 phút, chặn >1 URL, cooldown 20s & trần/giờ).
- [x] **Image Proxy chống SSRF & `SafeMediaImage`:** Proxy ảnh `GET /api/media/proxy` (NAS) & `GET /api/img` (Vercel) giải quyết chặn hotlink (CDN Dân trí), chặn IP nội bộ/DNS private/`image/svg+xml`, fallback Editorial SVG gọn khung.
- [x] **SEO, Web Search & AI Search:** RSS 2.0 (`xmlns:media`), JSON Feed 1.1 (`/feed.json`, `/news-feed.json`), `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/llms-full.txt`, Open Graph, Twitter Card & JSON-LD (`WebSite`/`Organization`, `SoftwareSourceCode`, `NewsArticle`).
- [x] **Rebrand `Radar Công Nghệ` (`T-Radar`) & Logo SVG mới:** Gỡ toàn bộ text hiển thị `GoodAI*` trên UI, logo vector `T` + radar sweep mới (tông slate-obsidian / hổ phách / ngọc lục bảo).
- [x] **Kiểm toán Production Đợt 1 (`P0`/`P1`/`P2`):** Sửa Race Condition đổi số báo (`AbortController` + `seqRef` + `resolvedDate`), Search hợp nhất 5 bài Hero + bỏ dấu tiếng Việt, `pageSize` mặc định `20`, ẩn nút `↑` khi nút `Gửi` vào viewport trên mobile `390×844`, `CSP-Report-Only` + `HSTS` + `Cache-Control: immutable` cho `/assets/*`, trang `404` (`noindex`), `Escape` cho modal VietQR, đồng bộ bộ lọc lên URL, script kiểm định `scripts/verify-prod.mjs` (đã xác nhận **7/7 PASS** trên production).

### Chặng 9 (Đợt 2 — Production Scale, Retention & Trải nghiệm Chuyên sâu)
- [ ] **9.1 Tên miền & Bảo mật Production:**
  - Mua custom domain ngắn (vd `tradar.vn` / `tradar.dev`), cấu hình **HTTP `301 Permanent Redirect`** từ `rradarr.vercel.app`, bổ sung `<link rel="canonical">` theo domain chính, tạo `BRAND.md`.
  - Theo dõi báo cáo vi phạm `Content-Security-Policy-Report-Only` sau 48h rồi chuyển sang enforce `Content-Security-Policy`.
- [ ] **9.2 Hiệu năng Edge (giữ chặt ≤ 12 Serverless Functions trên Vercel Hobby):**
  - Gộp endpoint bootstrap vào handler sẵn có (`Promise.allSettled` + Edge SWR + `degraded[]`), thay chữ loading bằng **Layout Skeleton** giữ khung giảm `CLS < 0.05`.
  - Tùy chọn Dynamic OG `1200×630` tiếng Việt (nhúng font `Be Vietnam Pro` / `Inter`).
- [ ] **9.3 Power-Reader & Retention:**
  - Phím tắt bàn phím trên bản công khai (`j`/`k` chọn bài, `Enter` mở, `/` focus search, `b` lưu Quan tâm, `Esc` đóng, `?` trợ giúp).
  - Export/Import danh sách `Quan tâm` (`JSON`/`OPML`) không cần tài khoản.
  - Nâng cấp popover giải thích **Phương pháp chấm điểm & lưu ý** kèm timestamp từng nguồn dữ liệu.
  - Tìm kiếm xuyên số báo (Cross-Edition Archive Search 30–90 ngày) trên Vercel.
- [ ] **9.4 Observability & SLO:**
  - Gắn Sentry (Frontend + Serverless) + uptime synthetic check mỗi 5 phút (`scripts/verify-prod.mjs`).
  - Mục tiêu SLO: Availability `≥ 99.9%`, `LCP < 2.0s`, `CLS < 0.05`, `0` lỗi `5xx` rò rỉ ra widget.

### Chặng 10 (Chặng 3 cũ): Xem YouTube Dịch & Lồng tiếng Tiếng Việt phía Client trên Vercel
- [ ] **10.1 Trình phát YouTube Song ngữ & Lồng tiếng Client-side (Option A):**
  - Lưu kèm timestamped transcript (`segments`: `startSec`, `endSec`, `textEn`, `textVi`) khi quét video YouTube.
  - Tích hợp `YouTube IFrame Player API` + phụ đề song ngữ thời gian thực (bấm từng câu để tua đúng giây).
  - Lồng tiếng tiếng Việt chạy trực tiếp trên trình duyệt bằng **Web Speech API** kèm tự hạ âm lượng video gốc (*audio ducking*) & chỉnh tốc độ đọc.
- [ ] **10.2 Tùy chọn Giọng Neural Local WebGPU/WASM:**
  - Nghiên cứu tích hợp model TTS nhẹ chạy cục bộ trên máy người xem (ONNX/WebGPU `Piper-TTS` hoặc `Kokoro`, cache IndexedDB/OPFS) để không phụ thuộc giọng mặc định của hệ điều hành.
- [ ] **10.3 Gợi ý Extension Mã nguồn mở (Option B):**
  - Gắn mục hướng dẫn gọn ngay cạnh trình phát giới thiệu các extension chất lượng (`philong-dev/live-translate-for-youtube`, `dangdtr/translator-oss`, `xignoe/videoTranslatorExtenstion`, `egnake/LocalDub`) cho người thích xem trực tiếp trên YouTube.

### Chặng 11: Kho Tri thức Tầng 2 — Semantic Vector RAG & Đồ thị Tri thức
- [ ] Triển khai theo đặc tả tại `docs/PLAN-TIER2-VECTOR-RAG.md` (embedding + hybrid search vector/BM25) khi kho lưu trữ vượt `3.000–5.000` bài.

### Chặng 12 (Chặng B): Bộ đếm, Bình luận tự chủ, Chia sẻ MXH & Thống kê Tháng/Quý/Năm
- [x] Giữ nguyên giới hạn `12/12` serverless API trên Vercel Hobby bằng cách gộp endpoint (`shoutout.ts` theo `?kind=engage|comment|admin-sync|moderate`, logic ở `api/_lib/engagement.ts`, lưu theo tháng `stats/engagement-YYYY-MM.json` và `comments/latest.json` trên Vercel Blob + bảng `engagement_monthly` & `reader_comments` trên NAS SQLite v17).
- [x] Menu chia sẻ mạng xã hội (`SocialShareBar`: Copy link, Facebook, X, LinkedIn, Telegram, Native Share) kèm đếm lượt xem/thích/chia sẻ/lưu (`EngagementCommentsPanel`) trong cả `ArticleDrawer` & `NewsDetailDrawer`.
- [x] Bình luận tự chủ không cần đăng nhập (chống spam 4 lớp: `3/15m` + `Retry-After: 900`, honeypot, tối đa 1 URL, dedupe 30 phút; duyệt/ẩn/xóa trên NAS đồng bộ ngược Vercel, thông báo Telegram admin).
- [x] Dashboard thống kê theo **Tháng / Quý / Năm** (`AnalyticsDashboardPanel` trong `Hệ thống & Logs`): top bài & repo thu hút, biểu đồ tiến độ xuất bản, tỷ trọng chủ đề, hiệu quả nguồn tin, nút **Đồng bộ Vercel**.

### Chặng 13 (Chặng C): Kịch bản Truyện / Podcast 7 ngày (Sci-Fi · Xã hội học · Chính trị công nghệ)
- [ ] *(Bàn sâu & gửi dữ liệu mẫu ở conversation riêng)*: dựa vào tin tức 7 ngày gần nhất, gom 5–10 bài liên quan làm hồ sơ tư liệu thật, chọn hướng kể (giả tưởng, xã hội học, sci-fi, tương lai nhân loại xoay quanh tác động chính trị của công nghệ) để sinh dàn ý & kịch bản podcast nhiều chương.

### Checklist sẵn sàng chạy thực tế (Linux server / Synology NAS)
- [x] Đã deploy Stack `reporadar` trên Portainer Synology NAS (`http://<NAS_IP>:8095`, `Dockerfile.lite`, `Running / healthy`, `TZ=Asia/Ho_Chi_Minh`, `cron=30 5 * * *; 1 12 * * *; 1 15 * * *`).
- [ ] Nhập `GITHUB_TOKEN` (Fine-grained PAT public read-only) & `VERCEL_PUBLISH_TOKEN` trong `Cài đặt` trên NAS, bật `VERCEL_AUTO_PUBLISH=true`.
- [ ] *(Tùy chọn)* Khi dựng Host Agent Bridge trên Ubuntu server: chạy `./scripts/probe-agents.sh` → chỉnh `agent-bridge/engines.json` → `sudo ./scripts/install-linux.sh`.

---

## 10. Quyết định đã chốt
1. **`WEB_BIND_IP` trên Linux server:** Bind `0.0.0.0:8088` (riêng môi trường NAS có thể map cổng khác như **`8095`** nếu cổng `8088` đã được dịch vụ khác dùng).
2. **Xác thực Web UI nội bộ:** Basic Auth / Passcode qua `.env` (`AUTH_MODE=basic|passcode`, hỗ trợ `none` khi dev nội bộ).
3. **Phạm vi quét:** `GOODAILIST_MAX_PAGES=2` (Top Trending) + `GOODAILIST_INCLUDE_NEW_ONLY=true` (`is_new=1` merge bổ sung).
4. **Lịch phân tích tự động:** `30 5 * * *; 1 12 * * *; 1 15 * * *` (`Asia/Ho_Chi_Minh`), tối đa `MAX_ANALYSES_PER_RUN=10` repo/lượt qua **1 hàng đợi FIFO bền SQLite (`concurrency = 1`)** có `priority` `P1/P2/P3` ở Chặng 5.
5. **Thứ tự `Báo sáng` & Điều hướng:** Mặc định mở `Báo sáng` (`Watchlist` → `Top 10 GoodAIList` → `Fit > 80`) → `Kho GoodAIList` → `Split-Pane` → `Hệ thống & Logs` → `Cài đặt`.
6. **Dự phòng `GoodAIList`:** Chỉ kích hoạt GitHub Trending + Search API fallback khi nguồn GoodAIList lỗi.
7. **Phiên bản Public Vercel:** Công khai (Public read-only, PWA installable), đồng bộ an toàn qua **Phương án B (Vercel Blob + `POST /api/publish` ký Bearer `PUBLISH_TOKEN`)**.
8. **Chặng 4.6 → 5 → 6 → 7 (thứ tự đã chốt):** làm **4.6 (đo lường + Telegram broadcast)** trước, sau đó **5A-lite** (tab Tin tức dạng văn bản, video gộp vào đây), **5B** (nạp link tay qua web + Telegram — link web/YouTube/Reddit tự lưu vào **Quan tâm**, chỉ ẩn link Facebook/X rỗng), **Chặng 6** (Auto-render Video Tiếng Việt bằng `Leonxlnx/cinetic` + Obsidian Local REST API trên `AISSUbuntu`), **Chặng 6.5** (Review 1 tuần & Top 10 kiểu MTV/Billboard), và chỉ làm **Chặng 7** (trước đây là Pha 5C: tab Hình ảnh & Video riêng, transcript) khi số liệu cho thấy có người đọc. Mỗi lượt tối đa **8 cụm tin + 4 video** (VN có hạn mức video riêng), tin tức chạy **2 trong 3 lượt/ngày**; không đưa trình duyệt ẩn vào container chính.
