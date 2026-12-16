/**
 * T16 (bản đầu) — web bán hàng, kênh online:
 * - Công khai (không đăng nhập): chi nhánh, xe đăng web (giá bán lẻ theo bảng giá, còn xe hay đặt trước), khách để lại thông tin.
 *   Không lộ số khung, giá vốn, số lượng chính xác.
 * - Nội bộ: chọn xe đăng web; danh sách khách online, gọi lại, hẹn, đổi thành khách, gắn đơn bán xe; cảnh báo LEAD_NOT_CONTACTED.
 * Chưa nhận tiền online (cần chọn cổng thanh toán), chưa có trang web (giao diện).
 */
import { createHash } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { branches, customers, items, onlineLeads, shopListings, users, vehicleSales, type Db, type Tx } from '@vin/db';
import { phone as phoneDigits } from '@vin/dms';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import { companyOfBranch, createCustomer } from '../../cash/index.js';
import { pricesAt } from '../../catalog/index.js';
import { audit, snapshot } from '../../platform/index.js';

type Q = Db | Tx;

export const SHOP_THRESHOLDS = {
  /** Khách mới quá số giờ này chưa ai gọi → LEAD_NOT_CONTACTED. */
  contactHours: 4,
  /** Một số điện thoại tối đa bao nhiêu lần gửi trong 24 giờ. */
  perPhonePerDay: 3,
  /**
   * Một địa chỉ mạng gửi tối đa bao nhiêu SỐ ĐIỆN THOẠI KHÁC NHAU mỗi giờ.
   * W43 (thử nghiệm 09/12): trước là 10 lần/giờ, khách dùng chung wifi cửa hàng hoặc mạng di động (nhiều máy chung một địa chỉ)
   * từ người thứ 11 bị bỏ mà màn hình báo "đã nhận". Nay 40 số khác nhau/giờ, và bị chặn thì báo thật là chưa gửi được.
   */
  perSourcePerHour: 40,
};
const LEAD_ALERTS = ['LEAD_NOT_CONTACTED'] as const;
const UNKNOWN_SOURCES = new Set(['unknown', '?', '']);

// ---------------------------------------------------------------- công khai

export async function publicBranches(q: Q) {
  return q.select({ id: branches.id, name: branches.name }).from(branches).where(eq(branches.active, true)).orderBy(asc(branches.name));
}

/** Xe đăng web ở chi nhánh: giá bán lẻ hiện hành, còn xe (chưa ghép đơn) hay đặt trước. */
export async function publicVehicles(q: Q, branchId: string, now: Date) {
  const companyId = await companyOfBranch(q, branchId);
  const list = await q
    .select({ l: shopListings, itemId: items.id, kind: items.kind })
    .from(shopListings)
    .innerJoin(items, and(eq(items.companyId, shopListings.companyId), eq(items.productCode, shopListings.productCode)))
    // W40 (Gemini vòng 4): mã đã ngừng kinh doanh (khóa ở Hàng hóa) không hiện trên web dù quên tắt đăng.
    .where(and(eq(shopListings.companyId, companyId), eq(shopListings.published, true), eq(items.active, true)))
    .orderBy(asc(shopListings.sortOrder), asc(shopListings.title));
  if (!list.length) return [];
  const prices = await pricesAt(q, list.map((x) => x.itemId), { branchId, at: now });
  const codes = list.map((x) => x.l.productCode);
  const stock = await q.execute(sql`
    select s.product_code "productCode", count(*)::int n from (
      select sl.product_code, sl.serial from stock_ledger sl join warehouses w on w.id = sl.warehouse_id
      where w.branch_id = ${branchId} and w.kind in ('showroom', 'main') and sl.serial is not null and sl.product_code in (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})
      group by sl.product_code, sl.serial having sum(sl.qty) > 0
    ) s
    where not exists (select 1 from vehicle_sales v where v.vin = s.serial and v.status in ('ordered','vin_matched'))
    group by s.product_code`);
  const avail = new Map((stock.rows as { productCode: string; n: number }[]).map((r) => [r.productCode, r.n]));
  return list.map(({ l, itemId, kind }) => ({
    productCode: l.productCode,
    kind,
    title: l.title,
    description: l.description,
    imageUrl: l.imageUrl,
    price: prices.get(itemId)?.toFixed(0) ?? null,
    availability: (avail.get(l.productCode) ?? 0) > 0 ? 'in_stock' : 'pre_order',
  }));
}

