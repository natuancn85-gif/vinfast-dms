/** Bộ ghi sổ với Postgres thật: ghi, gửi trùng, hủy đảo, serial, số chứng từ. */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine, stockOnHand } from '../services/posting-engine.js';

const D = (n: number | string) => new Decimal(n);
const VIN = 'RPXV6AAA000000009';

describe.skipIf(!TEST_DB_URL)('bộ ghi sổ', () => {
  let pool: pg.Pool;
  let engine: PostingEngine;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let now = new Date('2026-12-06T03:00:00Z');

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    engine = new PostingEngine(env.db, () => now);
  });
  afterAll(() => pool?.end());

  const receiveVehicle = (id = randomUUID()) =>
    engine.post({
      id,
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      stock: [{ warehouseId: env.hb.mainWarehouseId, itemKind: 'vehicle', productCode: 'EH9M_2026', serial: VIN, qty: D(1), value: D(28500000) }],
      money: [
        { account: 'inventory', amount: D(28500000) },
        { account: 'ap_vf', partner: 'vinfast', amount: D(-28500000), dmsRef: '6000000001' },
      ],
    });

  it('ghi chứng từ, số chứng từ theo chi nhánh và tháng', async () => {
    const r = await receiveVehicle();
    expect(r.duplicate).toBe(false);
    expect(r.doc.docNo).toBe('OB-N64703-2612-0001');
    expect((await stockOnHand(env.db, env.hb.mainWarehouseId, 'EH9M_2026')).toString()).toBe('1');
    const m = await pool.query(`select sum(amount)::text s from money_ledger where doc_id = $1`, [r.doc.id]);
    expect(m.rows[0].s).toBe('0');
    const a = await pool.query(`select action from audit_log where entity_id = $1`, [r.doc.id]);
    expect(a.rows).toEqual([{ action: 'post' }]);
  });

  it('gửi trùng khóa trả chứng từ cũ, không ghi thêm', async () => {
    const id = randomUUID();
    const p = {
      id,
      docType: 'ADJ',
      branchId: env.hb.branchId,
      createdBy: null,
      stock: [{ warehouseId: env.hb.mainWarehouseId, itemKind: 'part' as const, productCode: 'P-GIA-01', qty: D(5), value: D(500000) }],
      money: [],
    };
    const [a, b] = await Promise.all([engine.post(p), engine.post(p)]);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
    expect(a.doc.id).toBe(b.doc.id);
    expect((await stockOnHand(env.db, env.hb.mainWarehouseId, 'P-GIA-01')).toString()).toBe('5');
    await expect(engine.post({ ...p, docType: 'OB' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('số khung đã có trong kho thì không nhập lần nữa', async () => {
    await expect(receiveVehicle()).rejects.toMatchObject({ code: 'SERIAL_IN_STOCK' });
  });

  it('hủy = chứng từ đảo tại lúc hủy; hủy lần hai bị chặn; gửi trùng lệnh hủy trả kết quả cũ', async () => {
    const orig = (await pool.query(`select id from documents where doc_no = 'OB-N64703-2612-0001'`)).rows[0].id as string;
    now = new Date('2026-12-07T02:00:00Z');
    const cid = randomUUID();
    const r = await engine.cancel({ id: cid, docId: orig, reason: 'Nhập nhầm', by: null });
    expect(r.doc.docNo).toBe('OB-N64703-2612-0001-HUY');
    expect(r.doc.txnTime.toISOString()).toBe('2026-12-07T02:00:00.000Z');
    expect((await stockOnHand(env.db, env.hb.mainWarehouseId, 'EH9M_2026')).toString()).toBe('0');
    expect((await pool.query(`select status from documents where id = $1`, [orig])).rows[0].status).toBe('cancelled');
    expect((await engine.cancel({ id: cid, docId: orig, reason: 'Nhập nhầm', by: null })).duplicate).toBe(true);
    await expect(engine.cancel({ id: randomUUID(), docId: orig, reason: 'x', by: null })).rejects.toMatchObject({ code: 'DOC_ALREADY_CANCELLED' });
    await expect(engine.cancel({ id: randomUUID(), docId: r.doc.id, reason: 'x', by: null })).rejects.toMatchObject({ code: 'DOC_IS_REVERSAL' });
    // Sổ không bị xóa: cả dòng gốc và dòng đảo còn.
    expect((await pool.query(`select count(*)::int n from stock_ledger where serial = $1`, [VIN])).rows[0].n).toBe(2);
  });

  it('sau khi hủy, nhập lại được số khung đó', async () => {
    const r = await receiveVehicle();
    expect(r.doc.docNo).toBe('OB-N64703-2612-0002');
  });

  it('xuất serial không có trong kho bị chặn', async () => {
    await expect(
      engine.post({ id: randomUUID(), docType: 'ADJ', branchId: env.kb.branchId, createdBy: null, stock: [{ warehouseId: env.kb.mainWarehouseId, itemKind: 'battery', productCode: 'PIN', serial: 'PIN-GIA-1', qty: D(-1), value: D(-1) }], money: [] }),
    ).rejects.toMatchObject({ code: 'SERIAL_NOT_IN_STOCK' });
  });
});
