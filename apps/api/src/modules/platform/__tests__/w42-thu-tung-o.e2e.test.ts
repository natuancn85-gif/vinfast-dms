/**
 * W42 — anh dặn: viết lại phân vai trò theo cây quyền KiotViet, rồi "tạo 5 nhân viên, thử tất cả các tick trong vai trò
 * đã hoạt động đúng chưa, lỗi thì ghi ra, rồi sửa".
 *
 * Phần 1 — thử TỪNG Ô TICK trên MỌI đường dẫn API: một nhân viên thử, chủ đại lý sửa vai trò của người đó còn đúng một ô
 * (kèm ô đi kèm) rồi gọi hết các đường dẫn: được gọi khi và chỉ khi đường dẫn mở cho ô đó (kiểm luôn R13: sửa vai trò có hiệu lực ngay).
 * Ô không mở đường dẫn nào và không phải quyền mức trường → ghi lỗi "ô tick không có tác dụng".
 * Phần 2 — 5 nhân viên với 5 vai trò khác nhau, thử quyền mức trường (kiểm mù, che SĐT, giá vốn, giảm giá / bảng giá / người bán),
 * mỗi chi nhánh một vai trò (R1), không cấp quyền cao hơn mình (R15), vai trò cũ vẫn chạy.
 * Lỗi gom vào `loi[]`, ghi ra file (THU_QUYEN_REPORT=đường dẫn) và test hỏng nếu có lỗi.
 */
import 'reflect-metadata';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BRANCH_MEMBER, effectivePermissions, PERMISSIONS, withRequires, type Permission } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../index.js';

const PASS = 'matkhau-gia-42';
const FAKE_ID = '00000000-0000-4000-8000-000000000000';
const GUARD_MSG = 'Bạn không có quyền làm việc này ở chi nhánh này';

/** Quyền mức trường / quyền dùng trong service (không mở đường dẫn riêng): thử ở phần 2. */
const FIELD_LEVEL: Permission[] = ['product.cost', 'product.purchase_price', 'count.view_stock', 'customer.phone', 'customer.owner', 'supplier.phone', 'pos.edit_price', 'pos.edit_discount', 'pos.edit_seller', 'pos.view_stock', 'pricebook.view', 'approve.owner'];
/** Ô chỉ có ở giao diện: file bảng giá tạo ngay trên trình duyệt từ dữ liệu người dùng đã xem được. */
const UI_ONLY: Permission[] = ['pricebook.export'];

interface Route {
  method: string;
  path: string;
  perms: string[];
  file: string;
}

