// W25: nạp XE GIẢ để thử màn bán xe: 6 phiên bản đặt tên kiểu DMS (FELIZ_2025_HT_Marble_Green_GNW…), 12 số khung giả,
// file Kho Xe máy điện giả (số máy, số pin), giá bán lẻ giả, 2 chương trình VinFast giả. Toàn bộ là dữ liệu GIẢ.
// Cách chạy (ở thư mục vinfast-dms, API đang chạy): node scripts/du-lieu-gia/nap-xe-gia.mjs <tên đăng nhập của anh> [mã đại lý]
// Mật khẩu anh tự gõ (không hiện, không lưu). Chạy lại nhiều lần không sao: file trùng thì bỏ qua.
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const API = process.env.API ?? 'http://localhost:3100/api/v1';
const USERNAME = process.argv[2];
const DEALER = process.argv[3] ?? 'N64703';
if (!USERNAME) {
  console.error('Cách chạy: node scripts/du-lieu-gia/nap-xe-gia.mjs <tên đăng nhập của anh> [mã đại lý]');
  process.exit(1);
}
const ExcelJS = createRequire(join(ROOT, 'packages/dms/package.json'))('exceljs');
const { SCREENS } = await import(join(ROOT, 'packages/dms/dist/index.js'));
const out = (...a) => console.log(...a);
const fails = [];

// Mã sản phẩm giả (bắt đầu GIA) + Tên phiên bản đúng kiểu DMS + số xe + giá bán lẻ giả.
const CARS = [
  { code: 'GIAFZ25HTGNW', name: 'FELIZ_2025_HT_Marble_Green_GNW', n: 3, price: '29900000' },
  { code: 'GIAFZ25VFBAU', name: 'FELIZ_2025_VFHT_Black_Solid_(new)_BAU', n: 2, price: '31900000' },
  { code: 'GIAEVG2HPGNQ', name: 'EVO_GRAND_II_HP_Dark_Green_GNQ_VN', n: 2, price: '22900000' },
  { code: 'GIAEVG2HPREQ', name: 'EVO_GRAND_II_HP_Red_Candytone_REQ_VN', n: 2, price: '22900000' },
  { code: 'GIAEVGLTBAR', name: 'EVO_GRAND_LITE_Black_Matt_BAR', n: 2, price: '18900000' },
  { code: 'GIAEVGPHTGNV', name: 'EVO_GRAND_PREMIA_HT_Green_DrbLght_GNV_VN', n: 1, price: '25900000' },
];
let seq = 0;
const VEH = CARS.flatMap((c) =>
  Array.from({ length: c.n }, () => {
    seq++;
    const s = String(seq).padStart(2, '0');
    return { ...c, vin: `RPXGAAW25000000${s}`, engineNo: `MAYGIAW25000${s}`, battery: `PINGIAW25000${s}` };
  }),
);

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
const main = (await call('/inventory/warehouses')).find((w) => w.mine && w.kind === 'main');
const day = (d) => d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' });
const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
const now = new Date();

out('== 1. Đơn giao hàng giả (12 xe, 6 phiên bản)');
const doNo = '6100025001';
await step('thả đơn giao hàng', async () =>
  upload(
    `delivery_orders_${DEALER}_GIA_${doNo}.xlsx`,
    await sheet(
      'delivery_orders',
      VEH.map((v, i) => ({
        dealerCode: DEALER,
        dmsDoNo: doNo,
        lineNo: i + 1,
        dmsPosoNo: `${DEALER}SO${doNo}`,
        dmsPoNo: `${DEALER}PO${doNo}`,
        dmsIssueNo: `49${doNo.slice(2)}`,
        dmsSapDocNo: `50${doNo.slice(2)}`,
        pgiAt: day(now),
        uom: 'PC',
        dmsStatus: 'Phát hành',
        category: 'Xe máy điện',
        productCode: v.code,
        productName: v.name,
        qtyDelivered: 1,
        vin: v.vin,
        wholesalePrice: String(Math.round(Number(v.price) * 0.85)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'),
      })),
    ),
  ),
);

out('== 2. Nhận 12 xe vào Kho chính');
await step('nhận xe', async () => {
  await call('/receiving/vehicles', { method: 'POST', body: { warehouseId: main.id, vehicles: VEH.map((v) => ({ vin: v.vin })) } });
  out('  ✓ 12 xe');
});

out('== 3. File Kho Xe máy điện giả (số máy, số pin, tên phiên bản)');
await step('thả Kho Xe máy điện', async () =>
  upload(
    `warehouse_scooters_${DEALER}_GIA_W25.xlsx`,
    await sheet(
      'warehouse_scooters',
      VEH.map((v) => ({ dealerCode: DEALER, vin: v.vin, engineNo: v.engineNo, batterySerial: v.battery, productCode: v.code, productName: v.name, dmsStatus: 'Trong kho', dmsWarehouse: 'Kho chính', stockInAt: day(now) })),
    ),
  ),
);

out('== 4. Giá bán lẻ giả');
await step('đặt giá', async () => {
  await call('/catalog/items/prices/bulk', { method: 'POST', body: { kind: 'retail', branchOnly: false, note: 'Dữ liệu giả W25', lines: CARS.map((c) => ({ productCode: c.code, price: c.price })) } });
  out(`  ✓ ${CARS.length} mã xe`);
});

out('== 5. Chương trình VinFast giả');
const from = new Date(now.getTime() - 3 * 86_400_000);
const to = new Date(now.getTime() + 30 * 86_400_000);
for (const p of [
  { code: 'GIA-CT-FELIZ', name: 'Giảm Feliz (giả)', modelPrefix: 'GIAFZ', amount: '2000000' },
  { code: 'GIA-CT-EVO', name: 'Giảm Evo Grand (giả)', modelPrefix: 'GIAEV', amount: '1000000' },
]) {
  await step(`chương trình ${p.code}`, async () => {
    await call('/claim-policies', { method: 'PUT', body: { ...p, validFrom: ymd(from), validTo: ymd(to), needsThanks: true, note: 'Dữ liệu giả' } });
    out(`  ✓ ${p.name}`);
  });
}

out('\nLỖI:', fails.length ? '\n' + fails.join('\n') : 'không có');
