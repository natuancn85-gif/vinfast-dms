import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';

/** Lỗi nghiệp vụ: `code` cho máy, `message` tiếng Việt cho người dùng (quy ước 05 mục 3). */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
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
    if (e instanceof DomainError) return res.status(e.status).json({ code: e.code, message: e.message });
    if (e instanceof HttpException) {
      const body = e.getResponse();
      if (typeof body === 'object' && body && 'code' in body) return res.status(e.getStatus()).json(body);
      return res.status(e.getStatus()).json({ code: 'HTTP_' + e.getStatus(), message: e.message });
    }
    console.error(e);
    return res.status(500).json({ code: 'INTERNAL', message: 'Có lỗi hệ thống, thử lại sau.' });
  }
}
