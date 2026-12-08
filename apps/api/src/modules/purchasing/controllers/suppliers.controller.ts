import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { supplierDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import type { CurrentUser } from '../../platform/index.js';
import { createSupplier, listSuppliers, supplierLedger, updateSupplier } from '../services/suppliers.service.js';

type Req = { user: CurrentUser; branchId: string };

/** W39: Nhà cung cấp (Mua hàng → Nhà cung cấp, như KiotViet). */
@Controller('suppliers')
export class SuppliersController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  @Can('docs.view')
  list(@Req() req: Req) {
    return listSuppliers(this.db, req.branchId);
  }

  @Post()
  @Can('purchase.manage')
  create(@Req() req: Req, @Body() body: unknown) {
    return createSupplier(this.db, { branchId: req.branchId, userId: req.user.id, actor: req.user.username, dto: parseBody(supplierDto, body) });
  }

  @Put(':id')
  @Can('purchase.manage')
  update(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return updateSupplier(this.db, { branchId: req.branchId, id, actor: req.user.username, dto: parseBody(supplierDto, body) });
  }

  @Get(':id/ledger')
  @Can('money.view')
  ledger(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return supplierLedger(this.db, req.branchId, id);
  }
}
