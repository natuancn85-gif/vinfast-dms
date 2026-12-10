/** W44 vòng 5 (Gemini): nhận chuyển kho với mã chống trùng của chứng từ khác → báo, không giả vờ "đã nhận". Dữ liệu giả. */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { createTransfer, receiveTransfer, searchTransfers } from '../services/transfer.service.js';

const VIN = 'RPXV6AAA000000955';

describe.skipIf(!TEST_DB_URL)('W44 vòng 5: mã chống trùng khi nhận chuyển kho', () => {
  let env: Awaited<ReturnType<typeof freshDb>>;
  let pool: pg.Pool;
  const wh: Record<string, string> = {};
  const obKey = randomUUID();

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    for (const r of (await pool.query(`select w.id, w.kind, b.dms_dealer_code dc from warehouses w join branches b on b.id = w.branch_id`)).rows) wh[`${r.dc}:${r.kind}`] = r.id;
    await new PostingEngine(env.db).post({
      id: obKey, docType: 'OB', branchId: env.hb.branchId, createdBy: null, money: [],
      stock: [{ warehouseId: wh['N64703:main']!, itemKind: 'vehicle', productCode: 'EH9M_2026_BLK', serial: VIN, qty: new Decimal(1), value: new Decimal(28_500_000) }],
    });
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('khóa của chứng từ khác → IDEMPOTENCY_CONFLICT; khóa mới nhận được, gửi lại cùng khóa là trùng', async () => {
    const engine = new PostingEngine(env.db);
    const { transfer } = await createTransfer(env.db, engine, {
      id: randomUUID(), branchId: env.hb.branchId, userId: null as unknown as string, actor: 'gia', now: new Date(),
      dto: { fromWarehouseId: wh['N64703:main']!, toWarehouseId: wh['N64702:main']!, lines: [{ serial: VIN }] },
    });
    const base = { transferId: transfer.id, branchId: env.kb.branchId, scanned: [VIN], userId: null as unknown as string, actor: 'gia', now: new Date() };
    await expect(receiveTransfer(env.db, engine, { ...base, key: obKey })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    const key = randomUUID();
    expect((await receiveTransfer(env.db, engine, { ...base, key })).transfer.status).toBe('received');
    expect((await receiveTransfer(env.db, engine, { ...base, key })).duplicate).toBe(true);
  });

  it('W44 vòng 6: không có chi nhánh nào được xem kho → danh sách phiếu chuyển trống, không lỗi SQL', async () => {
    expect(await searchTransfers(env.db, { branchIds: [] })).toEqual({ rows: [], summary: { count: 0, value: '0', qty: '0' } });
  });
});
