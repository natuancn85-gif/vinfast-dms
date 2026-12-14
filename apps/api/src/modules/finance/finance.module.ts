import { Module } from '@nestjs/common';
import { FinanceController } from './controllers/finance.controller.js';

/** W47 Trả góp: đơn vị trả góp, công nợ, tiền về chia vào từng xe. */
@Module({ controllers: [FinanceController] })
export class FinanceModule {}
