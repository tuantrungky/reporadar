# Design Direction — GoodAIList Daily Radar

> Stage 1 (`ui-design-pipeline`) + Direction (`hallmark` / `unslop`)

## 1. Core Stance
- **Product:** Trình đọc và đánh giá repository AI hằng ngày (GoodAIList Daily Radar) dành cho kỹ sư tự host, giúp quét thay đổi mới mỗi sáng và đọc trọn bài phân tích kỹ thuật tiếng Việt mà không phải mở nhiều tab GitHub.
- **Audience:** Kỹ sư AI, hệ thống và developer tooling dùng cả Windows (Antigravity) lẫn Linux (Hermes, `agy`, `opencode`, `strata`).
- **Purpose:** Đọc nhanh danh sách repo có tín hiệu mới (`Mới`, `Release mới`), đánh giá mức độ phù hợp với stack nội bộ và rủi ro bảo mật trong 30 giây, rồi ra quyết định: lưu Watchlist, copy lệnh cài, giao phân tích sâu, hoặc bỏ qua.
- **Character:** `calm, exact, technical`

## 2. Rejected Alternatives (and why they lost)
1. **Playful AI Catalog ("SaaS cards + neon badges"):** Quá ồn thị giác, thẻ to chiếm chỗ, nhiều màu gradient và pill gây mệt mắt khi đọc mỗi ngày.
2. **Editorial Magazine ("Serif hero + long-form cards"):** Thiếu mật độ thông tin kỹ thuật, khó quét nhanh hàng chục repo với số rank/stars/fit score và khó thao tác bằng bàn phím.

## 3. World & Visual Metaphor
- **World:** Phòng trực kỹ thuật và sổ ghi chép mực — nền than chì (graphite neutral ramp) tĩnh lặng, đường kẻ tóc mảnh 8% opacity phân tách vùng đọc, nội dung kỹ thuật và dữ liệu mang màu sắc tiết chế.
- **Moments:**
  1. Điểm Fit Score (0–100) và banner Delta Release ("Có gì mới ở vX.Y.Z") đặt ở đầu khung đọc chi tiết để kết luận xuất hiện trước khi đọc chi tiết.
  2. Biểu đồ SVG trend Stars đơn sắc rõ nét dựa trên các snapshot hằng ngày, không lưới rườm rà.
- **Signature:** Phím tắt dạng keycap nhỏ (`j`, `k`, `m`, `w`, `i`, `o`) hiển thị nhất quán trên thanh hành động và gợi ý điều hướng danh sách.

## 4. Four Structural Decisions
- **Typeface pairing:** `Inter` (hoặc system sans hỗ trợ tiếng Việt đầy đủ) cho giao diện & văn bản đọc + `JetBrains Mono` cho rank, số stars, deltas, fit score, tag phiên bản, keycap phím tắt và khối lệnh CLI. Trọng số chỉ dùng `400`, `500` (tối đa `600`). Sentence case mọi nơi — không eyebrow, không uppercase tracked labels.
- **Color strategy:** Graphite neutral ramp (Dark Mode mặc định `#0f0f10` -> `#141415` -> `#19191b` -> `#232325`; Light Mode override `#fafafa` -> `#ffffff` -> `#f4f4f5`) + **1 accent duy nhất** (`#3b82f6` / `#60a5fa` trên dark, `#2563eb` trên light cho trạng thái chọn và hành động chính) + màu semantic tiết chế (xanh lá cho hợp stack/an toàn, hổ phách cho release/cảnh báo nhẹ, đỏ dịu cho rủi ro cao/lỗi).
- **Density:** Split-Pane mật độ cao nhưng thoáng (~40% danh sách repo bên trái / ~60% khung đọc 7 mục bên phải trên desktop; tự xếp dọc trên mobile/Digest Feed). Lưới spacing 4px.
- **Shape language:** Bo góc lồng nhau (`outer - padding`): khung panel `12px`, control/button/hộp lệnh `8px`, tag/keycap `4px`–`6px`. Tránh biến mọi nhãn thành pill tròn.
