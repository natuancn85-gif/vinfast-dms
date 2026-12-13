/**
 * W42 (dò lỗ hổng lần 2): bộ lọc chung cho quyền mức trường — mọi câu trả lời API đi qua đây, nên SĐT khách / giá vốn
 * không lọt ra ở màn khác (đơn xe, hóa đơn, sổ quỹ, chép DMS, lệnh sửa chữa, phiếu kho…) khi vai trò không tick.
 *  - Không tick "Khách hàng: SĐT": che số ở các trường SĐT khách (cả dòng chép DMS "SĐT", "SĐT lái xe").
 *  - Không tick "Hàng hóa: giá vốn": xóa giá vốn, giá trị tồn, lợi nhuận; không tick "giá nhập": xóa giá nhập.
 * Nhà cung cấp (SĐT NCC có ô riêng), nhân viên, đăng nhập: không đụng. Tiền bảo hành / claim VinFast không phải giá vốn: không đụng.
 */
import { type CallHandler, type ExecutionContext, Inject, Injectable, type NestInterceptor } from '@nestjs/common';
import { ALL, hasPermission } from '@vin/shared';
import { from, mergeMap, type Observable } from 'rxjs';
import { AuthService } from './auth.service.js';
import { maskPhone } from './field-perms.js';

const PHONE_KEYS = new Set(['phone', 'subPhone', 'customerPhone', 'customerSubPhone', 'driverPhone']);
/** Dòng chép DMS { key, label, value }: che `value` khi key là SĐT. */
const DMS_PHONE_ROWS = new Set(['customerPhone', 'driverPhone']);
const COST_KEYS = new Set(['cost', 'cogs', 'costValue', 'avgCost', 'grossProfit', 'profit', 'margin', 'totalValue', 'stockValue', 'partsStockValueEndOfDay']);
const PURCHASE_KEYS = new Set(['unitCost', 'lastCost', 'wholesalePrice']);
/** Đường dẫn có trường `value` là giá trị tồn (giá vốn). */
// Kiểm tra 13/12 (vòng 4, lỗi 5): mọi lệnh trả về lệnh sửa chữa (sửa dòng, báo giá, cho làm, xong, đóng, mở lại, hủy, lập nhanh) đều che;
// riêng bảng chép DMS (`dms-copy`, dòng { key, label, value }) không phải giá vốn.
const VALUE_IS_COST = /\/api\/v1\/(inventory\/(transfers|issues)|workshop\/quick$|workshop\/repair-orders$|workshop\/repair-orders\/[^/]+$|workshop\/repair-orders\/[^/]+\/(issue|return|lines|quote|release|tech|done|close|reopen|cancel)$)/;
const VALUE_IS_PURCHASE = /\/api\/v1\/receiving\//;
const SKIP_PHONE = /\/api\/v1\/(suppliers|staff|auth|settings)(\/|\?|$)/;
const SKIP_COST = /\/api\/v1\/(vf-ledger|vf-payments|vf-recons|vf-receivables|claim-batches|claim-policies|gsm-claims|workshop\/warranty|workshop\/repair-orders\/[^/]+\/warranty-claim|commissions|auth|staff)(\/|\?|$)/;

interface Rules {
  phone: boolean;
  cost: boolean;
  purchase: boolean;
  valueCost: boolean;
  valuePurchase: boolean;
}

function walk(v: unknown, r: Rules, depth = 0): unknown {
  if (v === null || typeof v !== 'object' || depth > 12) return v;
  if (Array.isArray(v)) return v.map((x) => walk(x, r, depth + 1));
  if (Object.getPrototypeOf(v) !== Object.prototype) return v; // Date, Buffer, file…
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const dmsPhoneRow = r.phone && typeof o.key === 'string' && DMS_PHONE_ROWS.has(o.key) && 'value' in o;
  for (const [k, x] of Object.entries(o)) {
    if (r.phone && PHONE_KEYS.has(k) && typeof x === 'string') out[k] = maskPhone(x);
    else if (dmsPhoneRow && k === 'value' && typeof x === 'string') out[k] = maskPhone(x);
    else if (r.cost && COST_KEYS.has(k) && (typeof x === 'string' || typeof x === 'number')) out[k] = null;
    else if (r.purchase && PURCHASE_KEYS.has(k) && (typeof x === 'string' || typeof x === 'number')) out[k] = null;
    else if (k === 'value' && (r.valueCost || r.valuePurchase) && (typeof x === 'string' || typeof x === 'number')) out[k] = null;
    else out[k] = walk(x, r, depth + 1);
  }
  return out;
}

@Injectable()
export class FieldMaskInterceptor implements NestInterceptor {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<{ user?: { id: string }; branchId?: string; url?: string }>();
    return next.handle().pipe(
      mergeMap((body) =>
        from(
          (async () => {
            if (!req?.user?.id || !req.branchId || body === null || typeof body !== 'object') return body;
            const url = (req.url ?? '').split('?')[0]!;
            const perms = await this.auth.permsAt(req.user.id, req.branchId);
            if (perms.includes(ALL)) return body;
            const cost = !SKIP_COST.test(url) && !hasPermission(perms, 'product.cost');
            const purchase = !SKIP_COST.test(url) && !hasPermission(perms, 'product.purchase_price');
            const r: Rules = {
              phone: !SKIP_PHONE.test(url) && !hasPermission(perms, 'customer.phone'),
              cost,
              purchase,
              valueCost: cost && VALUE_IS_COST.test(url),
              valuePurchase: purchase && VALUE_IS_PURCHASE.test(url),
            };
            if (!r.phone && !r.cost && !r.purchase) return body;
            return walk(body, r);
          })(),
        ),
      ),
    );
  }
}
