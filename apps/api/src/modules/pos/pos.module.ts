import { Module } from '@nestjs/common';
import { PosController } from './controllers/pos.controller.js';

/** T09 Bán lẻ tại quầy. */
@Module({ controllers: [PosController] })
export class PosModule {}
