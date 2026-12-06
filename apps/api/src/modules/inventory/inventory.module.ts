import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { DMS_EVENTS } from '../../common/dms-events.provider.js';
import { dmsEventName, type DmsEventBus } from '../../common/dms-events.js';
import { InventoryController } from './controllers/inventory.controller.js';
import { matchPartsStock, matchWarehouseScooters } from './dms/stock-compare.matcher.js';

/** T04 Kho: thẻ xe/pin, chuyển kho, kiểm kê, so tồn với DMS. */
@Module({ controllers: [InventoryController] })
export class InventoryModule implements OnModuleInit {
  constructor(@Inject(DMS_EVENTS) private readonly bus: DmsEventBus) {}
  onModuleInit() {
    this.bus.on(dmsEventName('warehouse_scooters'), matchWarehouseScooters);
    this.bus.on(dmsEventName('as_parts_stock'), matchPartsStock);
  }
}
