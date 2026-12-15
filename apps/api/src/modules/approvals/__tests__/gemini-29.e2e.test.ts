/** W43 — kiểm toán Gemini 10 vòng (09/12/2026): các lỗi thật đã sửa, mỗi vòng một mục. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { receiveManual, receiveVehicles, resolveStubs } from '../../receiving/services/receiving.service.js';

describe.skipIf(!TEST_DB_URL)('W43: kiểm toán Gemini 10 vòng', () => {
  let pool: pg.Pool;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let engine: PostingEngine;
  let userId = '';
  let company = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    engine = new PostingEngine(env.db);
    userId = (await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('g29', 'G29', 'x', false) returning id`)).rows[0].id;
    company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('V2.1 Hai máy gửi cùng một phiếu nhập hàng ngoài cùng lúc: một phiếu, máy sau nhận lại phiếu đã tạo', async () => {
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source, uom) values ($1, 'part', 'PT-G29', 'PT G29', 'qty', 'manual', 'Cái')`, [company]);
    const id = randomUUID();
    const p = { id, branchId: env.hb.branchId, warehouseId: env.hb.mainWarehouseId, supplier: 'NCC giả G29', lines: [{ productCode: 'PT-G29', qty: '2', unitCost: '50000' }], userId, actor: 'G29', now: new Date() };
    const rs = await Promise.allSettled([receiveManual(env.db, engine, p), receiveManual(env.db, engine, p)]);
    expect(rs.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const dup = rs.map((r) => (r as PromiseFulfilledResult<{ duplicate?: boolean }>).value.duplicate ?? false).sort();
    expect(dup).toEqual([false, true]);
    expect((await pool.query(`select count(*)::int n from receipts where id = $1`, [id])).rows[0].n).toBe(1);
    expect((await pool.query(`select coalesce(sum(qty),0)::text s from stock_ledger where product_code = 'PT-G29'`)).rows[0].s).toBe('2.000');
  });

  it('V2.2 Xe nhận tạm chuyển sang chi nhánh khác rồi mới có giá: giá trị tồn ghi ở chi nhánh đang giữ xe', async () => {
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', 'XE-G29', 'Xe G29', 'serial', 'manual')`, [company]);
    const vin = 'RLHG29D000000001X';
    await pool.query(
      `insert into dms_delivery_order_lines (branch_id, dms_do_no, line_key, product_code, vin, qty_delivered, wholesale_price, dms_status) values ($1, 'DOG29', 'XE-G29|${vin}|', 'XE-G29', $2, 1, null, 'Đã xuất kho')`,
      [env.hb.branchId, vin],
    );
    await receiveVehicles(env.db, engine, { id: randomUUID(), branchId: env.hb.branchId, warehouseId: env.hb.mainWarehouseId, vehicles: [{ vin }], userId, actor: 'G29', now: new Date() });
    expect((await pool.query(`select stub from receipt_lines where serial = $1`, [vin])).rows[0].stub).toBe(true);
    // Chuyển xe (giá vốn tạm 0đ) sang kho chi nhánh khác.
    await engine.post({
      id: randomUUID(),
      docType: 'TRF',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: env.hb.mainWarehouseId, itemKind: 'vehicle', productCode: 'XE-G29', serial: vin, qty: new Decimal(-1), value: new Decimal(0) },
        { warehouseId: env.kb.mainWarehouseId, itemKind: 'vehicle', productCode: 'XE-G29', serial: vin, qty: new Decimal(1), value: new Decimal(0) },
      ],
    });
    await pool.query(`update dms_delivery_order_lines set wholesale_price = 30000000 where vin = $1`, [vin]);
    expect(await env.db.transaction((tx) => resolveStubs(tx, engine, env.hb.branchId, new Date()))).toBe(1);
    const doc = (await pool.query(`select stub_doc_id from receipt_lines where serial = $1`, [vin])).rows[0].stub_doc_id;
    const m = (await pool.query(`select account, branch_id, amount::text from money_ledger where doc_id = $1 order by account`, [doc])).rows;
    expect(m).toEqual([
      { account: 'ap_vf', branch_id: env.hb.branchId, amount: '-30000000' },
      { account: 'inventory', branch_id: env.kb.branchId, amount: '30000000' },
    ]);
    const s = (await pool.query(`select branch_id, sum(value)::text v from stock_ledger where doc_id = $1 group by branch_id`, [doc])).rows;
    expect(s).toEqual([{ branch_id: env.kb.branchId, v: '30000000' }]);
  });
});

describe.skipIf(!TEST_DB_URL)('W43: Gemini vòng 8 — định mức tồn', () => {
  it('tồn ít nhất lớn hơn tồn nhiều nhất: không cho tạo, không cho sửa', async () => {
    const env = await freshDb();
    const { createItem, updateItem } = await import('../../catalog/services/catalog.service.js');
    const base = { kind: 'part', productCode: 'PT-G29-M', name: 'PT định mức', uom: 'Cái' } as const;
    await expect(createItem(env.db, env.hb.branchId, { ...base, minStock: '50', maxStock: '10' } as any, 'g29')).rejects.toMatchObject({ code: 'STOCK_RANGE' });
    const it = await createItem(env.db, env.hb.branchId, { ...base, minStock: '5', maxStock: '10' } as any, 'g29');
    const id = (it as any).id ?? (it as any).item?.id;
    await expect(updateItem(env.db, env.hb.branchId, id, { minStock: '20' } as any, 'g29', new Date())).rejects.toMatchObject({ code: 'STOCK_RANGE' });
    await updateItem(env.db, env.hb.branchId, id, { minStock: '8' } as any, 'g29', new Date());
    await env.pool.end();
  });
});

describe.skipIf(!TEST_DB_URL)('W43: Gemini vòng 9 — tra cứu xe ở xưởng', () => {
  it('không thấy lịch sử sửa chữa của công ty khác; chi nhánh khác cùng công ty vẫn thấy', async () => {
    const env = await freshDb();
    const { reception } = await import('../../workshop/services/repair-order.service.js');
    const vin = 'RLHG29REC0000001X';
    const co = (await env.pool.query(`insert into companies (tax_code, name) values ('0000000G29', 'Công ty giả G29') returning id`)).rows[0].id;
    const br = (await env.pool.query(`insert into branches (company_id, dms_dealer_code, name) values ($1, 'NG2901', 'CN giả G29') returning id`, [co])).rows[0].id;
    await env.pool.query(`insert into repair_orders (ro_no, branch_id, vin, opened_at, plate_no) values ('RO-G29-KHAC', $1, $2, now(), '29A-00001')`, [br, vin]);
    expect((await reception(env.db, env.hb.branchId, vin)).history).toEqual([]);
    await env.pool.query(`insert into repair_orders (ro_no, branch_id, vin, opened_at) values ('RO-G29-KB', $1, $2, now())`, [env.kb.branchId, vin]);
    expect((await reception(env.db, env.hb.branchId, vin)).history.map((h: { roNo: string }) => h.roNo)).toEqual(['RO-G29-KB']);
    await env.pool.end();
  });
});

describe.skipIf(!TEST_DB_URL)('W43: Gemini vòng 11 — sửa cấp tài khoản người làm ở chi nhánh khác', () => {
  it('quản lý chi nhánh A không đặt lại mật khẩu / khóa / đổi khung giờ người là quản lý ở chi nhánh B; chủ đại lý thì được', async () => {
    const env = await freshDb();
    const st = await import('../../platform/services/staff.service.js');
    const mk = async (name: string, roles: [string, string][]) => {
      const id = (await env.pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, 'x', false) returning id`, [name])).rows[0].id;
      for (const [b, r] of roles) await env.pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [id, b, r]);
      return id as string;
    };
    const qlA = await mk('g29-ql-a', [[env.hb.branchId, 'manager']]);
    const chu = await mk('g29-chu', [[env.hb.branchId, 'owner'], [env.kb.branchId, 'owner']]);
    const m = await mk('g29-nv', [[env.hb.branchId, 'cashier'], [env.kb.branchId, 'manager']]);
    const plain = await mk('g29-nv2', [[env.hb.branchId, 'cashier']]);
    const A = { id: qlA, username: 'g29-ql-a', branchId: env.hb.branchId };
    // quản lý mặc định không có user.update → cấp riêng để thử đúng chỗ
    await env.pool.query(`update user_branch_roles set extra_permissions = array['user.view','user.update'] where user_id = $1`, [qlA]);
    await expect(st.resetStaffPassword(env.db, A, m, 'tam-g29-123')).rejects.toMatchObject({ code: 'STAFF_OTHER_BRANCH' });
    await expect(st.setStaffActive(env.db, A, m, false)).rejects.toMatchObject({ code: 'STAFF_OTHER_BRANCH' });
    await expect(st.setStaffScope(env.db, A, m, { viewOthersTrans: false, viewOthersCustomers: false, accessHours: [{ day: 1, from: '08:00', to: '09:00' }] })).rejects.toMatchObject({ code: 'STAFF_OTHER_BRANCH' });
    await st.setStaffActive(env.db, A, plain, false); // nhân viên chỉ ở chi nhánh mình: vẫn sửa được
    await st.resetStaffPassword(env.db, { id: chu, username: 'g29-chu', branchId: env.hb.branchId }, m, 'tam-g29-456');
    await env.pool.end();
  });
});

describe.skipIf(!TEST_DB_URL)('W43: Gemini H1 — không dò được SĐT bị che', () => {
  it('không có quyền xem SĐT: gõ một đoạn số không ra khách, gõ đủ số thì ra', async () => {
    const env = await freshDb();
    const cs = { ...(await import('../../cash/services/cash.service.js')), ...(await import('../../cash/services/customer-list.service.js')) };
    const co = (await env.pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await env.pool.query(`insert into customers (company_id, code, name, phone) values ($1, 'KHG29', 'Khach Gia G29', '0987650029')`, [co]);
    expect((await cs.findCustomers(env.db, env.hb.branchId, '6500', undefined, true)).some((c) => c.code === 'KHG29')).toBe(true);
    expect((await cs.findCustomers(env.db, env.hb.branchId, '6500', undefined, false)).some((c) => c.code === 'KHG29')).toBe(false);
    expect((await cs.findCustomers(env.db, env.hb.branchId, '0987650029', undefined, false)).some((c) => c.code === 'KHG29')).toBe(true);
    const ls = async (text: string, phoneOk: boolean) => ((await cs.listCustomers(env.db, env.hb.branchId, { text, phoneOk })) as { code: string }[]).some((c) => c.code === 'KHG29');
    expect(await ls('6500', true)).toBe(true);
    expect(await ls('6500', false)).toBe(false);
    expect(await ls('0987650029', false)).toBe(true);
    await env.pool.end();
  });
});

describe.skipIf(!TEST_DB_URL)('W43: Gemini H4 — khóa của chứng từ đã hủy', () => {
  it('gửi lại khóa của chứng từ đã hủy → báo lỗi, không trả "trùng" (mở lại lệnh rồi đóng lại cùng màn hình)', async () => {
    const env = await freshDb();
    const { PostingEngine } = await import('../../ledger/index.js');
    const { Decimal } = await import('@vin/shared');
    const { randomUUID } = await import('node:crypto');
    const engine = new PostingEngine(env.db);
    const id = randomUUID();
    const cmd = { id, docType: 'PT' as const, branchId: env.hb.branchId, createdBy: null, stock: [], money: [{ account: 'bank' as const, amount: new Decimal(1000) }, { account: 'dealer_expense' as const, amount: new Decimal(-1000) }] };
    await engine.post(cmd);
    expect((await engine.post(cmd)).duplicate).toBe(true);
    await engine.cancel({ id: randomUUID(), docId: id, reason: 'thử', by: null });
    await expect(engine.post(cmd)).rejects.toMatchObject({ code: 'DOC_KEY_CANCELLED' });
    await env.pool.end();
  });
});
