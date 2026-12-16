# CLAUDE.md — vin-dms (kho GitHub: vinfast-dms)

Phần mềm quản lý đại lý xe máy điện VinFast (**PM**), đồng bộ với DMS VinFast, thay KiotViet.
Trả lời anh (chủ đại lý) bằng **tiếng Việt, ngắn, ít thuật ngữ**.

## 1. Đọc trước (theo `05-quy-uoc-lam-viec.md` mục 1)

Bộ kế hoạch nằm ở thư mục dự án `/mnt/project-files/vin-dms/ke-hoach/` (không chép vào repo):
`00-doc-truoc.md` → `06-quy-trinh-chuan.md` (phần QT của việc) → `Txx-...md` → `01`…`05`.
Khi mâu thuẫn: lời anh mới nhất > 06 > 00 + thẻ Quy chuẩn > tài liệu khung cũ.
**Việc vượt ngưỡng** (W9, W10): dùng `requireApproval` (modules/approvals), không tự viết `canApprove` mới; nút duyệt mới gọi `assertApproveLevel` (vượt `APPROVAL_LEVELS` thì chủ đại lý); chuyển khoản luôn có `bankRef`; thu tiền nhận cả `deposit` (trừ tiền cọc) qua `depositLines` / `tillRows`.
**Xong mỗi phần**: chạy `scripts/doc-cho-ai.sh /mnt/project-files/vin-dms/doc-cho-ai /mnt/project-files/vin-dms/KIEM-TRA.md` và gửi anh `tat-ca.txt` + các `phan-NN.txt` (≤120KB mỗi phần, gửi AI lần lượt) + `muc-luc.txt` (anh dặn).
**Giao diện (W48, anh dặn)**: mọi màn hình làm theo `docs/cam-nang-giao-dien.md` (đọc trước khi viết giao diện) và bảng token `docs/giao-dien/bang-token.md`; màu, cỡ chữ, khoảng cách chỉ dùng biến ở đầu `apps/web/src/styles.css`, icon chỉ dùng `lucide-react`.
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
- Lỗi người dùng gây ra: `throw new DomainError(code, 'câu tiếng Việt')`. Quyền mới: thêm vào `PERMISSIONS` **và** đặt vào thẻ trong `PERMISSION_TREE` (`@vin/shared`, W42).
- Không lưu, không nhập mật khẩu của anh hay nhân viên: người dùng tạo bằng `pnpm --filter @vin/api nguoi-dung`, người chạy tự gõ mật khẩu tạm.

## 3. Bản đồ code (cập nhật 08/12/2026, bản W39)

> W51: code mới nhất trên GitHub là nhánh `main` (đã gộp các đợt tới W50); nhánh `w26-viet-lai` là bản cũ.
> Máy nhà của anh có thể mới hơn GitHub: trước khi sửa, hỏi anh hoặc so `git log -1` với máy anh.

### 3.1 Thư mục

