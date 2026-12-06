import { Module } from '@nestjs/common';
import type { Db } from '@vin/db';
import { DB } from '../../db.provider.js';
import { DMS_EVENTS } from '../../common/dms-events.provider.js';
import type { DmsEventBus } from '../../common/dms-events.js';
import { DmsGatewayController } from './controllers/dms-gateway.controller.js';
import { DmsImportService } from './services/dms-import.service.js';

@Module({
  controllers: [DmsGatewayController],
  providers: [{ provide: DmsImportService, inject: [DB, DMS_EVENTS], useFactory: (db: Db, bus: DmsEventBus) => new DmsImportService(db, bus) }],
  exports: [DmsImportService],
})
export class DmsGatewayModule {}
