import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { DMS_EVENTS } from '../../common/dms-events.provider.js';
import { dmsEventName, type DmsEventBus } from '../../common/dms-events.js';
import { CatalogController } from './controllers/catalog.controller.js';
import { ProductsController } from './controllers/products.controller.js';
import { CATALOG_SCREENS, matchCatalog } from './dms/catalog.matcher.js';

/** T03 Danh mục hàng hóa và bảng giá theo mã VinFast. */
@Module({ controllers: [CatalogController, ProductsController] })
export class CatalogModule implements OnModuleInit {
  constructor(@Inject(DMS_EVENTS) private readonly bus: DmsEventBus) {}
  onModuleInit() {
    for (const s of CATALOG_SCREENS) this.bus.on(dmsEventName(s), matchCatalog);
  }
}
