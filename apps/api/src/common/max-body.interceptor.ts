import { type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { DomainError } from './domain-error.js';

/**
 * Chặn lần gửi file quá lớn TRƯỚC khi multer đọc vào bộ nhớ (kiểm tra 13/12, vòng 5, lỗi 8).
 * Đặt trước `FilesInterceptor` trong `@UseInterceptors`. Không có `Content-Length` (gửi kiểu chunked) cũng chặn:
 * trình duyệt luôn gửi độ dài khi tải file bằng form.
 */
export class MaxBodyInterceptor implements NestInterceptor {
  constructor(private readonly maxBytes: number) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const raw = req.headers['content-length'];
    const len = Number(Array.isArray(raw) ? raw[0] : raw);
    if (!Number.isFinite(len) || len <= 0) throw new DomainError('UPLOAD_LENGTH_REQUIRED', 'Lần gửi file thiếu độ dài: tải lại trang rồi gửi lại.', 411);
    if (len > this.maxBytes) throw new DomainError('UPLOAD_TOO_LARGE', `Lần gửi quá lớn (tối đa ${Math.floor(this.maxBytes / 1024 / 1024)} MB một lần): chia nhỏ rồi gửi nhiều lần.`, 413);
    return next.handle();
  }
}