/** Đọc mọi đường dẫn có @Can từ mã nguồn controller (route đứng trước @Can). */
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
        const before = s.slice(0, c.index);
        const rs = [...before.matchAll(/@(Get|Post|Put|Patch|Delete)\(\s*(?:'([^']*)')?/g)];
        const r = rs.at(-1);
        if (!r) continue;
        const path = '/' + `${pre}/${r[2] ?? ''}`.split('/').filter(Boolean).join('/');
        const perms = c[1]!.split(',').map((x) => x.trim()).map((x) => (x === 'BRANCH_MEMBER' ? BRANCH_MEMBER : x.replace(/'/g, '')));
        out.push({ method: r[1]!.toUpperCase(), path, perms, file: `${m}/${f}` });
      }
    }
  }
  return out;
}

const fill = (p: string) => p.replace(/:[A-Za-z]+/g, (k) => (/id$/i.test(k) ? FAKE_ID : 'X-GIA'));

describe.skipIf(!TEST_DB_URL)('W42: thử từng ô tick và 5 nhân viên', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const roleId: Record<string, string> = {};
  const loi: string[] = [];
  const routes = readRoutes();

  const call = async (user: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': env.hb.branchId, 'idempotency-key': crypto.randomUUID(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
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
  const setRole = async (code: string, permissions: string[]) => {
    const r = await call('chu42', 'PUT', `/staff/roles/${roleId[code]}`, { name: code, permissions });
    if (r.status !== 200) loi.push(`Chủ đại lý không lưu được vai trò ${code} với [${permissions.join(', ')}]: ${r.status} ${r.body?.message}`);
    return r;
  };
  const newRole = async (code: string, permissions: string[]) => {
    const r = await call('chu42', 'POST', '/staff/roles', { name: code, permissions });
    if (r.status !== 201) throw new Error(`Không tạo được vai trò ${code}: ${r.body?.message}`);
    roleId[code] = r.body.id;
  };
  const newUser = async (username: string, role: string) => {
    const r = await call('chu42', 'POST', '/staff/users', { username, fullName: `${username} (giả)`, tempPassword: PASS, roles: [{ branchId: env.hb.branchId, roleId: roleId[role] }] });
    if (r.status !== 201) throw new Error(`Không tạo được ${username}: ${r.body?.message}`);
    ids[username] = r.body.id;
    await pool.query(`update users set must_change_password = false where id = $1`, [r.body.id]);
    const l = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PASS }) });
    tokens[username] = ((await l.json()) as { token: string }).token;
  };

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const owner = (await pool.query(`select id from roles where code = 'owner'`)).rows[0].id;
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('chu42', 'Chủ giả', $1, false) returning id`, [await hashPassword(PASS)]);
    ids.chu42 = u.rows[0].id;
    await pool.query(`insert into user_branch_roles values ($1, $2, $3)`, [ids.chu42, env.hb.branchId, owner]);
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    const l = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'chu42', password: PASS }) });
    tokens.chu42 = ((await l.json()) as { token: string }).token;
    // Dữ liệu giả cho phần 2: một mã hàng có tồn, một khách, một NCC (số điện thoại giả).
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', 'PT-GIA-42', 'Phụ tùng giả 42', 'qty', 'manual')`, [company]);
  }, 60_000);

  afterAll(async () => {
    const f = process.env.THU_QUYEN_REPORT;
    if (f) writeFileSync(f, loi.length ? loi.map((x, i) => `${i + 1}. ${x}`).join('\n') + '\n' : 'Không có lỗi.\n');
    await app?.close();
    await pool?.end();
  });

  it('đọc được mọi đường dẫn có kiểm quyền, mã quyền đều có thật', () => {
    expect(routes.length).toBeGreaterThan(230);
    for (const r of routes) for (const p of r.perms) if (p !== BRANCH_MEMBER && !Object.hasOwn(PERMISSIONS, p)) loi.push(`${r.method} ${r.path} (${r.file}) dùng mã quyền không có: ${p}`);
  });

  it(
    'phần 1: từng ô tick mở đúng các đường dẫn của nó, không hơn không kém',
    async () => {
      await newRole('thu_o', ['product.view']);
      await newUser('thu42', 'thu_o');
      // Chưa có ô nào (vai trò trống không lưu được): dùng một ô tạm rồi đổi dần.
      for (const p of Object.keys(PERMISSIONS) as Permission[]) {
        const perms = withRequires([p]);
        if ((await setRole('thu_o', perms)).status !== 200) continue;
        const eff = new Set(effectivePermissions(perms));
        let opened = 0;
        for (const r of routes) {
          const should = r.perms.some((x) => x === BRANCH_MEMBER || eff.has(x));
          const res = await call('thu42', r.method, fill(r.path));
          const blocked = guardBlocked(res);
          if (should && blocked) loi.push(`Ô «${PERMISSIONS[p]}» (${p}): ${r.method} ${r.path} lẽ ra được gọi nhưng bị chặn.`);
          if (!should && !blocked) loi.push(`Ô «${PERMISSIONS[p]}» (${p}): ${r.method} ${r.path} lẽ ra bị chặn nhưng lại gọi được (trả ${res.status}).`);
          if (should && !blocked && r.perms.includes(p)) opened++;
          if (res.status >= 500) loi.push(`Ô ${p}: ${r.method} ${r.path} lỗi máy chủ ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
        }
        if (!opened && !FIELD_LEVEL.includes(p) && !UI_ONLY.includes(p)) loi.push(`Ô «${PERMISSIONS[p]}» (${p}) không mở đường dẫn nào trên máy chủ (chỉ ẩn / hiện trên giao diện).`);
      }
    },
    20 * 60_000,
  );

  it(
    'phần 2: 5 nhân viên, quyền mức trường, mỗi chi nhánh một vai trò, không cấp quyền cao hơn mình',
    async () => {
      const chu = (m: string, p: string, b?: unknown) => call('chu42', m, p, b);
      const cust = await chu('POST', '/customers', { name: 'Khách giả W42', phone: '0912345678' });
      if (cust.status !== 201) loi.push(`Chủ không tạo được khách giả: ${cust.body?.message}`);
      const sup = await chu('POST', '/suppliers', { name: 'NCC giả W42', phone: '0987654321' });
      if (sup.status !== 201) loi.push(`Chủ không tạo được NCC giả: ${sup.body?.message}`);

      // 1. Thủ kho kiểm mù
      await newRole('kho_mu', withRequires(['count.view', 'count.create', 'count.complete', 'transfer.receive', 'stock.view']));
      await newUser('kho42', 'kho_mu');
      const cnt = await call('kho42', 'POST', '/inventory/counts', { warehouseId: env.hb.mainWarehouseId, kind: 'cycle' });
      if (cnt.status !== 201) loi.push(`Thủ kho (kiểm mù) không mở được phiếu kiểm: ${cnt.status} ${cnt.body?.message}`);
      else {
        const d = await call('kho42', 'GET', `/inventory/counts/${cnt.body.id}`);
        if (!d.body?.blind || d.body.lines.some((l: any) => l.expected !== null)) loi.push('Kiểm mù: vẫn thấy số trên sổ khi không tick "Kiểm kho: xem tồn kho".');
        const d2 = await chu('GET', `/inventory/counts/${cnt.body.id}`);
        if (d2.body?.blind) loi.push('Chủ đại lý xem phiếu kiểm lại bị kiểm mù.');
      }
      if (!guardBlocked(await call('kho42', 'POST', '/inventory/transfers', {}))) loi.push('Thủ kho chỉ có "Nhận hàng" nhưng tạo được phiếu chuyển.');
      // R13: bỏ ô tồn kho → bị chặn ngay lần gọi sau.
      if ((await call('kho42', 'GET', '/inventory/stock-card?productCode=PT-GIA-42')).status === 403) loi.push('Thủ kho có ô "Tồn kho" mà không xem được thẻ kho.');
      await setRole('kho_mu', withRequires(['count.view', 'count.create', 'count.complete', 'transfer.receive']));
      if (!guardBlocked(await call('kho42', 'GET', '/inventory/stock-card?productCode=PT-GIA-42'))) loi.push('R13: bỏ ô "Tồn kho" khỏi vai trò nhưng người đang giữ vai trò vẫn xem được thẻ kho.');

      // 2. Bán hàng hạn chế: không SĐT, không giảm giá / bảng giá / người bán, không đổi người phụ trách
      await newRole('ban_han_che', withRequires(['invoice.create', 'invoice.view', 'customer.view', 'customer.create', 'customer.update']));
      await newUser('ban42', 'ban_han_che');
      const list = await call('ban42', 'GET', '/customers/list');
      const row = (list.body ?? []).find((c: any) => c.name === 'Khách giả W42');
      if (!row) loi.push('Bán hàng hạn chế không thấy khách trong danh sách.');
      else if (row.phone === '0912345678') loi.push('Không tick "SĐT khách" mà vẫn thấy số điện thoại khách trong danh sách.');
      const search = await call('ban42', 'GET', '/customers?q=Khách giả');
      if ((search.body ?? []).some((c: any) => c.phone === '0912345678')) loi.push('Không tick "SĐT khách" mà ô tìm khách (màn bán) vẫn trả số điện thoại.');
      const card = await call('ban42', 'GET', `/customers/${cust.body?.id}`);
      if (card.body?.phone === '0912345678') loi.push('Không tick "SĐT khách" mà thẻ khách vẫn hiện số điện thoại.');
      if ((await call('ban42', 'PATCH', `/customers/${cust.body?.id}`, { phone: '0911111111' })).status !== 403) loi.push('Không tick "SĐT khách" mà vẫn sửa được số điện thoại.');
      if ((await call('ban42', 'PATCH', `/customers/${cust.body?.id}`, { phone: card.body?.phone, note: 'ghi chú giả' })).status !== 200) loi.push('Sửa khách (gửi lại số đang che ***) bị từ chối: ô che phải được bỏ qua.');
      if ((await pool.query(`select phone from customers where id = $1`, [cust.body?.id])).rows[0]?.phone !== '0912345678') loi.push('Gửi lại số đang che làm mất số điện thoại thật của khách.');
      if ((await call('ban42', 'PATCH', `/customers/${cust.body?.id}`, { ownerUserId: ids.chu42 })).status !== 403) loi.push('Không tick "Người phụ trách" mà vẫn đổi được người phụ trách khách.');
      const sale = { warehouseId: env.hb.mainWarehouseId, lines: [{ productCode: 'PT-GIA-42', qty: '1' }], payments: [] };
      const disc = await call('ban42', 'POST', '/pos/sales', { ...sale, lines: [{ productCode: 'PT-GIA-42', qty: '1', discount: '1000' }] });
      if (!/giảm giá/.test(disc.body?.message ?? '')) loi.push(`Không tick "Giảm giá" mà màn bán không chặn giảm giá (trả ${disc.status} ${disc.body?.message}).`);
      const seller = await call('ban42', 'POST', '/pos/sales', { ...sale, sellerId: ids.chu42 });
      if (!/người bán/.test(seller.body?.message ?? '')) loi.push(`Không tick "Người bán" mà vẫn đổi được người bán (trả ${seller.status} ${seller.body?.message}).`);
      const book = await call('ban42', 'POST', '/pos/sales', { ...sale, priceBookId: FAKE_ID });
      if (!/bảng giá/.test(book.body?.message ?? '')) loi.push(`Không tick "Đơn giá" mà vẫn đổi được bảng giá (trả ${book.status} ${book.body?.message}).`);
      const items = await call('ban42', 'GET', '/catalog/items?q=PT-GIA-42&onHand=sale');
      if ((items.body ?? []).some((x: any) => x.onHand !== undefined)) loi.push('Không tick "Màn bán hàng: xem tồn kho" mà ô tìm hàng vẫn trả số tồn.');
      if (!(items.body ?? []).every((x: any) => typeof x.inStock === 'boolean')) loi.push('Không tick "xem tồn kho": ô tìm hàng phải còn báo còn / hết hàng.');
      const vs = await call('ban42', 'POST', '/vehicle-sales', {});
      if (!guardBlocked(vs)) loi.push('Bán hàng quầy (không tick "Bán xe: tạo") lại gọi được tạo đơn xe.');

      // 3. Bán hàng đầy đủ: có SĐT, giảm giá, người bán
      await newRole('ban_day_du', withRequires(['invoice.create', 'invoice.view', 'customer.view', 'customer.phone', 'customer.owner', 'pos.edit_discount', 'pos.edit_seller', 'pos.edit_price']));
      await newUser('ban42b', 'ban_day_du');
      const l2 = await call('ban42b', 'GET', '/customers/list');
      if (!(l2.body ?? []).some((c: any) => c.phone === '0912345678')) loi.push('Có tick "SĐT khách" mà vẫn bị che số.');
      const d2 = await call('ban42b', 'POST', '/pos/sales', { ...sale, lines: [{ productCode: 'PT-GIA-42', qty: '1', discount: '1000' }], sellerId: ids.chu42 });
      if (/Vai trò của bạn không được/.test(d2.body?.message ?? '')) loi.push(`Có tick giảm giá + người bán mà màn bán vẫn chặn: ${d2.body?.message}`);

      // 4. Kế toán xem: hàng hóa không giá vốn, NCC không SĐT
      await newRole('ke_toan_xem', withRequires(['product.view', 'supplier.view', 'cashbook.view', 'report.daily']));
      await newUser('ke42', 'ke_toan_xem');
      const pr = await call('ke42', 'GET', '/catalog/products');
      if (pr.status !== 200) loi.push(`Kế toán (có ô "Hàng hóa: xem") không mở được danh sách hàng: ${pr.status}`);
      else if (pr.body.totalValue !== null || pr.body.rows.some((r: any) => r.cost !== null || r.lastCost !== null)) loi.push('Không tick "Giá vốn / Giá nhập" mà danh sách hàng vẫn trả giá vốn / giá nhập / tổng giá trị tồn.');
      const bk = await chu('POST', '/catalog/price-books', { name: 'Bảng giá giả 42', branchIds: [env.hb.branchId] });
      if (bk.status !== 201) loi.push(`Chủ không tạo được bảng giá giả: ${bk.status} ${bk.body?.message}`);
      else {
        await chu('POST', `/catalog/price-books/${bk.body.id}/prices`, { lines: [{ productCode: 'PT-GIA-42', price: '50000' }] });
        const pb = await call('ke42', 'GET', `/catalog/products?bookIds=${bk.body.id}`);
        if (pb.body?.rows?.some((r: any) => Object.keys(r.bookPrices ?? {}).length)) loi.push('Không tick "Thiết lập giá: xem" mà vẫn thấy giá theo bảng giá.');
        const pbChu = await chu('GET', `/catalog/products?bookIds=${bk.body.id}`);
        if (!pbChu.body?.rows?.some((r: any) => Object.keys(r.bookPrices ?? {}).length)) loi.push('Chủ đại lý không thấy giá theo bảng giá.');
      }
      const prChu = await chu('GET', '/catalog/products');
      if (prChu.body?.totalValue === null) loi.push('Chủ đại lý bị ẩn giá vốn.');
      const sl = await call('ke42', 'GET', '/suppliers');
      if ((sl.body ?? []).some((s: any) => s.phone === '0987654321')) loi.push('Không tick "SĐT nhà cung cấp" mà vẫn thấy số NCC.');
      if (!guardBlocked(await call('ke42', 'PUT', `/suppliers/${sup.body?.id}`, { name: 'Đổi tên' }))) loi.push('Kế toán chỉ xem NCC mà sửa được NCC.');
      if (!guardBlocked(await call('ke42', 'POST', '/cash/vouchers', {}))) loi.push('Kế toán chỉ xem sổ quỹ mà lập được phiếu thu chi.');
      if ((await call('ke42', 'GET', '/reports/daily')).status !== 200) loi.push('Kế toán có ô "Báo cáo cuối ngày" mà không mở được.');
      if (!guardBlocked(await call('ke42', 'GET', '/reports/morning'))) loi.push('Kế toán không tick "Báo sáng" mà vẫn xem được.');

      // 5. Quản lý nhân viên (không phải chủ): R1 mỗi chi nhánh một vai trò, R15 không cấp quyền cao hơn mình
      await newRole('ql_nv', withRequires(['user.view', 'user.create', 'user.update', 'invoice.view', 'approve.manager']));
      await newUser('ql42', 'ql_nv');
      const two = await call('ql42', 'POST', '/staff/users', { username: 'nv2vaitro', fullName: 'Hai vai trò', tempPassword: PASS, roles: [{ branchId: env.hb.branchId, roleId: roleId.ban_han_che }, { branchId: env.hb.branchId, roleId: roleId.ke_toan_xem }] });
      if (two.body?.code !== 'ONE_ROLE_PER_BRANCH') loi.push(`R1: gán hai vai trò cùng một chi nhánh mà không bị chặn (trả ${two.status} ${two.body?.code}).`);
      const above = await call('ql42', 'POST', '/staff/roles', { name: 'Vượt quyền (giả)', permissions: withRequires(['approve.owner']) });
      if (above.body?.code !== 'ROLE_ABOVE_YOU') loi.push(`R15: quản lý tạo được vai trò có "Duyệt của chủ đại lý" (trả ${above.status} ${above.body?.code}).`);
      const giveCost = await call('ql42', 'POST', '/staff/roles', { name: 'Có giá vốn (giả)', permissions: withRequires(['product.cost']) });
      if (giveCost.body?.code !== 'ROLE_ABOVE_YOU') loi.push(`R15: quản lý cấp được ô "Giá vốn" mình không có (trả ${giveCost.status} ${giveCost.body?.code}).`);
      const giveUser = await call('ql42', 'POST', '/staff/roles', { name: 'Quản lý người dùng 2 (giả)', permissions: withRequires(['user.view']) });
      if (giveUser.body?.code !== 'ROLE_ABOVE_YOU') loi.push(`Quyền chỉ chủ đại lý cấp (người dùng) mà quản lý cấp được (trả ${giveUser.status} ${giveUser.body?.code}).`);
      const okRole = await call('ql42', 'POST', '/staff/roles', { name: 'Xem hóa đơn (giả)', permissions: ['invoice.view'] });
      if (okRole.status !== 201) loi.push(`Quản lý không tạo được vai trò trong quyền của mình: ${okRole.body?.message}`);

      // Vai trò cũ (mã quyền W33) vẫn chạy: mã cũ quy đổi sang ô mới.
      const legacy = (await pool.query(`insert into roles (code, name, permissions) values ('cu42', 'Bán hàng (mã cũ)', '{sales.manage,docs.view}') returning id`)).rows[0].id;
      const lu = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('cu42', 'Cũ giả', $1, false) returning id`, [await hashPassword(PASS)]);
      await pool.query(`insert into user_branch_roles values ($1, $2, $3)`, [lu.rows[0].id, env.hb.branchId, legacy]);
      const ll = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'cu42', password: PASS }) });
      tokens.cu42 = ((await ll.json()) as { token: string }).token;
      if ((await call('cu42', 'GET', '/vehicle-sales')).status !== 200) loi.push('Vai trò cũ "sales.manage" không còn xem được đơn xe.');
      if (!guardBlocked(await call('cu42', 'GET', '/cash/book'))) loi.push('Vai trò cũ "sales.manage" lại xem được sổ quỹ.');
    },
    5 * 60_000,
  );

  it('tổng kết: không có lỗi', () => {
    expect(loi).toEqual([]);
  });
});