```
apps/api      Máy chủ NestJS, mọi đường dẫn bắt đầu /api/v1, cổng 3100
  src/app.module.ts          đăng ký mọi module (thêm module mới phải thêm vào đây)
  src/common/                @Can (quyền), DomainError, parseBody (zod), Idempotency, bus sự kiện DMS
  src/cli/                   lệnh tạo cửa hàng (cua-hang.ts), tạo người dùng (nguoi-dung.ts)
  src/test-kit/db.ts         CSDL test: chạy hết migration + seed giả
  src/modules/<m>/           mỗi nghiệp vụ một module:
      index.ts               cửa duy nhất cho module khác import
      <m>.module.ts          khai controller, nghe sự kiện DMS
      controllers/           đường dẫn API + quyền (@Can)
      services/              logic + truy vấn DB; *-rules.ts là luật thuần (dễ test)
      dms/                   bộ ghép file DMS (*.matcher.ts)
      __tests__/             *.test.ts (luật), *.e2e.test.ts (cần TEST_DATABASE_URL)
apps/web      Giao diện React + Vite, cổng 5173 (chuyển /api sang 3100)
  src/App.tsx                bảng ROUTES: đường dẫn → màn hình + quyền; khung trang + menu ngang (TopNav)
  src/menu.ts                MENU: các nhóm trên thanh xanh và mục con, mỗi mục một quyền
  src/screens/               mỗi file một hoặc vài màn hình (bảng 3.2)
  src/components/            mảnh dùng chung (bảng 3.4)
  src/lib/                   api.ts (gọi API), use-api.ts (useApi, useCommand), session.tsx (đăng nhập, chi nhánh, can()),
                             router.tsx (định tuyến #/...), format.ts (tiền, ngày), warehouses.ts (danh sách kho), offline-queue.ts
  src/shop/                  trang web bán hàng cho khách (shop.html, /shop)
  src/__tests__/             test giao diện theo đợt (wNN.test.tsx)
  e2e/*.cjs                  kịch bản trình duyệt Playwright, chạy hết: e2e/chay-het.cjs
packages/shared  @vin/shared dùng chung hai bên: dto.ts (zod, kiểm dữ liệu gửi lên), permissions.ts (quyền),
                 ledger.ts (DOC_TYPES mã chứng từ), money.ts (decimal.js), datetime.ts, i18n/vi.ts (chữ giao diện), dms/fields.ts
packages/db      @vin/db: src/schema/*.ts (bảng Drizzle), migrations/NNNN_*.sql, src/seed.ts (dữ liệu giả)
packages/dms     đọc file Excel DMS, chuẩn hóa, ghép thuần; fixtures/ file DMS giả
deploy/          Dockerfile, Caddy, compose chạy thật, sao lưu
docs/            viec/Wxx.md (bàn giao từng đợt, đọc cái mới nhất trước), kiotviet/CAU-TRUC.md (khuôn KiotViet),
                 kiotviet/DOI-CHIEU-W39.md (6 đợt còn lại), adr/, huong-dan/
```

### 3.2 Màn hình → file → API

Menu ngang (thanh xanh) lấy từ `menu.ts`; mỗi đường dẫn khai ở `ROUTES` trong `App.tsx`. Cột "API" là module máy chủ.

