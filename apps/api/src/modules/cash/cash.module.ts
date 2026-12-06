import { Module } from '@nestjs/common';
import { CashController } from './controllers/cash.controller.js';

/** T09 Quỹ: khách hàng, ca thu ngân, phiếu thu/chi, sổ quỹ, kết ca cả cửa hàng. */
@Module({ controllers: [CashController] })
export class CashModule {}
