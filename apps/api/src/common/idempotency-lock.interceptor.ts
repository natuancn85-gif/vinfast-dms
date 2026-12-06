import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { from, lastValueFrom, type Observable } from 'rxjs';

/**
 * Hai lần gửi cùng một Idempotency-Key cùng lúc (bấm hai lần, mạng chập chờn gửi lại) thì chạy lần lượt:
 * lần sau thấy chứng từ của lần trước và trả "đã có" thay vì báo lỗi. Máy chủ cửa hàng chạy một tiến trình API (00 mục 4);
 * chạy nhiều tiến trình thì vẫn còn khóa trong CSDL + ErrorFilter trả 409 thay cho lỗi hệ thống.
 */
@Injectable()
export class IdempotencyLockInterceptor implements NestInterceptor {
  private readonly running = new Map<string, Promise<unknown>>();

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const k = req?.headers?.['idempotency-key'];
    if (typeof k !== 'string' || !k) return next.handle();
    const key = k.toLowerCase();
    const before = this.running.get(key) ?? Promise.resolve();
    const mine = before.catch(() => undefined).then(() => lastValueFrom(next.handle(), { defaultValue: undefined }));
    const tail = mine.catch(() => undefined);
    this.running.set(key, tail);
    void tail.then(() => {
      if (this.running.get(key) === tail) this.running.delete(key);
    });
    return from(mine);
  }
}
