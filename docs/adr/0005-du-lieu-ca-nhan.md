# ADR 0005 — Dữ liệu cá nhân khách

Ngày 15/12/2026 (W51). Trạng thái: chấp nhận. Chi tiết: `docs/bao-mat/du-lieu-ca-nhan.md`.

## Bối cảnh
Nghị định 13/2023: CCCD, địa chỉ, SĐT là dữ liệu cá nhân; khách có quyền yêu cầu xóa.

## Quyết định
- CCCD mã hóa AES-256-GCM khi lưu (`packages/db/src/pii.ts`, khóa `DATA_KEY` ngoài repo); tìm theo dấu HMAC.
- SĐT che theo quyền `customer.phone` ở máy chủ (`maskPhones`), không chỉ ở giao diện.
- Xóa thông tin cá nhân khi khách yêu cầu (`POST /customers/:id/anonymize`): xóa tên, SĐT, CCCD, địa chỉ;
  giữ chứng từ (sổ chỉ ghi thêm, ADR 0003) với khách đã ẩn danh.
- Không dữ liệu khách thật trong repo, test, log; log không ghi thân yêu cầu.

## Hệ quả
- Mất `DATA_KEY` là mất CCCD đã lưu: khóa phải sao lưu riêng (hướng dẫn vận hành).
