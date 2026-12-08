/** Lệnh tạo cửa hàng thật khi lắp máy chủ: đọc tham số, tạo công ty + chi nhánh + 5 kho + vai trò, chạy lại không trùng. */
import type pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../test-kit/db.js';
import { parseBranchArg, setupStore } from '../cua-hang.js';

describe('cua-hang: đọc tham số', () => {
  it('đúng dạng', () => {
    expect(parseBranchArg('n99901:Chi nhánh Một:co-xuong')).toEqual({ dealerCode: 'N99901', name: 'Chi nhánh Một', hasWorkshop: true });
    expect(parseBranchArg('N99902: Hai :khong-xuong').hasWorkshop).toBe(false);
  });
  it('sai dạng báo tiếng Việt', () => {
    expect(() => parseBranchArg('N99901:Một')).toThrow(/co-xuong/);
    expect(() => parseBranchArg(':Một:co-xuong')).toThrow(/Mã đại lý/);
    expect(() => parseBranchArg('N99901::co-xuong')).toThrow(/tên chi nhánh/);
  });
});

describe.skipIf(!TEST_DB_URL)('cua-hang: ghi CSDL', () => {
  let pool: pg.Pool;
  afterAll(async () => {
    await pool?.end();
  });
  it('tạo công ty, chi nhánh, 6 kho (3 kho chính: xe, phụ tùng, quà); chạy lại chỉ cập nhật tên; mã đại lý của công ty khác thì chặn', async () => {
    const env = await freshDb();
    pool = env.pool;
    const list = [parseBranchArg('N99901:Chi nhánh Một:co-xuong'), parseBranchArg('N99902:Chi nhánh Hai:khong-xuong')];
    await setupStore(env.db, '9999999999', 'Công ty Thử', list);
    await setupStore(env.db, '9999999999', 'Công ty Thử (đổi tên)', [{ ...list[0]!, name: 'Một mới' }]);
    const rows = (
      await pool.query(`select b.dms_dealer_code c, b.name, b.has_workshop w, count(wh.id)::int n, co.name co
        from branches b join companies co on co.id = b.company_id left join warehouses wh on wh.branch_id = b.id
        where b.dms_dealer_code like 'N999%' group by 1, 2, 3, 5 order by 1`)
    ).rows;
    expect(rows).toEqual([
      { c: 'N99901', name: 'Một mới', w: true, n: 6, co: 'Công ty Thử (đổi tên)' },
      { c: 'N99902', name: 'Chi nhánh Hai', w: false, n: 6, co: 'Công ty Thử (đổi tên)' },
    ]);
    expect((await pool.query(`select count(*)::int n from roles where code = 'owner'`)).rows[0].n).toBe(1);
    // W14: quyền vai trò đại lý đã chỉnh không bị chạy lại lệnh ghi đè.
    await pool.query(`update roles set permissions = array['cash.collect'] where code = 'cashier'`);
    await setupStore(env.db, '9999999999', 'Công ty Thử (đổi tên)', [{ ...list[0]!, name: 'Một mới' }]);
    expect((await pool.query(`select permissions from roles where code = 'cashier'`)).rows[0].permissions).toEqual(['cash.collect']);
    await expect(setupStore(env.db, '8888888888', 'Công ty Khác', [{ ...list[0]!, name: 'Đổi trộm' }])).rejects.toThrow(/công ty khác/);
    expect((await pool.query(`select name from branches where dms_dealer_code = 'N99901'`)).rows[0].name).toBe('Một mới');
    expect((await pool.query(`select count(*)::int n from companies where tax_code = '8888888888'`)).rows[0].n).toBe(0);
  });
});
