/**
 * W42 (lần 2) — anh dặn: "thử lại 110 ô phân quyền với nhân viên đã tạo xem có lỗ hổng nào không: không tick nhưng vẫn hành động được".
 *
 * Bài thử từng ô (w42-thu-tung-o) chỉ kiểm CỬA VÀO của mỗi đường dẫn. Bài này dò BÊN TRONG, trên CSDL thử tải 100 lần
 * (đã có khách, đơn xe, lệnh sửa chữa, phiếu kho… giả) để đường dẫn trả dữ liệu thật:
 *  A. Dữ liệu lộ: mỗi lượt một nhân viên chỉ có 1 ô (110 lượt) + 5 nhân viên mẫu, gọi mọi đường dẫn XEM được với mã thật,
 *     soi câu trả lời: SĐT khách / NCC khi không tick SĐT, giá vốn khi không tick giá vốn, số trên sổ khi kiểm mù.
 *  B. Hành động lọt: thao tác được phép nhưng làm lén việc của ô khác (thu cọc khi tạo đơn xe, tạo khách khi nhận khách web…).
 *  C. Sang chi nhánh khác: có vai trò ở chi nhánh A, gửi chi nhánh B → mọi đường dẫn bị chặn.
 * MAY_THAT=http://localhost:4174/api/v1 → gọi vào bản đã cài (đóng gói, chạy qua web như người dùng) thay vì dựng máy chủ trong bài thử.
 * Chạy: DO_LO_HONG=1 (cần TEST_DATABASE_URL và CSDL <test>_thu100 đã có từ THU_100=1). Không xóa dữ liệu, chỉ thêm vai trò / người giả.
 * Lỗi ghi ra THU_QUYEN_REPORT.
 */
