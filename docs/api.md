# Tài liệu API (tự sinh, đừng sửa tay)

Sinh bằng `pnpm --filter @vin/api tai-lieu-api` từ mã controller. Mọi yêu cầu cần đăng nhập (Bearer) và `X-Branch-Id`, trừ dòng "công khai".
Lệnh tạo chứng từ gửi kèm `Idempotency-Key`. Lỗi trả `{ code, message }` (câu tiếng Việt). Kiểu dữ liệu gửi lên: zod trong `packages/shared/src/dto.ts`.

Tổng: 290 đường dẫn.

| Phương thức | Đường dẫn | Quyền | Dữ liệu gửi lên | Ghi chú | File |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/v1/agent/ask` | 'agent.use' |  | POST /agent/ask {question, history?} — hỏi trợ lý AI. Lệnh ghi AI đề xuất chỉ vào hàng chờ duyệt. | agent/controllers/agent.controller.ts |
| GET | `/api/v1/agent/kinds` | 'agent.use' |  |  | agent/controllers/agent.controller.ts |
| GET | `/api/v1/agent/commands` | 'agent.use' |  |  | agent/controllers/agent.controller.ts |
| POST | `/api/v1/agent/commands` | 'agent.use' | z | POST /agent/commands (Idempotency-Key) {kind, params, prompt?} — lệnh đọc chạy ngay; lệnh ghi chờ người khác duyệt. | agent/controllers/agent.controller.ts |
| POST | `/api/v1/agent/commands/:id/approve` | 'agent.use' |  |  | agent/controllers/agent.controller.ts |
| POST | `/api/v1/agent/commands/:id/reject` | 'agent.use' | z |  | agent/controllers/agent.controller.ts |
| GET | `/api/v1/alerts` | 'alert.view' |  | GET /alerts?area=&severity=&code=&status=open/resolved&snoozed=1 — Bảng lệch chi nhánh. | alerts/controllers/alerts.controller.ts |
| GET | `/api/v1/alerts/catalog` | 'alert.view' |  | GET /alerts/catalog — danh mục mã (tên, nhóm, mức, ai xử lý, việc cần làm). | alerts/controllers/alerts.controller.ts |
| GET | `/api/v1/alerts/assignees` | 'alert.resolve' |  | GET /alerts/assignees — người ở chi nhánh để giao cảnh báo. | alerts/controllers/alerts.controller.ts |
| GET | `/api/v1/alerts/:id` | 'alert.view' |  |  | alerts/controllers/alerts.controller.ts |
| POST | `/api/v1/alerts/:id/note` | 'alert.view' | z |  | alerts/controllers/alerts.controller.ts |
| POST | `/api/v1/alerts/:id/assign` | 'alert.resolve' | z |  | alerts/controllers/alerts.controller.ts |
| POST | `/api/v1/alerts/:id/snooze` | 'alert.resolve' | z |  | alerts/controllers/alerts.controller.ts |
| POST | `/api/v1/alerts/:id/resolve` | 'alert.resolve' | z |  | alerts/controllers/alerts.controller.ts |
| GET | `/api/v1/my-work` | BRANCH_MEMBER |  | GET /my-work — việc của người đang đăng nhập ở chi nhánh đang chọn (ai đăng nhập cũng xem được việc của mình). | alerts/controllers/alerts.controller.ts |
| GET | `/api/v1/approvals` | 'approve.manager' |  | GET /approvals — mọi việc chờ duyệt ở chi nhánh, kèm mức cần duyệt. | alerts/controllers/alerts.controller.ts |
| POST | `/api/v1/approvals/requests` | BRANCH_MEMBER | requestDto | POST /api/v1/approvals/requests (Idempotency-Key) — nhân viên xin duyệt (thông tin lấy từ lỗi 403 `approval`). | approvals/controllers/approvals.controller.ts |
| GET | `/api/v1/approvals/requests` | 'approve.manager' |  | GET /api/v1/approvals/requests — lịch sử duyệt, cả quản lý tự duyệt (để chủ xem lại). | approvals/controllers/approvals.controller.ts |
| GET | `/api/v1/approvals/requests/:id` | BRANCH_MEMBER |  | GET /api/v1/approvals/requests/:id — người xin xem đã được duyệt chưa. | approvals/controllers/approvals.controller.ts |
| POST | `/api/v1/approvals/requests/:id/decision` | 'approve.manager' | decisionDto | POST /api/v1/approvals/requests/:id/decision — quản lý duyệt / không duyệt (không tự duyệt). | approvals/controllers/approvals.controller.ts |
| GET | `/api/v1/customers` | 'customer.view', 'invoice.create', 'vehicle_sale.create', 'ro.create' |  |  | cash/controllers/cash.controller.ts |
| POST | `/api/v1/customers` | 'customer.create' | createCustomerDto |  | cash/controllers/cash.controller.ts |
| GET | `/api/v1/customers/list` | 'customer.view' |  | GET /api/v1/customers/list?q=&group= — W26: màn Khách hàng (kèm số xe, tổng mua, nợ). | cash/controllers/cash.controller.ts |
| GET | `/api/v1/customers/groups` | 'customer.view' |  |  | cash/controllers/cash.controller.ts |
| GET | `/api/v1/customers/:id/history` | 'customer.view' |  | GET /api/v1/customers/:id/history — W26: lịch sử mua xe, hàng, sửa chữa. | cash/controllers/cash.controller.ts |
| POST | `/api/v1/customers/cccd` | 'customer.create' | cccdDto | POST /api/v1/customers/cccd — đọc QR CCCD gắn chip (T08): tên, số, ngày sinh, địa chỉ 2 cấp; khách cũ nếu có. | cash/controllers/cash.controller.ts |
| PATCH | `/api/v1/customers/:id` | 'customer.update' | updateCustomerDto | PATCH /api/v1/customers/:id — W25: bổ sung thông tin khách (ô tùy chọn). | cash/controllers/cash.controller.ts |
| POST | `/api/v1/customers/:id/anonymize` | 'customer.anonymize' | z | POST /api/v1/customers/:id/anonymize { reason } — W51 vòng 4 (NĐ 13/2023): xóa thông tin cá nhân khi khách yêu cầu; giữ mã khách và chứng từ. | cash/controllers/cash.controller.ts |
| GET | `/api/v1/customers/:id` | 'customer.view' |  | GET /api/v1/customers/:id — thông tin + khách còn nợ, tiền cọc đang gửi. | cash/controllers/cash.controller.ts |
| GET | `/api/v1/bank-accounts` | BRANCH_MEMBER |  | GET /api/v1/bank-accounts — W26: tài khoản ngân hàng nhận tiền dùng được ở chi nhánh (ô chọn khi thu chuyển khoản). | cash/controllers/cash.controller.ts |
| GET | `/api/v1/bank-accounts/summary` | 'report.bank', 'bank_account.update' |  | GET /api/v1/bank-accounts/summary — W26: mọi tài khoản kèm tiền vào / ra (Kế toán). | cash/controllers/cash.controller.ts |
| POST | `/api/v1/bank-accounts` | 'bank_account.create' | bankAccountDto | POST /api/v1/bank-accounts, PUT /api/v1/bank-accounts/:id — W26: thêm / sửa tài khoản (quản lý công ty). | cash/controllers/cash.controller.ts |
| PUT | `/api/v1/bank-accounts/:id` | 'bank_account.update' | bankAccountDto |  | cash/controllers/cash.controller.ts |
| GET | `/api/v1/cash/shifts/mine` | 'shift.open' |  |  | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/shifts` | 'shift.open' | openShiftDto | POST /api/v1/cash/shifts (Idempotency-Key) — mở ca, nhập tiền đầu ca. | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/shifts/close` | 'shift.open' | closeShiftDto | POST /api/v1/cash/shifts/close — kết ca của mình: nhập tiền đếm. | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/shifts/:id/approve` | 'approve.manager' |  |  | cash/controllers/cash.controller.ts |
| GET | `/api/v1/cash/handovers` | 'shift.view' |  | GET /api/v1/cash/handovers — W40: ca đã kết còn tiền mặt chờ nộp kế toán + cách nộp của chi nhánh. | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/shifts/:id/handover` | 'shift.handover' | handoverDto | POST /api/v1/cash/shifts/:id/handover (Idempotency-Key) — W40: kế toán duyệt nộp tiền ca (quỹ tiền mặt / ngân hàng theo chi nhánh). | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/handovers` | 'shift.handover' | handoverManyDto | POST /api/v1/cash/handovers { shiftIds, bankRef?, note? } (Idempotency-Key) — W40 (Gemini vòng 6): nộp gộp nhiều ca một lần. | cash/controllers/cash.controller.ts |
| PUT | `/api/v1/cash/handover-method` | 'approve.manager' | handoverMethodDto | PUT /api/v1/cash/handover-method — W40: chi nhánh nộp tiền ca vào quỹ tiền mặt hay ngân hàng. | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/shifts/:id/recount` | 'approve.manager' | recountDto | POST /api/v1/cash/shifts/:id/recount — ca kết lệch chờ duyệt: cho thu ngân đếm lại (mở lại ca, W14). | cash/controllers/cash.controller.ts |
| GET | `/api/v1/cash/shifts` | 'shift.view' |  | GET /api/v1/cash/shifts?day=YYYY-MM-DD — kết ca cả cửa hàng (một màn hình). | cash/controllers/cash.controller.ts |
| GET | `/api/v1/cash/categories` | BRANCH_MEMBER |  | W39: GET /api/v1/cash/categories — loại thu / loại chi (có cờ hạch toán KQKD). | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/categories` | 'cashbook.create' | cashCategoryDto | W39: POST /api/v1/cash/categories { direction, name, affectPnl } — tạo nhanh loại thu / chi. | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/vouchers` | 'cashbook.create' | voucherDto | POST /api/v1/cash/vouchers (Idempotency-Key) — thu nợ khách, chi phí, nộp tiền vào ngân hàng. | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/vouchers/:docId/cancel` | 'cashbook.cancel' | reasonDto | POST /api/v1/cash/vouchers/:docId/cancel (Idempotency-Key) — hủy phiếu thu/chi lập tay (chứng từ đảo, tiền đảo vào ca người hủy). | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/payments/:id/fix` | 'cashbook.update' | paymentFixDto | POST /api/v1/cash/payments/:id/fix (Idempotency-Key) — quản lý sửa nhầm tiền mặt ↔ chuyển khoản khi ca còn mở. | cash/controllers/cash.controller.ts |
| GET | `/api/v1/cash/shift-payments/:shiftId` | 'shift.view' |  | GET /api/v1/cash/shift-payments/:shiftId — các dòng thu/chi của một ca (để sửa hình thức). | cash/controllers/cash.controller.ts |
| GET | `/api/v1/cash/bank/unreconciled` | 'cashbook.reconcile' |  | GET /api/v1/cash/bank/unreconciled — chuyển khoản / nộp ngân hàng chưa thấy trên sao kê. | cash/controllers/cash.controller.ts |
| POST | `/api/v1/cash/bank/reconcile` | 'cashbook.reconcile' | bankReconcileDto | POST /api/v1/cash/bank/reconcile — dán sao kê ngân hàng, PM tự khớp theo số tiền + mã giao dịch. | cash/controllers/cash.controller.ts |
| GET | `/api/v1/cash/customer-debts` | 'customer_debt.view' |  | GET /api/v1/cash/customer-debts — khách còn nợ chi nhánh. | cash/controllers/cash.controller.ts |
| GET | `/api/v1/cash/book` | 'cashbook.view' |  | GET /api/v1/cash/book?account=cash/bank&from=&to= — sổ quỹ / sổ ngân hàng. | cash/controllers/cash.controller.ts |
| GET | `/api/v1/catalog/items` | BRANCH_MEMBER |  |  | catalog/controllers/catalog.controller.ts |
| GET | `/api/v1/catalog/items/lookup/:code` | BRANCH_MEMBER |  | GET /api/v1/catalog/items/lookup/:code — quét mã hàng hoặc mã vạch. | catalog/controllers/catalog.controller.ts |
| POST | `/api/v1/catalog/items/prices/bulk` | 'pricebook.update' | bulkPriceDto | POST /api/v1/catalog/items/prices/bulk (Idempotency-Key) — dán bảng giá nhiều mã một lần; dòng nào lỗi thì không lưu dòng nào. | catalog/controllers/catalog.controller.ts |
| POST | `/api/v1/catalog/items` | 'product.create' | createItemDto | POST /api/v1/catalog/items — thêm mã tay (hàng ngoài, công việc xưởng...). | catalog/controllers/catalog.controller.ts |
| PATCH | `/api/v1/catalog/items/:id` | 'product.update' | updateItemDto | PATCH /api/v1/catalog/items/:id — sửa tên, đơn vị, mã vạch, thuế, ngừng bán. | catalog/controllers/catalog.controller.ts |
| POST | `/api/v1/catalog/items/:id/units` | 'product.update' | itemUnitsDto | POST /api/v1/catalog/items/:id/units — W51: đặt đơn vị quy đổi (hộp, thùng…) của mã hàng. | catalog/controllers/catalog.controller.ts |
| GET | `/api/v1/catalog/items/:id/prices` | BRANCH_MEMBER |  | GET /api/v1/catalog/items/:id/prices — lịch sử giá. | catalog/controllers/catalog.controller.ts |
| POST | `/api/v1/catalog/items/:id/prices` | 'pricebook.update' | setPriceDto | POST /api/v1/catalog/items/:id/prices — đặt giá mới (thêm dòng, không sửa giá cũ). | catalog/controllers/catalog.controller.ts |
| GET | `/api/v1/catalog/products` | 'product.view' |  | GET /api/v1/catalog/products?q=&warehouseId=&anyItem=1&kinds=&groupName=&brand=&supplier=&location=&stock=&status=&createdFrom=&createdTo=&gift=&limit=&offset= | catalog/controllers/products.controller.ts |
| GET | `/api/v1/catalog/product-filters` | 'product.view' |  | GET /api/v1/catalog/product-filters — nhóm hàng, thương hiệu, nhà cung cấp, vị trí có sẵn. | catalog/controllers/products.controller.ts |
| GET | `/api/v1/catalog/groups` | BRANCH_MEMBER |  |  | catalog/controllers/products.controller.ts |
| POST | `/api/v1/catalog/groups` | 'product.create' | z | POST /api/v1/catalog/groups { name } — tạo nhóm hàng. | catalog/controllers/products.controller.ts |
| GET | `/api/v1/catalog/price-books` | BRANCH_MEMBER |  | GET /api/v1/catalog/price-books — W30: bảng giá (ngoài bảng giá chung). | catalog/controllers/products.controller.ts |
| POST | `/api/v1/catalog/price-books` | 'pricebook.create' | priceBookDto | POST /api/v1/catalog/price-books { name, validFrom, validTo, branchIds, copyPct } | catalog/controllers/products.controller.ts |
| PATCH | `/api/v1/catalog/price-books/:id` | 'pricebook.update' | priceBookDto |  | catalog/controllers/products.controller.ts |
| POST | `/api/v1/catalog/price-books/:id/prices` | 'pricebook.update' | priceBookPricesDto | POST /api/v1/catalog/price-books/:id/prices { lines: [{ productCode, price / '' }] } — giá trống = bỏ mã khỏi bảng. | catalog/controllers/products.controller.ts |
| GET | `/api/v1/claim-policies` | 'claim.view', 'vehicle_sale.view' |  |  | claims/controllers/claim-batches.controller.ts |
| PUT | `/api/v1/claim-policies` | 'claim.policy' | claimPolicyDto |  | claims/controllers/claim-batches.controller.ts |
| GET | `/api/v1/claim-batches/eligible` | 'claim.view' |  | GET /claim-batches/eligible?upTo= — xe sẽ được tick sẵn nếu mở đợt bây giờ. | claims/controllers/claim-batches.controller.ts |
| GET | `/api/v1/claim-batches` | 'claim.view' |  |  | claims/controllers/claim-batches.controller.ts |
| POST | `/api/v1/claim-batches` | 'claim.create' | claimBatchCreateDto | POST /claim-batches (Idempotency-Key) — mở đợt claim tuần, tick sẵn xe đủ điều kiện. | claims/controllers/claim-batches.controller.ts |
| GET | `/api/v1/claim-batches/:id` | 'claim.view' |  |  | claims/controllers/claim-batches.controller.ts |
| POST | `/api/v1/claim-batches/:id/lines` | 'claim.create' | claimBatchLinesDto |  | claims/controllers/claim-batches.controller.ts |
| POST | `/api/v1/claim-batches/:id/dossier` | 'claim.create' |  | POST /claim-batches/:id/dossier — tạo bộ hồ sơ; trả danh sách file để tải. | claims/controllers/claim-batches.controller.ts |
| GET | `/api/v1/claim-batches/:id/dossier/:name` | 'claim.view' |  | GET /claim-batches/:id/dossier/:name — tải một file của bộ hồ sơ (dựng lại từ dữ liệu hiện tại). | claims/controllers/claim-batches.controller.ts |
| POST | `/api/v1/claim-batches/:id/sent` | 'claim.send' | claimBatchSentDto | POST /claim-batches/:id/sent (Idempotency-Key) — người làm đã Gửi đến VF trên DMS: ghi VinFast nợ (CL). | claims/controllers/claim-batches.controller.ts |
| POST | `/api/v1/claim-batches/:id/reopen` | 'claim.cancel' | claimBatchReopenDto |  | claims/controllers/claim-batches.controller.ts |
| POST | `/api/v1/claim-batches/:id/cancel` | 'claim.cancel' | claimBatchReopenDto |  | claims/controllers/claim-batches.controller.ts |
| POST | `/api/v1/claim-files` | 'claim.create' |  | POST /claim-files?kind=invoice/thanks (nhiều file PDF, trường `files`) — tự gắn theo số hóa đơn / số khung trong tên file. | claims/controllers/claim-batches.controller.ts |
| POST | `/api/v1/claim-files/:id/link` | 'claim.create' | z |  | claims/controllers/claim-batches.controller.ts |
| GET | `/api/v1/gsm-claims` | 'claim.view' |  |  | claims/controllers/claim-batches.controller.ts |
| POST | `/api/v1/gsm-claims/:no/book` | 'claim.create' |  | POST /gsm-claims/:no/book (Idempotency-Key) — GSM VinFast đã duyệt: ghi VinFast nợ (GS). | claims/controllers/claim-batches.controller.ts |
| GET | `/api/v1/vf-receivables` | 'vf_ledger.view', 'claim.view' |  | GET /api/v1/vf-receivables — Bảng tiền VinFast còn nợ chi nhánh đang chọn (tiền dạng chuỗi đồng). | claims/controllers/receivables.controller.ts |
| GET | `/api/v1/commissions/tables` | 'commission.view' |  |  | commissions/controllers/commissions.controller.ts |
| POST | `/api/v1/commissions/tables` | 'commission.update' | tableDto |  | commissions/controllers/commissions.controller.ts |
| PUT | `/api/v1/commissions/tables/:id` | 'commission.update' | tableDto |  | commissions/controllers/commissions.controller.ts |
| GET | `/api/v1/commissions/rules` | 'commission.view' |  | GET /commissions/rules?tables=id1,id2 | commissions/controllers/commissions.controller.ts |
| PUT | `/api/v1/commissions/tables/:id/rules` | 'commission.update' | rulesDto |  | commissions/controllers/commissions.controller.ts |
| GET | `/api/v1/commissions/staff` | 'commission.view' |  |  | commissions/controllers/commissions.controller.ts |
| PUT | `/api/v1/commissions/staff/:userId` | 'commission.update' | staffDto |  | commissions/controllers/commissions.controller.ts |
| GET | `/api/v1/commissions/report` | 'report.commission' |  | GET /commissions/report?from=YYYY-MM-DD&to=YYYY-MM-DD | commissions/controllers/commissions.controller.ts |
| GET | `/api/v1/dms-imports` | 'dms.view' |  | GET /api/v1/dms-imports — 50 file DMS thả gần nhất của chi nhánh (màn hình "Việc DMS hôm nay"). | dms-gateway/controllers/dms-gateway.controller.ts |
| POST | `/api/v1/dms-imports` | 'dms.import' |  | Thả file DMS (bấm Xuất dữ liệu trên DMS rồi kéo vào đây). POST /api/v1/dms-imports | dms-gateway/controllers/dms-gateway.controller.ts |
| GET | `/api/v1/finance/companies` | 'finance.view', 'finance.manage', 'vehicle_sale.create', 'vehicle_sale.update' |  | GET /finance/companies?active=1 — ô chọn đơn vị trả góp trên màn bán xe (người tạo / sửa đơn xe cũng cần). | finance/controllers/finance.controller.ts |
| POST | `/api/v1/finance/companies` | 'finance.manage' | financeCompanyDto |  | finance/controllers/finance.controller.ts |
| PUT | `/api/v1/finance/companies/:id` | 'finance.manage' | financeCompanyDto |  | finance/controllers/finance.controller.ts |
| GET | `/api/v1/finance/summary` | 'finance.view' |  | GET /finance/summary — công nợ từng đơn vị trả góp ở chi nhánh. | finance/controllers/finance.controller.ts |
| GET | `/api/v1/finance/sales` | 'finance.view' |  | GET /finance/sales?financeCompanyId=&open=1 — từng xe trả góp: số tiền, đã về, còn nợ. | finance/controllers/finance.controller.ts |
| GET | `/api/v1/finance/receipts` | 'finance.view' |  |  | finance/controllers/finance.controller.ts |
| POST | `/api/v1/finance/receipts` | 'finance.collect' | financeReceiptDto | POST /finance/receipts (Idempotency-Key) — tiền đơn vị trả góp chuyển về, chia vào từng xe. | finance/controllers/finance.controller.ts |
| POST | `/api/v1/finance/receipts/:id/cancel` | 'finance.cancel' | z | POST /finance/receipts/:id/cancel (Idempotency-Key) — hủy phiếu ghi nhầm (chứng từ đảo). | finance/controllers/finance.controller.ts |
| GET | `/api/v1/inventory/warehouses` | BRANCH_MEMBER |  | GET /api/v1/inventory/warehouses — kho cả công ty (kho chi nhánh đang chọn trước), kèm kệ. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/warehouse-types` | BRANCH_MEMBER |  | GET /api/v1/inventory/warehouse-types — W35: danh sách kho chung mọi chi nhánh (Kho phụ tùng, Kho xe, Kho quà tặng…). | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/warehouses` | 'branch.update' | createWarehouseDto | POST /api/v1/inventory/warehouses { name, kind } — W35: thêm kho ở mọi chi nhánh cùng lúc (chủ). | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/counts` | 'count.view' |  | GET /api/v1/inventory/counts?status= — phiên kiểm kê của chi nhánh. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/stock` | 'stock.view', 'transfer.create', 'transfer.update' |  | GET /api/v1/inventory/stock?warehouseId=&q= — tồn theo mã, kèm số khung/serial; giá trị chỉ khi có quyền xem giá vốn. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/stock-card` | 'stock.view' |  | GET /api/v1/inventory/stock-card?warehouseId=&productCode= — W26: thẻ kho một mã hàng. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/item-card` | 'product.view', 'stock.view' |  | GET /api/v1/inventory/item-card?productCode=&warehouse= — W36: thẻ kho một mã ở chi nhánh đang chọn (mọi kho), mới nhất trước. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/item-stock` | 'product.view', 'stock.view' |  | GET /api/v1/inventory/item-stock?productCode= — W36: tồn một mã ở mọi chi nhánh, từng kho. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/parts-stock` | 'product.view', 'stock.view' |  | GET /api/v1/inventory/parts-stock — W46: màn Tìm phụ tùng: mọi mã phụ tùng / phụ kiện / hàng ngoài, tồn ở từng chi nhánh, chi nhánh cùng cửa hàng. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/serials/:serial` | 'stock.view', 'ro.view', 'vehicle_sale.view' |  | GET /api/v1/inventory/serials/:serial — thẻ xe/pin: thông tin DMS, đang ở kho nào, lịch sử. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/transfers` | 'transfer.view' |  | GET /api/v1/inventory/transfers?status= | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/transfers/search` | 'transfer.view' |  | GET /api/v1/inventory/transfers/search — W30: trang Chuyển hàng (lọc như KiotViet). | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/transfers/stock` | 'transfer.create', 'transfer.update' |  | GET /api/v1/inventory/transfers/stock?branchId=&kind=&codes= — W30: tồn ở kho cùng loại của chi nhánh nhận. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/transfers/:id` | 'transfer.view' |  | GET /api/v1/inventory/transfers/:id — W30: chi tiết phiếu chuyển. | inventory/controllers/inventory.controller.ts |
| PUT | `/api/v1/inventory/transfers/:id` | 'transfer.update' | createTransferDto | PUT /api/v1/inventory/transfers/:id — W30: sửa phiếu tạm. | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/transfers/:id/complete` | 'transfer.complete' | createTransferDto | POST /api/v1/inventory/transfers/:id/complete (Idempotency-Key) — W30: phiếu tạm → Hoàn thành (xuất kho). | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/transfers/:id/cancel` | 'transfer.cancel' |  | POST /api/v1/inventory/transfers/:id/cancel — W30: hủy phiếu tạm. | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/transfers` | 'transfer.create' | createTransferDto | POST /api/v1/inventory/transfers (Idempotency-Key) — tạo phiếu chuyển và xuất kho. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/branch-users` | 'transfer.create', 'transfer.update' |  | GET /api/v1/inventory/branch-users?branchId= — W28: tài khoản ở chi nhánh nhận (chọn người nhận). | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/issues` | 'issue.view' |  | GET /api/v1/inventory/issues?kind=internal/scrap&q= — W28: phiếu xuất dùng nội bộ / xuất hủy. | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/issues/:id/cancel` | 'issue.cancel' | cancelStockDocDto | POST /api/v1/inventory/issues/:id/cancel (Idempotency-Key) — W45: hủy phiếu xuất (đảo chứng từ, hàng về lại kho). | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/issues` | 'issue.internal', 'issue.scrap' | stockIssueDto | POST /api/v1/inventory/issues (Idempotency-Key) — W28: tạo phiếu xuất dùng nội bộ / xuất hủy, trừ kho ngay. | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/tidy` | 'stock.tidy' |  | POST /api/v1/inventory/tidy (Idempotency-Key) — W26: xếp xe về Kho xe, quà về Kho quà tặng (phiếu chuyển). | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/transfers/:id/receive` | 'transfer.receive' | receiveDto | POST /api/v1/inventory/transfers/:id/receive (Idempotency-Key) — bên nhận quét nhận. | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/transfers/:id/return` | 'transfer.cancel' | z | POST /api/v1/inventory/transfers/:id/return (Idempotency-Key) {reason} — bên gửi nhận lại phần còn ở kho Đang chuyển (kiểm tra 13/12). | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/counts/due` | 'count.view' |  | GET /api/v1/inventory/counts/due?warehouseId= — hôm nay đếm kệ nào, mã nào. | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/counts` | 'count.create' | createCountDto | POST /api/v1/inventory/counts (Idempotency-Key) — mở phiên kiểm kê. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/inventory/counts/:id` | 'count.view' |  |  | inventory/controllers/inventory.controller.ts |
| PUT | `/api/v1/inventory/counts/:id/entries` | 'count.create' | countEntryDto | PUT /api/v1/inventory/counts/:id/entries — ghi số đếm / danh sách xe đã quét. | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/counts/:id/submit` | 'count.complete' |  | POST /api/v1/inventory/counts/:id/submit — gửi; lệch thì chờ quản lý duyệt. | inventory/controllers/inventory.controller.ts |
| POST | `/api/v1/inventory/counts/:id/decision` | 'approve.manager' | decideCountDto | POST /api/v1/inventory/counts/:id/decision — quản lý duyệt (ghi Điều chỉnh kho) hoặc không duyệt. | inventory/controllers/inventory.controller.ts |
| GET | `/api/v1/opening` | 'opening.manage' |  | GET /api/v1/opening — phần nào đã nhập, xe DMS chưa có trên PM, ngày bắt đầu dùng. | opening/controllers/opening.controller.ts |
| POST | `/api/v1/opening/parts` | 'opening.manage' |  | POST /api/v1/opening/parts?warehouseId= (file Hàng hóa KiotViet) — xem trước. | opening/controllers/opening.controller.ts |
| POST | `/api/v1/opening/customers` | 'opening.manage' |  | POST /api/v1/opening/customers (file Khách hàng KiotViet) — xem trước. | opening/controllers/opening.controller.ts |
| POST | `/api/v1/opening/vehicles` | 'opening.manage' | openingVehiclesDto | POST /api/v1/opening/vehicles — xe trong file Kho Xe máy điện DMS chưa có trên PM (xem trước). | opening/controllers/opening.controller.ts |
| POST | `/api/v1/opening/cash` | 'opening.manage' | openingCashDto |  | opening/controllers/opening.controller.ts |
| GET | `/api/v1/opening/:id` | 'opening.manage' |  |  | opening/controllers/opening.controller.ts |
| POST | `/api/v1/opening/:id/post` | 'opening.manage' |  | POST /api/v1/opening/:id/post (Idempotency-Key) — ghi chứng từ đầu kỳ. | opening/controllers/opening.controller.ts |
| POST | `/api/v1/opening/:id/discard` | 'opening.manage' |  |  | opening/controllers/opening.controller.ts |
| POST | `/api/v1/opening/:id/cancel` | 'opening.manage' | openingCancelDto | POST /api/v1/opening/:id/cancel (Idempotency-Key) — hủy phần đầu kỳ đã ghi (đảo chứng từ OB) để nhập lại. | opening/controllers/opening.controller.ts |
| POST | `/api/v1/opening/go-live` | 'opening.manage' | goLiveDto | POST /api/v1/opening/go-live — ngày bắt đầu dùng PM (bật cảnh báo "chỉ có trên DMS" từ ngày này). | opening/controllers/opening.controller.ts |
| POST | `/api/v1/photos` | BRANCH_MEMBER |  | POST /api/v1/photos (multipart, ô `file`) | photos/controllers/photos.controller.ts |
| GET | `/api/v1/photos/:id` | BRANCH_MEMBER |  | GET /api/v1/photos/:id — chỉ ảnh của chi nhánh đang chọn. | photos/controllers/photos.controller.ts |
| POST | `/api/v1/auth/login` | công khai |  | POST /api/v1/auth/login | platform/controllers/auth.controller.ts |
| POST | `/api/v1/auth/login/totp` | công khai |  | POST /api/v1/auth/login/totp — W51: bước 2 (mã 6 số). | platform/controllers/auth.controller.ts |
| POST | `/api/v1/auth/pin-login` | công khai |  | POST /api/v1/auth/pin-login — W51: đăng nhập nhanh bằng PIN trên máy đã ghi nhớ. | platform/controllers/auth.controller.ts |
| POST | `/api/v1/auth/refresh` | công khai |  | POST /api/v1/auth/refresh — W51: lấy token mới bằng mã làm mới trong cookie. | platform/controllers/auth.controller.ts |
| POST | `/api/v1/auth/totp/setup` | chỉ cần đăng nhập |  | POST /api/v1/auth/totp/setup — W51: tạo khóa 2 bước, trả địa chỉ để quét mã QR. | platform/controllers/auth.controller.ts |
| POST | `/api/v1/auth/totp/enable` | chỉ cần đăng nhập |  | POST /api/v1/auth/totp/enable { code } — W51: bật 2 bước. | platform/controllers/auth.controller.ts |
| POST | `/api/v1/auth/devices` | chỉ cần đăng nhập |  | POST /api/v1/auth/devices { pin } — W51: ghi nhớ máy này, đặt PIN. | platform/controllers/auth.controller.ts |
| POST | `/api/v1/auth/devices/:id/forget` | chỉ cần đăng nhập |  | POST /api/v1/auth/devices/:id/forget — W51: bỏ ghi nhớ máy (của chính mình). | platform/controllers/auth.controller.ts |
| POST | `/api/v1/auth/logout` | chỉ cần đăng nhập |  | POST /api/v1/auth/logout — W41: phiên này hết hiệu lực, ghi Lịch sử thao tác. | platform/controllers/auth.controller.ts |
| GET | `/api/v1/auth/me` | chỉ cần đăng nhập |  | GET /api/v1/auth/me — người dùng và chi nhánh, quyền. | platform/controllers/auth.controller.ts |
| POST | `/api/v1/auth/change-password` | chỉ cần đăng nhập |  | POST /api/v1/auth/change-password | platform/controllers/auth.controller.ts |
| GET | `/api/v1/settings/branches` | 'branch.update' |  | GET /api/v1/settings/branches — mọi chi nhánh của công ty, kể cả đã ngừng. | platform/controllers/branches.controller.ts |
| POST | `/api/v1/settings/branches` | 'branch.update' | branchDto | POST /api/v1/settings/branches { dealerCode, name, hasWorkshop, cashHandoverMethod? } | platform/controllers/branches.controller.ts |
| PUT | `/api/v1/settings/branches/:id` | 'branch.update' | branchDto | PUT /api/v1/settings/branches/:id { dealerCode, name, hasWorkshop, cashHandoverMethod? } | platform/controllers/branches.controller.ts |
| PUT | `/api/v1/settings/branches/:id/active` | 'branch.update' | branchActiveDto | PUT /api/v1/settings/branches/:id/active { active } — ngừng hoạt động / mở lại. | platform/controllers/branches.controller.ts |
| GET | `/api/v1/health/live` | công khai |  | GET /api/v1/health/live — W51 vòng 7 (6.10): tiến trình còn chạy (không chạm CSDL). Docker dùng để biết có cần khởi động lại. | platform/controllers/health.controller.ts |
| GET | `/api/v1/health/ready` | công khai |  | GET /api/v1/health/ready — W51 vòng 7 (6.10): sẵn sàng nhận khách: CSDL trả lời, đủ migration của bản mã này, không đang tắt. Chưa sẵn sàng → 503 kèm lý do tiếng Việt. | platform/controllers/health.controller.ts |
| GET | `/api/v1/health/stats` | công khai |  | GET /api/v1/health/stats — W51 vòng 7 (6.11): tỉ lệ lỗi 5xx, p95 trong 5 phút và câu báo vượt ngưỡng (theo-doi.sh đọc). Chỉ từ chính máy chủ. | platform/controllers/health.controller.ts |
| GET | `/api/v1/health` | công khai |  |  | platform/controllers/health.controller.ts |
| GET | `/api/v1/health/metrics` | công khai |  | GET /api/v1/health/metrics — W51 vòng 4 (tiêu chí 6.5): chỉ số Prometheus; chỉ gọi được từ chính máy chủ (curl, giám sát). | platform/controllers/health.controller.ts |
| GET | `/api/v1/settings/history/meta` | 'audit.view' |  | GET /api/v1/settings/history/meta — danh sách nhân viên, chi nhánh, tính năng, thao tác để lọc. | platform/controllers/settings.controller.ts |
| GET | `/api/v1/settings/history` | 'audit.view' |  | GET /api/v1/settings/history?from=&to=&users=&features=&ops=&branches=&q=&limit= | platform/controllers/settings.controller.ts |
| POST | `/api/v1/settings/history/export` | 'audit.view' |  | POST /api/v1/settings/history/export — mọi dòng theo bộ lọc (tối đa 5.000), ghi một dòng "Xuất file". | platform/controllers/settings.controller.ts |
| GET | `/api/v1/settings/book-lock` | 'book_lock.view' |  | GET /api/v1/settings/book-lock — ngày khóa sổ của công ty (ai xem chứng từ cũng xem được, để biết vì sao bị chặn). | platform/controllers/settings.controller.ts |
| PUT | `/api/v1/settings/book-lock` | 'book_lock.update' | bookLockDto | PUT /api/v1/settings/book-lock — đặt / bỏ khóa sổ (chỉ người quản lý công ty, chi nhánh). | platform/controllers/settings.controller.ts |
| GET | `/api/v1/staff/meta` | 'user.view' |  |  | platform/controllers/staff.controller.ts |
| GET | `/api/v1/staff/sellers` | BRANCH_MEMBER |  | W34: nhân viên đang làm ở chi nhánh, để chọn người bán trên đơn. | platform/controllers/staff.controller.ts |
| GET | `/api/v1/staff/users` | 'user.view' |  |  | platform/controllers/staff.controller.ts |
| POST | `/api/v1/staff/users` | 'user.create' | staffCreateDto |  | platform/controllers/staff.controller.ts |
| PUT | `/api/v1/staff/users/:id/roles` | 'user.update' | staffRolesDto |  | platform/controllers/staff.controller.ts |
| PUT | `/api/v1/staff/users/:id/profile` | 'user.update' | staffProfileDto | PUT /api/v1/staff/users/:id/profile — W38: hồ sơ (SĐT, email, ngày sinh, chức danh…). | platform/controllers/staff.controller.ts |
| POST | `/api/v1/staff/users/:id/active` | 'user.update' | staffActiveDto |  | platform/controllers/staff.controller.ts |
| POST | `/api/v1/staff/users/:id/password` | 'user.update' | staffPasswordDto |  | platform/controllers/staff.controller.ts |
| PUT | `/api/v1/staff/users/:id/scope` | 'user.update' | staffScopeDto | PUT /api/v1/staff/users/:id/scope — W41: cờ dữ liệu (giao dịch, khách của nhân viên khác) và khung giờ đăng nhập. | platform/controllers/staff.controller.ts |
| GET | `/api/v1/staff/users/:id/sessions` | 'user.view' |  | GET /api/v1/staff/users/:id/sessions — W41: thiết bị đăng nhập. | platform/controllers/staff.controller.ts |
| POST | `/api/v1/staff/users/:id/sessions/revoke` | 'user.update' | sessionRevokeDto | POST /api/v1/staff/users/:id/sessions/revoke — W41: đăng xuất một thiết bị (sessionId) hoặc mọi thiết bị. | platform/controllers/staff.controller.ts |
| GET | `/api/v1/staff/roles` | 'user.view' |  |  | platform/controllers/staff.controller.ts |
| POST | `/api/v1/staff/roles` | 'user.create' | roleSaveDto |  | platform/controllers/staff.controller.ts |
| PUT | `/api/v1/staff/roles/:id` | 'user.update' | roleSaveDto |  | platform/controllers/staff.controller.ts |
| GET | `/api/v1/staff/log` | 'audit.view' |  |  | platform/controllers/staff.controller.ts |
| POST | `/api/v1/pos/sales` | 'invoice.create' | createSaleDto | POST /api/v1/pos/sales (Idempotency-Key) — bán, thu tiền vào ca. | pos/controllers/pos.controller.ts |
| POST | `/api/v1/pos/sales/:id/return` | 'return.create' | saleReturnDto | POST /api/v1/pos/sales/:id/return (Idempotency-Key) — khách trả lại một phần; nhân viên cần quản lý duyệt. | pos/controllers/pos.controller.ts |
| GET | `/api/v1/pos/sales` | 'invoice.view' |  |  | pos/controllers/pos.controller.ts |
| GET | `/api/v1/pos/sales/:id` | 'invoice.view' |  | GET /api/v1/pos/sales/:id — W27: chi tiết hóa đơn bán đồ. | pos/controllers/pos.controller.ts |
| POST | `/api/v1/pos/sales/:id/cancel` | 'invoice.cancel' | cancelDto | POST /api/v1/pos/sales/:id/cancel (Idempotency-Key) — hủy = chứng từ đảo, trả tiền ra ca người hủy. | pos/controllers/pos.controller.ts |
| PATCH | `/api/v1/pos/sales/:id/invoice` | 'invoice.update_extra' | invoiceDto | PATCH /api/v1/pos/sales/:id/invoice — ghi số hóa đơn điện tử. | pos/controllers/pos.controller.ts |
| GET | `/api/v1/purchasing/suggestions` | 'purchase_order.view' |  | GET /api/v1/purchasing/suggestions — Gợi ý đặt phụ tùng (số DMS + số PM tính từ tồn thật). | purchasing/controllers/purchasing.controller.ts |
| GET | `/api/v1/purchasing/vehicle-suggestions` | 'purchase_order.view' |  | GET /api/v1/purchasing/vehicle-suggestions — báo cáo Gợi ý đặt xe. | purchasing/controllers/purchasing.controller.ts |
| GET | `/api/v1/purchasing/orders` | 'purchase_order.view' |  |  | purchasing/controllers/purchasing.controller.ts |
| POST | `/api/v1/purchasing/orders` | 'purchase_order.create' | createPurchaseDto | POST /api/v1/purchasing/orders (Idempotency-Key) — lập phiếu đặt phụ tùng. | purchasing/controllers/purchasing.controller.ts |
| POST | `/api/v1/purchasing/orders/:id/file` | 'purchase_order.export' |  | POST /api/v1/purchasing/orders/:id/file — Tạo file đặt (Excel nhập vào DMS). W17: POST vì lần đầu đổi phiếu sang "chờ ghép PO". | purchasing/controllers/purchasing.controller.ts |
| GET | `/api/v1/purchasing/orders/:id/po-candidates` | 'purchase_order.update' |  | GET /purchasing/orders/:id/po-candidates — W22: PO chưa ghép trong file POSO (chọn để ghép tay). | purchasing/controllers/purchasing.controller.ts |
| POST | `/api/v1/purchasing/orders/:id/link` | 'purchase_order.update' | z | POST /purchasing/orders/:id/link {dmsPoNo} — W22: ghép tay với PO chọn từ file POSO (không gõ mã). | purchasing/controllers/purchasing.controller.ts |
| POST | `/api/v1/purchasing/orders/:id/cancel` | 'purchase_order.cancel' | cancelDto |  | purchasing/controllers/purchasing.controller.ts |
| GET | `/api/v1/suppliers` | 'supplier.view', 'receipt.create', 'purchase_order.create' |  |  | purchasing/controllers/suppliers.controller.ts |
| POST | `/api/v1/suppliers` | 'supplier.create' | supplierDto |  | purchasing/controllers/suppliers.controller.ts |
| PUT | `/api/v1/suppliers/:id` | 'supplier.update' | supplierDto |  | purchasing/controllers/suppliers.controller.ts |
| GET | `/api/v1/suppliers/:id/ledger` | 'supplier_debt.view' |  |  | purchasing/controllers/suppliers.controller.ts |
| GET | `/api/v1/receiving/vehicles/:vin` | 'receipt.create' |  | GET /api/v1/receiving/vehicles/:vin — quét số khung: xe thuộc DO nào, số máy, pin. | receiving/controllers/receiving.controller.ts |
| POST | `/api/v1/receiving/vehicles` | 'receipt.create' | receiveVehiclesDto | POST /api/v1/receiving/vehicles (Idempotency-Key) — Nhận các xe vừa quét. | receiving/controllers/receiving.controller.ts |
| GET | `/api/v1/receiving/receipts` | 'receipt.view' |  | GET /api/v1/receiving/receipts — W31: danh sách phiếu nhập hàng (mới trước). | receiving/controllers/receiving.controller.ts |
| POST | `/api/v1/receiving/receipts/:id/cancel` | 'receipt.cancel' | cancelStockDocDto | POST /api/v1/receiving/receipts/:id/cancel (Idempotency-Key) — W45: hủy phiếu nhập (đảo chứng từ GRN). | receiving/controllers/receiving.controller.ts |
| POST | `/api/v1/receiving/lines/:id/cost` | 'receipt.create' | setStubCostDto | POST /api/v1/receiving/lines/:id/cost (Idempotency-Key) — W52: gõ giá nhập cho xe đang "nhận tạm" (không chờ file DO). | receiving/controllers/receiving.controller.ts |
| GET | `/api/v1/receiving/dos` | 'receipt.view' |  | GET /api/v1/receiving/dos — đơn giao hàng phụ tùng, pin, phụ kiện đang về. | receiving/controllers/receiving.controller.ts |
| POST | `/api/v1/receiving/dos/:doNo` | 'receipt.create' | receiveDoDto | POST /api/v1/receiving/dos/:doNo (Idempotency-Key) — Nhận đủ, hoặc chỉ gửi dòng lệch. | receiving/controllers/receiving.controller.ts |
| POST | `/api/v1/receiving/manual` | 'receipt.create' | receiveManualDto | POST /api/v1/receiving/manual (Idempotency-Key) — nhập hàng ngoài VinFast. | receiving/controllers/receiving.controller.ts |
| GET | `/api/v1/reports/daily` | 'report.daily' |  | GET /api/v1/reports/daily?day=YYYY-MM-DD — báo cuối ngày để so với KiotViet khi chạy song song. | reports/controllers/reports.controller.ts |
| GET | `/api/v1/reports/dashboard` | 'dashboard.view' |  | GET /api/v1/reports/dashboard?from=&to=&all=1 — W26: Tổng quan (all=1: mọi chi nhánh người dùng được xem tiền). | reports/controllers/reports.controller.ts |
| GET | `/api/v1/reports/invoices` | 'invoice.view' |  | GET /api/v1/reports/invoices — W27: mọi hóa đơn (xe, bán đồ, sửa chữa) của chi nhánh, tìm theo mọi thông tin trên hóa đơn. | reports/controllers/reports.controller.ts |
| GET | `/api/v1/reports/invoices/:kind/:id/print` | 'invoice.view' |  | GET /api/v1/reports/invoices/:kind/:id/print — W51: số liệu bản in hóa đơn (58 mm, 80 mm, A5, A4), lấy từ chứng từ đã lưu. | reports/controllers/reports.controller.ts |
| GET | `/api/v1/reports/einvoice/pending` | 'invoice.update_extra' |  | GET /api/v1/reports/einvoice/pending?from=&to=&all=1 — W51: đơn chưa có số hóa đơn điện tử (mặc định 7 ngày gần nhất). | reports/controllers/reports.controller.ts |
| POST | `/api/v1/reports/einvoice/export` | 'invoice.update_extra' | einvoiceExportDto | POST /api/v1/reports/einvoice/export — W51: file Excel cho phần mềm hóa đơn điện tử (mẫu chung mọi nhà cung cấp). | reports/controllers/reports.controller.ts |
| POST | `/api/v1/reports/einvoice/import` | 'invoice.update_extra' |  | POST /api/v1/reports/einvoice/import (file) — W51: file phần mềm HĐĐT trả về (Mã tham chiếu + Số hóa đơn) → ghi số cho từng đơn. | reports/controllers/reports.controller.ts |
| GET | `/api/v1/reports/vat-listing` | 'report.daily' |  | GET /api/v1/reports/vat-listing?from=&to=&format=xlsx — W51 vòng 4: bảng kê hóa đơn bán ra theo thuế suất (khai thuế). | reports/controllers/reports.controller.ts |
| GET | `/api/v1/reports/month-close` | 'report.daily' |  | GET /api/v1/reports/month-close?month=YYYY-MM&format=xlsx — W51 vòng 7: đối chiếu cuối tháng (tồn kho, công nợ, quỹ, sổ cân, số khung). | reports/controllers/reports.controller.ts |
| POST | `/api/v1/reports/self-check` | 'report.daily' |  | POST /api/v1/reports/self-check — W51 vòng 4: chạy tự đối soát sổ ngay (máy chủ cũng tự chạy mỗi 6 giờ). | reports/controllers/reports.controller.ts |
| GET | `/api/v1/reports/invoices/sellers` | 'invoice.view' |  |  | reports/controllers/reports.controller.ts |
| GET | `/api/v1/reports/morning` | 'report.morning' |  |  | reports/controllers/reports.controller.ts |
| GET | `/api/v1/shop/branches` | công khai |  |  | shop/controllers/shop.controller.ts |
| GET | `/api/v1/shop/vehicles` | công khai |  |  | shop/controllers/shop.controller.ts |
| GET | `/api/v1/shop/consent` | công khai |  |  | shop/controllers/shop.controller.ts |
| POST | `/api/v1/shop/leads` | công khai | shopLeadDto | POST /shop/leads — khách để lại thông tin (tư vấn / lái thử / giữ xe). | shop/controllers/shop.controller.ts |
| GET | `/api/v1/shop/listings` | 'shop.view' |  |  | shop/controllers/shop.controller.ts |
| PUT | `/api/v1/shop/listings` | 'shop.update' | shopListingDto |  | shop/controllers/shop.controller.ts |
| GET | `/api/v1/online-leads` | 'lead.view' |  |  | shop/controllers/shop.controller.ts |
| POST | `/api/v1/online-leads/:id/claim` | 'lead.update' |  |  | shop/controllers/shop.controller.ts |
| POST | `/api/v1/online-leads/:id/status` | 'lead.update' | leadUpdateDto |  | shop/controllers/shop.controller.ts |
| POST | `/api/v1/online-leads/:id/convert` | 'lead.update' |  |  | shop/controllers/shop.controller.ts |
| POST | `/api/v1/vehicle-sales` | 'vehicle_sale.create' | createVehicleSaleDto | POST /api/v1/vehicle-sales (Idempotency-Key) — chốt đơn khi khách ngồi tại bàn; thu cọc vào ca nếu có. | vehicle-sales/controllers/vehicle-sales.controller.ts |
| GET | `/api/v1/vehicle-sales` | 'vehicle_sale.view' |  |  | vehicle-sales/controllers/vehicle-sales.controller.ts |
| GET | `/api/v1/vehicle-sales/stock` | 'vehicle_sale.view' |  | GET /api/v1/vehicle-sales/stock?productCode= — W25: xe còn trong kho chi nhánh, chưa ghép đơn (lọc theo dòng xe + màu ở màn bán). | vehicle-sales/controllers/vehicle-sales.controller.ts |
| GET | `/api/v1/vehicle-sales/stock-branches` | 'vehicle_sale.view' |  | GET /api/v1/vehicle-sales/stock-branches?branch=all/<id chi nhánh> — W46: màn Tìm xe xem xe ở các chi nhánh cùng cửa hàng. | vehicle-sales/controllers/vehicle-sales.controller.ts |
| GET | `/api/v1/vehicle-sales/vf-programs` | 'vehicle_sale.view' |  | GET /api/v1/vehicle-sales/vf-programs?productCode=&date= — W25: chương trình giảm giá VinFast áp được cho mã xe vào ngày lấy giá. | vehicle-sales/controllers/vehicle-sales.controller.ts |
| GET | `/api/v1/vehicle-sales/:id` | 'vehicle_sale.view' |  |  | vehicle-sales/controllers/vehicle-sales.controller.ts |
| GET | `/api/v1/vehicle-sales/:id/dms-copy` | 'vehicle_sale.view' |  | GET /api/v1/vehicle-sales/:id/dms-copy — bảng chép sang form Tạo mới Đơn hàng XMĐ & Pin. | vehicle-sales/controllers/vehicle-sales.controller.ts |
| POST | `/api/v1/vehicle-sales/:id/payments` | 'vehicle_sale.collect' | payDto | POST /api/v1/vehicle-sales/:id/payments (Idempotency-Key) — thu thêm cọc / tiền xe. | vehicle-sales/controllers/vehicle-sales.controller.ts |
| GET | `/api/v1/vehicle-sales/:id/vin-candidates` | 'vehicle_sale.update' |  | GET /api/v1/vehicle-sales/:id/vin-candidates — W24: xe đúng mã trong kho để chọn (số khung, số máy, kho). | vehicle-sales/controllers/vehicle-sales.controller.ts |
| POST | `/api/v1/vehicle-sales/:id/attachments` | 'vehicle_sale.update' | vehicleAttachmentDto | POST /api/v1/vehicle-sales/:id/attachments {ref, name} — W24: gắn tài liệu chương trình VinFast. | vehicle-sales/controllers/vehicle-sales.controller.ts |
| POST | `/api/v1/vehicle-sales/:id/vin` | 'vehicle_sale.update' | vinDto | POST /api/v1/vehicle-sales/:id/vin — ghép số khung (quét). | vehicle-sales/controllers/vehicle-sales.controller.ts |
| POST | `/api/v1/vehicle-sales/:id/installment` | 'vehicle_sale.update' | setInstallmentDto | POST /api/v1/vehicle-sales/:id/installment {installment: {...} / null} — W47: đổi trả thẳng / trả góp trên đơn chưa giao. | vehicle-sales/controllers/vehicle-sales.controller.ts |
| POST | `/api/v1/vehicle-sales/:id/approve` | 'approve.manager' |  | POST /api/v1/vehicle-sales/:id/approve — quản lý duyệt ưu đãi vượt ngưỡng (trên điện thoại). | vehicle-sales/controllers/vehicle-sales.controller.ts |
| POST | `/api/v1/vehicle-sales/:id/deliver` | 'vehicle_sale.deliver' | handoverDto | POST /api/v1/vehicle-sales/:id/deliver (Idempotency-Key) — bàn giao: checklist, ảnh, chữ ký → xuất kho xe. | vehicle-sales/controllers/vehicle-sales.controller.ts |
| POST | `/api/v1/vehicle-sales/:id/return-delivery` | 'vehicle_sale.cancel' | z | POST /api/v1/vehicle-sales/:id/return-delivery (Idempotency-Key) — nhận lại xe đã giao (W10): đảo chứng từ BX, đơn về "đã ghép số khung". | vehicle-sales/controllers/vehicle-sales.controller.ts |
| POST | `/api/v1/vehicle-sales/:id/cancel` | 'vehicle_sale.cancel' | cancelDto | POST /api/v1/vehicle-sales/:id/cancel (Idempotency-Key) — hủy đơn chưa giao, hoàn tiền hoặc giữ cọc. | vehicle-sales/controllers/vehicle-sales.controller.ts |
| GET | `/api/v1/vf-ledger` | 'vf_ledger.view' |  | GET /vf-ledger?period=11/2026 — số đầu kỳ, phát sinh, cuối kỳ từng tài khoản + chi tiết. | vf-ledger/controllers/vf-ledger.controller.ts |
| GET | `/api/v1/vf-ledger/open` | 'vf_ledger.view' |  |  | vf-ledger/controllers/vf-ledger.controller.ts |
| GET | `/api/v1/vf-ledger/pending` | 'vf_ledger.view' |  |  | vf-ledger/controllers/vf-ledger.controller.ts |
| GET | `/api/v1/vf-ledger/export` | 'vf_ledger.export' |  | GET /vf-ledger/export?period= — Excel chung để nhập sang phần mềm kế toán (Q7). | vf-ledger/controllers/vf-ledger.controller.ts |
| POST | `/api/v1/vf-ledger/warranty/:no/book` | 'vf_ledger.update' |  | POST /vf-ledger/warranty/:dmsWcNo/book (Idempotency-Key) — ĐXBH VinFast đã duyệt: ghi VinFast nợ (BV). | vf-ledger/controllers/vf-ledger.controller.ts |
| POST | `/api/v1/vf-ledger/warranty/:no/rebook` | 'vf_ledger.update' | z | POST /vf-ledger/warranty/:dmsWcNo/rebook (Idempotency-Key) — W21: VinFast khóa / đổi số duyệt sau khi đã ghi sổ: hủy BV cũ, ghi lại theo DMS. | vf-ledger/controllers/vf-ledger.controller.ts |
| POST | `/api/v1/vf-payments` | 'vf_ledger.update' | vfPaymentDto | POST /vf-payments (Idempotency-Key) — VinFast trả tiền / trả VinFast / bù trừ (TV). | vf-ledger/controllers/vf-ledger.controller.ts |
| POST | `/api/v1/vf-payments/:docId/cancel` | 'vf_ledger.update' | z | POST /vf-payments/:docId/cancel (Idempotency-Key) {reason} — hủy phiếu tiền với VinFast ghi nhầm (quản lý). | vf-ledger/controllers/vf-ledger.controller.ts |
| POST | `/api/v1/vf-recons` | 'vf_ledger.update' | vfReconDto | POST /vf-recons — dán bảng Đối soát công nợ phải thu (DMS) → so từng dòng, soạn câu trả lời. | vf-ledger/controllers/vf-ledger.controller.ts |
| GET | `/api/v1/vf-recons` | 'vf_ledger.view' |  |  | vf-ledger/controllers/vf-ledger.controller.ts |
| GET | `/api/v1/vf-recons/:id` | 'vf_ledger.view' |  |  | vf-ledger/controllers/vf-ledger.controller.ts |
| POST | `/api/v1/vf-recons/:id/answered` | 'vf_ledger.update' | z | POST /vf-recons/:id/answered {agree} — người làm đã bấm Đồng ý / Không đồng ý trên DMS. | vf-ledger/controllers/vf-ledger.controller.ts |
| GET | `/api/v1/workshop/warranty/vehicles/:vin` | 'ro.view' |  | GET /api/v1/workshop/warranty/vehicles/:vin?odometer= — xe còn hạn bảo hành không. | workshop/controllers/warranty.controller.ts |
| GET | `/api/v1/workshop/warranty/policies` | 'ro.view' |  |  | workshop/controllers/warranty.controller.ts |
| POST | `/api/v1/workshop/warranty/policies` | 'service_catalog.update' | wtyPolicyDto |  | workshop/controllers/warranty.controller.ts |
| PUT | `/api/v1/workshop/warranty/items/:productCode` | 'service_catalog.update' | excludedDto | PUT /api/v1/workshop/warranty/items/:productCode — đánh dấu hạng mục không được bảo hành. | workshop/controllers/warranty.controller.ts |
| POST | `/api/v1/workshop/repair-orders/:id/warranty-parts` | 'ro.tech' | wtyPartDto | POST /api/v1/workshop/repair-orders/:id/warranty-parts (Idempotency-Key) — KTV quét phụ tùng cũ vào kho xác. | workshop/controllers/warranty.controller.ts |
| GET | `/api/v1/workshop/repair-orders/:id/warranty-claim` | 'ro.view' |  | GET /api/v1/workshop/repair-orders/:id/warranty-claim — hồ sơ ĐXBH tự gom + bảng chép, còn thiếu gì. | workshop/controllers/warranty.controller.ts |
| POST | `/api/v1/workshop/warranty/decisions` | 'approve.manager' | wtyDecisionDto | POST /api/v1/workshop/warranty/decisions (Idempotency-Key) — ĐXBH bị từ chối / duyệt thiếu: khách trả hay đại lý chịu. | workshop/controllers/warranty.controller.ts |
| GET | `/api/v1/workshop/reception` | 'ro.create' |  | GET /api/v1/workshop/reception?q=<số khung hoặc biển số> — khách cũ, lịch sử sửa (PM, DMS). | workshop/controllers/workshop.controller.ts |
| GET | `/api/v1/workshop/tech/jobs` | 'ro.tech' |  | GET /api/v1/workshop/tech/jobs — KTV: lệnh đang làm. | workshop/controllers/workshop.controller.ts |
| GET | `/api/v1/workshop/parts/jobs` | 'ro.parts' |  | GET /api/v1/workshop/parts/jobs — thủ kho: lệnh đang làm cần xuất / nhận trả phụ tùng. | workshop/controllers/workshop.controller.ts |
| GET | `/api/v1/workshop/templates` | 'ro.view' |  |  | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/templates` | 'service_catalog.update' | serviceTemplateDto |  | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/repair-orders` | 'ro.create' | createRoDto | POST /api/v1/workshop/repair-orders (Idempotency-Key) — lập lệnh (gói mẫu + dòng), giá tự ra. | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/quick` | 'ro.create' | roQuickDto | POST /api/v1/workshop/quick (Idempotency-Key) — W29: màn "Sửa chữa, bảo hành" gộp như Bán hàng (anh dặn bỏ các bước Tiếp nhận / Lệnh / Thợ / Xuất xưởng riêng). Một lần bấm: lập lệnh (Sửa chữa: khách t | workshop/controllers/workshop.controller.ts |
| GET | `/api/v1/workshop/repair-orders` | 'ro.view' |  |  | workshop/controllers/workshop.controller.ts |
| GET | `/api/v1/workshop/repair-orders/:id` | 'ro.view' |  |  | workshop/controllers/workshop.controller.ts |
| PUT | `/api/v1/workshop/repair-orders/:id/lines` | 'ro.update' | roLinesDto |  | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/repair-orders/:id/quote` | 'ro.update' |  | Báo giá (in/gửi khách). | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/repair-orders/:id/release` | 'ro.update' |  | Khách đồng ý → làm; mở bảng chép lần ngồi 1. | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/repair-orders/:id/issue` | 'ro.parts' | roIssueDto | POST /api/v1/workshop/repair-orders/:id/issue (Idempotency-Key) — thủ kho xuất phụ tùng theo lệnh. | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/repair-orders/:id/return` | 'ro.parts' | roIssueDto | POST /api/v1/workshop/repair-orders/:id/return (Idempotency-Key) — trả phụ tùng thừa. | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/repair-orders/:id/tech` | 'ro.tech' | techDto |  | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/repair-orders/:id/done` | 'ro.update' |  |  | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/repair-orders/:id/close` | 'ro.close' | roCloseDto | POST /api/v1/workshop/repair-orders/:id/close (Idempotency-Key) — thu tiền vào ca, đóng lệnh. | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/repair-orders/:id/reopen` | 'ro.reopen' | reasonDto | POST /api/v1/workshop/repair-orders/:id/reopen (Idempotency-Key) — mở lại lệnh đã đóng (W10): đảo chứng từ DV, tiền đã thu giữ làm tiền cọc. | workshop/controllers/workshop.controller.ts |
| POST | `/api/v1/workshop/repair-orders/:id/cancel` | 'ro.cancel' | cancelDto |  | workshop/controllers/workshop.controller.ts |
| GET | `/api/v1/workshop/repair-orders/:id/dms-copy` | 'ro.view' |  | GET /api/v1/workshop/repair-orders/:id/dms-copy?stage=open/return — bảng chép sang DMS (2 lần ngồi). | workshop/controllers/workshop.controller.ts |