| Nhóm menu | Màn hình (đường dẫn) | File web `apps/web/src/screens/` | API (module) |
| --- | --- | --- | --- |
| Tổng quan | Tổng quan bán hàng `/dashboard` | Dashboard.tsx | `/reports/dashboard` (reports) |
| | Việc DMS hôm nay `/dms` | DmsToday.tsx | `/dms-imports` (dms-gateway) |
| | Việc của tôi `/my-work`, Chờ duyệt `/approvals` | Approvals.tsx | `/my-work`, `/approvals` (alerts, approvals) |
| | Cảnh báo lệch `/alerts`, `/alerts/:id` | Alerts.tsx, AlertDetail.tsx | `/alerts` (alerts) |
| Bán xe (W43 đổi tên) | Bán hàng xe + đồ `/sales/vehicles/new` | VehicleSales.tsx (`NewVehicleSale`) | `/vehicle-sales`, `/pos/sales`, `/customers` (vehicle-sales, pos, cash) |
| | Chi tiết đơn xe `/sales/vehicles/:id` | VehicleSales.tsx (`VehicleSaleDetail`) | `/vehicle-sales/:id/...` |
| | Bán quầy cũ `/pos` | Pos.tsx | `/pos/sales` (pos) |
| Tìm xe (W46) | Tìm xe trong kho `/find-car`: chi nhánh / nhóm / loại xe / màu ra số xe, gõ số khung, số máy | FindCar.tsx (+ components/CarColor.tsx) | `/catalog/items`, `/vehicle-sales/stock-branches` |
| | Tìm phụ tùng `/find-part`: chi nhánh / loại / nhóm, tồn từng chi nhánh | FindPart.tsx | `/inventory/parts-stock` |
| | Hóa đơn `/invoices` | Invoices.tsx | `/reports/invoices` (reports) |
| | Xe đăng web `/shop-listings` | ShopListings.tsx | `/shop/listings` (shop) |
| Kho | Hàng hóa `/catalog` | **Products.tsx** (bấm dòng → ItemDetail.tsx: Thông tin, Thẻ kho, Tồn kho chi nhánh) | `/catalog/products`, `/inventory/item-card`, `/inventory/item-stock` |
| | (form Thêm/Sửa hàng, sửa giá hàng loạt) | **Catalog.tsx** (`NewItem`, `EditItem`, `BulkPrices`, `WarehousePick`) | `/catalog/items` (catalog) |
| | Thiết lập giá `/pricing`, Chương trình VinFast `/vf-programs` | Pricing.tsx (`Pricing`, `VfPrograms`) | `/catalog/price-books`, `/claim-policies` |
| | Chuyển chi nhánh `/transfers`, `/transfers/new`, `/transfers/:id` | Transfers.tsx | `/inventory/transfers` (inventory) |
| | Kiểm kho `/counts`, `/counts/:id` | Counts.tsx | `/inventory/counts` |
| | Xuất dùng nội bộ / Xuất hủy `/stock-out/internal`, `/stock-out/scrap` (+ `/new`) | StockIssues.tsx | `/inventory/issues` (chứng từ XN, XH) |
| | Thẻ kho, tìm số khung `/stock` | Stock.tsx (`Stock`) | `/inventory/stock-card`, `/inventory/serials/:vin` |
| Mua hàng | Nhà cung cấp `/suppliers` | Suppliers.tsx | `/suppliers` (purchasing) |
| | Đặt phụ tùng `/purchasing`, `/purchasing/new` | Stock.tsx (`Purchasing`, `PurchasingNew`) | `/purchasing` (purchasing) |
| | Nhập hàng `/receiving`, `/receiving/new` (nhập xe theo số khung, theo DO, hàng ngoài) | Receiving.tsx | `/receiving` (receiving; chứng từ GRN) |
| Khách hàng | Khách hàng `/customers`, `/customers/:id` | Customers.tsx | `/customers` (cash) |
| | Khách để lại thông tin web `/online-leads` | OnlineLeads.tsx | `/online-leads` (shop) |
| Kế toán | Thu ngân, ca `/cash` | Cash.tsx | `/cash/shifts`, `/cash/vouchers`, `/cash/categories` (cash) |
| | Sổ quỹ `/money`, phiếu thu/chi `/money/thu`, `/money/chi`, Báo cáo cuối ngày `/reports/daily` | Money.tsx (`Money`, `MoneyVoucher`, `DailyReport`) | `/cash/book`, `/cash/customer-debts`, `/reports/daily` |
| | Tài khoản ngân hàng `/bank-accounts` | BankAccounts.tsx | `/bank-accounts` (cash) |
| | Công nợ VinFast `/vf-ledger` | VfLedger.tsx | `/vf-ledger`, `/vf-payments`, `/vf-recons` (vf-ledger) |
| | Công nợ trả góp `/installments` (W47: đơn vị trả góp, tiền về chia từng xe) | Installments.tsx | `/finance/*` (finance) |
| | Báo sáng `/morning` | Morning.tsx | `/reports/morning` |
| Sửa chữa, bảo hành (W43: menu thứ 3, bấm là lập phiếu) | Danh sách `/workshop`, lệnh `/workshop/:id`, thợ `/workshop/tech`, xuất PT `/workshop/parts` | Workshop.tsx | `/workshop/repair-orders` (workshop) |
| | Lập lệnh `/workshop/new/sua-chua`, `/workshop/new/bao-hanh` | WorkshopDesk.tsx | `/workshop/reception`, `/workshop/quick` |
| | Bảo hành cũ `/warranty`, `/warranty/:roId` | Warranty.tsx | `/workshop/warranty/...` |
| Claim VinFast | `/claims`, `/claims/:id` | Claims.tsx | `/claim-batches`, `/gsm-claims` (claims) |
| Nhân viên | Danh sách `/staff`, Vai trò `/staff/roles`, Nhật ký `/staff/log` | Staff.tsx | `/staff` (platform) |
| | Bảng hoa hồng `/commissions`, Doanh số `/commissions/report` | Commissions.tsx | `/commissions` (commissions) |
| Cài đặt (W41–W43) | Quản lý người dùng `/staff` (mỗi chi nhánh một vai trò + quyền riêng W43, phạm vi dữ liệu, khung giờ, thiết bị), Vai trò `/staff/roles` (cây quyền: thẻ chức năng × Xem/Tạo/Sửa/Hủy/Khác, sao chép) | Staff.tsx (`RoleGrid`, `ScopeBox`, `Devices`, `RoleEditor`, `PermTicks`) | `/staff/users/:id/scope`, `/staff/users/:id/sessions` (platform) |
| | Lịch sử thao tác `/settings/history`, Khóa sổ `/settings/book-lock` | Settings.tsx (`History`, `BookLock`) | `/settings/history`, `/settings/book-lock` (platform) |
| | Chi nhánh `/settings/branches` (W51: thêm, sửa, ngừng hoạt động) | Branches.tsx (`BranchForm`) | `/settings/branches` (platform) |
| Quản lý | Trợ lý `/agent` | Agent.tsx | `/agent` (agent) |
| | Chuyển từ KiotViet `/opening` | Opening.tsx | `/opening` (opening) |
| Khác | Trang đầu `/`, Đăng nhập, Đổi mật khẩu, Chọn chi nhánh, Hàng đợi `/queue` | Home, Login, ChangePassword, BranchPicker, Queue | `/auth` (platform) |
| (W49 điện thoại) | Thanh dưới 5 nút (Tổng quan, Bán xe, Tìm xe/PT, Kho, Thêm) + bảng "Thêm" (≤760px); bảng, giỏ hàng tự nhãn cột; bộ lọc gập `FilterPane`; nút chuyển `ModeSwitch` (Bán xe / Phụ tùng / Bảo hành; Tìm xe / Tìm phụ tùng) | components/MobileNav.tsx, ModeSwitch.tsx, lib/table-labels.ts, ListKit.tsx | — |
| (W49 PWA) | Cài lên điện thoại: khung mời cài (đăng nhập + trang đầu) | components/InstallApp.tsx; public/manifest.webmanifest, sw.js, icons/, apple-touch-icon.png | — |
| (W49 bán 2 bước) | Điện thoại: chọn hàng (thanh dưới Lưu tạm / Thanh toán) → màn Thanh toán riêng (thẻ Tiền mặt / Chuyển khoản / Nhiều cách); Lưu tạm đơn trên máy | components/CheckoutSteps.tsx, lib/sale-drafts.ts; VehicleSales.tsx, WorkshopDesk.tsx | — |
| (W51 in) | In hóa đơn 58 / 80 mm, A5, A4 `/print/:kind/:id` (kind = goods, vehicle, workshop); nút "In hóa đơn" ở Hóa đơn, đơn xe, lệnh xưởng | PrintInvoice.tsx (`PrintLink`) | `/reports/invoices/:kind/:id/print` (reports, print.service.ts) |
| (W51 bảo mật) | Bật mã 2 bước (bắt buộc chủ, quản lý, kế toán), đặt PIN máy ghi nhớ; Đăng nhập 3 kiểu (PIN / mật khẩu / mã 2 bước) | Security.tsx (`TotpSetup`, `PinSetup`), Login.tsx | `/auth/totp/*`, `/auth/pin-login`, `/auth/refresh`, `/auth/devices` (platform) |
| (W51 HĐ điện tử) | Hóa đơn điện tử `/invoices/einvoice`: xuất file hóa đơn chờ phát hành (cả điều chỉnh giảm khi trả hàng), nhập lại số HĐ, tải bảng kê theo thuế suất | Einvoice.tsx | `/reports/einvoice/*`, `/reports/vat-listing` (reports) |
| (W51 riêng tư) | Xóa thông tin cá nhân khách khi khách yêu cầu (nút ở chi tiết khách, quyền `customer.anonymize`) | Customers.tsx `Detail` | `POST /customers/:id/anonymize` (cash) |
| (W49 QR) | Mã QR chuyển khoản có sẵn số tiền (VietQR, tạo trên máy) dưới mỗi dòng chuyển khoản ở mọi màn thu tiền | components/VietQr.tsx, lib/vietqr.ts (bảng mã BIN ngân hàng), Payments.tsx | — |

