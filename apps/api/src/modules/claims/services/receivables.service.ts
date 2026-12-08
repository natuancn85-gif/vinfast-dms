import { eq } from 'drizzle-orm';
import { dmsDcClaims, dmsGsmClaims, dmsWarrantyClaims, dmsWcs, type Db, type Tx } from '@vin/db';
import { Decimal, moneyFromDb } from '@vin/shared';
import { buildReceivables } from './receivables.js';

const D = (s: string | null) => moneyFromDb(s);
const req = (s: string) => new Decimal(s);

/** Đọc ảnh chụp DMS của một chi nhánh và dựng bảng tiền VinFast còn nợ. */
export async function loadReceivables(db: Db | Tx, branchId: string, now: Date) {
  const [dc, wc, wcs, gsm] = await Promise.all([
    db.select().from(dmsDcClaims).where(eq(dmsDcClaims.branchId, branchId)),
    db.select().from(dmsWarrantyClaims).where(eq(dmsWarrantyClaims.branchId, branchId)),
    db.select().from(dmsWcs).where(eq(dmsWcs.branchId, branchId)),
    db.select().from(dmsGsmClaims).where(eq(dmsGsmClaims.branchId, branchId)),
  ]);
  return buildReceivables(
    {
      dc: dc.map((r) => ({ ...r, claimTotal: req(r.claimTotal) })),
      wc: wc.map((r) => ({ ...r, totalRequested: req(r.totalRequested), approvedAmount: D(r.approvedAmount) })),
      wcs: wcs.map((r) => ({ ...r, laborTotal: D(r.laborTotal), partsTotal: D(r.partsTotal) })),
      gsm: gsm.map((r) => ({ ...r, amount: req(r.amount) })),
    },
    now,
  );
}
