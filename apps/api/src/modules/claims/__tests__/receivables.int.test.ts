/** Thả 4 file DMS giả thứ Hai → bảng tiền VinFast còn nợ + cảnh báo (không trùng khi thả lại). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DmsEventBus, dmsEventName } from '../../../common/dms-events.js';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { DmsImportService } from '../../dms-gateway/index.js';
import { loadReceivables, matchReceivables, RECEIVABLE_SCREENS } from '../index.js';

const FIX = join(import.meta.dirname, '../../../../../../packages/dms/fixtures');
const NOW = new Date('2026-12-07T03:00:00Z');

describe.skipIf(!TEST_DB_URL)('T12A: tiền VinFast còn nợ từ file DMS', () => {
  let pool: pg.Pool;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let svc: DmsImportService;

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    const bus = new DmsEventBus();
    for (const s of RECEIVABLE_SCREENS) bus.on(dmsEventName(s), matchReceivables);
    svc = new DmsImportService(env.db, bus, () => NOW);
  });
  afterAll(() => pool?.end());

  it('thả 4 file → có bảng và cảnh báo', async () => {
    for (const s of RECEIVABLE_SCREENS) {
      const f = `${s}_N64703_GIA.xlsx`;
      const r = await svc.importFile(f, new Uint8Array(readFileSync(join(FIX, f))), { branchId: env.hb.branchId });
      expect(r.screen).toBe(s);
      expect(r.errorRows).toEqual([]);
    }
    const r = await loadReceivables(env.db, env.hb.branchId, NOW);
    expect(r.totals.map((t) => [t.kind, t.count])).toEqual([
      ['dc', 3],
      ['warranty', 2],
      ['wcs', 3],
      ['gsm', 3],
    ]);
    expect(r.grand.gt(0)).toBe(true);
    const codes = (await pool.query(`select code, count(*)::int n from alerts where resolved_at is null group by code order by code`)).rows;
    expect(codes).toEqual([
      { code: 'DC_OCR_MISMATCH', n: 3 },
      { code: 'WTY_APPROVED_LESS', n: 1 },
      { code: 'WTY_NOT_IN_WCS', n: 2 },
    ]);
  });

  it('thả lại file DC đã sửa (OCR khớp) → cảnh báo OCR tự đóng, không mở trùng cái khác', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(readFileSync(join(FIX, 'claim_dc_N64703_GIA.xlsx')) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    const ocrCol = (ws.getRow(2).values as unknown[]).indexOf('Trạng thái OCR');
    for (let i = 3; i <= 5; i++) ws.getRow(i).getCell(ocrCol).value = 'Khớp';
    await svc.importFile('claim_dc_N64703_lan2.xlsx', new Uint8Array(await wb.xlsx.writeBuffer()), { branchId: env.hb.branchId });
    const open = (await pool.query(`select code from alerts where resolved_at is null order by code`)).rows.map((r) => r.code);
    expect(open).toEqual(['WTY_APPROVED_LESS', 'WTY_NOT_IN_WCS', 'WTY_NOT_IN_WCS']);
    expect((await pool.query(`select count(*)::int n from alerts where code = 'DC_OCR_MISMATCH'`)).rows[0].n).toBe(3);
  });
});
