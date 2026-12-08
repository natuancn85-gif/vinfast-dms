import { Global, Module } from '@nestjs/common';
import type { Db } from '@vin/db';
import { DB } from '../../db.provider.js';
import { PostingEngine } from './services/posting-engine.js';

export const POSTING_ENGINE = Symbol('POSTING_ENGINE');

/** Bộ ghi sổ dùng chung: module nghiệp vụ inject `POSTING_ENGINE`, không tự ghi bảng sổ. */
@Global()
@Module({
  providers: [{ provide: POSTING_ENGINE, inject: [DB], useFactory: (db: Db) => new PostingEngine(db) }],
  exports: [POSTING_ENGINE],
})
export class LedgerModule {}
