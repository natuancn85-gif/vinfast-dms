/**
 * Kịch bản W1 chạy trên trình duyệt thật (Playwright), màn hình điện thoại.
 * Cần: API chạy (pnpm dev:api) với CSDL đã seed, web chạy (pnpm --filter @vin/web build && pnpm --filter @vin/web preview),
 * một người dùng mới tạo bằng `pnpm --filter @vin/api nguoi-dung` (mật khẩu tạm, chưa đổi).
 * Chạy: WEB_URL=http://localhost:4173 E2E_USER=chu E2E_PASS=<mật khẩu tạm> E2E_NEWPASS=<mật khẩu mới> node apps/web/e2e/w1-khung.cjs
 */
const { chromium } = require(process.env.PW || 'playwright');
const path = require('node:path');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, E2E_NEWPASS, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS || !E2E_NEWPASS) {
  console.error('Đặt E2E_USER, E2E_PASS (mật khẩu tạm), E2E_NEWPASS');
  process.exit(1);
}
const fx = (f) => path.join(__dirname, '../../../packages/dms/fixtures', f);

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  const shot = (n) => SHOTS && p.screenshot({ path: path.join(SHOTS, n), fullPage: true, style: '.topbar{position:static!important}' });
  try {
    await p.goto(WEB_URL);
    await p.getByLabel('Tên đăng nhập').fill(E2E_USER);
    await p.getByLabel('Mật khẩu').fill(E2E_PASS);
    await p.getByRole('button', { name: 'Đăng nhập' }).click();
    // 1. Mật khẩu tạm: phải đổi trước khi làm việc.
    await p.getByText('mật khẩu tạm', { exact: false }).waitFor();
    await p.getByLabel('Mật khẩu cũ').fill(E2E_PASS);
    await p.getByLabel(/^Mật khẩu mới/).fill(E2E_NEWPASS);
    await p.getByLabel('Gõ lại mật khẩu mới').fill(E2E_NEWPASS);
    await p.getByRole('button', { name: 'Lưu' }).click();
    // 2. Nhiều chi nhánh: chọn chi nhánh.
    await p.getByText('Chọn chi nhánh làm việc').waitFor();
    await p.getByRole('button', { name: /N64703/ }).click();
    // 3. Trang đầu theo quyền, mở Việc DMS hôm nay, thả 2 file giả.
    await p.getByText('Việc DMS hôm nay (thả file)').click();
    await p.locator('input[type=file]').setInputFiles([fx('delivery_orders_N64703_GIA.xlsx'), fx('warehouse_scooters_N64703_GIA.xlsx')]);
    await p.getByText(/Đã nhận file: Kho Xe máy điện|File này đã nhận trước đó/).first().waitFor();
    await shot('w1-dms.png');
    // 4. Thả lại cùng file: không nhập hai lần.
    await p.locator('input[type=file]').setInputFiles([fx('delivery_orders_N64703_GIA.xlsx')]);
    await p.getByText('File này đã nhận trước đó, không nhập lại.').first().waitFor();
    if (errs.length) throw new Error('Lỗi trang: ' + errs.join('; '));
    console.log('W1: đạt');
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
