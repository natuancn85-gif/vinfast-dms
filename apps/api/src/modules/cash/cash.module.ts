import { Inject, Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Db } from '@vin/db';
import { DB } from '../../db.provider.js';
import { CashController } from './controllers/cash.controller.js';
import { encryptLegacyPii } from './services/pii-backfill.js';

/** T09 Quỹ: khách hàng, ca thu ngân, phiếu thu/chi, sổ quỹ, kết ca cả cửa hàng. */
@Module({ controllers: [CashController] })
export class CashModule implements OnApplicationBootstrap {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** W51 vòng 4: mã hóa số CCCD cũ còn lưu chữ thường (tiêu chí 1.25). */
  async onApplicationBootstrap() {
    const n = await encryptLegacyPii(this.db);
    if (n) console.log(`Đã mã hóa ${n} số CCCD lưu từ bản trước.`);
  }
}