import 'reflect-metadata';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BRANCH_MEMBER, effectivePermissions, PERMISSIONS, withRequires, type Permission } from '@vin/shared';
import { TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../index.js';

const PASS = 'matkhau-gia-42b';
const GUARD_MSG = 'Bạn không có quyền làm việc này ở chi nhánh này';
/** Tên trường mang giá vốn / giá nhập / giá trị tồn. */
const COST_KEYS = new Set(['cost', 'lastCost', 'avgCost', 'unitCost', 'costPrice', 'totalValue', 'costValue', 'stockValue', 'purchasePrice', 'cogs', 'profit', 'grossProfit', 'margin']);
/** Đường dẫn có `value` là giá trị tồn / giá nhập. */
const VALUE_COST = /^GET \/(inventory\/(transfers|issues)|receiving\/|workshop\/repair-orders\/:id$)/;

interface Route {
  method: string;
  path: string;
  perms: string[];
}
function readRoutes(): Route[] {
  const root = join(import.meta.dirname, '../..');
  const out: Route[] = [];
  for (const m of readdirSync(root)) {
    let files: string[] = [];
    try {
      files = readdirSync(join(root, m, 'controllers')).filter((f) => f.endsWith('.ts'));
    } catch {
      continue;
    }
    for (const f of files) {
      const s = readFileSync(join(root, m, 'controllers', f), 'utf8');
      const pre = /@Controller\(\s*(?:'([^']*)')?/.exec(s)?.[1] ?? '';
      for (const c of s.matchAll(/@Can\(([^)]*)\)/g)) {
        const r = [...s.slice(0, c.index).matchAll(/@(Get|Post|Put|Patch|Delete)\(\s*(?:'([^']*)')?/g)].at(-1);
        if (!r) continue;
        const path = '/' + `${pre}/${r[2] ?? ''}`.split('/').filter(Boolean).join('/');
        out.push({ method: r[1]!.toUpperCase(), path, perms: c[1]!.split(',').map((x) => x.trim()).map((x) => (x === 'BRANCH_MEMBER' ? BRANCH_MEMBER : x.replace(/'/g, ''))) });
      }
    }
  }
  return out;
}

const DB_URL = TEST_DB_URL ? `${TEST_DB_URL}_thu100` : '';

describe.skipIf(!TEST_DB_URL || !process.env.DO_LO_HONG)('W42: dò lỗ hổng phân quyền (dữ liệu lộ, hành động lọt, sang chi nhánh khác)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let branch = '';
  let other = '';
  const tokens: Record<string, string> = {};
  const roleId: Record<string, string> = {};
  const loi = new Set<string>();
  const routes = readRoutes();
  const tag = Date.now().toString(36).slice(-5);
  const custPhones = new Set<string>();
  const supPhones = new Set<string>();
  const real: Record<string, string> = {};
  const stat: Record<string, number> = {};
  const keysSeen = new Map<string, Set<string>>();

  const call = async (user: string, method: string, path: string, body?: unknown, br = branch) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': br, 'idempotency-key': crypto.randomUUID(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : method === 'GET' ? undefined : '{}',
    });
    const t = await r.text();
    let j: any = null;
    try {
      j = t ? JSON.parse(t) : null;
    } catch {
      j = t;
    }
    return { status: r.status, body: j };
  };
  const guardBlocked = (r: { status: number; body: any }) => r.status === 403 && r.body?.message === GUARD_MSG;
  const newRole = async (name: string, permissions: string[]) => {
    const r = await call('chu', 'POST', '/staff/roles', { name: `${name} ${tag}`, permissions });
    if (r.status !== 201) throw new Error(`Không tạo được vai trò ${name}: ${r.body?.message}`);
    roleId[name] = r.body.id;
  };
  const setRole = (name: string, permissions: string[]) => call('chu', 'PUT', `/staff/roles/${roleId[name]}`, { name: `${name} ${tag}`, permissions });
  const newUser = async (u: string, role: string) => {
    const username = `${u}_${tag}`;
    const r = await call('chu', 'POST', '/staff/users', { username, fullName: `${u} (giả)`, tempPassword: PASS, roles: [{ branchId: branch, roleId: roleId[role] }] });
    if (r.status !== 201) throw new Error(`Không tạo được ${u}: ${r.body?.message}`);
    await pool.query(`update users set must_change_password = false where id = $1`, [r.body.id]);
    const l = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PASS }) });
    const lj = (await l.json()) as { token: string };
    if (!lj.token) throw new Error(`Đăng nhập ${u} không được: ${l.status} ${JSON.stringify(lj)}`);
    tokens[u] = lj.token;
    return r.body.id as string;
  };

  /** Điền mã thật cho tham số đường dẫn. */
  const fill = (p: string) =>
    p
      .replace(/^\/customers\/:id/, `/customers/${real.customer}`)
      .replace(/^\/vehicle-sales\/:id/, `/vehicle-sales/${real.vs}`)
      .replace(/^\/workshop\/repair-orders\/:id/, `/workshop/repair-orders/${real.ro}`)
      .replace(/^\/inventory\/transfers\/:id/, `/inventory/transfers/${real.transfer}`)
      .replace(/^\/inventory\/counts\/:id/, `/inventory/counts/${real.count}`)
      .replace(/^\/pos\/sales\/:id/, `/pos/sales/${real.sale}`)
      .replace(/^\/suppliers\/:id/, `/suppliers/${real.supplier}`)
      .replace(/^\/staff\/users\/:id/, `/staff/users/${real.user}`)
      .replace(/^\/cash\/shift-payments\/:shiftId/, `/cash/shift-payments/${real.shift}`)
      .replace(/:serial|:vin/g, real.vin ?? 'X')
      .replace(/:productCode|:code/g, real.code ?? 'X')
      .replace(/:[A-Za-z]+/g, (k) => (/id$/i.test(k) ? '00000000-0000-4000-8000-000000000000' : 'X'));
  const query = () => `?productCode=${encodeURIComponent(real.code ?? '')}&vin=${encodeURIComponent(real.vin ?? '')}&q=&all=1`;

  /** Soi câu trả lời tìm dữ liệu không được thấy. */
  const scan = (who: string, eff: Set<string>, route: string, v: unknown, key = '') => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 200)) scan(who, eff, route, x, key);
      return;
    }
    if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) scan(who, eff, route, x, k);
      return;
    }
    const s = String(v);
    if (process.env.DO_LOG_KEYS) {
      const set = keysSeen.get(key) ?? new Set<string>();
      if (set.size < 5) set.add(route.split(' ')[1]!);
      keysSeen.set(key, set);
    }
    if (custPhones.has(s) && !eff.has('customer.phone')) loi.add(`LỘ SĐT KHÁCH: ${route} (trường "${key}") trả số điện thoại khách cho người không tick "Khách hàng: SĐT" [${who}].`);
    else if (supPhones.has(s) && !eff.has('supplier.phone')) loi.add(`LỘ SĐT NCC: ${route} (trường "${key}") trả số điện thoại nhà cung cấp cho người không tick "NCC: SĐT" [${who}].`);
    if ((COST_KEYS.has(key) || (key === 'value' && VALUE_COST.test(route))) && !eff.has('product.cost') && /^-?\d+(\.\d+)?$/.test(s) && s !== '0') loi.add(`CÓ THỂ LỘ GIÁ VỐN: ${route} (trường "${key}") có số tiền cho người không tick "Giá vốn" [${who}].`);
    if (key === 'expected' && route.includes('/counts') && !eff.has('count.view_stock')) loi.add(`LỘ SỐ TRÊN SỔ (kiểm mù): ${route} [${who}].`);
  };

  /** Gọi mọi đường dẫn XEM (GET) người này được vào, soi dữ liệu. */
  const sweep = async (who: string, perms: string[]) => {
    const eff = new Set(effectivePermissions(perms));
    for (const r of routes) {
      if (r.method !== 'GET') continue;
      if (!r.perms.some((x) => x === BRANCH_MEMBER || eff.has(x))) continue;
      const path = fill(r.path);
      const res = await call('do42', 'GET', path + query());
      if (guardBlocked(res)) loi.add(`Bị chặn sai: ${r.path} [${who}]`);
      if (res.status >= 500) loi.add(`Lỗi máy chủ ${res.status}: GET ${r.path} [${who}]`);
      stat[res.status] = (stat[res.status] ?? 0) + 1;
      if (res.status === 200) scan(who, eff, `GET ${r.path}`, res.body);
    }
  };

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: DB_URL });
    process.env.DATABASE_URL = DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    branch = (await pool.query(`select branch_id from vehicle_sales group by branch_id order by count(*) desc limit 1`)).rows[0].branch_id;
    other = (await pool.query(`select id from branches where id <> $1 limit 1`, [branch])).rows[0].id;
    for (const r of (await pool.query(`select phone, sub_phone from customers`)).rows) for (const x of [r.phone, r.sub_phone]) if (x) custPhones.add(x);
    for (const r of (await pool.query(`select phone from suppliers where phone is not null`)).rows) supPhones.add(r.phone);
    const one = async (k: string, q: string) => (real[k] = (await pool.query(q, [branch])).rows[0]?.v);
    await one('vs', `select id v from vehicle_sales where branch_id = $1 order by created_at desc limit 1`);
    await one('customer', `select customer_id v from vehicle_sales where branch_id = $1 order by created_at desc limit 1`);
    await one('ro', `select id v from repair_orders where branch_id = $1 order by created_at desc limit 1`);
    await one('transfer', `select id v from transfers where from_branch_id = $1 order by created_at desc limit 1`);
    await one('count', `select id v from stock_counts where branch_id = $1 order by created_at desc limit 1`);
    await one('sale', `select id v from retail_sales where branch_id = $1 order by created_at desc limit 1`);
    await one('supplier', `select s.id v from suppliers s join branches b on b.company_id = s.company_id where b.id = $1 and s.phone is not null limit 1`);
    await one('user', `select user_id v from user_branch_roles where branch_id = $1 limit 1`);
    await one('shift', `select id v from cash_shifts where branch_id = $1 order by opened_at desc limit 1`);
    await one('vin', `select vin v from vehicle_sales where branch_id = $1 and vin is not null limit 1`);
    await one('code', `select product_code v from stock_ledger sl join warehouses w on w.id = sl.warehouse_id where w.branch_id = $1 and item_kind = 'part' group by product_code order by count(*) desc limit 1`);
    const owner = (await pool.query(`select id from roles where code = 'owner'`)).rows[0].id;
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, 'Chủ dò giả', $2, false) returning id`, [`chu_${tag}`, await hashPassword(PASS)]);
    await pool.query(`insert into user_branch_roles values ($1, $2, $3)`, [u.rows[0].id, branch, owner]);
    if (process.env.MAY_THAT) base = process.env.MAY_THAT;
    else {
      const { AppModule } = await import('../../../app.module.js');
      const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
      app = mod.createNestApplication();
      app.setGlobalPrefix('api/v1');
      await app.listen(0);
      base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    }
    const l = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: `chu_${tag}`, password: PASS }) });
    tokens.chu = ((await l.json()) as { token: string }).token;
  }, 120_000);

  afterAll(async () => {
    if (process.env.DO_LOG_KEYS) writeFileSync(process.env.DO_LOG_KEYS, JSON.stringify({ stat, real, phones: custPhones.size, keys: Object.fromEntries([...keysSeen].map(([k, v]) => [k, [...v]])) }, null, 1));
    const f = process.env.THU_QUYEN_REPORT;
    if (f) writeFileSync(f, loi.size ? [...loi].sort().map((x, i) => `${i + 1}. ${x}`).join('\n') + '\n' : 'Không có lỗ hổng.\n');
    await app?.close();
    await pool?.end();
  });

  it('dữ liệu thử đủ', () => {
    expect(Object.values(real).filter(Boolean).length).toBeGreaterThan(9);
    expect(custPhones.size).toBeGreaterThan(10);
  });

  it(
    'A. dữ liệu lộ: 110 lượt mỗi lượt một ô, và 5 nhân viên mẫu',
    async () => {
      await newRole('do_o', ['product.view']);
      await newUser('do42', 'do_o');
      for (const p of Object.keys(PERMISSIONS) as Permission[]) {
        const perms = withRequires([p]);
        if ((await setRole('do_o', perms)).status !== 200) {
          loi.add(`Chủ không lưu được vai trò chỉ có ô ${p}`);
          continue;
        }
        await sweep(`chỉ ô ${p}`, perms);
      }
      const five: [string, Permission[]][] = [
        ['Thủ kho kiểm mù', ['count.view', 'count.create', 'count.complete', 'transfer.receive', 'stock.view']],
        ['Bán hàng hạn chế', ['invoice.create', 'invoice.view', 'customer.view', 'customer.create', 'customer.update', 'vehicle_sale.view', 'vehicle_sale.create']],
        ['Bán hàng đầy đủ', ['invoice.create', 'invoice.view', 'customer.view', 'customer.phone', 'customer.owner', 'pos.edit_discount', 'pos.edit_seller', 'pos.edit_price']],
        ['Kế toán chỉ xem', ['product.view', 'supplier.view', 'cashbook.view', 'report.daily', 'customer_debt.view', 'supplier_debt.view']],
        ['Cố vấn dịch vụ', ['ro.view', 'ro.create', 'ro.update', 'ro.parts', 'customer.view']],
      ];
      for (const [name, ps] of five) {
        const perms = withRequires(ps);
        await setRole('do_o', perms);
        await sweep(name, perms);
      }
    },
    20 * 60_000,
  );

  it(
    'D. cửa vào: 110 ô × mọi đường dẫn — tick thì vào được, không tick thì bị chặn',
    async () => {
      if (!roleId.do_o) {
        await newRole('do_o', ['product.view']);
        await newUser('do42', 'do_o');
      }
      const FAKE = '00000000-0000-4000-8000-000000000000';
      for (const p of Object.keys(PERMISSIONS) as Permission[]) {
        const perms = withRequires([p]);
        await setRole('do_o', perms);
        const eff = new Set(effectivePermissions(perms));
        for (const r of routes) {
          const should = r.perms.some((x) => x === BRANCH_MEMBER || eff.has(x));
          // Ghi (POST/PUT/PATCH/DELETE): mã giả, thân rỗng → chỉ thử cửa vào, không làm thay đổi dữ liệu thật.
          const path = r.method === 'GET' ? fill(r.path) + query() : r.path.replace(/:[A-Za-z]+/g, (k) => (/id$/i.test(k) ? FAKE : 'X-GIA'));
          const res = await call('do42', r.method, path, r.method === 'GET' ? undefined : {});
          const blocked = guardBlocked(res);
          if (should && blocked) loi.add(`TICK MÀ KHÔNG LÀM ĐƯỢC: ô ${p} — ${r.method} ${r.path} bị chặn.`);
          if (!should && !blocked) loi.add(`LỖ HỔNG: chỉ có ô ${p} mà ${r.method} ${r.path} không bị chặn (trả ${res.status}).`);
          if (res.status >= 500) loi.add(`Lỗi máy chủ ${res.status}: ${r.method} ${r.path} [ô ${p}]`);
        }
      }
    },
    30 * 60_000,
  );

  it(
    'B. hành động lọt: làm lén việc của ô khác',
    async () => {
      // B1. Tạo đơn xe kèm thu cọc khi không tick "Bán xe: thu cọc, thu tiền".
      await setRole('do_o', withRequires(['vehicle_sale.create', 'customer.view']));
      const vs = await call('do42', 'POST', '/vehicle-sales', { customerId: real.customer, productCode: 'X', model: 'X', batteryService: 'X', payments: [{ method: 'cash', amount: '1000000' }] });
      if (!/thu cọc|thu tiền/i.test(vs.body?.message ?? '')) loi.add(`HÀNH ĐỘNG LỌT: không tick "Bán xe: thu cọc" mà tạo đơn xe kèm tiền cọc không bị chặn (trả ${vs.status} ${vs.body?.message}).`);
      // B2. Nhận khách web → tạo khách mới khi không tick "Khách hàng: tạo".
      const lead = await pool.query(`insert into online_leads (branch_id, kind, name, phone, consent_at) values ($1, (select enum_range(null::lead_kind))[1], 'Khách web giả', $2, now()) returning id`, [branch, '09' + String(Date.now()).slice(-8)]).catch((e) => ({ rows: [], e }));
      if ((lead as any).rows?.[0]) {
        await setRole('do_o', withRequires(['lead.update']));
        const cv = await call('do42', 'POST', `/online-leads/${(lead as any).rows[0].id}/convert`);
        if (cv.status < 400) loi.add('HÀNH ĐỘNG LỌT: không tick "Khách hàng: tạo" mà "Khách web → tạo khách" vẫn tạo được khách mới.');
      } else loi.add(`Không tạo được khách web giả để thử: ${(lead as any).e?.message}`);
      // B3. Lập lệnh sửa chữa nhanh mà xuất phụ tùng / thu tiền khi không tick.
      await setRole('do_o', withRequires(['ro.create']));
      const q = await call('do42', 'POST', '/workshop/quick', { vin: real.vin, customerId: real.customer, lines: [], issueParts: true, collect: true });
      if (q.status >= 500) loi.add(`Lỗi máy chủ ${q.status} ở POST /workshop/quick`);
      // B4. Bán quầy: giảm giá / đổi người bán / bảng giá khi không tick (đã có ở bài thử từng ô) — thử lại trên dữ liệu thật.
      await setRole('do_o', withRequires(['invoice.create']));
      const pos = await call('do42', 'POST', '/pos/sales', { warehouseId: '00000000-0000-4000-8000-000000000000', lines: [{ productCode: real.code, qty: '1', discount: '1000' }], payments: [] });
      if (!/giảm giá/.test(pos.body?.message ?? '')) loi.add(`HÀNH ĐỘNG LỌT: bán quầy giảm giá không có ô "Giảm giá" (trả ${pos.status} ${pos.body?.message}).`);
      // B5. Sửa SĐT khách qua thẻ khách khi không tick SĐT.
      await setRole('do_o', withRequires(['customer.update']));
      const ph = await call('do42', 'PATCH', `/customers/${real.customer}`, { phone: '0900000043' });
      if (ph.status !== 403) loi.add(`HÀNH ĐỘNG LỌT: không tick "SĐT" mà sửa được SĐT khách (trả ${ph.status}).`);
      // B6. Xuất hủy khi chỉ có ô "Xuất dùng nội bộ".
      await setRole('do_o', withRequires(['issue.internal']));
      const sc = await call('do42', 'POST', '/inventory/issues', { warehouseId: '00000000-0000-4000-8000-000000000000', kind: 'scrap', reason: 'thử lỗ hổng', lines: [{ productCode: real.code, qty: '1' }] });
      if (sc.status !== 403) loi.add(`HÀNH ĐỘNG LỌT: chỉ có ô "Xuất dùng nội bộ" mà xuất hủy không bị chặn (trả ${sc.status} ${sc.body?.message}).`);
      // B7. Tự nâng quyền: người có "Người dùng: sửa" tự gán vai trò cao hơn cho mình / sửa vai trò mình đang giữ.
      await call('chu', 'PUT', `/staff/roles/${roleId.do_o}`, { name: `do_o ${tag}`, permissions: withRequires(['user.view', 'user.update']) });
      const me = (await call('do42', 'GET', '/auth/me')).body;
      const self = await call('do42', 'PUT', `/staff/roles/${roleId.do_o}`, { name: `do_o ${tag}`, permissions: withRequires(['user.view', 'user.update', 'product.cost']) });
      if (self.status < 400) loi.add('HÀNH ĐỘNG LỌT: tự thêm ô vào vai trò mình đang giữ.');
      const owner = (await pool.query(`select id from roles where code = 'owner'`)).rows[0].id;
      const up = await call('do42', 'PUT', `/staff/users/${me?.id ?? me?.user?.id}/roles`, { roles: [{ branchId: branch, roleId: owner }] });
      if (up.status < 400) loi.add('HÀNH ĐỘNG LỌT: tự gán vai trò Chủ đại lý cho mình.');
    },
    5 * 60_000,
  );

  it(
    'C. sang chi nhánh khác: có vai trò ở chi nhánh này, gửi chi nhánh khác → bị chặn hết',
    async () => {
      await setRole('do_o', withRequires(Object.keys(PERMISSIONS).filter((p) => !['user.view', 'user.create', 'user.update', 'branch.update', 'bank_account.create', 'bank_account.update', 'opening.manage', 'book_lock.update', 'approve.owner', 'commission.update'].includes(p))));
      for (const r of routes) {
        const res = await call('do42', r.method, fill(r.path), undefined, other);
        if (!guardBlocked(res)) loi.add(`SANG CHI NHÁNH KHÁC: ${r.method} ${r.path} không bị chặn (trả ${res.status}).`);
      }
    },
    10 * 60_000,
  );

  it('tổng kết: không có lỗ hổng', () => {
    expect([...loi]).toEqual([]);
  });
});
