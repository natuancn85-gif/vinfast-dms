import { Global, Module } from '@nestjs/common';
import { createDb } from '@vin/db';

export const DB = Symbol('DB');

@Global()
@Module({
  providers: [{ provide: DB, useFactory: () => createDb().db }],
  exports: [DB],
})
export class DbModule {}
