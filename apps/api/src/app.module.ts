import { Module } from '@nestjs/common';
import { DbModule } from './db.provider.js';
import { DmsEventsModule } from './common/dms-events.provider.js';
import { CashModule } from './modules/cash/index.js';
import { CatalogModule } from './modules/catalog/index.js';
import { ClaimsModule } from './modules/claims/index.js';
import { DmsGatewayModule } from './modules/dms-gateway/index.js';
import { InventoryModule } from './modules/inventory/index.js';
import { LedgerModule } from './modules/ledger/index.js';
import { PlatformModule } from './modules/platform/index.js';
import { PosModule } from './modules/pos/index.js';
import { VehicleSalesModule } from './modules/vehicle-sales/index.js';
import { OpeningModule } from './modules/opening/index.js';
import { ReportsModule } from './modules/reports/index.js';
import { ShopModule } from './modules/shop/index.js';
import { AgentModule } from './modules/agent/index.js';
import { AlertsModule } from './modules/alerts/index.js';
import { VfLedgerModule } from './modules/vf-ledger/index.js';
import { FinanceModule } from './modules/finance/index.js';
import { PurchasingModule } from './modules/purchasing/index.js';
import { ReceivingModule } from './modules/receiving/index.js';
import { PhotosModule } from './modules/photos/index.js';
import { WorkshopModule } from './modules/workshop/index.js';
import { ApprovalsModule } from './modules/approvals/index.js';
import { CommissionsModule } from './modules/commissions/index.js';

@Module({ imports: [DbModule, PlatformModule, AlertsModule, LedgerModule, DmsEventsModule, DmsGatewayModule, WorkshopModule, ClaimsModule, CatalogModule, InventoryModule, ReceivingModule, PurchasingModule, CashModule, PosModule, VehicleSalesModule, OpeningModule, ReportsModule, VfLedgerModule, AgentModule, ShopModule, PhotosModule, ApprovalsModule, CommissionsModule, FinanceModule] })
export class AppModule {}
