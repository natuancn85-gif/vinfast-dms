import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { DMS_EVENTS } from '../../common/dms-events.provider.js';
import { dmsEventName, type DmsEventBus } from '../../common/dms-events.js';
import { ReceivablesController } from './controllers/receivables.controller.js';
import { matchReceivables, RECEIVABLE_SCREENS } from './dms/receivables.matcher.js';

/** Claim VinFast. Phần A (T12A): bảng tiền VinFast còn nợ, chỉ đọc file DMS. */
@Module({ controllers: [ReceivablesController] })
export class ClaimsModule implements OnModuleInit {
  constructor(@Inject(DMS_EVENTS) private readonly bus: DmsEventBus) {}
  onModuleInit() {
    for (const s of RECEIVABLE_SCREENS) this.bus.on(dmsEventName(s), matchReceivables);
  }
}
