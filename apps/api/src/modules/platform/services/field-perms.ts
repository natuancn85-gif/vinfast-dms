/**
 * W42: quyền mức trường (tài liệu mục 2.10 + R11): ẩn trên giao diện VÀ chặn ở máy chủ.
 * Dùng ở màn bán quầy, bán xe (đơn giá / giảm giá / người bán), danh sách khách, NCC (số điện thoại).
 */
import { Decimal, hasPermission } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';

const nonZero = (x?: string | null) => !!x && !new Decimal(x).isZero();

/** Đơn bán (quầy hoặc xe): chọn bảng giá riêng, giảm giá, đổi người bán phải có ô tick tương ứng. */
export function assertSaleFields(perms: readonly string[], p: { userId: string; priceBookId?: string; discounts: (string | undefined)[]; sellerId?: string }) {
  if (p.priceBookId && !hasPermission(perms, 'pos.edit_price'))
    throw new DomainError('FORBIDDEN', 'Vai trò của bạn không được đổi đơn giá / bảng giá trên màn bán hàng.', 403);
  if (p.discounts.some(nonZero) && !hasPermission(perms, 'pos.edit_discount'))
    throw new DomainError('FORBIDDEN', 'Vai trò của bạn không được giảm giá trên màn bán hàng.', 403);
  if (p.sellerId && p.sellerId !== p.userId && !hasPermission(perms, 'pos.edit_seller'))
    throw new DomainError('FORBIDDEN', 'Vai trò của bạn không được đổi người bán.', 403);
}

/** Che số điện thoại: 0912345678 → 0912***678. */
export function maskPhone(v: string | null | undefined): string | null {
  if (!v) return v ?? null;
  const s = String(v);
  return s.length <= 6 ? '***' : `${s.slice(0, 4)}***${s.slice(-3)}`;
}

/** Che SĐT trong từng bản ghi (các cột phone, phone2…) khi không có quyền. */
export function maskPhones<T>(rows: T, can: boolean, keys: string[] = ['phone']): T {
  if (can) return rows;
  const one = (r: unknown) => {
    if (!r || typeof r !== 'object') return r;
    const o = { ...(r as Record<string, unknown>) };
    for (const k of keys) if (k in o && typeof o[k] === 'string') o[k] = maskPhone(o[k] as string);
    return o;
  };
  return (Array.isArray(rows) ? rows.map(one) : one(rows)) as T;
}
