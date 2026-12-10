/**
 * W40 — Thử tải: 50 sản phẩm + lượng tồn, mỗi tính năng nhập 100 lần (dữ liệu giả, đúng và sai lẫn lộn),
 * dò lỗi cấu trúc (lỗi 500), lỗi phân quyền, lỗi gây thất thoát / sai số tiền, lỗi kho, lỗi ghi trùng.
 * Chạy riêng (không nằm trong bộ test thường), CSDL riêng `<tên CSDL test>_thu100` để chạy song song khi đang sửa:
 *   THU_100=1 npx vitest run src/thu-tai
 * Ghi lỗi ra docs/viec/W40-thu-100-lan/loi.jsonl và bao-cao.md (ghi dần trong lúc chạy).
 * W43: thêm 11 tính năng làm sau W40 (sửa khách, NCC, hồ sơ, quyền riêng, khung giờ, khóa sổ, bảng giá, hủy phiếu thu chi,
 * hủy đặt hàng, hủy / mở lại lệnh sửa chữa, lịch sử thao tác). Anh dặn chạy 200 lần:
 *   THU_100=1 THU_LAN=200 THU_RA=W43-thu-200-lan npx vitest run src/thu-tai
 */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLES, hasPermission } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../test-kit/db.js';
import { hashPassword } from '../../modules/platform/index.js';

const RUN = !!process.env.THU_100 && !!TEST_DB_URL;
const N = Number(process.env.THU_LAN ?? 100);
const OUT = join(import.meta.dirname, '../../../../../docs/viec', process.env.THU_RA ?? 'W40-thu-100-lan');
const PASS = 'matkhau-thu-100';

// ---------------------------------------------------------------- số ngẫu nhiên có hạt giống (chạy lại ra y hệt)
let seed = Number(process.env.THU_SEED ?? 20261208);
const rnd = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const chance = (p: number) => rnd() < p;

