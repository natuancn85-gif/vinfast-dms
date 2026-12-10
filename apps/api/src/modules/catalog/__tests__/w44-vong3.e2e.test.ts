// W44 vòng 3 (Gemini): bảng giá có ngày kết thúc trước ngày bắt đầu bị chặn (tạo và sửa).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { createPriceBook, updatePriceBook } from '../services/price-books.service.js';

describe.skipIf(!TEST_DB_URL)('W44 vòng 3: ngày bảng giá', () => {
  let env: Awaited<ReturnType<typeof freshDb>>;
  beforeAll(async () => {
    env = await freshDb();
  });
  afterAll(async () => {
    await env?.pool.end();
  });

  it('tạo: hết hạn trước ngày bắt đầu → lỗi', async () => {
    await expect(createPriceBook(env.db, env.hb.branchId, { name: 'Bảng ngược ngày', validFrom: '2026-12-20', validTo: '2026-12-01' }, null as never, 'test')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('sửa: chỉ đổi ngày kết thúc về trước ngày bắt đầu cũ → lỗi', async () => {
    const r = await env.pool.query(`select company_id from branches where id = $1`, [env.hb.branchId]);
    const b = await env.pool.query(`insert into price_books (company_id, name, valid_from) values ($1, 'Bảng W44 v3', '2026-12-10') returning id`, [r.rows[0].company_id]);
    await expect(updatePriceBook(env.db, env.hb.branchId, b.rows[0].id, { validTo: '2026-12-01' }, 'test')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const ok = await updatePriceBook(env.db, env.hb.branchId, b.rows[0].id, { validTo: '2026-12-31' }, 'test');
    expect(ok.validTo).toBe('2026-12-31');
  });
});
