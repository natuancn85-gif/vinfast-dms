import { Inject, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import type { Db } from '@vin/db';
import { DB } from '../../db.provider.js';
import { ReportsController } from './controllers/reports.controller.js';
import { selfCheckAll } from './services/self-check.service.js';

/** Báo cáo (T17: báo cuối ngày khi chạy song song với KiotViet). W51 vòng 4: tự đối soát sổ định kỳ. */
@Module({ controllers: [ReportsController] })
export class ReportsModule implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  constructor(@Inject(DB) private readonly db: Db) {}

  onApplicationBootstrap() {
    const hours = Number(process.env.SELF_CHECK_HOURS ?? 6);
    if (!(hours > 0)) return;
    const run = () =>
      selfCheckAll(this.db)
        .then((n) => n && console.warn(`Tự đối soát: ${n} chỗ lệch (xem Cảnh báo lệch).`))
        .catch((e) => console.error('Tự đối soát lỗi', e));
    setTimeout(run, 60_000).unref();
    this.timer = setInterval(run, hours * 3600_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }
}
