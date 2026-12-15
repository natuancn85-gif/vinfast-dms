/** W51 (tiêu chí 4.3): tìm hàng dưới 0,5 giây với hơn 10.000 mã (chỉ mục trigram). Dữ liệu giả. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { searchItems } from '../services/catalog.service.js';

describe.skipIf(!TEST_DB_URL)('W51: tìm hàng nhanh với 12.000 mã', () => {
  let env: Awaited<ReturnType<typeof freshDb>>;
  let pool: pg.Pool;
  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await pool.query(
      `insert into items (company_id, kind, product_code, name, tracking, source, barcodes)
       select $1, 'part', 'PT' || lpad(g::text, 6, '0'), 'Phụ tùng giả số ' || g || case when g % 97 = 0 then ' má phanh' else '' end, 'qty', 'manual', array['893' || lpad(g::text, 10, '0')]
       from generate_series(1, 12000) g`,
      [company],
    );
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) select id, 'retail', '100000', now() - interval '1 day', 'manual' from items where product_code like 'PT%'`);
    await pool.query('analyze items');
  });
  afterAll(async () => {
    await pool?.end();
  });

  const timed = async (text: string) => {
    const t0 = performance.now();
    const rows = await searchItems(env.db, env.hb.branchId, { text, now: new Date(), onHandIn: 'sale' });
    return { ms: performance.now() - t0, rows };
  };

  it('tìm theo đoạn tên, đoạn mã, mã vạch: dưới 500 ms, đúng kết quả', async () => {
    await timed('khởi động'); // lần đầu nạp kế hoạch truy vấn
    const a = await timed('má phanh');
    expect(a.rows.length).toBeGreaterThan(0);
    expect(a.rows.every((r) => r.name.includes('má phanh'))).toBe(true);
    const b = await timed('011999');
    expect(b.rows.map((r) => r.productCode)).toContain('PT011999');
    const c = await timed('8930000005000');
    expect(c.rows.map((r) => r.productCode)).toEqual(['PT005000']);
    for (const x of [a, b, c]) expect(x.ms).toBeLessThan(500);
  });

  it('truy vấn tìm theo tên dùng chỉ mục trigram', async () => {
    await pool.query('set enable_seqscan = off');
    const plan = (await pool.query(`explain select id from items where name ilike '%má phanh%'`)).rows.map((r) => r['QUERY PLAN']).join('\n');
    await pool.query('set enable_seqscan = on');
    expect(plan).toMatch(/items_name_trgm_idx/);
  });
});
