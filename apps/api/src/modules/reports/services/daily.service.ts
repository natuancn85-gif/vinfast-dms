/**
 * T17 — báo cáo cuối ngày của chi nhánh để chạy song song với KiotViet 1–2 tuần: so từng dòng với báo cáo cuối ngày KiotViet.
 * Chỉ đọc sổ (documents, money_ledger, payments) và bảng phiếu; không ghi gì.
 */
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { documents, moneyLedger, payments, stockLedger, type Db } from '@vin/db';
import { Decimal, DOC_TYPES, vnToUtc } from '@vin/shared';

const s = (v: string | null | undefined) => new Decimal(v ?? '0');

export async function dailyReport(db: Db, branchId: string, day: string) {
  const [y, m, d] = day.split('-').map(Number);
  const from = vnToUtc(y!, m!, d!);
  const to = new Date(from.getTime() + 86_400_000);
  const inDay = and(eq(documents.branchId, branchId), gte(documents.txnTime, from), lt(documents.txnTime, to));

  const docs = await db.select({ t: documents.docType, n: sql<number>`count(*)::int` }).from(documents).where(inDay).groupBy(documents.docType);
  const acct = await db
    .select({ a: moneyLedger.account, v: sql<string>`sum(${moneyLedger.amount})` })
    .from(moneyLedger)
    .innerJoin(documents, eq(documents.id, moneyLedger.docId))
    .where(inDay)
    .groupBy(moneyLedger.account);
  const by = new Map(acct.map((r) => [r.a, s(r.v)]));
  const rev = (a: string) => (by.get(a) ?? new Decimal(0)).neg();
  const pay = await db
    .select({ dir: payments.direction, method: payments.method, v: sql<string>`sum(${payments.amount})` })
    .from(payments)
    // W40 (Gemini vòng 4): nộp tiền mặt vào ngân hàng là chuyển nội bộ, không tính là chi tiền mặt / thu chuyển khoản.
    .where(and(eq(payments.branchId, branchId), gte(payments.createdAt, from), lt(payments.createdAt, to), sql`coalesce(${payments.source}, '') not in ('deposit_bank', 'vf_payment')`,
      // Kiểm tra 13/12: dòng đảo của phiếu tiền VinFast đã hủy cũng lấy từ sổ tiền (bên dưới), không đếm ở đây lần nữa.
      sql`not exists (select 1 from documents rd join documents ro on ro.id = rd.reverses_id where rd.id = ${payments.docId} and ro.doc_type = 'TV')`))
    .groupBy(payments.direction, payments.method);
  // W40 (Gemini vòng 5): tiền VinFast trả / trả tiền VinFast (chứng từ TV, kể cả bản hủy) không có dòng payments → lấy từ sổ tiền.
  const vf = await db
    .select({ a: moneyLedger.account, inn: sql<string>`coalesce(sum(greatest(${moneyLedger.amount}, 0)), 0)`, out: sql<string>`coalesce(sum(greatest(-${moneyLedger.amount}, 0)), 0)` })
    .from(moneyLedger)
    .innerJoin(documents, eq(documents.id, moneyLedger.docId))
    .where(and(inDay, sql`${moneyLedger.account} in ('cash','bank')`, sql`(${documents.docType} = 'TV' or ${documents.reversesId} in (select id from documents where doc_type = 'TV'))`))
    .groupBy(moneyLedger.account);
  const v = (dir: 'in' | 'out', method: string) => s(vf.find((x) => x.a === method)?.[dir === 'in' ? 'inn' : 'out']);
  const p = (dir: 'in' | 'out', method: string) => s(pay.find((x) => x.dir === dir && x.method === method)?.v).plus(v(dir, method));
  const [stock] = await db
    .select({ v: sql<string>`coalesce(sum(${stockLedger.value}), 0)` })
    .from(stockLedger)
    .where(and(eq(stockLedger.branchId, branchId), lt(stockLedger.txnTime, to), sql`${stockLedger.itemKind} in ('part','accessory','external')`));

  return {
    day,
    documents: docs.map((x) => ({ docType: x.t, name: DOC_TYPES[x.t as keyof typeof DOC_TYPES] ?? x.t, count: x.n })).sort((a, b) => a.docType.localeCompare(b.docType)),
    revenue: {
      retail: rev('revenue_retail').toFixed(0),
      service: rev('revenue_service').toFixed(0),
      vehicle: rev('revenue_vehicle').toFixed(0),
      vat: rev('vat_output').toFixed(0),
    },
    cogs: (by.get('cogs') ?? new Decimal(0)).toFixed(0),
    cashIn: p('in', 'cash').toFixed(0),
    cashOut: p('out', 'cash').toFixed(0),
    bankIn: p('in', 'bank').toFixed(0),
    bankOut: p('out', 'bank').toFixed(0),
    newCustomerDebt: (by.get('ar_customer') ?? new Decimal(0)).toFixed(0),
    // Kiểm tra 14/12 (vòng 26, lỗi 1): xe trả góp (W47) ghi doanh thu đủ nhưng phần trả góp không phải tiền thu cũng không phải khách nợ:
    // thiếu dòng này thì ngày có xe trả góp, doanh thu không khớp với tiền thu + khách nợ thêm.
    newFinanceDebt: (by.get('ar_finance') ?? new Decimal(0)).toFixed(0),
    partsStockValueEndOfDay: s(stock!.v).toFixed(0),
  };
}
