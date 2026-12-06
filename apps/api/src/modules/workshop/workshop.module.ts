import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { DMS_EVENTS } from '../../common/dms-events.provider.js';
import { dmsEventName, type DmsEventBus } from '../../common/dms-events.js';
import { matchLsc } from './dms/lsc.matcher.js';

/** Xưởng (QT-06). Bản đầu: chỉ bộ ghép LSC. Lệnh sửa chữa đầy đủ làm ở T10. */
@Module({})
export class WorkshopModule implements OnModuleInit {
  constructor(@Inject(DMS_EVENTS) private readonly bus: DmsEventBus) {}
  onModuleInit() {
    this.bus.on(dmsEventName('work_orders'), matchLsc);
  }
}
