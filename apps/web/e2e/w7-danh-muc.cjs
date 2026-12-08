/**
 * Kịch bản W7 (máy tính): Danh mục, bảng giá → thêm mã hàng ngoài GIẢ có giá bán → đổi giá (xem lịch sử) → Nhận hàng, thẻ "Hàng ngoài":
 * nhập 3 cái từ nhà cung cấp giả → Bán quầy tìm thấy với giá mới. Mỗi lần chạy tạo một mã mới (HN-E2E-<số>).
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> node apps/web/e2e/w7-danh-muc.cjs
 */
const { chromium } = require('playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS) {
  console.error('Đặt E2E_USER, E2E_PASS');
  process.exit(1);
}
const CODE = `HN-E2E-${String(Date.now()).slice(-6)}`;

(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  const shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}`, fullPage: true, style: '.topbar{position:static!important}' });
  try {
    await p.goto(WEB_URL);
    await p.getByLabel('Tên đăng nhập').fill(E2E_USER);
    await p.getByLabel('Mật khẩu').fill(E2E_PASS);
    await p.getByRole('button', { name: 'Đăng nhập' }).click();
    const pick = p.getByRole('button', { name: /N64703/ });
    await pick.or(p.locator('.tiles').first()).waitFor();
    if (await pick.isVisible()) await pick.click();
    await p.locator('.tiles').first().waitFor();

    // 1. Thêm mã hàng ngoài, giá 150.000.
    await p.goto(`${WEB_URL}/#/catalog`);
    await p.getByRole('button', { name: '+ Thêm mã' }).click();
    await p.getByLabel('Loại mã mới').selectOption('external');
    await p.getByRole('textbox', { name: /^Mã hàng/ }).fill(CODE);
    await p.getByLabel('Tên hàng', { exact: true }).fill('Mũ bảo hiểm giả');
    await p.getByLabel('Giá bán lẻ (đ)').fill('150000');
    await p.getByRole('button', { name: 'Lưu mã' }).click();
    await p.getByText(`Đã thêm ${CODE}.`).waitFor();

    // 2. Tìm, đổi giá 160.000 → lịch sử 2 dòng.
    await p.getByLabel('Tìm mã hàng').fill(CODE);
    await p.getByRole('button', { name: 'Tìm', exact: true }).click();
    await p.getByRole('row', { name: new RegExp(CODE) }).getByRole('button', { name: 'Sửa' }).click();
    const ed = p.getByTestId('catalog-edit');
    await ed.getByRole('cell', { name: /150\.000/ }).waitFor();
    await ed.getByLabel('Giá mới (đ)').fill('160000');
    await ed.getByRole('button', { name: 'Đặt giá mới' }).click();
    await p.getByText(/Đã đặt giá mới cho/).waitFor();
    await p.getByRole('row', { name: new RegExp(`${CODE}.*160\\.000`) }).waitFor();
    await shot('w7-danh-muc.png');

    // 3. Nhận hàng ngoài 3 cái, giá nhập 90.000.
    await p.goto(`${WEB_URL}/#/receiving`);
    await p.getByRole('button', { name: 'Hàng ngoài' }).click();
    await p.getByLabel('Nhà cung cấp', { exact: true }).fill('Nhà cung cấp giả');
    const box = p.getByPlaceholder(/Gõ hoặc dán mã/).first();
    await box.fill(CODE);
    await box.press('Enter');
    await p.getByLabel(`Số lượng ${CODE}`).fill('3');
    await p.getByLabel(`Giá nhập ${CODE}`).fill('90000');
    await p.getByText('270.000').waitFor();
    await shot('w7-hang-ngoai.png');
    await p.getByRole('button', { name: 'Nhập kho 1 mã' }).click();
    await p.getByText(/Đã nhập kho, phiếu/).waitFor();

    // 4. Bán quầy tìm thấy, giá 160.000.
    await p.goto(`${WEB_URL}/#/pos`);
    await p.getByPlaceholder('Tìm theo mã hoặc tên hàng').fill(CODE);
    await p.getByRole('button', { name: 'Tìm', exact: true }).click();
    await p.getByRole('button', { name: new RegExp(`${CODE}.*160\\.000`) }).waitFor();
    if (errs.length) throw new Error(errs.join('\n'));
    console.log('W7 danh mục OK');
  } catch (e) {
    console.error('W7 danh mục LỖI:', e.message, errs);
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
