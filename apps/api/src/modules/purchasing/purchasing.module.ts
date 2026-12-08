import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { DMS_EVENTS } from '../../common/dms-events.provider.js';
import { dmsEventName, type DmsEventBus } from '../../common/dms-events.js';
import { PurchasingController } from './controllers/purchasing.controller.js';
import { SuppliersController } from './controllers/suppliers.controller.js';
import { matchPurchasing, PURCHASING_SCREENS } from './dms/purchasing.matcher.js';

/** T06 Đặt hàng: gợi ý đặt, file đặt phụ tùng một nút, theo dõi PO → POSO → DO → nhận. */
@Module({ controllers: [PurchasingController, SuppliersController] })
export class PurchasingModule implements OnModuleInit {
  constructor(@Inject(DMS_EVENTS) private readonly bus: DmsEventBus) {}
  onModuleInit() {
    for (const s of PURCHASING_SCREENS) this.bus.on(dmsEventName(s), matchPurchasing);
  }
}
