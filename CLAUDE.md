# CLAUDE.md — vin-dms (kho GitHub: vinfast-dms)

Phần mềm quản lý đại lý xe máy điện VinFast (**PM**), đồng bộ với DMS VinFast, thay KiotViet.
Trả lời anh (chủ đại lý) bằng **tiếng Việt, ngắn, ít thuật ngữ**.

## 1. Đọc trước (theo `05-quy-uoc-lam-viec.md` mục 1)

Bộ kế hoạch nằm ở thư mục dự án `/mnt/project-files/vin-dms/ke-hoach/` (không chép vào repo):
`00-doc-truoc.md` → `06-quy-trinh-chuan.md` (phần QT của việc) → `Txx-...md` → `01`…`05`.
Khi mâu thuẫn: lời anh mới nhất > 06 > 00 + thẻ Quy chuẩn > tài liệu khung cũ.
**Việc vượt ngưỡng** (W9, W10): dùng `requireApproval` (modules/approvals), không tự viết `canApprove` mới; nút duyệt mới gọi `assertApproveLevel` (vượt `APPROVAL_LEVELS` thì chủ đại lý); chuyển khoản luôn có `bankRef`; thu tiền nhận cả `deposit` (trừ tiền cọc) qua `depositLines` / `tillRows`.
**Xong mỗi phần**: chạy `scripts/doc-cho-ai.sh /mnt/project-files/vin-dms/doc-cho-ai /mnt/project-files/vin-dms/KIEM-TRA.md` và gửi anh `tat-ca.txt` + các `phan-NN.txt` (≤120KB mỗi phần, gửi AI lần lượt) + `muc-luc.txt` (anh dặn).
Trong repo: `docs/adr/`, `docs/viec/Txx.md` (bàn giao các việc trước), `docs/khac-file-06.md` (DMS thật khác 06).

## 2. Luật cứng (00 mục 5, tóm tắt)

- DMS **chỉ đọc**: không gọi `dealer-portal-api`, không bấm Lưu/Gửi/Xác nhận thay người, không nhập mật khẩu.
- Không dữ liệu khách thật trong repo, test, log, tài liệu. Fixture là dữ liệu giả. File xuất thật để ngoài repo (`dms-that/` bị .gitignore).
- Tên trường DMS: chỉ lấy từ **Từ điển trường** `packages/shared/src/dms/fields.ts` (bản tạm, sẽ sinh từ `02-tu-dien-truong-dms.csv`).
- Bảng, cột `snake_case` tiếng Anh; cột mã DMS có tiền tố `dms_` (riêng số khung là `vin`). `dms_status` là text nguyên chữ DMS.
- Tiền: `numeric(18,0)`; trong code **decimal.js** (`@vin/shared` money), không bao giờ `number`.
- Ngày giờ `timestamptz`, hiển thị giờ Việt Nam dd/mm/yyyy (`vnDay`, `formatDate`).
- Không xóa chứng từ, hủy = đảo; lệnh tạo chứng từ có `Idempotency-Key`. Chỉ bộ ghi sổ (`modules/ledger`, inject `POSTING_ENGINE`) ghi `documents`, `stock_ledger`, `money_ledger`.
- Không gõ mã DMS vào PM: bộ ghép ở thư mục `dms/` của module nghe sự kiện `dms.<màn hình>.upserted`.
- Cảnh báo dùng mã trong `04-danh-muc-canh-bao.md`, đăng ký qua `syncAlerts` (module `alerts`): không mở trùng, tự đóng khi hết lệch.
- File Excel tải lên: `assertXlsxSafe` trước khi đọc.
- Migration chỉ thêm, tương thích ngược; không sửa migration đã gộp.
- Module A chỉ import module B qua `modules/B/index.ts`.
- Lỗi người dùng gây ra: `throw new DomainError(code, 'câu tiếng Việt')`. Quyền mới: thêm vào `PERMISSIONS` (`@vin/shared`).
- Không lưu, không nhập mật khẩu của anh hay nhân viên: người dùng tạo bằng `pnpm --filter @vin/api nguoi-dung`, người chạy tự gõ mật khẩu tạm.

## 3. Cấu trúc