### 3.3 Phiếu / form mở khung riêng (kiểu KiotViet, W38)

Khung dùng `Modal` + `KvGrid`/`KvCol`/`KvRow`/`KvSection` trong `components/Modal.tsx`: tiêu đề, ghi chú, ô hai cột nhãn trái ô phải, nút Bỏ qua / Lưu ở `footer`, Esc hoặc bấm ra ngoài để đóng.

| Phiếu | Chỗ code (hàm) |
| --- | --- |
| Phiếu thu / phiếu chi (loại thu chi, trả NCC) | Cash.tsx `Voucher` (+ `CategoryPick`); dùng lại ở Money.tsx, Suppliers.tsx |
| Thêm / sửa khách hàng | Customers.tsx `NewCustomer`, `Detail`; trong màn bán: components/CustomerPicker.tsx, VehicleSales.tsx `CustomerBox` |
| Thêm hàng hóa (chọn kho, vị trí) | Catalog.tsx `NewItem` (dùng cả trong phiếu nhập hàng) |
| Đơn vị quy đổi của hàng (W51) | Catalog.tsx `UnitsEditor` (trong `EditItem`) |
| Thêm nhóm hàng | Products.tsx `NewGroup` |
| Thêm / sửa bảng giá; Chương trình VinFast | Pricing.tsx `BookForm`, `Programs` |
| Thêm / sửa nhà cung cấp | Suppliers.tsx `SupplierForm` (`SupplierPick` để chọn NCC trong phiếu nhập) |
| Thêm / sửa nhân viên; vai trò + tick quyền | Staff.tsx `NewStaff`, `EditProfile`, `RoleEditor` |
| Thêm bảng hoa hồng | Commissions.tsx |
| Tài khoản ngân hàng | BankAccounts.tsx `Editor` |
| Ghi tiền với VinFast | VfLedger.tsx `PaymentForm` |
| Đơn vị trả góp; ghi tiền trả góp về (W47) | Installments.tsx `CompanyForm`, `ReceiptForm`; ô trả góp trên đơn xe VehicleSales.tsx `InstallmentBox` |
| Mở đợt claim DC | Claims.tsx |
| Đăng xe lên web | ShopListings.tsx `Editor` |

