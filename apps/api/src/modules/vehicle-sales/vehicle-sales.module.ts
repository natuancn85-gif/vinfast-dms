import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { DMS_EVENTS } from '../../common/dms-events.provider.js';
import { dmsEventName, type DmsEventBus } from '../../common/dms-events.js';
import { VehicleSalesController } from './controllers/vehicle-sales.controller.js';
import { matchSalesOrders } from './dms/sales-order.matcher.js';

/** T08 Bán xe (QT-04). */
@Module({ controllers: [VehicleSalesController] })
export class VehicleSalesModule implements OnModuleInit {
  constructor(@Inject(DMS_EVENTS) private readonly bus: DmsEventBus) {}
  onModuleInit() {
    this.bus.on(dmsEventName('sales_orders_scooter'), matchSalesOrders);
  }
}
