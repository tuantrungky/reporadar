# Kế hoạch Nấc 2: Semantic Vector Search & Hybrid RAG (`sqlite-vec` + Strata)

> **Trạng thái:** Bản thiết kế dự phòng — CHỈ triển khai khi kho tri thức vượt mốc kích hoạt.
> **Nền tảng hiện có (Nấc 1):** Migration `015_archive_and_fts5` (`archived_at`, `news_clusters_fts`, `repos_fts`, `GET /api/knowledge/search`, `POST /api/knowledge/reindex`, tab `Kho lưu trữ` & phím tắt `Ctrl+K`).

---

## 1. Khi nào nên kích hoạt Nấc 2?
Bật Nấc 2 khi có **một trong các tín hiệu sau**:
- Kho lưu trữ vượt **1.500–2.000 bài tin** (hoặc > 6 tháng vận hành liên tục).
- Tìm kiếm FTS5 theo từ khóa bỏ sót nhiều bài tiếng Anh khi truy vấn bằng tiếng Việt (ví dụ: tìm *"giảm VRAM chạy local"* nhưng bài gốc chỉ ghi *"GGUF 4-bit KV cache quantization"*).
- Cần ghép cụm tin Anh–Việt chính xác hơn trong `worker/news/clustering.ts` (hiện đang dùng độ trùng token).
- Cần tính năng **"Hỏi toàn kho RepoRadar"** tổng hợp diễn biến theo dòng thời gian nhiều tháng.

---

## 2. Lựa chọn kiến trúc (giữ gọn NAS, tránh gánh nặng Python)

| Phương án | Vai trò | Ưu điểm | Chi phí |
|---|---|---|---|
| **Khuyến nghị: `sqlite-vec` + Strata `/v1/embeddings`** | Extension vector chạy ngay trong `radar.db` | Vẫn 1 file backup duy nhất (`radar.db`), 0 RAM Python trên NAS | ~50–120 MB ổ cứng cho 10.000 bài × 1024 dim float32 (hoặc ~15–30 MB nếu quantize int8) |
| **Tùy chọn nâng cao: `txtai` GPU sidecar** | Service Python REST chạy trên máy có GPU (cạnh Strata) | Có sẵn GraphRAG / Entity extraction | Thêm container Python, 1.5–3 GB RAM, phải đồng bộ 2 chiều |

**Đề xuất model embedding đa ngôn ngữ:** `bge-m3` (1024 chiều, hỗ trợ Việt–Anh cực tốt) hoặc `multilingual-e5-small` (384 chiều, siêu nhẹ) chạy qua OpenAI-compatible endpoint `/v1/embeddings` trên máy Strata.

---

## 3. Thiết kế Schema SQLite (Migration `016_vector_embeddings`)

```sql
CREATE TABLE IF NOT EXISTS knowledge_embeddings (
  entity_kind TEXT NOT NULL,      -- 'news' | 'repo'
  entity_id   TEXT NOT NULL,
  model_name  TEXT NOT NULL,
  dim         INTEGER NOT NULL,
  text_hash   TEXT NOT NULL,      -- SHA-256 của nội dung đã embed để bỏ qua khi không đổi
  vector_blob BLOB NOT NULL,      -- Float32Array (little-endian) hoặc Int8 quantized
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (entity_kind, entity_id)
);
```
- Khi nạp `sqlite-vec`, tạo bảng ảo `vec_knowledge` (`USING vec0(embedding float[1024])`) ánh xạ `rowid` ↔ `(entity_kind, entity_id)`.
- Fallback an toàn: nếu NAS không load được native binary `sqlite-vec` (kiến trúc ARM/x86 khác), có thể duyệt `vector_blob` bằng cosine similarity thuần Node.js — vẫn chạy dưới ~20–40 ms với 10.000 vector float32 trong bộ nhớ đệm.
- **Vòng đời re-index:** lưu `model_name` và `text_hash`. Đổi model → job nền tự tính lại theo lô nhỏ (batch 16–32 bài, chỉ chạy khi hàng đợi AI chính rảnh).

---

## 4. Tìm kiếm lai (Hybrid Retrieval + Recency Decay)

Kết hợp **BM25 (`FTS5`)** và **Cosine Similarity (`sqlite-vec`)** bằng công thức **Reciprocal Rank Fusion (RRF)** có giảm trọng số theo thời gian:

$$
\text{score}(d) = \left( \frac{w_{\text{fts}}}{60 + r_{\text{fts}}(d)} + \frac{w_{\text{vec}}}{60 + r_{\text{vec}}(d)} \right) \times \text{decay}(d)
$$

- Mặc định: $w_{\text{fts}} = 0.45$, $w_{\text{vec}} = 0.55$.
- Hàm giảm trọng số theo tuổi bài: $\text{decay}(d) = \frac{1}{1 + \text{age\_days}(d) / 120}$ (bài 1 ngày ≈ `0.99`, bài 4 tháng ≈ `0.50` — vẫn tìm thấy nếu khớp mạnh).
- Cho phép người dùng tắt `decay` khi tra cứu lịch sử (`mode=archive`).

---

## 5. Nâng cấp ghép cụm tin xuyên ngôn ngữ (`worker/news/clustering.ts`)
- Bước 1: Tính embedding cho `(title + summary_raw.slice(0, 400))` của tin mới.
- Bước 2: Dùng `cosineSimilarity >= 0.78` để ghép tin tiếng Việt (`vn_rss`) với cụm tin tiếng Anh (`intl`) cùng sự kiện (ước lượng `vn_gap_estimate` chuẩn hơn hẳn token overlap).

---

## 6. Tính năng "Hỏi toàn kho RepoRadar" (RAG có trích dẫn)
- Endpoint: `POST /api/knowledge/ask` với `{ question, days?, region?, scope? }`.
- Pipeline:
  1. Lấy top 8–12 đoạn bằng **Hybrid RRF**.
  2. Bọc mỗi đoạn trong `<untrusted_content id="..." date="..." source="...">` (chống prompt injection).
  3. Gọi Strata với ràng buộc nghiêm ngặt: **chỉ trả lời dựa trên đoạn trích**, bắt buộc gắn citation `[1]`, `[2]`, nêu rõ mốc thời gian nếu có thông tin cũ/mới mâu thuẫn.
  4. Trả về `{ answer_vi, citations[], mode: 'hybrid' | 'fts_only' }`.

---

## 7. Cấu hình đề xuất trong Cài đặt (`app_settings`)
- `EMBEDDINGS_ENABLED` (mặc định `false`)
- `EMBEDDINGS_BASE_URL` (mặc định dùng chung `STRATA_BASE_URL`)
- `EMBEDDINGS_MODEL` (mặc định `bge-m3`)
- `EMBEDDINGS_BACKFILL_BATCH` (mặc định `16`)

---

## 8. Ước lượng công việc & phương án quay lui (Rollback)
- **Thời gian triển khai dự kiến:** 1–2 buổi (khoảng 350–500 dòng code mới).
- **Quay lui:** toàn bộ bảng Nấc 2 tách rời khỏi `news_clusters`/`repos`/`news_clusters_fts`. Tắt `EMBEDDINGS_ENABLED=false` là hệ thống quay về Nấc 1 (FTS5) ngay lập tức, không mất dữ liệu gốc.
