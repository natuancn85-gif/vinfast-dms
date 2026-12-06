/**
 * Chạy hết các kịch bản trên trình duyệt thật bằng một lệnh, trên DỮ LIỆU GIẢ (máy dev hoặc máy thử, KHÔNG chạy trên máy chủ thật).
 *
 * Chuẩn bị tự động (qua API):
 *   1. Chuyển mọi xe đang ở Kho chính sang Trưng bày (để bước quét kiểm kê xe chỉ thấy xe mới).
 *   2. Nhận nốt các DO phụ tùng giả còn treo (để đủ tồn phụ tùng).
 *   3. Tạo file DMS giả "đơn giao hàng" có 3 số khung mới + 10 cái phụ tùng E2E_PART, thả vào /dms-imports.
 * Rồi chạy lần lượt: W2 quản lý → W3 kho (nhận 3 xe mới) → W4 bán hàng (bán xe thứ 3) → W5 xưởng (xe vừa giao)
 *   → W5b kế toán (xe thứ 2) → W6 web bán hàng
 *   → W7 chuyển từ KiotViet (chỉ xem trước rồi bỏ, không ghi) → W7b danh mục, bảng giá, nhập hàng ngoài (mỗi lần một mã mới). W1 (đổi mật khẩu lần đầu) chỉ chạy khi có E2E_NEWUSER.
 *
 * Cần có sẵn ở chi nhánh N64703: mã phụ tùng E2E_PART và công việc E2E_LABOR có giá bán, xe mã E2E_CAR có giá bán lẻ,
 * API chạy ở API_URL, web (bản build) ở WEB_URL.
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> node apps/web/e2e/chay-het.cjs
 *   Tùy chọn: E2E_PART=PT-E2E-01 E2E_LABOR=CV-E2E-01 E2E_CAR=EH9M_2026_BLK WEB_URL=http://localhost:4173 API_URL=http://localhost:3100
 *             SHOTS=<thư mục> (lưu ảnh màn hình) · CHI=w4,w5 (chỉ chạy vài kịch bản; khi đó đặt E2E_VINS=V1,V2,V3 đã nhận)
 *   Lưu ý: trang khách chỉ nhận vài lần gửi thông tin mỗi giờ từ một máy, nên chạy lại W4/W6 trong vòng 1 giờ sẽ báo SHOP_TOO_MANY.
 *             E2E_NEWUSER, E2E_NEWUSER_PASS, E2E_NEWPASS (tài khoản mới có mật khẩu tạm, cho W1)
 */
