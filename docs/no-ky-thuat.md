# Nợ kỹ thuật: hàm vượt ngưỡng độ phức tạp (W51 vòng 7, tiêu chí 4.14)

Ngưỡng (ESLint, mã chạy thật): `complexity` 30, `max-depth` 5, `max-params` 6, `max-lines` 1500 dòng / file.
Mã mới không được vượt. Các chỗ cũ dưới đây có dòng `eslint-disable-next-line ... nợ kỹ thuật` ngay trên hàm;
sửa hàm nào cho dưới ngưỡng thì xóa dòng đó và xóa dòng ở bảng (lint báo lỗi nếu dòng tắt luật không còn cần).

| File | Hàm | Luật | Độ phức tạp |
| --- | --- | --- | --- |
| `apps/api/src/modules/approvals/services/approval.service.ts` | requireApproval | complexity | 32 |
| `apps/api/src/modules/cash/services/cash.service.ts` | createCustomer | max-params |  |
| `apps/api/src/modules/cash/services/cash.service.ts` | recordPayments | complexity | 37 |
| `apps/api/src/modules/cash/services/cash.service.ts` | ? | complexity | 76 |
| `apps/api/src/modules/cash/services/cash.service.ts` | ? | complexity | 56 |
| `apps/api/src/modules/catalog/controllers/catalog.controller.ts` | list | max-params |  |
| `apps/api/src/modules/catalog/services/catalog.service.ts` | updateItem | max-params |  |
| `apps/api/src/modules/catalog/services/catalog.service.ts` | assertPriceDrops | max-params |  |
| `apps/api/src/modules/catalog/services/catalog.service.ts` | insertPrice | max-params |  |
| `apps/api/src/modules/catalog/services/products.service.ts` | listProducts | complexity | 36 |
| `apps/api/src/modules/claims/services/receivables.ts` | Function | complexity | 61 |
| `apps/api/src/modules/dms-gateway/services/dms-import.service.ts` | ? | complexity | 50 |
| `apps/api/src/modules/inventory/services/transfer.service.ts` | ? | complexity | 48 |
| `apps/api/src/modules/opening/services/opening.service.ts` | ? | complexity | 45 |
| `apps/api/src/modules/platform/services/auth.guard.ts` | canActivate | complexity | 37 |
| `apps/api/src/modules/pos/services/pos.service.ts` | ? | complexity | 62 |
| `apps/api/src/modules/pos/services/pos.service.ts` | ? | complexity | 58 |
| `apps/api/src/modules/receiving/services/receiving.service.ts` | scanVehicle | complexity | 33 |
| `apps/api/src/modules/receiving/services/receiving.service.ts` | ? | complexity | 34 |
| `apps/api/src/modules/reports/services/invoices.service.ts` | listInvoices | complexity | 31 |
| `apps/api/src/modules/vehicle-sales/services/vehicle-sale.service.ts` | ? | complexity | 80 |
| `apps/api/src/modules/vehicle-sales/services/vehicle-sale.service.ts` | ? | complexity | 55 |
| `apps/api/src/modules/vf-ledger/services/vf-ledger.service.ts` | ? | complexity | 50 |
| `apps/api/src/modules/workshop/services/warranty.service.ts` | ? | complexity | 32 |
| `apps/web/src/lib/api.ts` | api | complexity | 36 |
| `apps/web/src/screens/Cash.tsx` | Function | complexity | 51 |
| `apps/web/src/screens/Commissions.tsx` | Function | complexity | 37 |
| `apps/web/src/screens/Installments.tsx` | Function | complexity | 37 |
| `apps/web/src/screens/Installments.tsx` | Function | complexity | 33 |
| `apps/web/src/screens/Invoices.tsx` | Arrow function | complexity | 39 |
| `apps/web/src/screens/Pricing.tsx` | Function | complexity | 34 |
| `apps/web/src/screens/Products.tsx` | Arrow function | complexity | 36 |
| `apps/web/src/screens/Transfers.tsx` | Function | complexity | 34 |
| `apps/web/src/screens/VehicleSaleDetail.tsx` | Function | complexity | 48 |
| `apps/web/src/screens/VehicleSales.tsx` | Function | complexity | 207 |
| `apps/web/src/screens/VehicleSales.tsx` | ? | complexity | 32 |
| `apps/web/src/screens/Workshop.tsx` | Function | complexity | 45 |
| `apps/web/src/screens/WorkshopDesk.tsx` | Function | complexity | 49 |
