// W26: nạp NHIỀU DỮ LIỆU GIẢ để anh thử cả phần mềm mới: 40 xe (10 phiên bản), phụ tùng, phụ kiện, quà tặng, 2 tài khoản
// ngân hàng, 30 khách, 15 đơn bán xe (tiền mặt / chuyển khoản / cả hai, có đồ bán kèm và quà), 8 hóa đơn bán lẻ, 4 lệnh sửa chữa.
// Toàn bộ là dữ liệu GIẢ (mã bắt đầu GIA, số khung RPXGAAW26…, khách "Khách Giả …", SĐT 09000…). Không đụng DMS thật.
// Cách chạy (ở thư mục vinfast-dms, API đang chạy): node scripts/du-lieu-gia/nap-du-lieu-thu.mjs <tên đăng nhập của anh> [mã đại lý]
// Mật khẩu anh tự gõ (không hiện, không lưu). Chạy lại: phần đã có thì bỏ qua (báo ✗ trùng), phần mới vẫn thêm.
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const API = process.env.API ?? 'http://localhost:3100/api/v1';
const USERNAME = process.argv[2];
const DEALER = process.argv[3] ?? 'N64703';
if (!USERNAME) {
  console.error('Cách chạy: node scripts/du-lieu-gia/nap-du-lieu-thu.mjs <tên đăng nhập của anh> [mã đại lý]');
  process.exit(1);
}
const ExcelJS = createRequire(join(ROOT, 'packages/dms/package.json'))('exceljs');
const { SCREENS } = await import(join(ROOT, 'packages/dms/dist/index.js'));
const { parseVersionName } = await import(join(ROOT, 'packages/shared/dist/index.js'));
const out = (...a) => console.log(...a);
const fails = [];
const RUN = Date.now().toString(36).toUpperCase().slice(-6);