// ---------------------------------------------------------------- ghi lỗi
type Kind = 'CAU_TRUC' | 'PHAN_QUYEN' | 'TIEN' | 'KHO' | 'GHI_TRUNG' | 'TU_CHOI_HOP_LE' | 'KHAC';
const seen = new Set<string>();
const counts: Record<string, Record<string, number>> = {};
const errs: { kind: Kind; feature: string; msg: string; detail?: unknown }[] = [];
function bug(kind: Kind, feature: string, msg: string, detail?: unknown, key = `${kind}|${feature}|${msg}`) {
  if (seen.has(key)) return;
  seen.add(key);
  const e = { kind, feature, msg, detail };
  errs.push(e);
  appendFileSync(join(OUT, 'loi.jsonl'), JSON.stringify({ t: new Date().toISOString(), ...e }) + '\n');
}
const tally = (feature: string, k: string) => {
  counts[feature] ??= {};
  counts[feature][k] = (counts[feature][k] ?? 0) + 1;
};
function writeReport(done = false) {
  const lines = [`# Thử tải ${N} lần mỗi tính năng — ${done ? 'XONG' : 'đang chạy'} (${new Date().toISOString()})`, '', `Mỗi tính năng ${N} lần, hạt giống ${process.env.THU_SEED ?? 20261208}.`, '', '## Kết quả từng tính năng (mã trả về: số lần)', ''];
  for (const [f, c] of Object.entries(counts)) lines.push(`- **${f}**: ${Object.entries(c).map(([k, v]) => `${k}: ${v}`).join(', ')}`);
  lines.push('', `## Lỗi phát hiện (${errs.length})`, '');
  for (const k of ['CAU_TRUC', 'PHAN_QUYEN', 'TIEN', 'KHO', 'GHI_TRUNG', 'TU_CHOI_HOP_LE', 'KHAC'] as Kind[]) {
    const xs = errs.filter((e) => e.kind === k);
    if (!xs.length) continue;
    lines.push(`### ${k} (${xs.length})`, '');
    for (const e of xs) lines.push(`- [${e.feature}] ${e.msg}${e.detail ? ` — \`${JSON.stringify(e.detail).slice(0, 400)}\`` : ''}`);
    lines.push('');
  }
  writeFileSync(join(OUT, 'bao-cao.md'), lines.join('\n'));
}

describe.skipIf(!RUN)('W40: thử 100 lần mỗi tính năng', () => {
  it('chạy', async () => {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'loi.jsonl'), '');
    // CSDL riêng để chạy song song với bộ test thường
    const url = new URL(TEST_DB_URL!);
    const dbName = url.pathname.slice(1) + (process.env.THU_DB ?? '_thu100');
    const admin = new pg.Pool({ connectionString: TEST_DB_URL });
    if (!(await admin.query(`select 1 from pg_database where datname = $1`, [dbName])).rowCount) await admin.query(`create database "${dbName}"`);
    await admin.end();
    url.pathname = '/' + dbName;
    const env = await freshDb(url.toString());
    const pool = env.pool;
    process.env.DATABASE_URL = url.toString();
    process.env.AUTH_SECRET = 's'.repeat(40);
    const HB = env.hb.branchId;
    const KB = env.kb.branchId;
    const WH = env.hb.mainWarehouseId;
    const WH2 = env.kb.mainWarehouseId;

    // người dùng: mỗi vai trò một người ở chi nhánh HB; 'quanly2' quản lý chi nhánh KB
    const roles = DEFAULT_ROLES.map((r) => r.code);
    const uid: Record<string, string> = {};
    const h = await hashPassword(PASS);
    for (const r of roles) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [`u_${r}`, h]);
      uid[r] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, HB, r]);
    }
    for (const [n, r] of [
      ['quanly2', 'manager'],
      ['thungan2', 'cashier'],
      ['nvrieng', 'cashier'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [n, h]);
      uid[n] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, n === 'nvrieng' ? HB : KB, r]);
    }

    const { AppModule } = await import('../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app: INestApplication = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    const base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    const tok: Record<string, string> = {};
    for (const n of [...roles.map((r) => `u_${r}`), 'quanly2', 'thungan2', 'nvrieng']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: PASS }) });
      tok[n] = ((await r.json()) as { token: string }).token;
    }
    const U = (r: string) => (tok[`u_${r}`] ? `u_${r}` : r);

    type Res = { status: number; body: any };
    const call = async (user: string | null, method: string, path: string, body?: unknown, opt: { key?: string; branch?: string } = {}): Promise<Res> => {
      const r = await fetch(`${base}${path}`, {
        method,
        headers: {
          ...(user ? { authorization: `Bearer ${tok[U(user)]}` } : {}),
          'x-branch-id': opt.branch ?? HB,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(method !== 'GET' ? { 'idempotency-key': opt.key ?? randomUUID() } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    /** Gọi một lệnh của tính năng; ghi lỗi 500 và lỗi từ chối đầu vào hợp lệ. */
    const run = async (feature: string, user: string, method: string, path: string, body: unknown, valid: boolean | null, opt: { key?: string; branch?: string } = {}) => {
      const r = await call(user, method, path, body, opt);
      tally(feature, r.status >= 400 && r.body?.code ? `${r.status} ${r.body.code}` : String(r.status));
      if (r.status >= 500) bug('CAU_TRUC', feature, `Lỗi máy chủ ${r.status} ${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')}`, { body, res: r.body });
      if (valid === false && r.status < 300) bug('KHAC', feature, `Nhận đầu vào sai ${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')}`, { body, res: r.body });
      if (valid === true && r.status >= 400 && r.status < 500 && r.status !== 403 && r.status !== 409 && !RULES.has(r.body?.code)) bug('TU_CHOI_HOP_LE', feature, `Từ chối đầu vào hợp lệ: ${r.body?.code ?? r.status} ${r.body?.message ?? ''}`.slice(0, 200), { body, res: r.body });
      return r;
    };
    const RULES = new Set(['RETURN_CASH_TOO_MUCH', 'DEPOSIT_NO_CUSTOMER', 'SALE_HAS_RETURNS', 'CASH_NOT_ENOUGH', 'DEBT_OVERPAID', 'SUPPLIER_OVERPAID', 'DEPOSIT_REFUND_OVER', 'DEPOSIT_OVER_CASH', 'VIN_STUB_PENDING', 'STOCK_NOT_ENOUGH', 'RETURN_TOO_MUCH', 'COUNT_NOT_SUBMITTED', 'DEBT_NEEDS_CUSTOMER', 'PAID_TOO_MUCH', 'SHIFT_NOT_OPEN', 'REFUND_BANK_REF_REQUIRED']);
    const q = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows;

    // ---------------------------------------------------------------- bất biến tiền / kho (chạy sau mỗi tính năng)
    const invariants = async (after: string) => {
      for (const r of await q(`select d.doc_no, d.doc_type, sum(m.amount)::text s from money_ledger m join documents d on d.id = m.doc_id group by d.id having sum(m.amount) <> 0 limit 5`))
        bug('TIEN', after, `Chứng từ lệch Nợ/Có (tổng khác 0): ${r.doc_type}`, r, `TIEN|lech-no-co|${r.doc_type}`);
      for (const r of await q(`select warehouse_id, product_code, sum(qty)::text qty, sum(value)::text val from stock_ledger where serial is null group by 1, 2 having sum(qty) < 0 limit 5`))
        bug('KHO', after, `Tồn âm: ${r.product_code}`, r, `KHO|am|${r.product_code}`);
      for (const r of await q(`select warehouse_id, product_code, sum(value)::text val from stock_ledger where serial is null group by 1, 2 having sum(qty) = 0 and sum(value) <> 0 limit 5`))
        bug('KHO', after, `Hết hàng mà còn giá trị tồn (giá vốn sai): ${r.product_code}`, r, `KHO|du-gia|${r.product_code}`);
      for (const r of await q(`select warehouse_id, product_code, sum(qty)::text qty, sum(value)::text val from stock_ledger where serial is null group by 1, 2 having sum(qty) > 0 and sum(value) < 0 limit 5`))
        bug('KHO', after, `Còn hàng mà giá trị âm: ${r.product_code}`, r, `KHO|gia-am|${r.product_code}`);
      for (const r of await q(`select serial, sum(qty)::text qty from stock_ledger where serial is not null group by 1 having sum(qty) not in (0, 1) limit 5`)) bug('KHO', after, `Số khung tồn khác 0/1: ${r.serial}`, r, `KHO|serial|${r.serial}`);
      for (const r of await q(`select b.dms_dealer_code, coalesce((select sum(amount) from money_ledger m where m.branch_id = b.id and m.account = 'inventory'), 0)::text sotien,
            coalesce((select sum(value) from stock_ledger s where s.branch_id = b.id), 0)::text sokho from branches b`))
        if (r.sotien !== r.sokho) bug('TIEN', after, `Giá trị tồn sổ tiền khác sổ kho (${r.dms_dealer_code})`, r, `TIEN|inv|${r.dms_dealer_code}|${after}`);
      for (const r of await q(`select id, total::text, paid::text, debt::text, discount::text,
            (select coalesce(sum(amount),0) from retail_sale_lines l where l.sale_id = s.id)::text lines from retail_sales s where total <> paid + debt or total <> (select coalesce(sum(amount),0) from retail_sale_lines l where l.sale_id = s.id) limit 5`))
        bug('TIEN', after, 'Đơn quầy: tổng ≠ đã trả + nợ hoặc ≠ tổng dòng', r, `TIEN|don|${r.id}`);
      for (const r of await q(`select warehouse_id, product_code, sum(qty)::text qty from stock_ledger where serial is null and product_code like 'SP-%' group by 1, 2 having sum(qty) <> trunc(sum(qty), 3) limit 3`))
        bug('KHO', after, 'Số lượng lẻ quá 3 chữ số', r);
      // két tiền mặt: sổ tiền ('cash') = tổng phiếu thu/chi tiền mặt
      for (const r of await q(`select b.dms_dealer_code, coalesce((select sum(amount) from money_ledger m where m.branch_id = b.id and m.account = 'cash'), 0)::text so,
            coalesce((select sum(case when direction = 'in' then amount else -amount end) from payments p where p.branch_id = b.id and p.method = 'cash'), 0)::text phieu from branches b`))
        if (r.so !== r.phieu) bug('TIEN', after, `Tiền mặt trong sổ khác tổng phiếu thu/chi tiền mặt (${r.dms_dealer_code})`, r, `TIEN|cash|${r.dms_dealer_code}|${after}`);
      writeReport();
    };

    // ---------------------------------------------------------------- 1. Phân quyền: mọi đường dẫn có @Can, mọi vai trò thiếu quyền → 403
    {
      const F = 'Phân quyền (mọi đường dẫn × vai trò)';
      const modDir = join(import.meta.dirname, '../../modules');
      const eps: { method: string; path: string; perms: string[] }[] = [];
      for (const m of readdirSync(modDir)) {
        let files: string[] = [];
        try {
          files = readdirSync(join(modDir, m, 'controllers')).filter((f) => f.endsWith('.ts'));
        } catch {
          continue;
        }
        for (const f of files) {
          const src = readFileSync(join(modDir, m, 'controllers', f), 'utf8');
          let prefix = '';
          let pending: { method: string; path: string } | null = null;
          for (const line of src.split('\n')) {
            const c = line.match(/@Controller\((?:'([^']*)')?/);
            if (c) prefix = c[1] ?? '';
            const d = line.match(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?/);
            if (d) pending = { method: d[1].toUpperCase(), path: [prefix, d[2] ?? ''].filter(Boolean).join('/') };
            const p = line.match(/@Can\(([^)]*)\)/);
            if (p && pending) {
              // W42: @Can('a', 'b') = có một trong các quyền; @Can(BRANCH_MEMBER) = chỉ cần có vai trò ở chi nhánh.
              const perms = [...p[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
              if (perms.length) eps.push({ ...pending, perms });
              pending = null;
            }
          }
        }
      }
      tally(F, `số đường dẫn ${eps.length}`);
      const fill = (p: string) => '/' + p.replace(/:[a-zA-Z]+/g, randomUUID());
      for (const ep of eps) {
        for (const r of roles) {
          const perms = DEFAULT_ROLES.find((x) => x.code === r)!.permissions as string[];
          if (ep.perms.some((x) => hasPermission(perms, x))) continue;
          const res = await call(r, ep.method, fill(ep.path), ep.method === 'GET' ? undefined : {});
          tally(F, String(res.status));
          if (res.status !== 403) bug('PHAN_QUYEN', F, `${r} thiếu quyền ${ep.perms.join(' / ')} mà ${ep.method} /${ep.path} trả ${res.status}`, res.body);
        }
        // chủ đại lý HB gọi sang chi nhánh KB (không có vai trò ở KB) → 403
        const x = await call('owner', ep.method, fill(ep.path), ep.method === 'GET' ? undefined : {}, { branch: KB });
        tally(F, `khác chi nhánh ${x.status}`);
        if (x.status !== 403) bug('PHAN_QUYEN', F, `Người chi nhánh HB gọi ${ep.method} /${ep.path} cho chi nhánh KB trả ${x.status}`, x.body);
        const y = await call(null, ep.method, fill(ep.path), ep.method === 'GET' ? undefined : {});
        if (y.status !== 401) bug('PHAN_QUYEN', F, `Không đăng nhập ${ep.method} /${ep.path} trả ${y.status}`, y.body);
      }
      writeReport();
    }

    // ---------------------------------------------------------------- 2. Thêm hàng: 50 sản phẩm thật + 50 lần nhập sai / trùng
    const items: { id: string; code: string; kind: string; price: number }[] = [];
    {
      const F = 'Thêm hàng hóa';
      const kinds = [...Array(30).fill('part'), ...Array(10).fill('accessory'), ...Array(5).fill('vehicle'), ...Array(5).fill('labor')];
      for (let i = 0; i < N; i++) {
        const who = pick(['owner', 'manager', 'warehouse']);
        if (i < 50) {
          const kind = kinds[i];
          const code = `SP-${String(i + 1).padStart(3, '0')}${kind === 'vehicle' ? '-XE' : kind === 'labor' ? '-CV' : ''}`;
          const r = await run(F, who, 'POST', '/catalog/items', { kind, productCode: code, name: `Hàng thử ${i + 1}`, uom: kind === 'labor' ? 'Lần' : 'Cái', vatRate: who === 'owner' ? pick([0, 8, 10]) : undefined, model: kind === 'vehicle' ? `MODEL${i}` : undefined }, true);
          if (r.status < 300) items.push({ id: r.body.id, code, kind, price: 0 });
        } else {
          const bad = pick([
            { kind: 'part', productCode: 'SP-001', name: 'trùng mã' },
            { kind: 'part', productCode: 'có dấu', name: 'x' },
            { kind: 'part', productCode: 'X'.repeat(61), name: 'dài' },
            { kind: 'part', productCode: `OK-${i}`, name: '' },
            { kind: 'khong-co', productCode: `OK2-${i}`, name: 'x' },
            { kind: 'part', productCode: `OK3-${i}`, name: 'x', vatRate: 150 },
            { kind: 'part', productCode: `OK4-${i}`, name: 'x', minStock: '-1' },
            { kind: 'part', productCode: ' sp-001 ', name: 'trùng mã có khoảng trắng' },
            { kind: 'part', productCode: 'sp-001', name: 'trùng mã khác hoa thường' },
          ]);
          const r = await run(F, who, 'POST', '/catalog/items', bad, false);
          if (bad.productCode.trim().toLowerCase() === 'sp-001' && r.status < 300) bug('KHAC', F, `Tạo được mã trùng "${bad.productCode}" với SP-001`, r.body);
        }
      }
      // cashier / sales không được thêm hàng
      for (const r of ['cashier', 'sales', 'technician', 'accountant']) {
        const x = await call(r, 'POST', '/catalog/items', { kind: 'part', productCode: `QX-${r}`, name: 'x' });
        if (x.status !== 403) bug('PHAN_QUYEN', F, `${r} thêm được hàng (${x.status})`);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 3. Đặt giá bán: 100 lần
    {
      const F = 'Đặt giá bán';
      for (let i = 0; i < N; i++) {
        const it = i < items.length ? items[i] : pick(items);
        const valid = i < items.length || chance(0.6);
        const price = it.kind === 'vehicle' ? int(15, 60) * 1_000_000 : it.kind === 'labor' ? int(1, 30) * 10_000 : int(1, 200) * 5_000;
        const body = valid ? { price: String(price) } : pick([{ price: '-5' }, { price: '1.5' }, { price: 'abc' }, { price: '9'.repeat(16) }, { price: String(price), effectiveFrom: '2020-01-01T00:00:00Z' }]);
        const who = pick(['owner', 'manager']);
        (body as any).branchOnly = true; // người dùng thử chỉ có vai trò ở chi nhánh HB
        const r = await run(F, who, 'POST', `/catalog/items/${it.id}/prices`, body, valid);
        if (valid && r.status < 300) it.price = price;
      }
      for (const r of ['cashier', 'sales', 'warehouse']) {
        const x = await call(r, 'POST', `/catalog/items/${items[0].id}/prices`, { price: '1' });
        if (x.status !== 403) bug('PHAN_QUYEN', F, `${r} đổi được giá bán (${x.status})`);
      }
      await invariants(F);
    }
    const stockItems = items.filter((x) => x.kind === 'part' || x.kind === 'accessory');
    const vehicles = items.filter((x) => x.kind === 'vehicle');
    const labors = items.filter((x) => x.kind === 'labor');

    // ---------------------------------------------------------------- 4. Nhà cung cấp: 100 lần
    const suppliers: string[] = [];
    {
      const F = 'Nhà cung cấp';
      for (let i = 0; i < N; i++) {
        const valid = chance(0.7);
        const body = valid
          ? { code: `NCC${i}`, name: `Nhà cung cấp thử ${i}`, phone: `09${String(10000000 + i).padStart(8, '0')}`, taxCode: chance(0.5) ? '0101234567' : undefined }
          : pick([{ name: 'A' }, { name: 'Tốt', phone: '123' }, { name: 'Tốt', email: 'khong-phai-email' }, { name: 'Tốt', code: 'có dấu' }, { name: 'Tốt', idNo: '12' }, { code: 'NCC0', name: 'Trùng mã NCC0' }]);
        const r = await run(F, pick(['owner', 'manager', 'warehouse']), 'POST', '/suppliers', body, valid);
        if (r.status < 300 && r.body?.id) suppliers.push(r.body.id);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 5. Nhập hàng ngoài: 100 lần → lượng tồn của 40 mặt hàng
    {
      const F = 'Nhập hàng (phiếu nhập)';
      for (let i = 0; i < N; i++) {
        const valid = i < 40 || chance(0.75);
        const lines = (i < 40 ? [stockItems[i]] : Array.from({ length: int(1, 5) }, () => pick(stockItems))).map((it) => ({ productCode: it.code, qty: String(int(5, 40)), unitCost: String(Math.max(1000, Math.round((it.price || 100_000) * (0.5 + rnd() * 0.3)))) }));
        const body: any = { warehouseId: WH, supplier: 'NCC thử', supplierId: suppliers.length && chance(0.5) ? pick(suppliers) : undefined, lines };
        if (!valid) {
          const b = int(0, 5);
          if (b === 0) body.lines[0].qty = '-3';
          if (b === 1) body.lines[0].unitCost = '12.5';
          if (b === 2) body.lines[0].productCode = 'KHONG-CO-MA';
          if (b === 3) body.warehouseId = randomUUID();
          if (b === 4) body.warehouseId = WH2; // kho của chi nhánh khác
          if (b === 5) body.lines = [];
        }
        const key = randomUUID();
        const before = (await q(`select count(*)::int n from documents`))[0].n;
        const r = await run(F, pick(['owner', 'manager', 'warehouse']), 'POST', '/receiving/manual', body, valid, { key });
        if (r.status < 300 && chance(0.3)) {
          const again = await call(pick(['owner', 'manager']), 'POST', '/receiving/manual', body, { key });
          const after = (await q(`select count(*)::int n from documents`))[0].n;
          if (after - before > 1) bug('GHI_TRUNG', F, 'Gửi lại cùng Idempotency-Key tạo thêm chứng từ', { again: again.status });
        }
        if (!valid && body.warehouseId === WH2 && r.status < 300) bug('PHAN_QUYEN', F, 'Nhập hàng vào kho của chi nhánh khác', r.body);
        if (body.lines[0]?.qty === '0' && r.status < 300) bug('KHO', F, 'Nhập số lượng 0', r.body);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 6. Khách hàng: 100 lần
    const customers: string[] = [];
    {
      const F = 'Khách hàng';
      for (let i = 0; i < N; i++) {
        const valid = chance(0.75);
        const body = valid
          ? { name: `Khách thử ${i}`, phone: `08${String(20000000 + i).padStart(8, '0')}`, idNo: chance(0.4) ? String(100000000000 + i) : undefined, area: 'Hà Nội' }
          : pick([{ name: '' }, { name: 'x', idNo: '123' }, { name: 'x', email: 'sai' }, { name: 'x', birthDate: '2020-13-45' }, { name: 'x', gender: 'Khác' }, { name: 'x'.repeat(201) }]);
        const r = await run(F, pick(['owner', 'manager', 'cashier', 'sales']), 'POST', '/customers', body, valid);
        if (r.status < 300 && r.body?.id) customers.push(r.body.id);
        if (valid && i % 10 === 0 && r.status < 300) {
          // trùng SĐT
          const d = await call('sales', 'POST', '/customers', { name: 'Trùng SĐT', phone: (body as any).phone });
          tally(F, `trùng SĐT ${d.status}`);
        }
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 7. Bán quầy: 100 lần (thu ngân + quản lý; giảm giá, nợ, chuyển khoản, sai)
    const sales: { id: string; lines: { productCode: string; qty: string }[]; by: string }[] = [];
    {
      const F = 'Bán quầy';
      for (const r of ['cashier', 'manager', 'owner']) await call(r, 'POST', '/cash/shifts', { openingCash: '0' });
      const tillOf = async () => (await q(`select coalesce(sum(amount),0)::text s from money_ledger where branch_id = $1 and account = 'cash'`, [HB]))[0].s as string;
      for (let i = 0; i < N; i++) {
        const who = pick(['cashier', 'cashier', 'manager', 'owner', 'sales']);
        const ls = Array.from({ length: int(1, 4) }, () => pick(stockItems)).filter((x, k, a) => a.findIndex((y) => y.code === x.code) === k);
        const lines = ls.map((it) => ({ productCode: it.code, qty: String(int(1, 3)), discount: chance(0.3) ? String(int(0, Math.max(1, Math.floor((it.price * 0.3) / 1000))) * 1000) : undefined }));
        const gross = ls.reduce((s, it, k) => s + it.price * Number(lines[k].qty), 0);
        const disc = lines.reduce((s, l) => s + Number(l.discount ?? 0), 0);
        const total = gross - disc;
        const mode = int(0, 5);
        let payments: any[] = [];
        if (mode <= 2) payments = [{ method: 'cash', amount: String(total) }];
        if (mode === 3) payments = [{ method: 'bank', amount: String(total), ref: `FT${i}X${int(1000, 9999)}` }];
        if (mode === 4) payments = [{ method: 'cash', amount: String(Math.floor(total / 2)) }]; // nợ
        if (mode === 5) payments = [{ method: 'cash', amount: String(total + int(1, 9) * 10000) }]; // trả thừa
        const body: any = { warehouseId: WH, lines, payments, customerId: mode === 4 && chance(0.8) ? pick(customers) : undefined };
        let valid = true;
        if (chance(0.15)) {
          valid = false;
          const b = int(0, 4);
          if (b === 0) body.lines[0].qty = '0';
          if (b === 1) body.lines[0].productCode = 'KHONG-CO';
          if (b === 2) body.payments = [{ method: 'bank', amount: String(total) }];
          if (b === 3) body.lines[0].qty = '100000';
          if (b === 4) body.warehouseId = WH2;
        }
        const tillBefore = await tillOf();
        const key = randomUUID();
        const r = await run(F, who, 'POST', '/pos/sales', body, valid && mode !== 5, { key });
        const pct = lines.some((l, k) => Number(l.discount ?? 0) * 100 > ls[k].price * Number(l.qty) * 10);
        const debt = Math.max(0, total - payments.reduce((s, p) => s + Number(p.amount), 0));
        if (r.status < 300 && (who === 'cashier' || who === 'sales') && (pct || debt > 0)) bug('PHAN_QUYEN', F, `${who} bán giảm quá 10% hoặc cho nợ mà không cần quản lý duyệt`, { lines, debt });
        if (r.status < 300 && debt > 0 && !body.customerId) bug('TIEN', F, 'Cho khách nợ mà không gắn khách hàng (không đòi được)', { debt });
        if (r.status < 300 && body.warehouseId === WH2) bug('PHAN_QUYEN', F, 'Bán hàng từ kho chi nhánh khác', r.body);
        if (r.status < 300) {
          const s = r.body.sale ?? r.body;
          sales.push({ id: s.id, lines: lines.map((l) => ({ productCode: l.productCode, qty: l.qty })), by: who });
          // tiền mặt vào két đúng số khách trả (trả thừa: két chỉ nhận đúng tổng tiền)
          const got = Number(await tillOf()) - Number(tillBefore);
          const cashIn = payments.filter((p) => p.method === 'cash').reduce((a, p) => a + Number(p.amount), 0);
          if (mode !== 3 && got !== Math.min(cashIn, total)) bug('TIEN', F, `Tiền mặt vào két ${got} khác số phải thu ${Math.min(cashIn, total)}`, { mode, total, payments, sale: s }, `TIEN|bq|${mode}`);
          if (Number(s.total) !== total) bug('TIEN', F, `Tổng đơn ${s.total} khác giá × số lượng − giảm = ${total}`, { lines, prices: ls.map((x) => x.price) }, `TIEN|bq-total`);
          if (chance(0.2)) {
            const again = await call(who, 'POST', '/pos/sales', body, { key });
            if ((again.body?.sale ?? again.body)?.id !== s.id) bug('GHI_TRUNG', F, 'Gửi lại cùng khóa ra đơn khác', { a: s.id, b: again.body });
          }
        }
      }
      // 20 người bấm bán cùng lúc món cuối kho
      const last = stockItems[stockItems.length - 1];
      const have = Number((await q(`select coalesce(sum(qty),0)::text s from stock_ledger where warehouse_id = $1 and product_code = $2`, [WH, last.code]))[0].s);
      const rs = await Promise.all(Array.from({ length: 20 }, () => call(pick(['cashier', 'manager']), 'POST', '/pos/sales', { warehouseId: WH, lines: [{ productCode: last.code, qty: String(Math.max(1, Math.ceil(have / 4))) }], payments: [{ method: 'cash', amount: String(last.price * Math.max(1, Math.ceil(have / 4))) }] })));
      tally(F, `cùng lúc: ${rs.map((x) => x.status).join(',')}`);
      for (const x of rs) if (x.status >= 500) bug('CAU_TRUC', F, `Bán cùng lúc lỗi ${x.status}`, x.body);
      await invariants(F);
    }

    // ---------------------------------------------------------------- 8. Trả hàng: 100 lần
    {
      const F = 'Trả hàng bán quầy';
      for (let i = 0; i < N; i++) {
        const open = sales.filter((x) => x.lines.some((y) => Number(y.qty) > 0));
        if (!open.length) break;
        const s = pick(open);
        const l = pick(s.lines.filter((y) => Number(y.qty) > 0));
        const mode = int(0, 4);
        const qty = mode === 4 ? String(Number(l.qty) + 1) : String(int(1, Number(l.qty)));
        const body: any = { lines: [{ productCode: l.productCode, qty }], method: pick(['cash', 'cash', 'bank', 'deposit']), reason: 'khách đổi ý' };
        if (body.method === 'bank') body.bankRef = `TRA${i}${int(100, 999)}`;
        const valid = mode !== 4 && chance(0.9);
        if (!valid && mode !== 4) body.reason = 'x';
        const r = await run(F, pick(['cashier', 'manager', 'owner']), 'POST', `/pos/sales/${s.id}/return`, body, valid);
        if (r.status < 300 && mode === 4) bug('TIEN', F, 'Trả lại nhiều hơn số đã mua', { sale: s.id, body });
        if (r.status < 300) l.qty = String(Number(l.qty) - Number(qty));
      }
      // không trả được quá tổng đã mua qua nhiều lần
      for (const r of await q(`select s.id, l.product_code, l.qty::text, l.returned_qty::text from retail_sale_lines l join retail_sales s on s.id = l.sale_id where l.returned_qty > l.qty limit 5`)) bug('TIEN', F, 'Tổng trả lại vượt số đã mua', r);
      await invariants(F);
    }

    // ---------------------------------------------------------------- 9. Hủy đơn quầy: 100 lần (cả hủy lại đơn đã hủy)
    {
      const F = 'Hủy đơn quầy';
      for (let i = 0; i < N; i++) {
        const s = pick(sales);
        const who = pick(['manager', 'owner', 'cashier']);
        const r = await run(F, who, 'POST', `/pos/sales/${s.id}/cancel`, { reason: 'bán nhầm' }, who !== 'cashier');
        if (who === 'cashier' && r.status < 300) bug('PHAN_QUYEN', F, 'Thu ngân hủy được đơn');
      }
      for (const r of await q(`select d.ref_id, count(*)::int n from documents d where d.doc_type = 'BL' and d.status = 'reversal' group by 1 having count(*) > 1 limit 3`).catch(() => [])) bug('GHI_TRUNG', F, 'Một đơn bị đảo nhiều lần', r);
      await invariants(F);
    }

    // ---------------------------------------------------------------- 10. Phiếu thu / chi: 100 lần
    {
      const F = 'Phiếu thu chi';
      const cats = { in: [] as string[], out: [] as string[] };
      for (const [d, n, pnl] of [
        ['in', 'Thu khác thử', true],
        ['out', 'Chi điện nước thử', true],
        ['out', 'Tạm ứng thử', false],
      ] as const) {
        const c = await call('manager', 'POST', '/cash/categories', { direction: d, name: n, affectPnl: pnl });
        if (c.body?.id) cats[d].push(c.body.id);
      }
      for (let i = 0; i < N; i++) {
        const kind = pick(['debt', 'expense', 'expense', 'other_in', 'deposit_bank', 'supplier_pay', 'deposit_refund'] as const);
        const method = kind === 'deposit_bank' ? 'cash' : pick(['cash', 'cash', 'bank'] as const);
        const amount = String(pick([10_000, 50_000, 200_000, 600_000, 3_000_000, 7_000_000]));
        const body: any = { kind, method, amount, note: 'phiếu thử', bankRef: method === 'bank' || kind === 'deposit_bank' ? `PT${i}R${int(100, 999)}` : undefined };
        if (kind === 'debt' || kind === 'deposit_refund') body.customerId = pick(customers);
        if (kind === 'supplier_pay') body.supplierId = pick(suppliers);
        if (kind === 'expense') body.categoryId = pick(cats.out);
        if (kind === 'other_in') body.categoryId = pick(cats.in);
        let valid = true;
        if (chance(0.15)) {
          valid = false;
          const b = int(0, 3);
          if (b === 0) body.amount = '-100';
          if (b === 1) body.amount = '0';
          if (b === 2 && method === 'bank') body.bankRef = undefined;
          else if (b === 2) body.amount = '1.5';
          if (b === 3) body.categoryId = kind === 'expense' ? pick(cats.in) : pick(cats.out);
        }
        const who = pick(['cashier', 'manager', 'owner']);
        const r = await run(F, who, 'POST', '/cash/vouchers', body, valid);
        if (body.amount === '0' && r.status < 300) bug('TIEN', F, 'Lập phiếu 0đ', body);
        if (r.status < 300 && who === 'cashier' && kind === 'expense' && Number(amount) > 500_000) {
          const tot = (await q(`select coalesce(sum(amount),0)::text s from payments where branch_id = $1 and direction = 'out' and source = 'expense' and created_by = $2 and created_at > now() - interval '1 day'`, [HB, uid.cashier]).catch(() => [{ s: '0' }]))[0].s;
          if (Number(tot) > 500_000) bug('PHAN_QUYEN', F, `Thu ngân chi ${amount}đ vượt hạn mức ngày mà không cần duyệt`, { tot });
        }
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 11. Xuất dùng nội bộ / xuất hủy: 100 lần
    {
      const F = 'Xuất nội bộ, xuất hủy';
      for (let i = 0; i < N; i++) {
        const it = pick(stockItems);
        const kind = pick(['internal', 'scrap'] as const);
        const body: any = { warehouseId: WH, kind, reason: kind === 'internal' ? 'dùng cho cửa hàng' : 'hỏng vỡ', lines: [{ productCode: it.code, qty: String(int(1, 3)) }] };
        let valid = true;
        if (chance(0.2)) {
          valid = false;
          const b = int(0, 3);
          if (b === 0) body.lines[0].qty = '0';
          if (b === 1) body.lines[0].qty = '99999';
          if (b === 2) body.reason = 'x';
          if (b === 3) body.warehouseId = WH2;
        }
        const who = pick(['warehouse', 'manager', 'owner']);
        const r = await run(F, who, 'POST', '/inventory/issues', body, valid);
        if (r.status < 300 && body.warehouseId === WH2) bug('PHAN_QUYEN', F, 'Xuất kho chi nhánh khác', r.body);
        if (r.status < 300 && kind === 'scrap' && who === 'warehouse') bug('PHAN_QUYEN', F, 'Thủ kho tự xuất hủy không cần quản lý', body);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 12. Chuyển chi nhánh: 100 lần (tạo, nhận, hủy)
    {
      const F = 'Chuyển chi nhánh';
      const made: string[] = [];
      for (let i = 0; i < N; i++) {
        const it = pick(stockItems);
        const body: any = { fromWarehouseId: WH, toBranchId: KB, lines: [{ productCode: it.code, qty: String(int(1, 2)) }], note: 'chuyển thử' };
        let valid = true;
        if (chance(0.15)) {
          valid = false;
          const b = int(0, 2);
          if (b === 0) body.lines[0].qty = '0';
          if (b === 1) body.fromWarehouseId = WH2;
          if (b === 2) body.toBranchId = HB;
        }
        const r = await run(F, pick(['warehouse', 'manager']), 'POST', '/inventory/transfers', body, valid);
        if (r.status < 300 && body.fromWarehouseId === WH2) bug('PHAN_QUYEN', F, 'Chuyển hàng đi từ kho chi nhánh khác', r.body);
        if (r.status < 300 && body.toBranchId === HB && body.fromWarehouseId === WH) bug('KHAC', F, 'Chuyển chi nhánh về chính nó', r.body);
        const id = r.body?.id ?? r.body?.transfer?.id;
        if (r.status < 300 && id) made.push(id);
        if (made.length && chance(0.5)) {
          const t = pick(made);
          const act = int(0, 2);
          if (act === 0) await run(F, 'quanly2', 'POST', `/inventory/transfers/${t}/receive`, {}, true, { branch: KB });
          if (act === 1) {
            const x = await run(F, 'warehouse', 'POST', `/inventory/transfers/${t}/receive`, {}, false);
            if (x.status < 300) bug('PHAN_QUYEN', F, 'Bên gửi tự bấm nhận hàng thay chi nhánh nhận', x.body);
          }
          if (act === 2) await run(F, 'manager', 'POST', `/inventory/transfers/${t}/cancel`, { reason: 'chuyển nhầm' }, true);
        }
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 13. Kiểm kho: 100 lần (tạo phiếu, đếm, gửi, duyệt)
    {
      const F = 'Kiểm kho';
      for (let i = 0; i < N; i++) {
        const c = await run(F, pick(['warehouse', 'manager']), 'POST', '/inventory/counts', { warehouseId: WH, kind: 'cycle' }, true);
        const id = c.body?.id ?? c.body?.count?.id;
        if (!id) continue;
        const it = pick(stockItems);
        const counts = chance(0.7) ? [{ productCode: it.code, qty: String(int(0, 30)) }] : [];
        if (chance(0.1)) counts.push({ productCode: it.code, qty: '-1' });
        await run(F, 'warehouse', 'PUT', `/inventory/counts/${id}/entries`, { counts }, !counts.some((e) => e.qty === '-1'));
        await run(F, 'warehouse', 'POST', `/inventory/counts/${id}/submit`, { blank: 'skip' }, true);
        const who = pick(['manager', 'owner', 'warehouse']);
        const d = await run(F, who, 'POST', `/inventory/counts/${id}/decision`, { approve: chance(0.8) }, who !== 'warehouse');
        if (who === 'warehouse' && d.status < 300) bug('PHAN_QUYEN', F, 'Thủ kho tự duyệt kiểm kê', d.body);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 14. Đặt phụ tùng: 100 lần
    {
      const F = 'Đặt phụ tùng';
      for (let i = 0; i < N; i++) {
        const valid = chance(0.8);
        const body: any = { orderType: chance(0.8) ? 'reserve' : 'urgent', dmsRoNo: undefined, lines: [{ productCode: pick(stockItems).code, qty: int(1, 20) }] };
        if (body.orderType === 'urgent') body.dmsRoNo = `LSC${i}`;
        if (!valid) pick([() => (body.lines[0].qty = 0), () => ((body.orderType = 'urgent'), (body.dmsRoNo = undefined)), () => (body.lines = [])])();
        await run(F, pick(['warehouse', 'manager', 'service_advisor']), 'POST', '/purchasing/orders', body, valid);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 15. Sửa chữa nhanh (lập lệnh + xuất PT + thu tiền): 100 lần
    {
      const F = 'Sửa chữa nhanh';
      await call('service_advisor', 'POST', '/cash/shifts', { openingCash: '0' });
      for (let i = 0; i < N; i++) {
        const lab = pick(labors);
        const pt = pick(stockItems);
        const lines: any[] = [{ lineType: 'labor', productCode: lab.code, qty: '1' }];
        if (chance(0.7)) lines.push({ lineType: 'part', productCode: pt.code, qty: String(int(1, 2)) });
        const total = lab.price + (lines[1] ? pt.price * Number(lines[1].qty) : 0);
        const finish = chance(0.6);
        const body: any = { kind: 'repair', vin: `RLLVTHU${String(i).padStart(10, '0')}`, customerId: pick(customers), lines, finish, payments: finish ? [{ method: 'cash', amount: String(total) }] : [] };
        let valid = true;
        if (chance(0.15)) {
          valid = false;
          pick([() => (body.vin = 'X'), () => (body.lines[0].qty = '0'), () => (body.customerId = randomUUID())])();
        }
        const r = await run(F, pick(['service_advisor', 'owner']), 'POST', '/workshop/quick', body, valid);
        if (r.status < 300 && finish && r.body) tally(F, 'đã thu');
        if (r.status < 300 && finish) tally(F, 'đóng lệnh');
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 16. Nhập xe theo số khung + bán xe: 100 lần
    {
      const F = 'Nhập xe, bán xe';
      const vins: { vin: string; code: string }[] = [];
      for (let i = 0; i < 30; i++) {
        const v = pick(vehicles);
        const vin = `RLLVXE${String(i).padStart(11, '0')}`;
        const r = await run(F, pick(['warehouse', 'manager']), 'POST', '/receiving/vehicles', { warehouseId: WH, vehicles: [{ vin, productCode: v.code }] }, true);
        if (r.status < 300) vins.push({ vin, code: v.code });
      }
      // nhập trùng số khung
      const dup = await call('manager', 'POST', '/receiving/vehicles', { warehouseId: WH, vehicles: [{ vin: vins[0]?.vin ?? 'X', productCode: vehicles[0].code }] });
      if (dup.status < 300) bug('KHO', F, 'Nhập trùng số khung đang tồn', dup.body);
      for (let i = 0; i < N - 30; i++) {
        const v = pick(vehicles);
        const price = v.price;
        const disc = pick([0, 0, 500_000, 3_000_000, 8_000_000]);
        const pay = pick([0, 1_000_000, Math.max(0, price - disc)]);
        const who = pick(['sales', 'manager', 'cashier']);
        const body: any = { customerId: pick(customers), productCode: v.code, model: `MODEL`, batteryService: pick(['Thuê pin', 'Mua pin']), discount: disc ? String(disc) : undefined, payments: pay ? [{ method: 'cash', amount: String(pay) }] : [] };
        const r = await run(F, who, 'POST', '/vehicle-sales', body, true);
        if (r.status < 300 && who === 'sales' && disc > 0) {
          const st = r.body?.status ?? r.body?.sale?.status;
          tally(F, `giảm ${disc} bởi sales: ${st}`);
        }
        const id = r.body?.id ?? r.body?.sale?.id;
        if (r.status < 300 && id && chance(0.6)) {
          const free = vins.filter((x) => x.code === v.code);
          if (free.length) {
            const pv = free[0];
            const m = await run(F, 'sales', 'POST', `/vehicle-sales/${id}/vin`, { vin: pv.vin }, true);
            if (m.status < 300) vins.splice(vins.indexOf(pv), 1);
            if (disc) await call('manager', 'POST', `/vehicle-sales/${id}/approve`, {});
            const rest = price - disc - pay;
            if (rest > 0 && chance(0.7)) await run(F, pick(['cashier', 'manager']), 'POST', `/vehicle-sales/${id}/payments`, { payments: [{ method: 'bank', amount: String(rest), ref: `XE${i}${int(100, 999)}` }] }, true);
            const who2 = pick(['sales', 'manager']);
            const d = await run(F, who2, 'POST', `/vehicle-sales/${id}/deliver`, { checklist: ['Đủ giấy tờ'], signature: 'chu-ky-gia' }, true);
            const paid = Number((await q(`select coalesce(sum(case when direction='in' then amount else -amount end),0)::text s from payments where ref_id = $1`, [id]))[0].s);
            if (d.status < 300 && who2 === 'sales' && paid < price - disc) bug('PHAN_QUYEN', F, 'Tư vấn bán giao xe khi khách chưa trả đủ mà không cần duyệt', { paid, price, disc });
          }
        }
        if (r.status < 300 && id && chance(0.15)) await run(F, 'manager', 'POST', `/vehicle-sales/${id}/cancel`, { reason: 'khách hủy', refund: true }, true);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 17. Kết ca: thu ngân kết với tiền đếm lệch
    {
      const F = 'Kết ca';
      for (const r of ['cashier', 'manager', 'owner']) {
        const counted = pick(['0', '100000', '999999999']);
        await run(F, r, 'POST', '/cash/shifts/close', { countedCash: counted }, true);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 18. Bấm đúp / nhiều người bấm cùng lúc: 100 lần
    {
      const F = 'Bấm đúp, cùng lúc';
      for (const r of ['cashier', 'manager', 'owner']) await call(r, 'POST', '/cash/shifts', { openingCash: '0' });
      const docs = async () => (await q(`select count(*)::int n from documents`))[0].n as number;
      for (let i = 0; i < N; i++) {
        const act = i % 5;
        const it = pick(stockItems.filter((x) => x.price > 0));
        if (act === 0) {
          // cùng khóa gửi 5 lần song song (bấm đúp + mạng chập chờn)
          const key = randomUUID();
          const before = await docs();
          const body = { warehouseId: WH, lines: [{ productCode: it.code, qty: '1' }], payments: [{ method: 'cash', amount: String(it.price) }] };
          const rs = await Promise.all(Array.from({ length: 5 }, () => call('cashier', 'POST', '/pos/sales', body, { key })));
          rs.forEach((x) => tally(F, `bán cùng khóa ${x.status}${x.body?.code ? ' ' + x.body.code : ''}`));
          for (const x of rs) if (x.status >= 500) bug('CAU_TRUC', F, `Bán cùng khóa song song lỗi ${x.status}`, x.body);
          const ids = new Set(rs.filter((x) => x.status < 300).map((x) => (x.body.sale ?? x.body).id));
          if (ids.size > 1 || (await docs()) - before > 1) bug('GHI_TRUNG', F, 'Gửi 5 lần cùng khóa song song tạo nhiều đơn', { ids: [...ids] });
        }
        if (act === 1) {
          // 2 người cùng hủy một đơn
          const sale = await call('cashier', 'POST', '/pos/sales', { warehouseId: WH, lines: [{ productCode: it.code, qty: '1' }], payments: [{ method: 'bank', amount: String(it.price), ref: `HUY${i}A` }] });
          if (sale.status >= 300) continue;
          const id = (sale.body.sale ?? sale.body).id;
          const rs = await Promise.all([call('manager', 'POST', `/pos/sales/${id}/cancel`, { reason: 'bán nhầm', refundBankRef: `HT${i}M` }), call('owner', 'POST', `/pos/sales/${id}/cancel`, { reason: 'bán nhầm', refundBankRef: `HT${i}O` })]);
          rs.forEach((x) => tally(F, `hủy cùng lúc ${x.status}${x.body?.code ? ' ' + x.body.code : ''}`));
          for (const x of rs) if (x.status >= 500) bug('CAU_TRUC', F, `Hủy cùng lúc lỗi ${x.status}`, x.body);
          const n = (await q(`select count(*)::int n from payments where ref_id = $1 and direction = 'out'`, [id]))[0].n;
          if (n > 1) bug('TIEN', F, 'Hai người cùng hủy một đơn: trả tiền khách 2 lần', { id, n });
        }
        if (act === 2) {
          // 3 lần trả hàng song song, mỗi lần trả hết số đã mua
          const sale = await call('cashier', 'POST', '/pos/sales', { warehouseId: WH, lines: [{ productCode: it.code, qty: '2' }], payments: [{ method: 'bank', amount: String(it.price * 2), ref: `TRB${i}A` }] });
          if (sale.status >= 300) continue;
          const id = (sale.body.sale ?? sale.body).id;
          const rs = await Promise.all(Array.from({ length: 3 }, (_, k) => call(pick(['manager', 'owner']), 'POST', `/pos/sales/${id}/return`, { lines: [{ productCode: it.code, qty: '2' }], method: 'bank', bankRef: `TRH${i}K${k}`, reason: `trả lần ${k}` })));
          rs.forEach((x) => tally(F, `trả cùng lúc ${x.status}${x.body?.code ? ' ' + x.body.code : ''}`));
          for (const x of rs) if (x.status >= 500) bug('CAU_TRUC', F, `Trả hàng cùng lúc lỗi ${x.status}`, x.body);
          const back = (await q(`select coalesce(sum(amount),0)::text s from payments where ref_id = $1 and direction = 'out'`, [id]))[0].s;
          if (Number(back) > it.price * 2) bug('TIEN', F, 'Trả hàng cùng lúc: hoàn tiền nhiều hơn tiền khách trả', { id, back });
        }
        if (act === 3) {
          // thu nợ khách 2 lần cùng lúc, mỗi lần bằng cả số nợ
          const c = pick(customers);
          const debt = await call('manager', 'POST', '/pos/sales', { warehouseId: WH, customerId: c, lines: [{ productCode: it.code, qty: '1' }], payments: [] });
          if (debt.status >= 300) continue;
          const owe = (await q(`select coalesce(sum(amount),0)::text s from money_ledger where partner = $1 and account = 'ar_customer'`, [c]))[0].s;
          if (Number(owe) <= 0) continue;
          const rs = await Promise.all([0, 1].map(() => call(pick(['cashier', 'manager']), 'POST', '/cash/vouchers', { kind: 'debt', method: 'cash', amount: owe, customerId: c, note: 'thu nợ' })));
          rs.forEach((x) => tally(F, `thu nợ cùng lúc ${x.status}${x.body?.code ? ' ' + x.body.code : ''}`));
          const after = (await q(`select coalesce(sum(amount),0)::text s from money_ledger where partner = $1 and account = 'ar_customer'`, [c]))[0].s;
          if (Number(after) < 0) bug('TIEN', F, 'Thu nợ cùng lúc 2 lần: khách thành có nợ âm (thu thừa)', { owe, after });
        }
        if (act === 4) {
          // xuất kho cùng lúc vượt tồn
          const have = Number((await q(`select coalesce(sum(qty),0)::text s from stock_ledger where warehouse_id = $1 and product_code = $2`, [WH, it.code]))[0].s);
          if (have < 1) continue;
          const rs = await Promise.all(Array.from({ length: 3 }, () => call(pick(['manager', 'owner']), 'POST', '/inventory/issues', { warehouseId: WH, kind: 'scrap', reason: 'hỏng', lines: [{ productCode: it.code, qty: String(have) }] })));
          rs.forEach((x) => tally(F, `xuất hủy cùng lúc ${x.status}${x.body?.code ? ' ' + x.body.code : ''}`));
          if (rs.filter((x) => x.status < 300).length > 1) bug('KHO', F, 'Xuất hết tồn 3 lần cùng lúc mà hơn 1 lần thành công', { have });
        }
      }
      // kết ca cùng lúc 2 lần
      const rs = await Promise.all([0, 1].map(() => call('cashier', 'POST', '/cash/shifts/close', { countedCash: '0' })));
      rs.forEach((x) => tally(F, `kết ca cùng lúc ${x.status}${x.body?.code ? ' ' + x.body.code : ''}`));
      for (const x of rs) if (x.status >= 500) bug('CAU_TRUC', F, `Kết ca cùng lúc lỗi ${x.status}`, x.body);
      await invariants(F);
    }

    // ================================================================ W43: các tính năng làm sau W40
    const bad = <T,>(...xs: T[]) => pick(xs);
    // ---------------------------------------------------------------- 19. Sửa khách hàng
    {
      const F = 'Sửa khách hàng';
      for (let i = 0; i < N; i++) {
        const valid = chance(0.75);
        const body = valid
          ? { name: `Khách sửa ${i}`, address: `${int(1, 300)} đường thử`, email: chance(0.5) ? `khach${i}@vi-du.vn` : '', gender: pick(['Nam', 'Nữ'] as const) }
          : bad({ name: '' }, { email: 'khong-phai-email' }, { idNo: '12' }, { birthDate: '2026-13-40' }, { gender: 'khác' });
        await run(F, pick(['owner', 'manager', 'sales']), 'PATCH', `/customers/${pick(customers)}`, body, valid);
      }
      const x = await call('owner', 'PATCH', `/customers/${randomUUID()}`, { name: 'không có' });
      if (x.status < 300 || x.status >= 500) bug('KHAC', F, `Sửa khách không tồn tại trả ${x.status}`, x.body);
      await invariants(F);
    }

    // ---------------------------------------------------------------- 20. Sửa nhà cung cấp
    {
      const F = 'Sửa nhà cung cấp';
      for (let i = 0; i < N; i++) {
        const valid = chance(0.75);
        const body = valid ? { name: `NCC sửa ${i}`, address: `Kho ${i}`, taxCode: chance(0.5) ? '0109999999' : undefined } : bad({ name: 'A' }, { name: 'Tốt', phone: '12' }, { name: 'Tốt', email: 'x@' }, { name: 'Tốt', taxCode: 'abc' });
        await run(F, pick(['owner', 'manager', 'warehouse']), 'PUT', `/suppliers/${pick(suppliers)}`, body, valid);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 21. Hồ sơ nhân viên (lịch sử phải có thông tin trước khi sửa)
    {
      const F = 'Sửa hồ sơ nhân viên';
      for (let i = 0; i < N; i++) {
        const valid = chance(0.75);
        const body = valid
          ? { title: pick(['Thu ngân', 'Thu ngân ca sáng', 'Thu ngân ca chiều', 'Trưởng ca']) + ` ${i}`, phone: chance(0.5) ? `09${String(20000000 + i).padStart(8, '0')}` : '', gender: pick(['male', 'female', ''] as const) }
          : bad({ phone: '123' }, { email: 'sai' }, { birthDate: '31/12/2000' }, { fullName: 'A' });
        await run(F, pick(['owner', 'manager']), 'PUT', `/staff/users/${uid.nvrieng}/profile`, body, valid);
      }
      const rows = await q(`select before, after from audit_log where action = 'staff_profile' and entity_id = $1 order by at desc limit 20`, [uid.nvrieng]);
      if (rows.some((r) => !r.before)) bug('KHAC', F, 'Sửa hồ sơ mà lịch sử không ghi thông tin trước khi sửa', rows[0]);
      // thu ngân không sửa được hồ sơ người khác
      const x = await call('cashier', 'PUT', `/staff/users/${uid.nvrieng}/profile`, { title: 'tự đặt' });
      if (x.status !== 403) bug('PHAN_QUYEN', F, `Thu ngân sửa được hồ sơ người khác (${x.status})`, x.body);
      await invariants(F);
    }

    // ---------------------------------------------------------------- 22. Quyền riêng ngoài vai trò (W43)
    {
      const F = 'Quyền riêng ngoài vai trò';
      const cashierRole = (await q(`select id from roles where code = 'cashier'`))[0].id as string;
      const extras = ['product.view', 'customer.view', 'stock.view', 'report.daily', 'supplier.view', 'product.update', 'pricebook.view', 'ro.view', 'product.cost', 'user.view'];
      const login = async () => {
        const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'nvrieng', password: PASS }) });
        tok.nvrieng = ((await r.json()) as { token: string }).token;
      };
      for (let i = 0; i < N; i++) {
        const valid = chance(0.8);
        const extra = valid ? Array.from({ length: int(0, 3) }, () => pick(extras)) : bad(['khong-co-quyen'], ['*'], ['a'.repeat(61)]);
        const who = pick(['owner', 'owner', 'manager']);
        const r = await run(F, who, 'PUT', `/staff/users/${uid.nvrieng}/roles`, { roles: [{ branchId: HB, roleId: cashierRole, extra }] }, who === 'owner' ? valid : valid ? null : false);
        if (r.status < 300 && valid && i % 20 === 0) {
          // quyền vừa tick có tác dụng ngay, bỏ tick thì mất
          await login();
          const has = extra.includes('product.view') || extra.includes('product.update') || extra.includes('product.cost');
          const g = await call('nvrieng', 'GET', '/catalog/products');
          tally(F, `xem hàng sau khi tick ${has ? 'có' : 'không'}: ${g.status}`);
          if (has && g.status !== 200) bug('PHAN_QUYEN', F, `Tick thêm xem hàng mà vẫn bị chặn (${g.status})`, { extra });
          if (!has && g.status === 200) bug('PHAN_QUYEN', F, 'Không tick xem hàng mà vẫn xem được hàng', { extra });
        }
      }
      // người không có quyền quản lý người dùng
      for (const r of ['cashier', 'sales', 'warehouse']) {
        const x = await call(r, 'PUT', `/staff/users/${uid.nvrieng}/roles`, { roles: [{ branchId: HB, roleId: cashierRole, extra: ['user.update'] }] });
        if (x.status !== 403) bug('PHAN_QUYEN', F, `${r} tự cấp quyền riêng được (${x.status})`, x.body);
      }
      // trả về thu ngân thường
      await call('owner', 'PUT', `/staff/users/${uid.nvrieng}/roles`, { roles: [{ branchId: HB, roleId: cashierRole, extra: [] }] });
      await login();
      await invariants(F);
    }

    // ---------------------------------------------------------------- 23. Phạm vi dữ liệu, khung giờ đăng nhập
    {
      const F = 'Phạm vi dữ liệu, khung giờ';
      for (let i = 0; i < N; i++) {
        const valid = chance(0.75);
        const win = () => {
          const a = int(0, 22);
          return { day: int(0, 6), from: `${String(a).padStart(2, '0')}:00`, to: `${String(a + 1).padStart(2, '0')}:30` };
        };
        const body = valid
          ? { viewOthersTrans: chance(0.5), viewOthersCustomers: chance(0.5), accessHours: chance(0.4) ? null : Array.from({ length: int(1, 4) }, win) }
          : bad({ viewOthersTrans: true, viewOthersCustomers: true, accessHours: [{ day: 9, from: '08:00', to: '17:00' }] }, { viewOthersTrans: true, viewOthersCustomers: true, accessHours: [{ day: 1, from: '25:00', to: '17:00' }] }, { viewOthersTrans: true, viewOthersCustomers: true, accessHours: [{ day: 1, from: '08:00', to: '08:00' }] }, { viewOthersTrans: 'có' });
        await run(F, pick(['owner', 'manager']), 'PUT', `/staff/users/${uid.nvrieng}/scope`, body, valid);
      }
      await call('owner', 'PUT', `/staff/users/${uid.nvrieng}/scope`, { viewOthersTrans: true, viewOthersCustomers: true, accessHours: null });
      await invariants(F);
    }

    // ---------------------------------------------------------------- 24. Khóa sổ
    {
      const F = 'Khóa sổ';
      const day = (n: number) => new Date(Date.now() - n * 86400_000 + 7 * 3600_000).toISOString().slice(0, 10);
      for (let i = 0; i < N; i++) {
        const valid = chance(0.8);
        const body = valid ? { lockedUntil: chance(0.3) ? null : day(int(30, 400)), reason: `khóa thử ${i}` } : bad({ lockedUntil: '2026-13-01' }, { lockedUntil: '01/01/2026' }, { lockedUntil: 'abc' });
        await run(F, pick(['owner', 'manager']), 'PUT', '/settings/book-lock', body, valid);
      }
      const x = await call('cashier', 'PUT', '/settings/book-lock', { lockedUntil: null });
      if (x.status !== 403) bug('PHAN_QUYEN', F, `Thu ngân bỏ khóa sổ được (${x.status})`, x.body);
      await call('owner', 'PUT', '/settings/book-lock', { lockedUntil: null });
      await invariants(F);
    }

    // ---------------------------------------------------------------- 25. Bảng giá (tạo, đặt giá, bỏ giá)
    {
      const F = 'Bảng giá';
      const books: string[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await run(F, 'owner', 'POST', '/catalog/price-books', { name: `Bảng giá thử ${i}`, branchIds: [HB] }, true);
        if (r.body?.id) books.push(r.body.id);
      }
      for (let i = 0; i < N && books.length; i++) {
        const valid = chance(0.8);
        const lines = Array.from({ length: int(1, 6) }, () => ({ productCode: pick(stockItems).code, price: chance(0.2) ? '' : String(int(1, 300) * 1000) }));
        const body = valid ? { lines } : bad({ lines: [] }, { lines: [{ productCode: 'KHONG-CO-MA', price: '1000' }] }, { lines: [{ productCode: stockItems[0].code, price: '-1' }] }, { lines: [{ productCode: stockItems[0].code, price: '1.5' }] });
        await run(F, pick(['owner', 'manager']), 'POST', `/catalog/price-books/${pick(books)}/prices`, body, valid);
      }
      for (const r of ['cashier', 'sales']) {
        const x = await call(r, 'POST', `/catalog/price-books/${books[0]}/prices`, { lines: [{ productCode: stockItems[0].code, price: '1' }] });
        if (x.status !== 403) bug('PHAN_QUYEN', F, `${r} đổi được giá trong bảng giá (${x.status})`, x.body);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 26. Hủy phiếu thu chi (cả hủy lại, hủy cùng lúc)
    {
      const F = 'Hủy phiếu thu chi';
      for (const r of ['cashier', 'manager', 'owner']) await call(r, 'POST', '/cash/shifts', { openingCash: '0' });
      const cat = (await q(`select id from cash_categories where direction = 'in' limit 1`))[0]?.id;
      for (let i = 0; i < N; i++) {
        const key = randomUUID();
        const made = await call(pick(['manager', 'owner']), 'POST', '/cash/vouchers', { kind: 'other_in', categoryId: cat, method: 'cash', amount: String(int(1, 50) * 10_000), note: 'thu để hủy' }, { key });
        tally(F, `lập ${made.status}`);
        if (made.status >= 300) continue;
        if (i % 10 === 0) {
          const rs = await Promise.all([0, 1].map(() => call(pick(['manager', 'owner']), 'POST', `/cash/vouchers/${key}/cancel`, { reason: 'lập nhầm' })));
          rs.forEach((x) => tally(F, `hủy cùng lúc ${x.status}`));
          if (rs.filter((x) => x.status < 300).length > 1) {
            const n = (await q(`select count(*)::int n from documents where reverses_id = $1`, [key]).catch(() => [{ n: 0 }]))[0].n;
            if (n > 1) bug('TIEN', F, 'Hủy một phiếu 2 lần cùng lúc tạo 2 chứng từ đảo', { key, n });
          }
          continue;
        }
        await run(F, pick(['manager', 'owner', 'cashier']), 'POST', `/cash/vouchers/${key}/cancel`, chance(0.9) ? { reason: 'lập nhầm' } : { reason: '' }, null);
        if (chance(0.2)) await run(F, 'owner', 'POST', `/cash/vouchers/${key}/cancel`, { reason: 'hủy lại' }, null);
      }
      await run(F, 'owner', 'POST', `/cash/vouchers/${randomUUID()}/cancel`, { reason: 'không có' }, null);
      await invariants(F);
    }

    // ---------------------------------------------------------------- 27. Hủy đặt phụ tùng
    {
      const F = 'Hủy đặt phụ tùng';
      const orders = (await q(`select id from purchase_orders where branch_id = $1`, [HB])).map((r) => r.id as string);
      for (let i = 0; i < N && orders.length; i++)
        await run(F, pick(['warehouse', 'manager', 'owner', 'cashier']), 'POST', `/purchasing/orders/${pick(orders)}/cancel`, chance(0.9) ? { reason: 'khách không lấy' } : { reason: '' }, null);
      await invariants(F);
    }

    // ---------------------------------------------------------------- 28. Hủy, mở lại lệnh sửa chữa
    {
      const F = 'Hủy, mở lại lệnh sửa chữa';
      const ros = (await q(`select id from repair_orders where branch_id = $1`, [HB])).map((r) => r.id as string);
      for (let i = 0; i < N && ros.length; i++) {
        const id = pick(ros);
        if (chance(0.5)) await run(F, pick(['service_advisor', 'manager', 'owner']), 'POST', `/workshop/repair-orders/${id}/cancel`, { reason: 'khách đổi ý' }, null);
        else await run(F, pick(['manager', 'owner', 'service_advisor']), 'POST', `/workshop/repair-orders/${id}/reopen`, { reason: 'sửa lại giá' }, null);
      }
      await invariants(F);
    }

    // ---------------------------------------------------------------- 29. Lịch sử thao tác (lọc, tìm, xuất file; trước / sau)
    {
      const F = 'Lịch sử thao tác';
      const feats = ['sales', 'staff', 'cash', 'inventory', 'catalog', 'customers', 'settings', 'workshop'];
      const ops = ['create', 'update', 'cancel', 'delete', 'login', 'export'];
      const day = (n: number) => new Date(Date.now() - n * 86400_000 + 7 * 3600_000).toISOString().slice(0, 10);
      for (let i = 0; i < N; i++) {
        const valid = chance(0.85);
        const qs = valid
          ? new URLSearchParams({ from: day(int(0, 30)), to: day(0), ...(chance(0.5) ? { features: pick(feats) } : {}), ...(chance(0.5) ? { ops: pick(ops) } : {}), ...(chance(0.3) ? { q: pick(['thu ngân', 'hủy', 'khách', 'xyz', 'Ca sáng']) } : {}) })
          : new URLSearchParams(bad({ from: day(0), to: day(5) }, { from: '2020-01-01', to: day(0) }));
        const who = pick(['owner', 'manager', 'cashier']);
        const r = await run(F, who, 'GET', `/settings/history?${qs}`, undefined, who === 'cashier' ? null : valid);
        if (who === 'cashier' && r.status === 200) bug('PHAN_QUYEN', F, 'Thu ngân xem được lịch sử thao tác', null);
        if (r.status === 200 && !Array.isArray(r.body?.rows?.[0]?.changes ?? [])) bug('KHAC', F, 'Dòng lịch sử thiếu bảng trước / sau', r.body.rows[0]);
      }
      // dòng sửa hồ sơ phải có bảng trước → sau
      const h = await call('owner', 'GET', `/settings/history?from=${day(1)}&to=${day(0)}&ops=update&q=tr%C6%B0%E1%BB%9Fng%20ca`);
      const row = h.body?.rows?.find((x: any) => x.changes?.some((c: any) => c.field === 'Chức danh'));
      if (!row) bug('KHAC', F, 'Không thấy dòng sửa chức danh có bảng trước / sau', h.body?.rows?.slice?.(0, 2));
      else if (row.changes.find((c: any) => c.field === 'Chức danh').before === '—') bug('KHAC', F, 'Dòng sửa chức danh không ghi giá trị trước khi sửa', row);
      for (let i = 0; i < 5; i++) await run(F, 'owner', 'POST', '/settings/history/export', { from: day(7), to: day(0) }, true);
      await invariants(F);
    }

    writeReport(true);
    await app.close();
    await pool.end();
    expect(errs.filter((e) => e.kind === 'CAU_TRUC')).toEqual([]);
  }, 3_600_000);
});
