import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { currentRequestId } from './observability.js';

/** Lỗi nghiệp vụ: `code` cho máy, `message` tiếng Việt cho người dùng (quy ước 05 mục 3). */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
    /** Thông tin thêm cho màn hình, ví dụ `approval` (việc cần quản lý duyệt, để bấm "Xin duyệt"). */
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

/** Mọi lỗi trả `{ code, message }`. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<{ status: (n: number) => { json: (b: unknown) => void } }>();
    if (e instanceof DomainError) return res.status(e.status).json({ code: e.code, message: e.message, ...(e.extra ?? {}) });
    if (e instanceof HttpException) {
      const body = e.getResponse();
      if (typeof body === 'object' && body && 'code' in body) return res.status(e.getStatus()).json(body);
      return res.status(e.getStatus()).json({ code: 'HTTP_' + e.getStatus(), message: e.message });
    }
    // Hai người (hoặc hai lần bấm) đụng nhau trong CSDL: không phải lỗi hệ thống, làm lại là được.
    const pg = pgCode(e);
    if (pg === '23505' || pg === '40P01' || pg === '40001')
      return res.status(409).json({ code: 'CONCURRENT_CHANGE', message: 'Có người vừa làm cùng việc này cùng lúc. Tải lại trang, kiểm tra rồi làm lại nếu cần.' });
    // W17: ngày / số không hợp lệ lọt tới CSDL (30/02, ngày 31 tháng 4...): lỗi nhập, không phải lỗi hệ thống.
    if (pg === '22008' || pg === '22007' || pg === '22P02' || pg === '22003')
      return res.status(400).json({ code: 'VALIDATION_FAILED', message: 'Giá trị nhập không hợp lệ (ngày không có trên lịch hoặc số sai dạng).' });
    // W51 vòng 4 (tiêu chí 4.10): lỗi lạ ghi kèm mã yêu cầu; người dùng thấy mã để báo người kỹ thuật tra đúng dòng nhật ký.
    const ref = currentRequestId();
    console.error(JSON.stringify({ t: new Date().toISOString(), id: ref, level: 'error', error: e instanceof Error ? e.message : String(e), stack: e instanceof Error ? e.stack : undefined }));
    return res.status(500).json({ code: 'INTERNAL', message: `Có lỗi hệ thống, thử lại sau.${ref ? ` Mã tra cứu: ${ref.slice(0, 8)}` : ''}`, ref });
  }
}

/** Mã lỗi PostgreSQL (drizzle bọc lỗi gốc trong `cause`). */
export function pgCode(e: unknown): string | undefined {
  for (let x: unknown = e, i = 0; x && i < 4; x = (x as { cause?: unknown }).cause, i++) {
    const c = (x as { code?: unknown }).code;
    if (typeof c === 'string' && /^[0-9A-Z]{5}$/.test(c)) return c;
  }
  return undefined;
}
