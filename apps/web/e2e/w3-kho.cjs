/**
 * Kịch bản W3 trên trình duyệt thật (điện thoại): nhận xe quét số khung, nhận DO phụ tùng, chuyển chi nhánh, quét xe kiểm kê,
 * (W43: cập nhật theo màn mới: phiếu nhập /receiving/new, chuyển chỉ giữa chi nhánh, kiểm kho chọn kho bằng nút)
 * mất mạng khi nhận xe → lệnh vào hàng đợi → có mạng tự gửi.
 * Dữ liệu giả cần có ở N64703: DO xe với số khung E2E_VINS (3 xe, cách nhau dấu phẩy), một DO phụ tùng chưa nhận.
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> E2E_VINS=V1,V2,V3 node apps/web/e2e/w3-kho.cjs
 */
const { chromium } = require(process.env.PW || 'playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, E2E_VINS, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS || !E2E_VINS) {
  console.error('Đặt E2E_USER, E2E_PASS, E2E_VINS');
  process.exit(1);
}
const [V1, V2, V3] = E2E_VINS.split(',');

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  p.on('dialog', (d) => void d.accept()); // W41: sửa (PUT/PATCH) hỏi "Lưu thay đổi?": người thật bấm OK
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
    await pick.or(p.locator('nav.w-menu, .tiles')).first().waitFor({ state: 'attached' });
    if (await pick.isVisible()) await pick.click();

    // 1. Nhận 2 xe (W43: phiếu nhập mở ở /receiving/new, mặc định "Xe (quét số khung)").
    await p.goto(`${WEB_URL}/#/receiving/new`);
    await scan('vin', V1);
    await p.getByText(V1).first().waitFor();
    await scan('vin', V2);
    await p.getByText(V2).first().waitFor();
    await shot('w3-nhan-xe.png');
    await p.getByRole('button', { name: 'Hoàn thành (2 xe)' }).click();
    await p.getByText(/Đã nhận 2 xe/).first().waitFor();

    // 2. DO phụ tùng: nhận đủ.
    await p.goto(`${WEB_URL}/#/receiving/new`);
    await p.getByRole('button', { name: 'Phụ tùng theo DO' }).click();
    const done = p.getByRole('button', { name: 'Hoàn thành (nhận đủ)' });
    await done.or(p.getByText(/Không có DO phụ tùng/)).first().waitFor();
    if (await done.isVisible()) {
      await done.click();
      await p.getByText(/Đã nhận|đã nhận/).first().waitFor();
    }

    // 3. Chuyển xe 1 sang chi nhánh khác (W31: chỉ còn chuyển chi nhánh).
    await p.goto(`${WEB_URL}/#/transfers/new`);
    const from = p.getByLabel(/Chuyển từ kho/);
    await from.locator('option', { hasText: 'Kho xe' }).waitFor({ state: 'attached' });
    await p.waitForTimeout(800); // chờ phiếu nạp xong kho mặc định, không thì chọn kho bị đặt lại
    const loaded = p.waitForResponse((r) => r.url().includes('/inventory/stock?'));
    await from.selectOption({ label: 'Kho xe' });
    await loaded; // chờ tải tồn Kho xe rồi mới quét
    await scan('code', V1);
    await p.getByText(V1).first().waitFor(); // quét số khung: phiếu tự tick đúng xe trong danh sách của mã
    await p.getByLabel(/Chuyển tới/).selectOption({ index: 1 });
    await p.getByLabel(/Người nhận/).selectOption({ index: 1 });
    await p.getByRole('button', { name: 'Hoàn thành', exact: true }).click();
    await p.waitForURL(/#\/transfers$/); // lưu xong về danh sách phiếu chuyển

    // 4. Quét xe kiểm kê Kho xe: xe 2 có trong sổ → dấu ✓ (không gửi: Kho xe còn xe khác của dữ liệu giả).
    await p.goto(`${WEB_URL}/#/counts/new`);
    await p.getByRole('button', { name: /Kho xe/ }).click();
    await p.getByRole('button', { name: 'Bắt đầu đếm' }).click();
    await p.getByText('Đã quét').first().waitFor();
    await scan('vin', V2);
    await p.getByText('✓').first().waitFor();
    await shot('w3-kiem-ke.png');

    // 5. Mất mạng khi nhận xe 3 → hàng đợi → có mạng tự gửi.
    await p.goto(`${WEB_URL}/#/receiving/new`);
    await scan('vin', V3);
    await p.getByText(V3).first().waitFor();
    await ctx.setOffline(true);
    await p.getByRole('button', { name: 'Hoàn thành (1 xe)' }).click();
    await p.getByText(/Mất mạng: đã lưu trên máy/).first().waitFor();
    await p.getByText('1 lệnh chờ gửi').first().waitFor();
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