const { spawnSync } = require('node:child_process');
const { writeFileSync, mkdtempSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

const env = {
  WEB_URL: 'http://localhost:4173',
  API_URL: 'http://localhost:3100',
  E2E_PART: 'PT-E2E-01',
  E2E_LABOR: 'CV-E2E-01',
  E2E_CAR: 'EH9M_2026_BLK',
  DEALER: 'N64703',
  ...process.env,
};
if (!env.E2E_USER || !env.E2E_PASS) {
  console.error('Đặt E2E_USER, E2E_PASS (tài khoản có đủ quyền ở chi nhánh N64703, dữ liệu giả).');
  process.exit(1);
}
const ROOT = join(__dirname, '../../..');
const only = env.CHI ? new Set(env.CHI.split(',').map((s) => s.trim())) : null;
const want = (k) => !only || only.has(k);

async function call(path, { token, branch, method = 'GET', body, key } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (branch) headers['X-Branch-Id'] = branch;
  if (key) headers['Idempotency-Key'] = key;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const r = await fetch(`${env.API_URL}/api/v1${path}`, { method: body && method === 'GET' ? 'POST' : method, headers, body: payload });
  const t = await r.text();
  const j = t ? JSON.parse(t) : null;
  if (!r.ok) throw new Error(`${path}: ${j?.message ?? r.status}`);
  return j;
}

/** Số khung giả, 17 ký tự hợp lệ (không I, O, Q), khác nhau mỗi lần chạy. */
function fakeVins(n) {
  const base = Date.now().toString(36).toUpperCase().replace(/[IOQ]/g, 'Z').slice(-7).padStart(7, '0');
  return Array.from({ length: n }, (_, i) => `RPXE2E${base}${String(i + 1).padStart(4, '0')}`.slice(0, 17));
}

async function makeDoFile(vins) {
  const ExcelJS = require(require.resolve('exceljs', { paths: [join(ROOT, 'packages/dms')] }));
  const { SCREENS } = await import(join(ROOT, 'packages/dms/dist/index.js'));
  const s = SCREENS.find((x) => x.code === 'delivery_orders');
  const doNo = `69${String(Date.now()).slice(-8)}`;
  const today = new Date().toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' });
  const lines = [
    ...vins.map((vin) => ({ category: 'Xe máy điện', productCode: env.E2E_CAR, productName: 'Xe giả', qtyDelivered: 1, vin, wholesalePrice: '28.500.000' })),
    { category: 'Phụ tùng xe máy điện', productCode: env.E2E_PART, productName: 'Phụ tùng giả', qtyDelivered: 10, vin: '', wholesalePrice: '80.000' },
  ];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow([`DỮ LIỆU GIẢ — ${s.dmsScreen}`]);
  ws.addRow(s.fields.map((f) => f.headers[0]));
  lines.forEach((l, i) => {
    const v = { dealerCode: env.DEALER, dmsDoNo: doNo, lineNo: i + 1, dmsPosoNo: `${env.DEALER}SO${doNo}`, dmsPoNo: `${env.DEALER}PO${doNo}`, dmsIssueNo: `49${doNo.slice(2)}`, dmsSapDocNo: `50${doNo.slice(2)}`, dmsEinvoiceNo: '', pgiAt: today, uom: 'PC', dmsStatus: 'Phát hành', receivedAt: '', ...l };
    ws.addRow(s.fields.map((f) => v[f.key] ?? ''));
  });
  return { buf: Buffer.from(await wb.xlsx.writeBuffer()), doNo };
}

async function prepare() {
  const login = await call('/auth/login', { method: 'POST', body: { username: env.E2E_USER, password: env.E2E_PASS } });
  const br = login.branches.find((b) => b.dealerCode === env.DEALER);
  if (!br) throw new Error(`Tài khoản không có chi nhánh ${env.DEALER}`);
  const o = { token: login.token, branch: br.branchId };
  const whs = await call('/inventory/warehouses', o);
  const main = whs.find((w) => w.mine && w.kind === 'main');
  const show = whs.find((w) => w.mine && w.kind === 'showroom');
  const stock = await call(`/inventory/stock?warehouseId=${main.id}`, o);
  const serials = stock.filter((r) => r.itemKind === 'vehicle').flatMap((r) => r.serials);
  if (serials.length) {
    await call('/inventory/transfers', { ...o, method: 'POST', key: crypto.randomUUID(), body: { fromWarehouseId: main.id, toWarehouseId: show.id, lines: serials.map((serial) => ({ serial })), note: 'Chạy thử: dọn kho chính' } });
    // Chuyển trong một chi nhánh: nhận luôn nếu phiếu còn đang chuyển.
    const open = await call('/inventory/transfers?status=in_transit', o);
    for (const t of open) await call(`/inventory/transfers/${t.id}/receive`, { ...o, method: 'POST', key: crypto.randomUUID(), body: {} }).catch(() => {});
    console.log(`  Đã chuyển ${serials.length} xe khỏi Kho chính.`);
  }
  // DO phụ tùng giả còn treo từ lần chạy trước: nhận luôn vào Kho chính (để còn tồn phụ tùng cho W4, W5).
  for (const d of await call('/receiving/dos', o)) {
    if (!d.received) await call(`/receiving/dos/${d.dmsDoNo}`, { ...o, method: 'POST', key: crypto.randomUUID(), body: { warehouseId: main.id, edits: [] } }).catch((e) => console.log(`  (DO ${d.dmsDoNo}: ${e.message})`));
  }
  const vins = fakeVins(3);
  const { buf, doNo } = await makeDoFile(vins);
  const fd = new FormData();
  fd.append('file', new Blob([buf]), `delivery_orders_${env.DEALER}_GIA_${doNo}.xlsx`);
  await call('/dms-imports', { ...o, method: 'POST', body: fd });
  console.log(`  Đã thả DO giả ${doNo}: ${vins.join(', ')} + 10 ${env.E2E_PART}.`);
  return vins;
}

function run(name, script, extra) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [join(__dirname, script)], { env: { ...env, ...extra }, encoding: 'utf8', timeout: 5 * 60_000 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  const ok = r.status === 0;
  console.log(`${ok ? '✓' : '✗'} ${name} (${Math.round((Date.now() - t0) / 1000)} giây)`);
  if (!ok) console.log(out.split('\n').map((l) => `    ${l}`).join('\n'));
  if (!ok && out.includes('SHOP_TOO_MANY')) console.log('    → Trang khách chặn gửi quá nhiều lần trong 1 giờ từ một máy (chống phá). Chờ 1 giờ rồi chạy lại.');
  return { name, ok };
}

(async () => {
  console.log('Chuẩn bị dữ liệu giả…');
  let vins = env.E2E_VINS?.split(',') ?? [];
  if (want('w3')) vins = await prepare();
  else if (vins.length < 3 && ['w4', 'w5', 'w5b'].some(want)) throw new Error('Không chạy W3 thì đặt E2E_VINS=V1,V2,V3 (3 xe đã nhận).');
  const [, V2, V3] = vins;
  const photoDir = mkdtempSync(join(tmpdir(), 'e2e-'));
  const photo = join(photoDir, 'anh.png');
  // Ảnh thử 8x8 (PNG), chỉ để kiểm nút chụp ảnh.
  writeFileSync(photo, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC', 'base64'));

  const plan = [
    ['w1', 'W1 khung, đổi mật khẩu lần đầu', 'w1-khung.cjs', env.E2E_NEWUSER ? { E2E_USER: env.E2E_NEWUSER, E2E_PASS: env.E2E_NEWUSER_PASS } : null],
    ['w2', 'W2 quản lý: bảng lệch, báo sáng, trợ lý', 'w2-quan-ly.cjs', {}],
    ['w3', 'W3 kho: nhận xe, nhận DO phụ tùng, chuyển kho, kiểm kê, mất mạng', 'w3-kho.cjs', { E2E_VINS: vins.join(',') }],
    ['w4', 'W4 bán hàng: ca, bán quầy, bán xe, giao xe, khách web', 'w4-ban-hang.cjs', { E2E_VIN: V3 }],
    ['w5', 'W5 xưởng: lệnh sửa, KTV, đóng lệnh, bảo hành', 'w5-xuong.cjs', { E2E_VIN: V3, E2E_PHOTO: photo }],
    ['w5b', 'W5b kế toán: tồn kho, đặt hàng, claim, công nợ VinFast, sổ quỹ', 'w5b-ke-toan.cjs', { E2E_VIN: V2 }],
    ['w6', 'W6 trang web cho khách', 'w6-web-ban-hang.cjs', {}],
    ['w7', 'W7 chuyển từ KiotViet: xem trước rồi bỏ', 'w7-dau-ky.cjs', {}],
    ['w7b', 'W7 danh mục, bảng giá, nhập hàng ngoài', 'w7-danh-muc.cjs', {}],
  ];
  const results = [];
  for (const [k, name, script, extra] of plan) {
    if (!want(k)) continue;
    if (!extra) {
      console.log(`– ${name}: bỏ qua (chưa đặt E2E_NEWUSER)`);
      continue;
    }
    results.push(run(name, script, extra));
  }
  const bad = results.filter((r) => !r.ok);
  console.log(bad.length ? `\n${bad.length}/${results.length} kịch bản lỗi.` : `\nCả ${results.length} kịch bản chạy được.`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => {
  console.error('Lỗi chuẩn bị:', e.message);
  process.exit(1);
});
