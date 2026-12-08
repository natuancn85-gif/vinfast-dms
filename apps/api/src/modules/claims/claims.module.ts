import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { DMS_EVENTS } from '../../common/dms-events.provider.js';
import { dmsEventName, type DmsEventBus } from '../../common/dms-events.js';
import { ClaimBatchesController } from './controllers/claim-batches.controller.js';
import { ReceivablesController } from './controllers/receivables.controller.js';
import { CLAIM_BATCH_SCREENS, matchClaimBatches } from './dms/claim-batch.matcher.js';
import { matchReceivables, RECEIVABLE_SCREENS } from './dms/receivables.matcher.js';

/** Claim VinFast. Phần A (T12A): bảng tiền VinFast còn nợ. Phần B (T12B): chính sách, đợt claim DC tuần, bộ hồ sơ, GSM. */
@Module({ controllers: [ReceivablesController, ClaimBatchesController] })
export class ClaimsModule implements OnModuleInit {
  constructor(@Inject(DMS_EVENTS) private readonly bus: DmsEventBus) {}
  onModuleInit() {
    for (const s of RECEIVABLE_SCREENS) this.bus.on(dmsEventName(s), matchReceivables);
    for (const s of CLAIM_BATCH_SCREENS) this.bus.on(dmsEventName(s), matchClaimBatches);
  }
}
