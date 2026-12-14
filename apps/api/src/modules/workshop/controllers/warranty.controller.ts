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
import { sql } from 'drizzle-orm';
import { DomainError } from '../../../common/domain-error.js';
import { AuthService, type CurrentUser } from '../../platform/index.js';
import { claimDossier, decideWarranty, listPolicies, recordWtyPart, setExcluded, setPolicy, vehicleWarranty } from '../services/warranty.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const excludedDto = z.object({ excluded: z.boolean() });

/** Bảo hành W1 (T11 / QT-07). */
@Controller('workshop')
export class WarrantyController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** GET /api/v1/workshop/warranty/vehicles/:vin?odometer= — xe còn hạn bảo hành không. */
  @Get('warranty/vehicles/:vin')
  @Can('ro.view')
  async vehicle(@Req() req: Req, @Param('vin') vin: string, @Query('odometer') odometer?: string) {
    return vehicleWarranty(this.db, await companyOfBranch(this.db, req.branchId), vin, odometer && /^\d+$/.test(odometer) ? Number(odometer) : null, new Date());
  }

  @Get('warranty/policies')
  @Can('ro.view')
  policies(@Req() req: Req) {
    return listPolicies(this.db, req.branchId);
  }

  @Post('warranty/policies')
  @Can('service_catalog.update')
  policy(@Req() req: Req, @Body() body: unknown) {
    return setPolicy(this.db, req.branchId, parseBody(wtyPolicyDto, body), req.user.username, req.user.id);
  }

  /** PUT /api/v1/workshop/warranty/items/:productCode — đánh dấu hạng mục không được bảo hành. */
  @Put('warranty/items/:productCode')
  @Can('service_catalog.update')
  excluded(@Req() req: Req, @Param('productCode') code: string, @Body() body: unknown) {
    return setExcluded(this.db, req.branchId, code.toUpperCase(), parseBody(excludedDto, body).excluded, req.user.username, req.user.id);
  }

  /** POST /api/v1/workshop/repair-orders/:id/warranty-parts (Idempotency-Key) — KTV quét phụ tùng cũ vào kho xác. */
  @Post('repair-orders/:id/warranty-parts')
  @Can('ro.tech')
  part(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return recordWtyPart(this.db, this.engine, { key: idempotencyKey(req.headers), roId: id, branchId: req.branchId, userId: req.user.id, dto: parseBody(wtyPartDto, body) });
  }

  /** GET /api/v1/workshop/repair-orders/:id/warranty-claim — hồ sơ ĐXBH tự gom + bảng chép, còn thiếu gì. */
  @Get('repair-orders/:id/warranty-claim')
  @Can('ro.view')
  async claim(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    // Kiểm tra 13/12 (vòng 10, lỗi 4): hồ sơ bảo hành của lệnh cũng theo cờ "xem giao dịch của người khác" như chi tiết lệnh (vòng 6).
    const all = (await this.auth.dataScope(req.user.id, req.branchId)).othersTrans || (await this.auth.canAny(req.user.id, req.branchId, ['ro.tech', 'ro.parts']));
    if (!all) {
      const r = await this.db.execute(sql`select 1 from repair_orders o where o.id = ${id} and (o.advisor_id = ${req.user.id} or exists (select 1 from ro_tech_logs g where g.ro_id = o.id and g.user_id = ${req.user.id}))`);
      if (!r.rows.length) throw new DomainError('RO_NOT_FOUND', 'Không tìm thấy lệnh sửa chữa.', 404);
    }
    return claimDossier(this.db, req.branchId, id);
  }

  /** POST /api/v1/workshop/warranty/decisions (Idempotency-Key) — ĐXBH bị từ chối / duyệt thiếu: khách trả hay đại lý chịu. */
  @Post('warranty/decisions')
  @Can('approve.manager')
  decide(@Req() req: Req, @Body() body: unknown) {
    return decideWarranty(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, dto: parseBody(wtyDecisionDto, body), now: new Date() });
  }
}