Phiếu kho nhiều dòng mở **trang riêng** (chưa phải khung nổi): `ReceivingNew` (Receiving.tsx), `TransferEditor` (Transfers.tsx), `StockIssueNew` (StockIssues.tsx), `PurchasingNew` (Stock.tsx), `NewVehicleSale` (VehicleSales.tsx), `WorkshopDesk`.

### 3.4 Mảnh dùng chung (đừng viết lại)

- `components/ListKit.tsx` (W31, khuôn mọi danh sách): `ListLayout` (lọc trái, tìm + nút trên), `SearchBar`, `FilterGroup`, `CheckList`, `ChipPick`, `TimeFilter` + `inTime`, `usePager` (chia trang), `matchText` / `fold` (tìm không dấu).
- W48 lớp CSS mới: `hero` / `hero-num` / `hero-unit` / `hero-ctx` (con số chính), `glist` / `glist-row` / `glist-icon` / `glist-main` / `glist-sub` / `glist-value` (danh sách nhóm), `seg` / `seg__btn` (chọn đoạn); `moneyParts()` trong `lib/format.ts` (359,9 triệu ₫). Mỗi màn đúng một `Button` mặc định (đặc), còn lại `kind="secondary"` / `"ghost"`; xóa, hủy dùng `kind="danger"` (chữ đỏ).
- W52 (anh dặn): phiếu nhiều dòng bọc ô tìm / quét / thêm hàng trong `DocBar` (`components/StickyKit.tsx`, dính khi kéo) và bảng dòng hàng trong `div.inv-table.doc-lines` (cuộn trong, tiêu đề cột đứng yên); phiếu trong màn bán / lệnh xưởng dùng `div.doc-page-lines`. Ô gợi ý khi gõ: `useSuggestKeys` (↑ ↓ Enter Esc), ô chọn dài thì dùng `SuggestPick` (`components/Suggest.tsx`), đừng dùng `<select>` cho danh sách dài.
- `components/ui.tsx`: `Page`, `Button`, `Field`, `Input`, `Select`, `Textarea`, `ErrorBox`, `Notice`, `Loading`, `Empty`, `DataTable`.
- `components/`: `Payments` (tiền mặt + nhiều tài khoản CK), `CustomerPicker`, `ItemSearch`, `ScanInput` (quét mã/số khung), `Photos`, `Docs`, `CopySheet`, `PasteTable`, `AskApproval`/`ApprovalCard` (xin duyệt khi API trả 403 kèm `approval`), `CancelDoc` (W45: ô lý do + nút hủy phiếu nhập / phiếu xuất trong dòng chi tiết).
- `lib/`: `useApi(path, query)` đọc, tự tải lại khi đổi chi nhánh; `useCommand(path, {idempotent:true})` ghi chứng từ; `api()` tự gắn token, `X-Branch-Id`, `Idempotency-Key`; `fmtMoney`, `fmtDate`; `useWarehouses`, `whLabel`; `useSession().can('quyền')`.

