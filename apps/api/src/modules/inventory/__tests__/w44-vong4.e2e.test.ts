/** W44 vòng 4 (Gemini): xe đã ghép số khung cho đơn khách không chuyển sang chi nhánh khác. Dữ liệu giả. */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { createTransfer } from '../services/transfer.service.js';

const VIN = 'RPXV6AAA000000944';

describe.skipIf(!TEST_DB_URL)('W44 vòng 4: chuyển chi nhánh xe đã ghép đơn', () => {
  let env: Awaited<ReturnType<typeof freshDb>>;
  let pool: pg.Pool;
  const wh: Record<string, string> = {};
  let saleId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    for (const r of (await pool.query(`select w.id, w.kind, b.dms_dealer_code dc from warehouses w join branches b on b.id = w.branch_id`)).rows) wh[`${r.dc}:${r.kind}`] = r.id;
    await new PostingEngine(env.db).post({
      id: randomUUID(), docType: 'OB', branchId: env.hb.branchId, createdBy: null, money: [],
      stock: [{ warehouseId: wh['N64703:main']!, itemKind: 'vehicle', productCode: 'EH9M_2026_BLK', serial: VIN, qty: new Decimal(1), value: new Decimal(28_500_000) }],
    });
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const cus = (await pool.query(`insert into customers (company_id, name) values ($1, 'Khách Giả V4') returning id`, [company])).rows[0].id;
    saleId = (
      await pool.query(
        `insert into vehicle_sales (id, branch_id, customer_id, product_code, model, battery_service, price_date, list_price, total, vat_rate, status, vin)
         values (gen_random_uuid(), $1, $2, 'EH9M_2026_BLK', 'Xe giả', 'rent', now()::date, 30000000, 30000000, 10, 'vin_matched', $3) returning id`,
        [env.hb.branchId, cus, VIN],
      )
    ).rows[0].id;
  });
  afterAll(async () => {
    await pool?.end();
  });

  const send = () =>
    createTransfer(env.db, new PostingEngine(env.db), {
      id: randomUUID(), branchId: env.hb.branchId, userId: null as unknown as string, actor: 'gia', now: new Date(),
      dto: { fromWarehouseId: wh['N64703:main']!, toWarehouseId: wh['N64702:main']!, lines: [{ serial: VIN }] },
    });

  it('xe đang ghép đơn → chặn; bỏ ghép rồi thì chuyển được', async () => {
    await expect(send()).rejects.toMatchObject({ code: 'VIN_RESERVED' });
    await pool.query(`update vehicle_sales set status = 'ordered', vin = null where id = $1`, [saleId]);
    const r = await send();
    expect(r.transfer.status).toBe('in_transit');
  });
});
