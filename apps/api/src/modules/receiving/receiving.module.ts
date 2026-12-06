import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { DMS_EVENTS } from '../../common/dms-events.provider.js';
import { dmsEventName, type DmsEventBus } from '../../common/dms-events.js';
import { POSTING_ENGINE, type PostingEngine } from '../ledger/index.js';
import { ReceivingController } from './controllers/receiving.controller.js';
import { doMatcher } from './dms/do.matcher.js';

/** T05 Nhận hàng theo đơn giao hàng (DO), quét trên điện thoại. */
@Module({ controllers: [ReceivingController] })
export class ReceivingModule implements OnModuleInit {
  constructor(
    @Inject(DMS_EVENTS) private readonly bus: DmsEventBus,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
  ) {}
  onModuleInit() {
    this.bus.on(dmsEventName('delivery_orders'), doMatcher(this.engine));
  }
}
