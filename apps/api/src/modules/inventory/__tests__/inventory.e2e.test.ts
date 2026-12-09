/** T04 qua HTTP thật: chuyển kho cùng/khác chi nhánh, quét xe, đếm kệ, duyệt lệch, so tồn với file DMS. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';

const FIX = join(import.meta.dirname, '../../../../../../packages/dms/fixtures');
const [V1, V2, V3] = ['RPXV6AAA000000001', 'RPXV6AAA000000002', 'RNMV6BBB000000003'];
const [V4, V5] = ['RPXV6AAA000000004', 'RPXV6AAA000000005'];
const PART = 'PTGIA000001';

describe.skipIf(!TEST_DB_URL)('T04: kho, chuyển kho, kiểm kê, so tồn DMS', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const wh: Record<string, string> = {};
  const loc: Record<string, string> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role, both] of [
      ['chugia', 'owner', true],
      ['thukhogia', 'warehouse', false],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, 'Người giả', $2, false) returning id`, [user, h]);
      for (const b of both ? [env.hb.branchId, env.kb.branchId] : [env.hb.branchId]) {
        await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
      }
    }
    for (const r of (await pool.query(`select w.id, w.kind, b.dms_dealer_code dc from warehouses w join branches b on b.id = w.branch_id`)).rows) wh[`${r.dc}:${r.kind}`] = r.id;
    for (const c of ['A1', 'B1']) loc[c] = (await pool.query(`insert into locations (warehouse_id, code) values ($1, $2) returning id`, [wh['N64703:main'], c])).rows[0].id;

    // Tồn đầu kỳ giả: 3 xe + 10 phụ tùng ở kệ A1 kho chính Hòa Bình.
    const engine = new PostingEngine(env.db);
    await engine.post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        ...[V1, V2, V3].map((v) => ({ warehouseId: wh['N64703:main']!, itemKind: 'vehicle' as const, productCode: 'EH9M_2026_BLK', serial: v, qty: new Decimal(1), value: new Decimal(28_500_000) })),
        { warehouseId: wh['N64703:main']!, locationId: loc.A1, itemKind: 'part' as const, productCode: PART, qty: new Decimal(10), value: new Decimal(1_000_000) },
      ],
    });

    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const u of ['chugia', 'thukhogia']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'matkhau-gia-1' }) });
      tokens[u] = ((await r.json()) as { token: string }).token;
    }
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown, o: { branch?: string; key?: string } = {}) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${tokens[user]}`,
        'x-branch-id': o.branch ?? env.hb.branchId,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(o.key ? { 'idempotency-key': o.key } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json()) as any };
  };
  const onHand = async (warehouseKey: string, code: string) =>
    (await pool.query(`select coalesce(sum(qty),0)::text q, coalesce(sum(value),0)::text v from stock_ledger where warehouse_id = $1 and product_code = $2`, [wh[warehouseKey], code])).rows[0];
  const openAlerts = async (code: string) => (await pool.query(`select dms_ref, ref_id from alerts where code = $1 and resolved_at is null order by dms_ref`, [code])).rows;

  it('W31: không chuyển kho trong cùng chi nhánh; xếp kho nội bộ (bộ máy) xong ngay, phụ tùng theo giá vốn bình quân', async () => {
    const lines = [{ serial: V1 }, { productCode: PART, qty: '4' }];
    const no = await call('thukhogia', 'POST', '/inventory/transfers', { fromWarehouseId: wh['N64703:main'], toWarehouseId: wh['N64703:showroom'], lines }, { key: randomUUID() });
    expect(no.body.code).toBe('TRANSFER_SAME_BRANCH');
    const { createTransfer } = await import('../services/transfer.service.js');
    const r = { body: await createTransfer(env.db, new PostingEngine(env.db), { id: randomUUID(), branchId: env.hb.branchId, userId: (await pool.query(`select id from users where username = 'thukhogia'`)).rows[0].id, actor: 'thukhogia', now: new Date(), dto: { fromWarehouseId: wh['N64703:main']!, toWarehouseId: wh['N64703:showroom']!, lines } }) };
    expect(r.body.transfer.status).toBe('received');
    expect(await onHand('N64703:showroom', PART)).toEqual({ q: '4.000', v: '400000' });
    expect(await onHand('N64703:main', PART)).toEqual({ q: '6.000', v: '600000' });
    const card = await call('thukhogia', 'GET', `/inventory/serials/${V1.toLowerCase()}`);
    expect(card.body.inStock.warehouseId).toBe(wh['N64703:showroom']);
  });

  it('thiếu khóa chống trùng, không đủ hàng, serial không ở kho đi → bị chặn', async () => {
    const lines = [{ productCode: PART, qty: '100' }];
    expect((await call('thukhogia', 'POST', '/inventory/transfers', { fromWarehouseId: wh['N64703:main'], toWarehouseId: wh['N64702:main'], lines })).body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await call('thukhogia', 'POST', '/inventory/transfers', { fromWarehouseId: wh['N64703:main'], toWarehouseId: wh['N64702:main'], lines }, { key: randomUUID() })).body.code).toBe('STOCK_NOT_ENOUGH');
    expect((await call('thukhogia', 'POST', '/inventory/transfers', { fromWarehouseId: wh['N64703:main'], toWarehouseId: wh['N64702:main'], lines: [{ serial: V1 }] }, { key: randomUUID() })).body.code).toBe('SERIAL_NOT_IN_WAREHOUSE');
  });

  it('chuyển sang chi nhánh khác: đang chuyển → bên nhận quét đủ mới nhận; gửi lại không nhận 2 lần', async () => {
    const key = randomUUID();
    const r = await call('chugia', 'POST', '/inventory/transfers', { fromWarehouseId: wh['N64703:main'], toWarehouseId: wh['N64702:main'], lines: [{ serial: V2 }] }, { key });
    expect([r.body.transfer.status, r.body.transfer.needsDms]).toEqual(['in_transit', true]);
    const again = await call('chugia', 'POST', '/inventory/transfers', { fromWarehouseId: wh['N64703:main'], toWarehouseId: wh['N64702:main'], lines: [{ serial: V2 }] }, { key });
    expect(again.body.duplicate).toBe(true);
    const rows = (await pool.query(`select b.dms_dealer_code dc, w.kind, sum(qty)::int q from stock_ledger s join branches b on b.id = s.branch_id join warehouses w on w.id = s.warehouse_id where serial = $1 group by 1, 2 having sum(qty) <> 0`, [V2])).rows;
    expect(rows).toEqual([{ dc: 'N64702', kind: 'in_transit', q: 1 }]);

    const id = r.body.transfer.id;
    // Thủ kho Hòa Bình không nhận thay Kỳ Bá; quét thiếu → báo đúng xe.
    expect((await call('thukhogia', 'POST', `/inventory/transfers/${id}/receive`, { serials: [V2] }, { key: randomUUID() })).body.code).toBe('TRANSFER_WRONG_BRANCH');
    const bad = await call('chugia', 'POST', `/inventory/transfers/${id}/receive`, { serials: [] }, { branch: env.kb.branchId, key: randomUUID() });
    expect(bad.body).toEqual({ code: 'TRANSFER_SCAN_MISMATCH', message: `Chưa quét: ${V2}. Hàng thiếu trên đường: bấm "Nhận phần đã quét" và ghi lý do.`, missing: [V2] });
    const rk = randomUUID();
    const ok = await call('chugia', 'POST', `/inventory/transfers/${id}/receive`, { serials: [V2.toLowerCase()] }, { branch: env.kb.branchId, key: rk });
    expect(ok.body.transfer.status).toBe('received');
    expect((await call('chugia', 'POST', `/inventory/transfers/${id}/receive`, { serials: [V2] }, { branch: env.kb.branchId, key: rk })).body.duplicate).toBe(true);
    expect((await call('chugia', 'GET', `/inventory/serials/${V2}`)).body.inStock.warehouseId).toBe(wh['N64702:main']);
  });

  it('quét xe thứ Hai: thiếu xe → chờ duyệt (thủ kho không duyệt được) → quản lý duyệt ghi Điều chỉnh kho', async () => {
    const id = randomUUID();
    expect((await call('thukhogia', 'POST', '/inventory/counts', { warehouseId: wh['N64703:main'], kind: 'vehicle_scan' }, { key: id })).status).toBe(201);
    await call('thukhogia', 'PUT', `/inventory/counts/${id}/entries`, { serials: ['RPXV6AAA00000009X'] });
    const lines = (await call('thukhogia', 'GET', `/inventory/counts/${id}`)).body.lines;
    expect(lines.map((l: any) => [l.serial, l.expected, l.counted])).toEqual([
      ['RPXV6AAA00000009X', '0', '1'], // xe lạ, chưa có thẻ (mã '?')
      [V3, '1', '0'],
    ]);
    // Quét lại, không còn xe lạ: danh sách mới thay lần trước, dòng xe lạ bỏ đi.
    await call('thukhogia', 'PUT', `/inventory/counts/${id}/entries`, { serials: [] });
    const s = await call('thukhogia', 'POST', `/inventory/counts/${id}/submit`);
    expect(s.body.status).toBe('submitted');
    expect(s.body.diffs.map((d: any) => [d.serial, d.diff])).toEqual([[V3, '-1']]);
    expect(await openAlerts('COUNT_DIFF_PENDING')).toEqual([{ dms_ref: null, ref_id: id }]);
    expect((await call('thukhogia', 'POST', `/inventory/counts/${id}/decision`, { approve: true })).status).toBe(403);
    const d = await call('chugia', 'POST', `/inventory/counts/${id}/decision`, { approve: true, note: 'xe giả mất' });
    expect(d.body.docNo).toMatch(/^ADJ-N64703-/);
    expect(await openAlerts('COUNT_DIFF_PENDING')).toEqual([]);
    expect((await call('chugia', 'GET', `/inventory/serials/${V3}`)).body.inStock).toBeNull();
  });

  it('đếm kệ A1: thiếu 1 → duyệt trừ theo giá vốn bình quân; lịch đếm còn kệ B1', async () => {
    const due0 = (await call('thukhogia', 'GET', `/inventory/counts/due?warehouseId=${wh['N64703:main']}`)).body;
    expect(due0.shelves.map((s: any) => s.code)).toEqual(['A1', 'B1']);
    const id = randomUUID();
    await call('thukhogia', 'POST', '/inventory/counts', { warehouseId: wh['N64703:main'], kind: 'cycle', locationIds: [loc.A1] }, { key: id });
    const bad = await call('thukhogia', 'PUT', `/inventory/counts/${id}/entries`, { counts: [{ productCode: PART, locationId: loc.B1, qty: '1' }] });
    expect(bad.body.code).toBe('LOCATION_NOT_IN_COUNT');
    // W43 (Gemini H3): mã không có trong danh mục không vào phiếu; ô xóa trắng (null) bỏ số đã đếm.
    expect((await call('thukhogia', 'PUT', `/inventory/counts/${id}/entries`, { counts: [{ productCode: 'MA-RAC-G43', locationId: loc.A1, qty: '1' }] })).body.code).toBe('ITEM_NOT_FOUND');
    await call('thukhogia', 'PUT', `/inventory/counts/${id}/entries`, { counts: [{ productCode: PART, locationId: loc.A1, qty: '9' }] });
    const cleared = (await call('thukhogia', 'PUT', `/inventory/counts/${id}/entries`, { counts: [{ productCode: PART, locationId: loc.A1, qty: null }] })).body;
    expect(cleared.find((l: any) => l.productCode === PART).countedQty).toBeNull();
    await call('thukhogia', 'PUT', `/inventory/counts/${id}/entries`, { counts: [{ productCode: PART, locationId: loc.A1, qty: '5' }] });
    await call('thukhogia', 'POST', `/inventory/counts/${id}/submit`);
    await call('chugia', 'POST', `/inventory/counts/${id}/decision`, { approve: true });
    expect(await onHand('N64703:main', PART)).toEqual({ q: '5.000', v: '500000' });
    const due1 = (await call('thukhogia', 'GET', `/inventory/counts/due?warehouseId=${wh['N64703:main']}`)).body;
    expect(due1.shelves.map((s: any) => s.code)).toEqual(['B1']);
  });

  it('tồn kho: giá trị chỉ hiện cho người được xem giá vốn', async () => {
    const own = (await call('chugia', 'GET', `/inventory/stock?warehouseId=${wh['N64703:showroom']}`)).body;
    const tk = (await call('thukhogia', 'GET', `/inventory/stock?warehouseId=${wh['N64703:showroom']}`)).body;
    expect(own.map((x: any) => [x.productCode, x.qty, x.value])).toEqual([
      ['EH9M_2026_BLK', '1', '28500000'],
      [PART, '4', '400000'],
    ]);
    expect(tk[0]).not.toHaveProperty('value');
    expect(tk[0].serials).toEqual([V1]);
  });

  it('file DMS thứ Hai: thẻ xe tự có số máy; báo xe lệch Mã đại lý, xe chỉ có trên DMS, phụ tùng lệch', async () => {
    await pool.query(`update branches set dms_alerts_from = now() - interval '1 day' where id = $1`, [env.hb.branchId]);
    for (const s of ['warehouse_scooters', 'as_parts_stock']) {
      const f = `${s}_N64703_GIA.xlsx`;
      const fd = new FormData();
      fd.append('file', new Blob([readFileSync(join(FIX, f))]), f);
      const r = await fetch(`${base}/dms-imports`, { method: 'POST', headers: { authorization: `Bearer ${tokens.chugia}`, 'x-branch-id': env.hb.branchId }, body: fd });
      expect(r.status).toBe(201);
    }
    const card = (await call('chugia', 'GET', `/inventory/serials/${V1}`)).body.card;
    expect([card.engineNo, card.batterySerials, card.dmsDealerCode]).toEqual(['ENGGIA00001', ['PINGIA00001'], 'N64703']);
    expect(await openAlerts('VEH_DEALER_MISMATCH')).toEqual([{ dms_ref: V2, ref_id: null }]);
    expect(await openAlerts('VEH_DMS_NOT_IN_STOCK')).toEqual([{ dms_ref: V3, ref_id: null }]);
    expect(await openAlerts('VEH_STOCK_NOT_IN_DMS')).toEqual([]);
    // PM Hòa Bình: PTGIA000001 = 5 (kho chính) + 4 (trưng bày) = 9; DMS 5. PTGIA000003: PM 0, DMS 2.
    expect((await openAlerts('PART_STOCK_MISMATCH')).map((a: any) => a.dms_ref)).toEqual([PART, 'PTGIA000003']);
  });

  it('W3: danh sách kho cả công ty (kho chi nhánh đang chọn trước, kèm kệ), phiên kiểm kê của chi nhánh', async () => {
    const ws = (await call('thukhogia', 'GET', '/inventory/warehouses')).body;
    expect(ws[0].mine).toBe(true);
    expect(ws.some((w: any) => !w.mine && w.dealerCode === 'N64702')).toBe(true);
    const main = ws.find((w: any) => w.id === wh['N64703:main']);
    expect(main.locations.map((l: any) => l.code)).toEqual(expect.arrayContaining(['A1', 'B1']));
    const all = (await call('thukhogia', 'GET', '/inventory/counts')).body;
    expect(all.length).toBeGreaterThanOrEqual(2);
    expect(all.every((c: any) => c.branchId === env.hb.branchId)).toBe(true);
    expect((await call('thukhogia', 'GET', '/inventory/counts?status=open')).body.every((c: any) => c.status === 'open')).toBe(true);
  });

  it('W18: thiếu xe trên đường → nhận phần đã quét (ghi lý do), xe thiếu chờ ở Đang chuyển, quét được thì nhận tiếp', async () => {
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [V4, V5].map((v) => ({ warehouseId: wh['N64703:main']!, itemKind: 'vehicle' as const, productCode: 'EH9M_2026_BLK', serial: v, qty: new Decimal(1), value: new Decimal(28_500_000) })),
    });
    const r = await call('chugia', 'POST', '/inventory/transfers', { fromWarehouseId: wh['N64703:main'], toWarehouseId: wh['N64702:main'], lines: [{ serial: V4 }, { serial: V5 }] }, { key: randomUUID() });
    const id = r.body.transfer.id;
    const recv = (body: unknown, key = randomUUID()) => call('chugia', 'POST', `/inventory/transfers/${id}/receive`, body, { branch: env.kb.branchId, key });
    expect((await recv({ serials: [V4], partial: { reason: 'x' } })).body.code).toBe('VALIDATION_FAILED');
    const p1 = await recv({ serials: [V4], partial: { reason: 'xe thứ hai còn trên xe tải' } });
    expect([p1.body.transfer.status, p1.body.missing]).toEqual(['in_transit', [V5]]);
    expect((await call('chugia', 'GET', `/inventory/serials/${V4}`)).body.inStock.warehouseId).toBe(wh['N64702:main']);
    const listed = (await call('chugia', 'GET', '/inventory/transfers?status=in_transit', undefined, { branch: env.kb.branchId })).body.find((t: any) => t.id === id);
    expect(listed.receivedSerials).toEqual([V4]);
    expect((await recv({ serials: [V4] })).body.code).toBe('TRANSFER_SCAN_MISMATCH');
    const p2 = await recv({ serials: [V5] });
    expect(p2.body.transfer.status).toBe('received');
    expect((await call('chugia', 'GET', `/inventory/serials/${V5}`)).body.inStock.warehouseId).toBe(wh['N64702:main']);
  });
});
