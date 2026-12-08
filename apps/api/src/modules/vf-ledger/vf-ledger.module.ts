import { Module } from '@nestjs/common';
import { VfLedgerController } from './controllers/vf-ledger.controller.js';

/** T13 Sổ công nợ VinFast, đối soát hằng tháng (QT-12). */
@Module({ controllers: [VfLedgerController] })
export class VfLedgerModule {}
