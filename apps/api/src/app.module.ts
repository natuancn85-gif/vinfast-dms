import { Module } from '@nestjs/common';
import { DbModule } from './db.provider.js';
import { DmsEventsModule } from './common/dms-events.provider.js';
import { ClaimsModule } from './modules/claims/index.js';
import { DmsGatewayModule } from './modules/dms-gateway/index.js';
import { LedgerModule } from './modules/ledger/index.js';
import { PlatformModule } from './modules/platform/index.js';
import { WorkshopModule } from './modules/workshop/index.js';

@Module({ imports: [DbModule, PlatformModule, LedgerModule, DmsEventsModule, DmsGatewayModule, WorkshopModule, ClaimsModule] })
export class AppModule {}