### 3.5 Dữ liệu (bảng) → file schema `packages/db/src/schema/`

| File | Bảng chính |
| --- | --- |
| core.ts | companies, branches, warehouses, locations, audit_log, alerts |
| ledger.ts | users, roles, user_branch_roles, user_sessions (W41), doc_counters, **documents, stock_ledger, money_ledger** (sổ lõi) |
| catalog.ts | items, item_prices, item_groups, price_books, price_book_items |
| inventory.ts | serial_units (từng xe/pin theo số khung), transfers, stock_counts(+lines), stock_issues |
| receiving.ts / purchasing.ts | receipts(+lines) / purchase_orders(+lines), dms_poso_lines |
| partners.ts | suppliers, cash_categories (loại thu chi) |
| cash.ts | customers, cash_shifts, bank_accounts, payments, retail_sales(+lines), approval_requests |
| vehicle-sales.ts | vehicle_sales |
| workshop.ts, dms.ts | repair_orders (ở dms.ts) + repair_order_lines, ro_part_moves, ro_tech_logs, bảo hành; dms_* là bản sao file DMS |
| finance.ts (W47) | finance_companies, finance_receipts(+lines) |
| claims.ts, vf-ledger.ts | claim_policies, claim_batches, gsm_bookings; wty_bookings, vf_recons |
| staff.ts | staff_profiles, commission_tables, commission_rules, staff_commission |
| shop.ts, photos.ts, agent.ts, opening.ts | shop_listings, online_leads; photos; agent_commands; opening_imports |

Tồn kho, tiền, công nợ **không** lưu thành cột số dư: tính từ `stock_ledger` / `money_ledger`. Chỉ bộ ghi sổ ghi các bảng này:
service nhận `engine: PostingEngine` (inject `POSTING_ENGINE` ở controller) rồi gọi `engine.post({ id, docType, branchId, createdBy, stock, money, payload }, tx)`.
Mẫu ngắn, dễ chép: `apps/api/src/modules/inventory/services/stock-issue.service.ts`. Mã chứng từ: `DOC_TYPES` trong `packages/shared/src/ledger.ts`.

### 3.6 Module máy chủ (`apps/api/src/modules/`) làm gì

