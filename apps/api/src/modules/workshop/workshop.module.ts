import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { DMS_EVENTS } from '../../common/dms-events.provider.js';
import { dmsEventName, type DmsEventBus } from '../../common/dms-events.js';
import { WorkshopController } from './controllers/workshop.controller.js';
import { WarrantyController } from './controllers/warranty.controller.js';
import { matchLsc } from './dms/lsc.matcher.js';
import { matchWarranty } from './dms/warranty.matcher.js';

/** Xưởng W1 (QT-06, T10): lệnh, báo giá, xuất/trả phụ tùng theo lệnh, đóng lệnh thu tiền, bảng chép DMS; bộ ghép LSC. */
@Module({ controllers: [WorkshopController, WarrantyController] })
export class WorkshopModule implements OnModuleInit {
  constructor(@Inject(DMS_EVENTS) private readonly bus: DmsEventBus) {}
  onModuleInit() {
    this.bus.on(dmsEventName('work_orders'), matchLsc);
    this.bus.on(dmsEventName('work_orders'), matchWarranty);
    this.bus.on(dmsEventName('warranty_claims'), matchWarranty);
  }
}