```
apps/api           NestJS, tiền tố /api/v1. modules/<m>/{controllers,services,posting,alerts,dms,dto,__tests__}
                   đang có: platform (đăng nhập, quyền @Can + header X-Branch-Id, lỗi {code,message}, nhật ký), ledger (bộ ghi sổ),
                   alerts (trung tâm cảnh báo; Bảng lệch GET /alerts, việc của tôi GET /my-work, hộp duyệt GET /approvals; danh mục mã @vin/shared alerts.ts), dms-gateway (POST /api/v1/dms-imports),
                   workshop (xưởng W1: lệnh, xuất/trả phụ tùng theo lệnh, đóng lệnh thu tiền, bảng chép DMS, bộ ghép LSC; chứng từ XL, TL, DV),
                   claims (GET /api/v1/vf-receivables: bảng tiền VinFast còn nợ; chính sách, đợt claim DC tuần, bộ hồ sơ PDF, GSM; chứng từ CL, GS),
                   catalog (danh mục hàng, bảng giá; tự lấy mã từ file DMS; pricesAt cho bán hàng, xưởng),
                   inventory (thẻ xe/pin, chuyển kho, kiểm kê, so tồn với DMS; header Idempotency-Key),
                   receiving (nhận xe quét số khung, nhận DO phụ tùng một chạm, hàng ngoài; chứng từ GRN, GRV),
                   purchasing (gợi ý đặt, file đặt phụ tùng cho DMS, tự ghép PO, theo dõi PO → POSO → DO),
                   cash (khách hàng, ca thu ngân, phiếu thu/chi, sổ quỹ; chứng từ PT, PC, KC),
                   pos (bán quầy phụ tùng, phụ kiện, hàng ngoài; chứng từ BL),
                   vehicle-sales (bán xe: quét CCCD, cọc, bảng chép DMS, ghép số khung, giao xe; chứng từ TX, HX, BX),
                   opening (dữ liệu đầu kỳ từ KiotViet + file DMS: xem trước rồi ghi chứng từ OB, hủy để làm lại; ngày bắt đầu dùng),
                   vf-ledger (sổ công nợ VinFast: khoản còn mở, ghi nhận bảo hành duyệt, tiền VinFast trả/bù trừ, đối soát dán bảng; chứng từ BV, TV),
                   agent (trợ lý: sổ lệnh nội bộ, lệnh ghi chờ người khác duyệt; POST /agent/ask hỏi Claude, dữ liệu khách che bằng pii-mask.ts, bật bằng ANTHROPIC_API_KEY),
                   shop (web bán hàng bản đầu: /shop/* công khai — xe đăng web, khách để lại thông tin; nội bộ /online-leads),
                   photos (ảnh chụp tại cửa hàng: POST /photos → photo:<id>, lưu bytea),
                   reports (báo cuối ngày để chạy song song với KiotViet; báo sáng GET /reports/morning); GET /api/v1/health
apps/web           React + Vite + PWA (W1); trang khách shop.html (W6, /shop); kịch bản trình duyệt e2e/*.cjs, chạy hết: e2e/chay-het.cjs (W7). Định tuyến #/..., ROUTES trong App.tsx, menu theo quyền ở menu.ts; gọi API qua lib/api.ts
                   (tự gắn token, X-Branch-Id, Idempotency-Key), useApi / useCommand; thành phần dùng chung ở src/components
                   (ScanInput, CopySheet, PasteTable, DmsStatusBadge, AlertList, DataTable, CustomerPicker, Payments, Photos). Chữ giao diện ở @vin/shared i18n/vi.ts.
deploy/            Dockerfile, Dockerfile.web + Caddyfile (web + /api, HTTPS), docker-compose.prod.yml, scripts/sao-luu.sh, kiem-tra-sao-luu.sh (xem docs/huong-dan/trien-khai.md)
packages/shared    tiền (decimal.js), ngày giờ, Từ điển trường DMS, chữ tiếng Việt, zod dto
packages/dms       hồ sơ nhận diện file DMS, bộ đọc Excel, chuẩn hóa số liệu, bộ ghép thuần; fixtures/ file DMS giả
packages/db        Drizzle schema + migrations + seed giả
docs/              adr/, viec/ (bàn giao), huong-dan/ (hướng dẫn 1 trang cho nhân viên + ảnh, triển khai)
```

## 4. Lệnh

| Lệnh | Việc |
| --- | --- |
| `pnpm install` | cài |
| `pnpm db:up` | bật PostgreSQL + Redis (Docker) |
| `pnpm db:migrate` · `pnpm --filter @vin/db seed` | migration · dữ liệu mẫu giả |
| `pnpm test` | test đơn vị; test tích hợp chạy khi có `TEST_DATABASE_URL` |
| `pnpm --filter @vin/dms fixtures` | sinh lại file DMS giả |
| `pnpm typecheck` | kiểm kiểu |
| `pnpm dev:api` | chạy API (cổng 3100) |
| `pnpm dev:web` | chạy web (cổng 5173, /api chuyển sang 3100) |
| `pnpm db:migrate:prod` | migration trên máy chủ (bộ migrator drizzle-orm) |
| `pnpm --filter @vin/api cua-hang ...` · `nguoi-dung ...` | tạo công ty / chi nhánh / kho thật · tạo tài khoản (máy chủ thật) |
| `E2E_USER=.. E2E_PASS=.. node apps/web/e2e/chay-het.cjs` | chạy hết kịch bản trình duyệt trên dữ liệu giả (cần API + web chạy) |

## 5. Git

Nhánh `txx-ten-ngan`, PR nhỏ, tiêu đề tiếng Việt có mã việc (`T02: ...`). CI xanh mới gộp.
