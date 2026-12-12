/**
 * Kịch bản W7 (máy tính): Danh mục, bảng giá → thêm mã hàng ngoài GIẢ có giá bán → đổi giá (xem lịch sử) → Nhận hàng, thẻ "Hàng ngoài":
 * nhập 3 cái từ nhà cung cấp giả → Bán quầy tìm thấy với giá mới. Mỗi lần chạy tạo một mã mới (HN-E2E-<số>).
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> node apps/web/e2e/w7-danh-muc.cjs
 */
const { chromium } = require(process.env.PW || 'playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS) {
  console.error('Đặt E2E_USER, E2E_PASS');
  process.exit(1);
}
const CODE = `HN-E2E-${String(Date.now()).slice(-6)}`;

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  p.on('dialog', (d) => void d.accept()); // W41: sửa (PUT/PATCH) hỏi "Lưu thay đổi?": người thật bấm OK
  const shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}`, fullPage: true, style: '.topbar{position:static!important}' });
  try {
    await p.goto(WEB_URL);
    await p.getByLabel('Tên đăng nhập').fill(E2E_USER);
    await p.getByLabel('Mật khẩu').fill(E2E_PASS);
    await p.getByRole('button', { name: 'Đăng nhập' }).click();
    const pick = p.getByRole('button', { name: /N64703/ });
    await pick.or(p.locator('nav.w-menu, .tiles')).first().waitFor({ state: 'attached' });
    if (await pick.isVisible()) await pick.click();
    await p.locator('nav.w-menu, .tiles').first().waitFor({ state: 'attached' });

    // 1. Hàng hóa (W28 kiểu KiotViet): "+ Thêm hàng", loại Hàng ngoài, giá 150.000.
    await p.goto(`${WEB_URL}/#/catalog`);
    await p.getByRole('button', { name: '+ Thêm hàng' }).click();
    await p.getByLabel(/^Loại/).selectOption({ label: 'Hàng ngoài' });
    await p.getByLabel(/^Mã hàng/).fill(CODE);
    await p.getByLabel(/^Tên hàng/).fill('Mũ bảo hiểm giả');
    await p.getByLabel('Giá bán lẻ', { exact: true }).fill('150000');
    await p.getByRole('button', { name: 'Lưu', exact: true }).click();
    await p.getByText(`Đã thêm ${CODE}.`).waitFor();

    // 2. Tìm, bấm dòng → Chỉnh sửa → giá mới 160.000.
    await p.getByLabel('Tìm hàng hóa').fill(CODE);
    await p.locator('tr', { hasText: CODE }).first().click();
    await p.getByRole('button', { name: '✎ Chỉnh sửa' }).click();
    const ed = p.getByTestId('catalog-edit');
    await ed.getByText(/150\.000/).first().waitFor();
    await ed.getByLabel('Giá mới (đ)').fill('160000');
    await ed.getByRole('button', { name: 'Đặt giá mới' }).click();
    await p.getByText(/Đã đặt giá mới cho/).waitFor();
    await shot('w7-danh-muc.png');

    // 3. Nhập hàng ngoài 3 cái, giá nhập 90.000 (mã mới, chưa từng có trong kho: phải tìm thấy).
    await p.goto(`${WEB_URL}/#/receiving/new`);
    await p.getByRole('button', { name: 'Hàng ngoài' }).click();
    await p.getByLabel('Tìm hàng nhập').fill(CODE);
    await p.getByText(CODE).first().click();
    const sup = p.locator('select').filter({ has: p.locator('option', { hasText: 'Thêm nhà cung cấp mới' }) });
    await sup.locator('option[value="+"]').waitFor({ state: 'attached' });
    const supIds = (await sup.locator('option').evaluateAll((os) => os.map((o) => o.value))).filter((v) => v && v !== '+');
    if (supIds.length) await sup.selectOption(supIds[0]);
    else {
      // Chưa có NCC: thêm ngay trong phiếu ("+ Thêm nhà cung cấp mới…").
      await sup.selectOption('+');
      await p.getByLabel('Tên NCC').fill('Nhà cung cấp giả E2E');
      await p.getByRole('button', { name: 'Lưu', exact: true }).last().click();
      await sup.locator('option', { hasText: 'Nhà cung cấp giả E2E' }).first().waitFor({ state: 'attached' });
    }
    await p.getByLabel(`Số lượng ${CODE}`).fill('3');
    await p.getByLabel(`Giá nhập ${CODE}`).fill('90000');
    await p.getByText('270.000').first().waitFor();
    await shot('w7-hang-ngoai.png');
    await p.getByRole('button', { name: 'Hoàn thành', exact: true }).click();
    await p.getByText(/Đã nhập kho, phiếu/).waitFor();

    // 4. Bán quầy tìm thấy, giá 160.000.
    await p.goto(`${WEB_URL}/#/pos`);
    await p.getByPlaceholder('Tìm theo mã hoặc tên hàng').fill(CODE);
    await p.getByRole('button', { name: 'Tìm', exact: true }).click();
    await p.getByRole('button', { name: new RegExp(`${CODE}.*160\\.000`) }).waitFor();
    if (errs.length) throw new Error(errs.join('\n'));
    console.log('W7 danh mục OK');
  } catch (e) {
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/w7-danh-muc-loi.png`, fullPage: true }).catch(() => {});
    console.error('W7 danh mục LỖI:', e.message, errs);
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
