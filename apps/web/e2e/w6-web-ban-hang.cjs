/**
 * Kịch bản W6: quản lý đăng xe lên web → khách (không đăng nhập, điện thoại) mở trang bán hàng, thấy giá, còn xe,
 * đăng ký lái thử (đồng ý liên hệ) → nhân viên thấy khách ở "Khách để lại thông tin trên web".
 * Dữ liệu giả cần có ở N64703: xe mã E2E_CAR có giá bán lẻ và còn xe trong kho chính.
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> E2E_CAR=EH9M_2026_BLK node apps/web/e2e/w6-web-ban-hang.cjs
 * (vite preview: trang khách ở /shop.html; máy chủ thật (Caddy): /shop)
 */
const { chromium } = require(process.env.PW || 'playwright');

const { WEB_URL = 'http://localhost:4173', SHOP_PATH = '/shop.html', E2E_USER, E2E_PASS, E2E_CAR, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS || !E2E_CAR) {
  console.error('Đặt E2E_USER, E2E_PASS, E2E_CAR');
  process.exit(1);
}
const tail = String(Date.now()).slice(-6);

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const errs = [];
  try {
    // 1. Quản lý đăng xe.
    const staff = await b.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await staff.newPage();
    p.on('pageerror', (e) => errs.push(String(e)));
  p.on('dialog', (d) => void d.accept()); // W41: sửa (PUT/PATCH) hỏi "Lưu thay đổi?": người thật bấm OK
    await p.goto(WEB_URL);
    await p.getByLabel('Tên đăng nhập').fill(E2E_USER);
    await p.getByLabel('Mật khẩu').fill(E2E_PASS);
    await p.getByRole('button', { name: 'Đăng nhập' }).click();
    const pick = p.getByRole('button', { name: /N64703/ });
    await pick.or(p.locator('nav.w-menu, .tiles')).first().waitFor({ state: 'attached' });
    if (await pick.isVisible()) await pick.click();
    await p.locator('nav.w-menu, .tiles').first().waitFor({ state: 'attached' });
    const loaded = Promise.all([p.waitForResponse(/\/shop\/listings/), p.waitForResponse(/\/catalog\/items/)]);
    await p.goto(`${WEB_URL}/#/shop-listings`);
    await loaded;
    await p.waitForTimeout(200);
    // W31: danh sách kiểu KiotViet; bấm dòng xe đã đăng để sửa, chưa có thì "+ Đăng xe".
    const row = p.locator('tr.clickable', { hasText: E2E_CAR });
    if (await row.count()) await row.first().click();
    else {
      await p.getByRole('button', { name: '+ Đăng xe' }).click();
      const pickCar = p.getByLabel('Thêm xe lên web');
      await pickCar.selectOption({ label: (await pickCar.locator('option', { hasText: E2E_CAR }).first().textContent()).trim() });
    }
    await p.getByLabel('Tên hiện trên web').fill('Xe điện giả EH9M');
    await p.getByLabel('Mô tả ngắn').fill('Xe thử nghiệm, dữ liệu giả.');
    const pub = p.getByRole('checkbox', { name: /Hiện trên web/ });
    if (!(await pub.isChecked())) await pub.check();
    await p.getByRole('button', { name: 'Lưu', exact: true }).click();
    await p.getByText('Xe điện giả EH9M').first().waitFor();
    SHOTS && (await p.screenshot({ path: `${SHOTS}/w6-dang-xe.png`, fullPage: true, style: '.topbar{position:static!important}' }));

    // 2. Khách mở trang (không đăng nhập), điện thoại.
    const guest = await b.newContext({ viewport: { width: 390, height: 844 } });
    const g = await guest.newPage();
    g.on('pageerror', (e) => errs.push(String(e)));
    await g.goto(`${WEB_URL}${SHOP_PATH}`);
    const sel = g.getByLabel('Chọn cửa hàng');
    // Chờ danh sách cửa hàng về (một cửa hàng thì không có ô chọn, trang hiện luôn tiêu đề).
    await sel.or(g.locator('h1')).first().waitFor();
    if (await sel.isVisible()) await sel.selectOption({ label: 'Hòa Bình (giả)' });
    const card = g.locator('.shop-card', { hasText: 'Xe điện giả EH9M' });
    await card.waitFor();
    if (!/\d[\d.]* ₫/.test(await card.textContent())) throw new Error('không thấy giá');
    SHOTS && (await g.screenshot({ path: `${SHOTS}/w6-trang-khach.png`, fullPage: true, style: '.topbar{position:static!important}' }));
    await card.getByRole('button').click();
    await g.getByText('Lái thử', { exact: true }).click();
    await g.getByRole('textbox', { name: 'Họ tên' }).fill(`Khách Web ${tail}`);
    await g.getByRole('textbox', { name: 'Số điện thoại' }).fill(`0922${tail}`);
    await g.locator('.consent input').check();
    SHOTS && (await g.screenshot({ path: `${SHOTS}/w6-dang-ky.png`, fullPage: true, style: '.topbar{position:static!important}' }));
    await g.getByRole('button', { name: 'Gửi thông tin' }).click();
    await g.getByText('Cảm ơn anh/chị!').waitFor();

    // 3. Nhân viên thấy khách.
    await p.goto(`${WEB_URL}/#/online-leads`);
    await p.locator('.card', { hasText: `Khách Web ${tail}` }).getByText('Lái thử').first().waitFor();

    if (errs.length) throw new Error('Lỗi trang: ' + errs.join('; '));
    console.log('W6 OK');
  } catch (e) {
    if (SHOTS) await b.contexts()[0]?.pages()[0]?.screenshot({ path: `${SHOTS}/w6-loi.png`, fullPage: true }).catch(() => {});
    console.error('W6 LỖI:', e.message, errs);
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
