import { Global, Module } from '@nestjs/common';
import { DmsEventBus } from './dms-events.js';

export const DMS_EVENTS = Symbol('DMS_EVENTS');

@Global()
@Module({ providers: [{ provide: DMS_EVENTS, useValue: new DmsEventBus() }], exports: [DMS_EVENTS] })
export class DmsEventsModule {}