platform (đăng nhập, phiên/thiết bị, khung giờ, nhân viên, vai trò, lịch sử thao tác `audit()` tự ghi người/chi nhánh/IP, khóa sổ) · ledger (bộ ghi sổ) · approvals (xin duyệt vượt ngưỡng: `requireApproval`, `assertApproveLevel`) ·
alerts (cảnh báo lệch, việc của tôi) · dms-gateway (thả file DMS → sự kiện `dms.<màn>.upserted`) · catalog (hàng, nhóm, bảng giá) ·
inventory (kho, số khung, chuyển, kiểm, xuất nội bộ/hủy, thẻ kho) · receiving (nhập xe, nhập theo DO, hàng ngoài) ·
purchasing (đặt phụ tùng, nhà cung cấp, công nợ NCC) · cash (khách hàng, ca, phiếu thu/chi, loại thu chi, sổ quỹ, tài khoản NH) ·
pos (bán đồ, trả hàng) · vehicle-sales (bán xe, cọc, giao xe, chép DMS) · workshop (lệnh sửa chữa, bảo hành) ·
claims (claim DC, GSM, tiền VinFast còn nợ) · vf-ledger (công nợ VinFast, đối soát) · commissions (hoa hồng) ·
reports (tổng quan, hóa đơn, cuối ngày, báo sáng) · opening (đầu kỳ từ KiotViet) · shop (web bán hàng) · photos · agent (trợ lý Claude).

## 4. Thêm mới đặt ở đâu (quy ước)

**Màn hình mới**
1. Tạo `apps/web/src/screens/TenMan.tsx`, chú thích đầu file: đợt `Wxx`, anh dặn gì.
2. Danh sách thì dùng ListKit (`ListLayout` + `SearchBar` + `FilterGroup` + `usePager`), đọc bằng `useApi`.
3. Thêm dòng vào `ROUTES` (App.tsx) với `perm`; thêm mục vào nhóm hợp lý trong `MENU` (menu.ts) cùng quyền.
   Đường dẫn con (`/x/new`, `/x/:id`) muốn sáng đúng mục menu thì xem `activeItem()` trong App.tsx.
4. Test: `apps/web/src/__tests__/wNN.test.tsx`; ảnh chụp thử để ở `/mnt/project-files/vin-dms/anh-thu/wNN/`.

**Phiếu / form mới**
- Một bản ghi, vài ô: khung `Modal` + `KvGrid` hai cột (chép `SupplierForm` trong Suppliers.tsx). Đặt hàm form trong file của màn hình chủ; cần dùng ở màn khác thì `export`.
- Phiếu ra chứng từ (tiền, kho): gửi bằng `useCommand(..., { idempotent: true })`; nhiều dòng hàng thì làm trang riêng như `StockIssueNew`.
- Thu/chi tiền: dùng lại `Voucher` (Cash.tsx), thêm loại vào `VOUCHER_KINDS`, đừng viết phiếu tiền mới.

**API mới**
1. Kiểu dữ liệu gửi lên: zod trong `packages/shared/src/dto.ts` (`xxxDto`, `XxxIn`).
2. Service ở `apps/api/src/modules/<m>/services/`, controller ở `controllers/` với `@Can('quyền')`, `parseBody(xxxDto, body)`, `req.branchId`.
   Controller mới khai trong `<m>.module.ts`; module mới thêm vào `app.module.ts`; module khác chỉ import qua `index.ts`.
3. Lỗi cho người dùng: `throw new DomainError('MA_LOI', 'câu tiếng Việt')`. Quyền mới: `PERMISSIONS` + thẻ trong `PERMISSION_TREE` ở `packages/shared/src/permissions.ts` (+ `DEFAULT_ROLES`).
   W42: quyền chi tiết `<thẻ>.<hành động>` (VD `transfer.receive`, `customer.phone`). `@Can('a', 'b')` = có một trong các quyền; `@Can(BRANCH_MEMBER)` = chỉ cần có vai trò ở chi nhánh (ô chọn, tìm hàng).
   Quyền mức trường (giá vốn, SĐT, sửa giá…) chặn ở controller: `assertSaleFields`, `maskPhones` (platform), `auth.permsAt` / `auth.can`. Mã quyền cũ W33 vẫn đọc được (`LEGACY_PERMISSIONS`), đừng dùng cho chỗ mới.
   Thêm đường dẫn mới thì chạy `w42-thu-tung-o.e2e.test.ts` (thử từng ô trên mọi đường dẫn).
4. Test: `modules/<m>/__tests__/wNN-ten.e2e.test.ts` dùng `freshDb()` ở `src/test-kit/db.ts`.

