import type { z } from 'zod';
import { DomainError } from './domain-error.js';

const VIETNAMESE = /[À-ỹ]/;

/**
 * Kiểm dữ liệu gửi lên bằng zod dto (`@vin/shared`). Sai thì lỗi VALIDATION_FAILED: câu tiếng Việt đã viết trong dto
 * nếu có, không thì câu chung (không lộ chữ tiếng Anh của zod ra người dùng).
 */
export function parseBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body);
  if (!r.success) {
    const msg = r.error.issues.map((i) => i.message).find((m) => VIETNAMESE.test(m));
    throw new DomainError('VALIDATION_FAILED', msg ?? 'Thiếu hoặc sai thông tin');
  }
  return r.data;
}
