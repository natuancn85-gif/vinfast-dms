import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { wtyDecisionDto, wtyPartDto, wtyPolicyDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { companyOfBranch } from '../../cash/index.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import type { CurrentUser } from '../../platform/index.js';
import { claimDossier, decideWarranty, listPolicies, recordWtyPart, setExcluded, setPolicy, vehicleWarranty } from '../services/warranty.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const excludedDto = z.object({ excluded: z.boolean() });

/** Bảo hành W1 (T11 / QT-07). */
@Controller('workshop')
export class WarrantyController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
  ) {}

  /** GET /api/v1/workshop/warranty/vehicles/:vin?odometer= — xe còn hạn bảo hành không. */
  @Get('warranty/vehicles/:vin')
  @Can('workshop.ro.manage')
  async vehicle(@Req() req: Req, @Param('vin') vin: string, @Query('odometer') odometer?: string) {
    return vehicleWarranty(this.db, await companyOfBranch(this.db, req.branchId), vin, odometer && /^\d+$/.test(odometer) ? Number(odometer) : null, new Date());
  }

  @Get('warranty/policies')
  @Can('workshop.ro.manage')
  policies(@Req() req: Req) {
    return listPolicies(this.db, req.branchId);
  }

  @Post('warranty/policies')
  @Can('catalog.manage')
  policy(@Req() req: Req, @Body() body: unknown) {
    return setPolicy(this.db, req.branchId, parseBody(wtyPolicyDto, body), req.user.username);
  }

  /** PUT /api/v1/workshop/warranty/items/:productCode — đánh dấu hạng mục không được bảo hành. */
  @Put('warranty/items/:productCode')
  @Can('catalog.manage')
  excluded(@Req() req: Req, @Param('productCode') code: string, @Body() body: unknown) {
    return setExcluded(this.db, req.branchId, code.toUpperCase(), parseBody(excludedDto, body).excluded, req.user.username);
  }

  /** POST /api/v1/workshop/repair-orders/:id/warranty-parts (Idempotency-Key) — KTV quét phụ tùng cũ vào kho xác. */
  @Post('repair-orders/:id/warranty-parts')
  @Can('workshop.tech')
  part(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return recordWtyPart(this.db, this.engine, { key: idempotencyKey(req.headers), roId: id, branchId: req.branchId, userId: req.user.id, dto: parseBody(wtyPartDto, body) });
  }

  /** GET /api/v1/workshop/repair-orders/:id/warranty-claim — hồ sơ ĐXBH tự gom + bảng chép, còn thiếu gì. */
  @Get('repair-orders/:id/warranty-claim')
  @Can('workshop.ro.manage')
  claim(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return claimDossier(this.db, req.branchId, id);
  }

  /** POST /api/v1/workshop/warranty/decisions (Idempotency-Key) — ĐXBH bị từ chối / duyệt thiếu: khách trả hay đại lý chịu. */
  @Post('warranty/decisions')
  @Can('approve.manager')
  decide(@Req() req: Req, @Body() body: unknown) {
    return decideWarranty(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, dto: parseBody(wtyDecisionDto, body), now: new Date() });
  }
}