**Bảng / cột mới**
- Sửa `packages/db/src/schema/<file>.ts` → `pnpm --filter @vin/db db:generate --name wNN_ten` (ra `00NN_wNN_ten.sql` + snapshot, journal tự cập nhật; đừng đổi tên file bằng tay) → đọc lại SQL. Chỉ thêm, không sửa migration cũ.
- Tiền `numeric(18,0)`, ngày `timestamptz`, tên cột `snake_case` tiếng Anh. Dữ liệu giả cho thử: `packages/db/src/seed.ts`.

**Xong một đợt**: ghi `docs/viec/Wxx.md` (đã làm, kiểm, đợt sau), cập nhật bảng 3.2/3.3 ở file này nếu thêm màn hoặc phiếu.

## 5. Lệnh

| Lệnh | Việc |
| --- | --- |
| `pnpm lint` | ESLint (W51, chạy trong CI) |
| `pnpm install` | cài |
| `pnpm db:up` | bật PostgreSQL + Redis (Docker) |
| `pnpm db:migrate` · `pnpm --filter @vin/db seed` | migration · dữ liệu mẫu giả |
| `pnpm test` | test đơn vị; test tích hợp chạy khi có `TEST_DATABASE_URL` |
| `pnpm --filter @vin/dms fixtures` | sinh lại file DMS giả |
| `pnpm typecheck` | kiểm kiểu |
| `pnpm dev:api` | chạy API (cổng 3100) |
| `pnpm dev:web` | chạy web (cổng 5173, /api chuyển sang 3100) |
| `pnpm --filter @vin/api tai-lieu-api` | sinh lại `docs/api.md` (W51; test so khớp, thêm đường dẫn mà quên chạy thì CI đỏ) |
| `pnpm vong-import` | dò vòng import (madge, W51 vòng 7; CI chạy) |
| `pnpm --filter @vin/api dot-bien` | kiểm thử đột biến luật lõi (Stryker, ≥70%, không cần CSDL) |
| `pnpm --filter @vin/api kiem-nhat-ky` | kiểm chuỗi băm nhật ký thao tác (máy chủ thật) |
| `deploy/khong-docker/cai-dat.sh` | cài máy chủ không Docker (Mac mini: Homebrew + launchd), xem `docs/huong-dan/khong-docker.md`; lệnh quản trị: `deploy/khong-docker/chay-lenh.sh cua-hang\|nguoi-dung` |
| `pnpm db:migrate:prod` | migration trên máy chủ (bộ migrator drizzle-orm) |
| `pnpm --filter @vin/api cua-hang ...` · `nguoi-dung ...` | tạo công ty / chi nhánh / kho thật · tạo tài khoản (máy chủ thật) |
| `E2E_USER=.. E2E_PASS=.. node apps/web/e2e/chay-het.cjs` | chạy hết kịch bản trình duyệt trên dữ liệu giả (cần API + web chạy) |

## 6. Git

Nhánh `txx-ten-ngan` / `wNN-...`, PR nhỏ, tiêu đề / commit tiếng Việt có mã đợt (`W39: ...`). CI xanh mới gộp.
Từ W51 làm nhánh mới từ `main`, mở PR nháp. Vận hành máy chủ (cập nhật, lùi bản, theo dõi, RPO/RTO, phục hồi): `docs/huong-dan/van-hanh.md`.
Bảo mật: `docs/bao-mat/mo-hinh-rui-ro.md`, dữ liệu cá nhân (NĐ 13/2023) `docs/bao-mat/du-lieu-ca-nhan.md`. Cập nhật máy chủ thì ghi `CHANGELOG.md`.
W51 vòng 7: máy chủ có `/health/live`, `/health/ready` (Docker dùng); phục hồi về thời điểm `deploy/scripts/phuc-hoi-thoi-diem.sh`; thêm màn mới thì ghi lại mẫu `apps/web/src/__tests__/mau/man-hinh.json` (test `w51-man-hinh` đòi đủ màn).
W51 vòng 4: màn ít dùng tải riêng (`lazyScreen` trong App.tsx); màn mới hay dùng (bán, kho, thu ngân) import thường.
