import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { productionConfigProblems } from './common/config-check.js';

// W51 vòng 7 (1.29): cấu hình thiếu / yếu thì không chạy.
const problems = productionConfigProblems();
if (problems.length) {
  console.error('Không khởi động máy chủ: cấu hình chưa an toàn.\n- ' + problems.join('\n- '));
  process.exit(1);
}

// Tiền là bigint: trả JSON dạng chuỗi để không mất số.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) {
  return this.toString();
};

const { AppModule } = await import('./app.module.js');
const app = await NestFactory.create(AppModule);
app.setGlobalPrefix('api/v1');
// W51 vòng 7 (6.9): SIGTERM / SIGINT (docker stop, cập nhật) → ngừng nhận yêu cầu mới, chờ yêu cầu đang chạy xong, đóng CSDL.
app.enableShutdownHooks(['SIGTERM', 'SIGINT']);
// W51 (chạy không Docker): LISTEN_HOST=127.0.0.1 để cổng API chỉ nhận từ chính máy (Caddy, Cloudflare Tunnel đứng trước); không đặt = mọi địa chỉ như cũ.
if (process.env.LISTEN_HOST) await app.listen(Number(process.env.PORT ?? 3100), process.env.LISTEN_HOST);
else await app.listen(Number(process.env.PORT ?? 3100));
console.log(`API chạy ở cổng ${process.env.PORT ?? 3100}`);
