import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { supplierDto } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { Can } from '../../../common/can.decorator.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { AuthService, maskPhone, maskPhones, type CurrentUser } from '../../platform/index.js';
import { createSupplier, listSuppliers, supplierLedger, updateSupplier } from '../services/suppliers.service.js';

type Req = { user: CurrentUser; branchId: string };

/** W39: Nhà cung cấp (Mua hàng → Nhà cung cấp, như KiotViet). */
@Controller('suppliers')
export class SuppliersController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** W42: không tick "Xem và sửa số điện thoại" thì che số NCC. */
  private canPhone(req: Req) {
    return this.auth.can(req.user.id, req.branchId, 'supplier.phone');
  }

  @Get()
  @Can('supplier.view', 'receipt.create', 'purchase_order.create')
  async list(@Req() req: Req) {
    const rows = maskPhones(await listSuppliers(this.db, req.branchId), await this.canPhone(req));
    // Kiểm tra 13/12 (vòng 9, lỗi 3): Nợ cần trả, Tổng mua chỉ cho người được tick "Công nợ nhà cung cấp: xem" hoặc được lập phiếu chi
    // (trước: người chỉ có quyền nhập hàng / đặt hàng mở danh sách NCC là thấy nợ từng NCC).
    if (await this.auth.canAny(req.user.id, req.branchId, ['supplier_debt.view', 'cashbook.create'])) return rows;
    return rows.map((r) => ({ ...r, debt: null, totalBought: null, lastAt: null }));
  }

  @Post()
  @Can('supplier.create')
  async create(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(supplierDto, body);
    if (dto.phone && !(await this.canPhone(req))) throw new DomainError('FORBIDDEN', 'Vai trò của bạn không được nhập số điện thoại nhà cung cấp.', 403);
    return createSupplier(this.db, { branchId: req.branchId, userId: req.user.id, actor: req.user.username, dto });
  }

  @Put(':id')
  @Can('supplier.update')
  async update(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(supplierDto, body);
    if (!(await this.canPhone(req))) {
      const old = (await listSuppliers(this.db, req.branchId)).find((x) => x.id === id)?.phone ?? '';
      // W43 (Gemini H5): form gửi lại số đang bị che (091***234) = không đổi (trước đây bấm Ngừng hoạt động bị chặn).
      if (dto.phone !== undefined && (dto.phone || '') !== old && dto.phone !== maskPhone(old)) throw new DomainError('FORBIDDEN', 'Vai trò của bạn không được sửa số điện thoại nhà cung cấp.', 403);
      dto.phone = old;
    }
    return updateSupplier(this.db, { branchId: req.branchId, id, actor: req.user.username, dto });
  }

  @Get(':id/ledger')
  @Can('supplier_debt.view')
  ledger(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return supplierLedger(this.db, req.branchId, id);
  }
}
