/**
 * Kịch bản W3 trên trình duyệt thật (điện thoại): nhận xe quét số khung, nhận DO phụ tùng, chuyển kho, quét xe kiểm kê,
 * mất mạng khi nhận xe → lệnh vào hàng đợi → có mạng tự gửi.
 * Dữ liệu giả cần có ở N64703: DO xe với số khung E2E_VINS (3 xe, cách nhau dấu phẩy), một DO phụ tùng chưa nhận.
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> E2E_VINS=V1,V2,V3 node apps/web/e2e/w3-kho.cjs
 */
const { chromium } = require('playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, E2E_VINS, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS || !E2E_VINS) {
  console.error('Đặt E2E_USER, E2E_PASS, E2E_VINS');
  process.exit(1);
}
const [V1, V2, V3] = E2E_VINS.split(',');

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  const shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}`, fullPage: true, style: '.topbar{position:static!important}' });
  const scan = async (label, v) => {
    const box = p.getByPlaceholder(/Gõ hoặc dán mã/).first();
    await box.fill(v);
    await box.press('Enter');
  };
  try {
    await p.goto(WEB_URL);
    await p.getByLabel('Tên đăng nhập').fill(E2E_USER);
    await p.getByLabel('Mật khẩu').fill(E2E_PASS);
    await p.getByRole('button', { name: 'Đăng nhập' }).click();
    const pick = p.getByRole('button', { name: /N64703/ });
    await pick.or(p.locator('.tiles').first()).waitFor();
    if (await pick.isVisible()) await pick.click();

    // 1. Nhận 2 xe.
    await p.goto(`${WEB_URL}/#/receiving`);
    await scan('vin', V1);
    await p.getByText(V1).waitFor();
    await scan('vin', V2);
    await p.getByText(V2).waitFor();
    await shot('w3-nhan-xe.png');
    await p.getByRole('button', { name: 'Nhận 2 xe' }).click();
    await p.getByText('Đã nhận 2 xe.').waitFor();

    // 2. DO phụ tùng: nhận đủ.
    await p.getByRole('button', { name: 'Phụ tùng theo DO' }).click();
    await p.getByRole('button', { name: 'Nhận đủ' }).first().click();
    await p.getByText(/Không có DO phụ tùng nào đang chờ nhận|DO /).first().waitFor();

    // 3. Chuyển xe 1 sang kho Ký gửi (W26: xe nhận vào Kho xe).
    await p.goto(`${WEB_URL}/#/transfers`);
    await p.getByLabel('Xuất từ kho').selectOption({ label: 'Xuất từ: Kho xe' });
    await p.getByLabel('Chuyển đến kho').selectOption({ label: 'Ký gửi' });
    await scan('code', V1);
    await p.getByRole('button', { name: 'Xuất chuyển 1 dòng' }).click();
    await p.getByText(/Đã xuất kho/).waitFor();

    // 4. Quét xe kiểm kê Kho xe: chỉ còn xe 2 → khớp.
    await p.goto(`${WEB_URL}/#/counts`);
    await p.getByRole('button', { name: '+ Kiểm kho' }).click();
    await p.getByLabel('Loại kiểm kê').selectOption('vehicle_scan');
    await p.getByRole('button', { name: 'Bắt đầu đếm' }).click();
    await p.getByText('Đã quét').waitFor();
    await scan('vin', V2);
    await p.getByText('✓').waitFor();
    await shot('w3-kiem-ke.png');
    await p.getByRole('button', { name: 'Gửi kết quả đếm' }).click();
    await p.getByText('Khớp sổ. Xong.').waitFor();

    // 5. Mất mạng khi nhận xe 3 → hàng đợi → có mạng tự gửi.
    await p.goto(`${WEB_URL}/#/receiving`);
    await scan('vin', V3);
    await p.getByText(V3).waitFor();
    await ctx.setOffline(true);
    await p.getByRole('button', { name: 'Nhận 1 xe' }).click();
    await p.getByText(/Mất mạng: đã lưu trên máy/).waitFor();
    await p.getByText('1 lệnh chờ gửi').waitFor();
    await shot('w3-mat-mang.png');
    await ctx.setOffline(false);
    await p.getByText('1 lệnh chờ gửi').waitFor({ state: 'detached', timeout: 40_000 });
    if (errs.length) throw new Error('Lỗi trang: ' + errs.join('; '));
    console.log('W3: đạt');
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