const CARS = [
  { code: 'GIA26FZHTGNW', name: 'FELIZ_2025_HT_Marble_Green_GNW', n: 5, price: '29900000' },
  { code: 'GIA26FZSGRL', name: 'FELIZ_S_2024_Light_Grey_GRL', n: 4, price: '27900000' },
  { code: 'GIA26EVG2GNQ', name: 'EVO_GRAND_II_HP_Dark_Green_GNQ_VN', n: 4, price: '22900000' },
  { code: 'GIA26EVG2REQ', name: 'EVO_GRAND_II_HP_Red_Candytone_REQ_VN', n: 4, price: '22900000' },
  { code: 'GIA26EV2LREQ', name: 'EVO_200_LITE_Red_Candytone_REQ', n: 4, price: '18000000' },
  { code: 'GIA26EVNYEL', name: 'EVO_NEO_Yellow_YEL', n: 4, price: '16900000' },
  { code: 'GIA26VRXBLQ', name: 'VERO_X_2025_Ocean_Blue_BLQ', n: 4, price: '34900000' },
  { code: 'GIA26KLSWHP', name: 'KLARA_S_2022_Pearl_White_WHP', n: 4, price: '36900000' },
  { code: 'GIA26MTBAU', name: 'MOTIO_Black_Solid_BAU', n: 4, price: '12900000' },
  { code: 'GIA26EVGLBAR', name: 'EVO_GRAND_LITE_Black_Matt_BAR', n: 3, price: '18900000' },
];
let seq = 0;
const VEH = CARS.flatMap((c) =>
  Array.from({ length: c.n }, () => {
    seq++;
    const s = String(seq).padStart(3, '0');
    return { ...c, vin: `RPXGAAW2600000${s}`, engineNo: `MAYGIAW26${s}`, battery: `PINGIAW26${s}` };
  }),
);
const PARTS = [
  ['part', 'GIA-PT-MAPHANH', 'Má phanh trước', '180000'],
  ['part', 'GIA-PT-MAPHANHSAU', 'Má phanh sau', '160000'],
  ['part', 'GIA-PT-LOPTRUOC', 'Lốp trước 90/90-12', '420000'],
  ['part', 'GIA-PT-LOPSAU', 'Lốp sau 100/90-10', '450000'],
  ['part', 'GIA-PT-BONGDEN', 'Bóng đèn pha LED', '230000'],
  ['part', 'GIA-PT-SAC', 'Bộ sạc 220V', '1250000'],
  ['part', 'GIA-PT-GIAMXOC', 'Giảm xóc sau', '680000'],
  ['accessory', 'GIA-PK-GUONG', 'Gương chiếu hậu cao cấp', '250000'],
  ['accessory', 'GIA-PK-THAMSAN', 'Thảm sàn xe', '150000'],
  ['accessory', 'GIA-PK-BAGA', 'Baga sau', '320000'],
  ['accessory', 'GIA-PK-THUNG', 'Thùng sau 30L', '650000'],
  ['accessory', 'GIA-PK-OPYEN', 'Ốp yên chống nóng', '120000'],
  ['accessory', 'GIA-PK-KINHCHAN', 'Kính chắn gió', '380000'],
];
const GIFTS = [
  // W27: quà cũng bán được cho khách (bán đồ), nên có giá bán.
  ['GIA-QUA-MUBH', 'Mũ bảo hiểm VinFast', 30, '350000'],
  ['GIA-QUA-AOMUA', 'Áo mưa bộ', 40, '120000'],
  ['GIA-QUA-KHOA', 'Khóa chống trộm', 20, '250000'],
  ['GIA-QUA-MOCKHOA', 'Móc khóa VinFast', 50, '30000'],
  ['GIA-QUA-BINHNUOC', 'Bình giữ nhiệt', 25, '150000'],
];
const HO = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Ngô'];
const TEN = ['An', 'Bình', 'Chi', 'Dũng', 'Hà', 'Hải', 'Hoa', 'Hùng', 'Lan', 'Long', 'Mai', 'Minh', 'Nam', 'Ngọc', 'Phúc'];
const GROUPS = ['Khách lẻ', 'Khách lẻ', 'Khách lẻ', 'Khách VIP', 'Shipper'];
const SOURCES = ['Khách đi ngang', 'Người quen giới thiệu', 'Facebook', 'Zalo', 'TikTok'];

let o = {};
async function call(path, { method = 'GET', body, form } = {}) {
  const headers = { Accept: 'application/json' };
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  if (o.branch) headers['X-Branch-Id'] = o.branch;
  if (method !== 'GET') headers['Idempotency-Key'] = randomUUID();
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const r = await fetch(API + path, { method, headers, body: payload });
  const t = await r.text();
  let j = null;
  try {
    j = t ? JSON.parse(t) : null;
  } catch {
    j = t;
  }
  if (!r.ok) throw new Error(`${method} ${path}: ${j?.code ?? r.status} ${j?.message ?? t}`);
  return j;
}
async function step(name, fn) {
  try {
    return await fn();
  } catch (e) {
    // Chạy lại lần 2: mã, khách, xe đã có thì bỏ qua, không tính là lỗi.
    if (/_TAKEN|SERIAL_IN_STOCK/.test(e.message)) return null;
    fails.push(`${name}: ${e.message}`);
    out(`  ✗ ${name}: ${e.message}`);
  }
}
async function askHidden(q) {
  const { stdin } = process;
  stdin.setRawMode(true);
  process.stdout.write(q);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((res) => {
    let s = '';
    const on = (c) => {
      for (const ch of c) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', on);
          process.stdout.write('\n');
          return res(s);
        }
        if (ch === '\u0003') process.exit(1);
        if (ch === '\u007f') s = s.slice(0, -1);
        else s += ch;
      }
    };
    stdin.on('data', on);
  });
}
async function upload(name, buf) {
  const send = async (confirm) => {
    const fd = new FormData();
    fd.append('file', new Blob([buf]), name);
    if (confirm) fd.append('confirmBranch', '1');
    return call('/dms-imports', { method: 'POST', form: fd });
  };
  let r;
  try {
    r = await send(false);
  } catch (e) {
    if (/confirm|chi nhánh|BRANCH/i.test(e.message)) r = await send(true);
    else throw e;
  }
  out(`  ✓ ${name}: ${r.rowCount} dòng${r.duplicate ? ' (đã nhận trước đó)' : ''}${r.errorRows?.length ? ` · ${r.errorRows.length} dòng lỗi ${JSON.stringify(r.errorRows.slice(0, 2))}` : ''}`);
}
async function sheet(screenCode, rows) {
  const s = SCREENS.find((x) => x.code === screenCode);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow([`DỮ LIỆU GIẢ — ${s.dmsScreen}`]);
  ws.addRow(s.fields.map((f) => f.headers[0]));
  for (const v of rows) ws.addRow(s.fields.map((f) => v[f.key] ?? ''));
  return Buffer.from(await wb.xlsx.writeBuffer());
}


