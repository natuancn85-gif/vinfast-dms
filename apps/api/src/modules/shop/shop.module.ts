import { Module } from '@nestjs/common';
import { ShopController } from './controllers/shop.controller.js';

/** T16 Web bán hàng, kênh online (bản đầu). */
@Module({ controllers: [ShopController] })
export class ShopModule {}
