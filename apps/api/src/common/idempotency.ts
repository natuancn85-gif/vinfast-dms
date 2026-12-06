import { DomainError } from './domain-error.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Lệnh tạo chứng từ phải gửi header `Idempotency-Key` (uuid) = id chứng từ (00 mục 5). Gửi lại cùng khóa → trả kết quả cũ. */
export function idempotencyKey(headers: Record<string, string | string[] | undefined>): string {
  const k = headers['idempotency-key'];
  if (typeof k !== 'string' || !UUID.test(k)) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Thiếu mã chống gửi trùng (Idempotency-Key). Tải lại trang rồi thử lại.');
  return k.toLowerCase();
}