const login = await call('/auth/login', { method: 'POST', body: { username: USERNAME, password: await askHidden(`Mật khẩu của ${USERNAME} (gõ không hiện chữ, xong bấm Enter): `) } });
o.token = login.token;
const br = login.branches.find((b) => b.dealerCode === DEALER);
if (!br) {
  console.error('Tài khoản không có chi nhánh ' + DEALER);
  process.exit(1);
}
o.branch = br.branchId;
const day = (d) => d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' });
const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
const now = new Date();
const whs = async () => (await call('/inventory/warehouses')).filter((w) => w.mine);
let mine = await whs();
const kho = (k) => mine.find((w) => w.kind === k);

out(`== 1. Đơn giao hàng giả (${VEH.length} xe, ${CARS.length} phiên bản)`);
const doNo = '6100026001';
await step('thả đơn giao hàng', async () =>
  upload(
    `delivery_orders_${DEALER}_GIA_${doNo}.xlsx`,
    await sheet(
      'delivery_orders',
      VEH.map((v, i) => ({
        dealerCode: DEALER, dmsDoNo: doNo, lineNo: i + 1, dmsPosoNo: `${DEALER}SO${doNo}`, dmsPoNo: `${DEALER}PO${doNo}`,
        dmsIssueNo: `49${doNo.slice(2)}`, dmsSapDocNo: `50${doNo.slice(2)}`, pgiAt: day(now), uom: 'PC', dmsStatus: 'Phát hành',
        category: 'Xe máy điện', productCode: v.code, productName: v.name, qtyDelivered: 1, vin: v.vin,
        wholesalePrice: String(Math.round(Number(v.price) * 0.85)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'),
      })),
    ),
  ),
);
out('== 2. Nhận xe vào Kho xe');
await step('nhận xe', async () => {
  await call('/receiving/vehicles', { method: 'POST', body: { warehouseId: (kho('showroom') ?? kho('main')).id, vehicles: VEH.map((v) => ({ vin: v.vin })) } });
  out(`  ✓ ${VEH.length} xe`);
});
out('== 3. File Kho Xe máy điện giả (số máy, số pin, tên phiên bản)');
await step('thả Kho Xe máy điện', async () =>
  upload(
    `warehouse_scooters_${DEALER}_GIA_W26.xlsx`,
    await sheet('warehouse_scooters', VEH.map((v) => ({ dealerCode: DEALER, vin: v.vin, engineNo: v.engineNo, batterySerial: v.battery, productCode: v.code, productName: v.name, dmsStatus: 'Trong kho', dmsWarehouse: 'Kho xe', stockInAt: day(now) }))),
  ),
);
out('== 4. Giá xe giả');
await step('giá xe', async () => {
  await call('/catalog/items/prices/bulk', { method: 'POST', body: { kind: 'retail', branchOnly: false, note: 'Dữ liệu giả W26', lines: CARS.map((c) => ({ productCode: c.code, price: c.price })) } });
  out(`  ✓ ${CARS.length} mã xe`);
});
out('== 5. Chương trình VinFast giả');
for (const p of [
  { code: 'GIA26-CT-FELIZ', name: 'Giảm Feliz tháng này (giả)', modelPrefix: 'GIA26FZ', amount: '2000000' },
  { code: 'GIA26-CT-EVO', name: 'Giảm Evo (giả)', modelPrefix: 'GIA26EV', amount: '1000000' },
  { code: 'GIA26-CT-VERO', name: 'Giảm Vero X (giả)', modelPrefix: 'GIA26VR', amount: '3000000' },
]) {
  await step(`chương trình ${p.code}`, async () => {
    await call('/claim-policies', { method: 'PUT', body: { ...p, validFrom: ymd(new Date(now.getTime() - 3 * 86_400_000)), validTo: ymd(new Date(now.getTime() + 30 * 86_400_000)), needsThanks: true, note: 'Dữ liệu giả' } });
    out(`  ✓ ${p.name}`);
  });
}
out('== 6. Phụ tùng, phụ kiện, quà tặng');
for (const [kind, productCode, name, price] of PARTS) {
  await step(`mã ${productCode}`, async () => {
    const it = await call('/catalog/items', { method: 'POST', body: { kind, productCode, name: `${name} (giả)` } });
    await call(`/catalog/items/${it.id}/prices`, { method: 'POST', body: { price } });
  });
}
for (const [productCode, name, , price] of GIFTS)
  await step(`quà ${productCode}`, async () => {
    const it =
      (await call('/catalog/items', { method: 'POST', body: { kind: 'external', productCode, name: `${name} (giả)`, isGift: true } }).catch(() => null)) ??
      (await call(`/catalog/items?q=${productCode}`)).find((x) => x.productCode === productCode);
    if (it) await call(`/catalog/items/${it.id}/prices`, { method: 'POST', body: { price } });
  });
// W28: nhóm hàng, thương hiệu, vị trí kệ, nhà cung cấp, định mức tồn (trang Hàng hóa như KiotViet).
for (const [i, [kind, productCode]] of [...PARTS, ...GIFTS.map((g) => ['gift', g[0]])].entries())
  await step(`thông tin ${productCode}`, async () => {
    const it = (await call(`/catalog/items?q=${productCode}`)).find((x) => x.productCode === productCode);
    if (!it) return;
    const group = kind === 'part' ? 'Phụ tùng thay thế' : kind === 'accessory' ? 'Phụ kiện lắp thêm' : 'Quà tặng kèm xe';
    await call(`/catalog/items/${it.id}`, { method: 'PATCH', body: { groupName: group, brand: kind === 'gift' ? 'Hàng ngoài' : 'VinFast', location: `Kệ ${'ABC'[i % 3]}${(i % 4) + 1}`, supplier: kind === 'gift' ? 'Nhà cung cấp giả' : undefined, minStock: kind === 'gift' ? '30' : '15', maxStock: '120' } });
  });
out(`  ✓ ${PARTS.length} mã phụ tùng / phụ kiện, ${GIFTS.length} mã quà`);
// W29: công việc xưởng (màn Sửa chữa, bảo hành tìm công việc).
for (const [productCode, name, price] of [
  ['CV-GIA-BD', 'Bảo dưỡng định kỳ', '150000'],
  ['CV-GIA-PHANH', 'Thay má phanh', '50000'],
  ['CV-GIA-DIEN', 'Kiểm tra hệ thống điện', '80000'],
  ['CV-GIA-LOP', 'Thay lốp', '40000'],
  ['CV-GIA-RUA', 'Rửa xe, vệ sinh', '30000'],
])
  await step(`công việc ${productCode}`, async () => {
    const it = (await call('/catalog/items', { method: 'POST', body: { kind: 'labor', productCode, name: `${name} (giả)` } }).catch(() => null)) ?? (await call(`/catalog/items?q=${productCode}`)).find((x) => x.productCode === productCode);
    if (it) await call(`/catalog/items/${it.id}/prices`, { method: 'POST', body: { price } });
  });
mine = await whs();
await step('nhập Kho phụ tùng', async () => {
  await call('/receiving/manual', { method: 'POST', body: { warehouseId: kho('main').id, supplier: 'Nhà cung cấp giả', note: 'Dữ liệu giả W26', lines: PARTS.map(([, c, , p]) => ({ productCode: c, qty: '20', unitCost: String(Math.round(Number(p) * 0.6)) })) } });
  out('  ✓ nhập 20 cái mỗi mã vào Kho phụ tùng');
});
await step('nhập Kho quà tặng', async () => {
  await call('/receiving/manual', { method: 'POST', body: { warehouseId: (kho('gift') ?? kho('main')).id, supplier: 'Nhà cung cấp giả', note: 'Dữ liệu giả W26', lines: GIFTS.map(([c, , q]) => ({ productCode: c, qty: String(q), unitCost: '40000' })) } });
  out('  ✓ nhập quà vào Kho quà tặng');
});
out('== 7. Xếp hàng về đúng kho');
await step('xếp kho', async () => {
  const r = await call('/inventory/tidy', { method: 'POST', body: {} });
  out('  ✓', r.moved.length ? r.moved.map((m) => `${m.count} ${m.what} (${m.docNo})`).join(', ') : 'đã đúng chỗ');
});
out('== 8. Tài khoản ngân hàng giả');
for (const a of [
  { bankName: 'Vietcombank', accountNo: '0000111122', accountName: 'CUA HANG GIA', isDefault: true },
  { bankName: 'Techcombank', accountNo: '1900888877', accountName: 'CUA HANG GIA' },
]) await step(`tài khoản ${a.bankName}`, () => call('/bank-accounts', { method: 'POST', body: a }).catch((e) => (/TAKEN/.test(e.message) ? null : Promise.reject(e))));
const accounts = (await step('đọc tài khoản', () => call('/bank-accounts'))) ?? [];
out(`  ✓ ${accounts.length} tài khoản`);

out('== 9. 30 khách giả');
const AREAS = ['TP Hòa Bình', 'Kim Bôi', 'Lương Sơn', 'Cao Phong', 'Tân Lạc', 'Lạc Sơn'];
const custs = [];
for (let i = 1; i <= 30; i++) {
  const c = await step(`khách ${i}`, () =>
    call('/customers', {
      method: 'POST',
      body: { name: `Khách Giả ${HO[i % HO.length]} ${TEN[(i * 7) % TEN.length]} ${String(i).padStart(2, '0')}`, phone: `0900026${String(i).padStart(3, '0')}`, groupName: GROUPS[i % GROUPS.length], area: AREAS[i % AREAS.length], gender: i % 3 ? 'Nam' : 'Nữ', source: SOURCES[i % SOURCES.length] },
    }),
  );
  if (c) custs.push(c);
}
if (custs.length < 30) {
  const have = await call('/customers/list', { method: 'GET' }).catch(() => []);
  for (const c of have.filter((x) => (x.phone ?? '').startsWith('0900026'))) if (!custs.some((y) => y.id === c.id)) custs.push(c);
}
out(`  ✓ ${custs.length} khách`);

out('== 10. Mở ca thu ngân');
await step('mở ca', () => call('/cash/shifts', { method: 'POST', body: { openingCash: '0' } }).catch((e) => (/SHIFT_ALREADY|đang mở/i.test(e.message) ? null : Promise.reject(e))));

out('== 11. 15 đơn bán xe giả');
const stock = (await call('/vehicle-sales/stock')).filter((x) => x.vin.startsWith('RPXGAAW26'));
const progs = {};
let made = 0;
const soldList = [];
for (let i = 0; i < 15 && i < stock.length && i < custs.length; i++) {
  const car = stock[(i * 3) % stock.length];
  const pv = parseVersionName(CARS.find((c) => c.code === car.productCode).name);
  const def = CARS.find((c) => c.code === car.productCode);
  progs[car.productCode] ??= await call(`/vehicle-sales/vf-programs?productCode=${car.productCode}`).catch(() => []);
  const prog = i % 2 === 0 ? progs[car.productCode][0] : undefined;
  const price = BigInt(def.price) - BigInt(prog?.amount ?? '0') + 250000n;
  const pay =
    i % 3 === 0
      ? [{ method: 'cash', amount: (price - 0n).toString() }]
      : i % 3 === 1
        ? [{ method: 'bank', amount: '5000000', ref: `FTGIA${RUN}${i}`, ...(accounts[i % 2] ? { bankAccountId: accounts[i % 2].id } : {}) }]
        : [{ method: 'cash', amount: '3000000' }, { method: 'bank', amount: '7000000', ref: `FTGIA${RUN}${i}`, ...(accounts[0] ? { bankAccountId: accounts[0].id } : {}) }];
  const r = await step(`đơn xe ${i + 1}`, () =>
    call('/vehicle-sales', {
      method: 'POST',
      body: {
        customerId: custs[i].id,
        productCode: car.productCode,
        model: pv?.line ?? car.productCode,
        color: pv?.colorLabel || undefined,
        vin: car.vin,
        vfProgramCode: prog?.code,
        batteryService: 'Thuê pin',
        payments: pay,
        extras: [{ kind: 'accessory', productCode: PARTS[7 + (i % 6)][1], qty: '1' }, { kind: 'gift', productCode: GIFTS[i % GIFTS.length][0], qty: '1' }],
      },
    }),
  );
  if (r) (made++, soldList.push({ vin: car.vin, customerId: custs[i].id }));
}
out(`  ✓ ${made} đơn`);

out('== 12. 8 hóa đơn bán lẻ phụ tùng');
for (let i = 0; i < 8; i++) {
  const a = PARTS[i % PARTS.length], b = PARTS[(i + 3) % PARTS.length];
  const total = BigInt(a[3]) + BigInt(b[3]);
  await step(`bán lẻ ${i + 1}`, () =>
    call('/pos/sales', {
      method: 'POST',
      body: { warehouseId: kho('main').id, customerId: custs[15 + i]?.id, lines: [{ productCode: a[1], qty: '1' }, { productCode: b[1], qty: '1' }], payments: i % 2 ? [{ method: 'bank', amount: total.toString(), ref: `FTGIA${RUN}P${i}`, ...(accounts[0] ? { bankAccountId: accounts[0].id } : {}) }] : [{ method: 'cash', amount: total.toString() }] },
    }),
  );
}
out('  ✓ xong');

out('== 13. 4 lệnh sửa chữa (xe đã bán, có biển số)');
for (let i = 0; i < 4 && i < soldList.length; i++) {
  await step(`lệnh ${i + 1}`, () =>
    call('/workshop/repair-orders', {
      method: 'POST',
      body: { vin: soldList[i].vin, plateNo: `28MĐ-GIA${String(i + 1).padStart(2, '0')}`, customerId: soldList[i].customerId, odometer: 1200 + i * 800, serviceType: i % 2 ? 'Sửa chữa' : 'Bảo dưỡng', note: 'Dữ liệu giả', lines: [{ lineType: 'part', productCode: PARTS[i][1], qty: '1' }] },
    }),
  );
}
out('  ✓ xong');

out('\nXONG. Mở phần mềm, vào Tổng quan / Bán xe / Kho / Khách hàng để xem.');
out('LỖI:', fails.length ? '\n' + fails.join('\n') : 'không có');
