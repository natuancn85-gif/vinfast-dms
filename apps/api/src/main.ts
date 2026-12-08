import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

// Tiền là bigint: trả JSON dạng chuỗi để không mất số.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) {
  return this.toString();
};

const app = await NestFactory.create(AppModule);
app.setGlobalPrefix('api/v1');
await app.listen(Number(process.env.PORT ?? 3100));
console.log(`API chạy ở cổng ${process.env.PORT ?? 3100}`);