/** Khách để lại thông tin. Chống gửi dồn theo số điện thoại và theo máy gửi. */
export async function submitLead(db: Db, p: { dto: { branchId: string; kind: 'consult' | 'test_ride' | 'hold'; name: string; phone: string; productCode?: string; preferredAt?: string; note?: string; website?: string }; source: string; now: Date }) {
  if (p.dto.website) return { ok: true }; // máy tự động: trả như thường, không lưu
  const ph = phoneDigits(p.dto.phone);
  // W40 (Gemini vòng 16): nhận cả số máy bàn 11 số (02x...), như khách hàng ở quầy.
  if (!ph || !/^(0\d{9}|02\d{9})$/.test(ph)) throw new DomainError('SHOP_PHONE_INVALID', 'Số điện thoại chưa đúng (di động 10 số hoặc máy bàn 11 số, bắt đầu bằng 0).');
  const [b] = await db.select({ id: branches.id }).from(branches).where(and(eq(branches.id, p.dto.branchId), eq(branches.active, true)));
  if (!b) throw new DomainError('BRANCH_UNKNOWN', 'Không tìm thấy cửa hàng.', 404);
  const sourceHash = createHash('sha256').update(`lead:${p.source}`).digest('hex').slice(0, 32);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'lead:' + ph}))`);
    const [{ n: byPhone }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(onlineLeads).where(and(eq(onlineLeads.phone, ph), gte(onlineLeads.createdAt, new Date(p.now.getTime() - 86_400_000))))) as [{ n: number }];
    // Số này đã gửi đủ trong ngày: thông tin đã có, nói đúng là đã nhận.
    if (byPhone >= SHOP_THRESHOLDS.perPhonePerDay) throw new DomainError('SHOP_TOO_MANY', 'Cửa hàng đã nhận thông tin của anh/chị, sẽ gọi lại sớm.', 429);
    // Không biết địa chỉ thật thì không chặn theo địa chỉ (mọi khách sẽ chung một ô đếm).
    if (!UNKNOWN_SOURCES.has(p.source)) {
      const [{ n: bySource }] = (await tx
        .select({ n: sql<number>`count(distinct ${onlineLeads.phone})::int` })
        .from(onlineLeads)
        .where(and(eq(onlineLeads.sourceHash, sourceHash), gte(onlineLeads.createdAt, new Date(p.now.getTime() - 3_600_000))))) as [{ n: number }];
      if (bySource >= SHOP_THRESHOLDS.perSourcePerHour)
        throw new DomainError('SHOP_SOURCE_BUSY', 'Chưa gửi được: mạng này đã gửi rất nhiều lần trong giờ. Anh/chị thử lại sau ít phút hoặc gọi cửa hàng.', 429);
    }
    await tx.insert(onlineLeads).values({
      branchId: b.id,
      kind: p.dto.kind,
      name: p.dto.name,
      phone: ph,
      productCode: p.dto.productCode ?? null,
      preferredAt: p.dto.preferredAt ? new Date(p.dto.preferredAt) : null,
      note: p.dto.note ?? null,
      consentAt: p.now,
      sourceHash,
    });
    await syncLeadAlerts(tx, b.id, p.now);
    return { ok: true };
  });
}

// ---------------------------------------------------------------- nội bộ

export async function setListing(db: Db, p: { branchId: string; userId: string; actor: string; dto: { productCode: string; title: string; description?: string; imageUrl?: string; published: boolean; sortOrder: number } }) {
  const companyId = await companyOfBranch(db, p.branchId);
  const [it] = await db.select({ id: items.id }).from(items).where(and(eq(items.companyId, companyId), eq(items.productCode, p.dto.productCode)));
  if (!it) throw new DomainError('ITEM_NOT_FOUND', `Không có mã ${p.dto.productCode} trong danh mục.`, 404);
  return db.transaction(async (tx) => {
    const v = { companyId, productCode: p.dto.productCode, title: p.dto.title, description: p.dto.description ?? null, imageUrl: p.dto.imageUrl ?? null, published: p.dto.published, sortOrder: p.dto.sortOrder, updatedBy: p.userId, updatedAt: new Date() };
    const { companyId: _c, productCode: _p, ...set } = v;
    const [r] = await tx.insert(shopListings).values(v).onConflictDoUpdate({ target: [shopListings.companyId, shopListings.productCode], set }).returning();
    await audit(tx, { actor: p.actor, action: 'upsert', entity: 'shop_listings', entityId: r!.id, after: set });
    return r!;
  });
}

export async function listListings(q: Q, branchId: string) {
  return q.select().from(shopListings).where(eq(shopListings.companyId, await companyOfBranch(q, branchId))).orderBy(asc(shopListings.sortOrder), asc(shopListings.title));
}

export async function listLeads(q: Q, branchId: string, status?: string) {
  const where = [eq(onlineLeads.branchId, branchId)];
  if (status && ['new', 'contacted', 'appointment', 'won', 'lost'].includes(status)) where.push(eq(onlineLeads.status, status as 'new'));
  return q
    .select({ lead: onlineLeads, assignee: users.username })
    .from(onlineLeads)
    .leftJoin(users, eq(users.id, onlineLeads.assignedTo))
    .where(and(...where))
    .orderBy(desc(onlineLeads.createdAt))
    .limit(500)
    .then((r) => r.map((x) => ({ ...x.lead, assignee: x.assignee })));
}

async function lockLead(tx: Tx, branchId: string, id: string) {
  const [l] = await tx.select().from(onlineLeads).where(eq(onlineLeads.id, id)).for('update');
  if (!l || l.branchId !== branchId) throw new DomainError('LEAD_NOT_FOUND', 'Không tìm thấy khách online.', 404);
  return l;
}

/** Nhận khách (người bấm thành người phụ trách) */
/** Nhận khách web. W23: quản lý nhận lại khách người khác đang giữ (người đó nghỉ / bỏ dở), có ghi nhật ký. */
export async function claimLead(db: Db, p: { branchId: string; id: string; userId: string; actor?: string; manager?: boolean; now: Date }) {
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, p.branchId, p.id);
    if (l.status === 'won' || l.status === 'lost') throw new DomainError('LEAD_CLOSED', 'Khách này đã chốt / đã đóng.');
    const takeover = !!l.assignedTo && l.assignedTo !== p.userId;
    if (takeover && !p.manager) throw new DomainError('LEAD_TAKEN', 'Khách này đã có người nhận. Quản lý mới nhận lại được.');
    const [r] = await tx.update(onlineLeads).set({ assignedTo: p.userId }).where(eq(onlineLeads.id, l.id)).returning();
    if (takeover) await audit(tx, { actor: p.actor ?? p.userId, action: 'lead_takeover', entity: 'online_leads', entityId: l.id, before: { assignedTo: l.assignedTo }, after: { assignedTo: p.userId } });
    return r!;
  });
}

export async function updateLead(db: Db, p: { branchId: string; id: string; userId: string; actor: string; manager?: boolean; dto: { status: 'contacted' | 'appointment' | 'won' | 'lost'; appointmentAt?: string; reason?: string; vehicleSaleId?: string }; now: Date }) {
  return db.transaction(async (tx) => {
    const l = await lockLead(tx, p.branchId, p.id);
    if (l.status === 'won' || l.status === 'lost') throw new DomainError('LEAD_CLOSED', 'Khách này đã chốt / đã đóng.');
    // Kiểm tra 13/12 (vòng 13, lỗi 1): khách đã có người nhận thì chỉ người đó hoặc quản lý mới đổi trạng thái (giống nút Nhận khách).
    if (l.assignedTo && l.assignedTo !== p.userId && !p.manager) throw new DomainError('LEAD_TAKEN', 'Khách này đã có người nhận. Người nhận hoặc quản lý mới đổi trạng thái được.', 403);
    const d = p.dto;
    if (d.status === 'appointment' && !d.appointmentAt) throw new DomainError('LEAD_APPOINTMENT_TIME', 'Ghi giờ hẹn.');
    if (d.status === 'lost' && !d.reason) throw new DomainError('LEAD_LOST_REASON', 'Ghi lý do không mua.');
    let saleCustomer: string | null = null;
    if (d.status === 'won') {
      if (!d.vehicleSaleId) throw new DomainError('LEAD_SALE_REQUIRED', 'Gắn đơn bán xe đã chốt.');
      const [s] = await tx.select({ branchId: vehicleSales.branchId, customerId: vehicleSales.customerId, status: vehicleSales.status }).from(vehicleSales).where(eq(vehicleSales.id, d.vehicleSaleId));
      if (!s || s.branchId !== p.branchId) throw new DomainError('VEHICLE_SALE_NOT_FOUND', 'Không tìm thấy đơn bán xe.', 404);
      // Kiểm tra 13/12 (vòng 5, lỗi 10): không gắn đơn đã hủy, đơn đã gắn cho khách web khác; khác số điện thoại thì quản lý mới gắn được.
      if (s.status === 'cancelled') throw new DomainError('LEAD_SALE_CANCELLED', 'Đơn bán xe này đã hủy: không gắn được.');
      const [other] = await tx.select({ id: onlineLeads.id }).from(onlineLeads).where(and(eq(onlineLeads.vehicleSaleId, d.vehicleSaleId), sql`${onlineLeads.id} <> ${l.id}`)).limit(1);
      if (other) throw new DomainError('LEAD_SALE_TAKEN', 'Đơn bán xe này đã gắn cho một khách web khác.', 409);
      const tail = (x: string | null | undefined) => (x ?? '').replace(/\D/g, '').slice(-9);
      const [c] = s.customerId ? await tx.select({ phone: customers.phone, subPhone: customers.subPhone }).from(customers).where(eq(customers.id, s.customerId)) : [];
      const samePhone = !!tail(l.phone) && [c?.phone, c?.subPhone].some((x) => tail(x) === tail(l.phone));
      if (!samePhone && !p.manager) throw new DomainError('LEAD_SALE_OTHER_PHONE', 'Số điện thoại khách web khác số của khách trên đơn xe: quản lý mới gắn được.', 403);
      saleCustomer = s.customerId;
    }
    const [r] = await tx
      .update(onlineLeads)
      .set({
        status: d.status,
        assignedTo: l.assignedTo ?? p.userId,
        contactedAt: l.contactedAt ?? p.now,
        appointmentAt: d.appointmentAt ? new Date(d.appointmentAt) : l.appointmentAt,
        closedReason: d.reason ?? l.closedReason,
        vehicleSaleId: d.vehicleSaleId ?? l.vehicleSaleId,
        // W40 (Gemini vòng 12): chốt khách web thì gắn luôn khách của đơn xe (khỏi bấm "chuyển thành khách" riêng).
        customerId: l.customerId ?? saleCustomer,
      })
      .where(eq(onlineLeads.id, l.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'lead_status', entity: 'online_leads', entityId: l.id, before: snapshot(l), after: d });
    await syncLeadAlerts(tx, p.branchId, p.now);
    return r!;
  });
}

/** Đổi thành khách: tìm khách cùng số điện thoại, chưa có thì tạo. */
export async function convertLead(db: Db, p: { branchId: string; id: string; actor: string; userId?: string; manager?: boolean; canCreateCustomer?: boolean }) {
  const companyId = await companyOfBranch(db, p.branchId);
  const [l] = await db.select().from(onlineLeads).where(eq(onlineLeads.id, p.id));
  if (!l || l.branchId !== p.branchId) throw new DomainError('LEAD_NOT_FOUND', 'Không tìm thấy khách online.', 404);
  // QA 14/12 vòng 4 (lỗi 8): khách web đã có người nhận thì chỉ người đó hoặc quản lý mới đổi thành khách hàng (như Nhận khách, đổi trạng thái).
  if (p.userId && l.assignedTo && l.assignedTo !== p.userId && !p.manager) throw new DomainError('LEAD_TAKEN', 'Khách này đã có người nhận. Người nhận hoặc quản lý mới đổi thành khách hàng được.', 403);
  if (l.customerId) return { customerId: l.customerId, created: false };
  const [c] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.companyId, companyId), eq(customers.phone, l.phone)));
  // W42: chưa có khách trùng SĐT thì phải tạo khách mới → cần ô "Khách hàng: tạo".
  if (!c && p.canCreateCustomer === false) throw new DomainError('FORBIDDEN', 'Vai trò của bạn không được tạo khách hàng mới (ô «Khách hàng: tạo»).', 403);
  const customerId = c?.id ?? (await createCustomer(db, p.branchId, { name: l.name, phone: l.phone }, p.actor)).id;
  await db.update(onlineLeads).set({ customerId }).where(eq(onlineLeads.id, l.id));
  return { customerId, created: !c };
}

export async function syncLeadAlerts(tx: Tx, branchId: string, now: Date) {
  const late = await tx
    .select({ id: onlineLeads.id, name: onlineLeads.name, kind: onlineLeads.kind, createdAt: onlineLeads.createdAt })
    .from(onlineLeads)
    .where(and(eq(onlineLeads.branchId, branchId), inArray(onlineLeads.status, ['new']), sql`${onlineLeads.createdAt} < ${new Date(now.getTime() - SHOP_THRESHOLDS.contactHours * 3_600_000)}`));
  const label = { consult: 'tư vấn', test_ride: 'lái thử', hold: 'giữ xe' } as const;
  const current = late.map((l) => ({ code: 'LEAD_NOT_CONTACTED', refId: l.id, message: `Khách «${l.name}» xin ${label[l.kind]} trên web từ ${Math.floor((now.getTime() - l.createdAt.getTime()) / 3_600_000)} giờ trước, chưa ai gọi.` }));
  await syncAlerts(tx, { branchId, codes: LEAD_ALERTS, current, now, resolvedBy: 'tự động (đã gọi khách)' });
  return current;
}
