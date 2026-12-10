import { Controller, Get, Inject, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { Can } from '../../../common/can.decorator.js';
import { DB } from '../../../db.provider.js';
import { loadReceivables } from '../services/receivables.service.js';

const money = (d: { toFixed: (n: number) => string } | null) => (d === null ? null : d.toFixed(0));

@Controller('vf-receivables')
export class ReceivablesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** GET /api/v1/vf-receivables — Bảng tiền VinFast còn nợ chi nhánh đang chọn (tiền dạng chuỗi đồng). */
  @Get()
  @Can('vf_ledger.view', 'claim.view')
  async list(@Req() req: { branchId: string }) {
    const r = await loadReceivables(this.db, req.branchId, new Date());
    return {
      grand: money(r.grand),
      totals: r.totals.map((t) => ({ ...t, owed: money(t.owed), red: money(t.red) })),
      items: r.items.map((i) => ({ ...i, requested: money(i.requested), approved: money(i.approved), owed: money(i.owed) })),
    };
  }
}
