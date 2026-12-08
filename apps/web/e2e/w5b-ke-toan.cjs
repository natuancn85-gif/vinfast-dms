/**
 * Kịch bản W5b trên trình duyệt (máy tính): tồn kho + thẻ xe, lập phiếu đặt phụ tùng + tải file đặt, sổ quỹ, khách nợ,
 * báo cuối ngày, công nợ VinFast (các thẻ), claim: thêm chính sách. Bấm qua mọi màn hình kế toán, không có lỗi trang.
 * Dữ liệu giả cần có ở N64703: phụ tùng E2E_PART còn tồn; số khung E2E_VIN có trong sổ kho.
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> E2E_PART=PT-E2E-01 E2E_VIN=<số khung> node apps/web/e2e/w5b-ke-toan.cjs
 */
const { chromium } = require('playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, E2E_PART, E2E_VIN, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS || !E2E_PART || !E2E_VIN) {
  console.error('Đặt E2E_USER, E2E_PASS, E2E_PART, E2E_VIN');
  process.exit(1);
}
const tail = String(Date.now()).slice(-5);

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  const shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}`, fullPage: true, style: '.topbar{position:static!important}' });
  const noError = async () => {
    if (await p.locator('.box-error').count()) throw new Error('Hộp lỗi: ' + (await p.locator('.box-error').first().textContent()));
  };
  try {
    await p.goto(WEB_URL);
    await p.getByLabel('Tên đăng nhập').fill(E2E_USER);
    await p.getByLabel('Mật khẩu').fill(E2E_PASS);
    await p.getByRole('button', { name: 'Đăng nhập' }).click();
    const pick = p.getByRole('button', { name: /N64703/ });
    await pick.or(p.locator('.tiles').first()).waitFor();
    if (await pick.isVisible()) await pick.click();
    await p.locator('.tiles').first().waitFor();

    // 1. Tồn kho, thẻ xe.
    await p.goto(`${WEB_URL}/#/stock`);
    await p.getByRole('cell', { name: E2E_PART, exact: true }).first().waitFor();
    await p.getByText('Thẻ xe / pin').click();
    const box = p.getByPlaceholder(/Gõ hoặc dán mã/).first();
    await box.fill(E2E_VIN);
    await box.press('Enter');
    await p.getByText(/Đang ở|Không còn trong kho/).first().waitFor();
    await noError();
    await shot('w5b-ton-kho.png');

    // 2. Đặt phụ tùng: phiếu dự trữ 3 cái, tải file đặt.
    await p.goto(`${WEB_URL}/#/purchasing`);
    await p.getByRole('button', { name: 'Lập phiếu đặt' }).click();
    await p.getByRole('button', { name: '+ Thêm mã ngoài gợi ý' }).click();
    await p.getByPlaceholder('Mã phụ tùng').fill(E2E_PART);
    await p.getByLabel('Số lượng').fill('3');
    await p.getByRole('button', { name: /Lập phiếu \(\d+ mã\)/ }).click();
    await p.getByRole('cell', { name: 'Chưa tải file' }).first().waitFor();
    const dl = p.waitForEvent('download');
    await p.getByRole('button', { name: 'Tải file đặt' }).first().click();
    const f = await dl;
    if (!f.suggestedFilename().endsWith('.xlsx')) throw new Error('file đặt: ' + f.suggestedFilename());
    await p.getByRole('cell', { name: /Đã tải file/ }).first().waitFor();
    await shot('w5b-dat-phu-tung.png');

    // 3. Sổ quỹ, khách nợ, báo cuối ngày.
    await p.goto(`${WEB_URL}/#/money`);
    await p.getByText(/Đầu kỳ/).waitFor();
    await p.getByRole('button', { name: 'Khách còn nợ' }).click();
    await p.getByText(/khách, tổng nợ/).waitFor();
    await noError();
    await p.goto(`${WEB_URL}/#/reports/daily`);
    await p.getByText('Doanh thu bán quầy').waitFor();
    await noError();
    await shot('w5b-bao-ngay.png');

    // 4. Công nợ VinFast: bấm qua các thẻ.
    await p.goto(`${WEB_URL}/#/vf-ledger`);
    await p.getByText(/VinFast còn nợ \(theo file DMS\)/).waitFor();
    for (const t of ['Khoản còn mở', 'Chờ ghi sổ', 'Sổ theo kỳ', 'Đối soát']) {
      await p.getByRole('button', { name: t, exact: true }).click();
      await p.waitForTimeout(300);
      await noError();
    }
    await p.getByText('Dán bảng đối soát từ DMS').waitFor();
    await shot('w5b-cong-no-vf.png');

    // 5. Claim: thêm chính sách giả.
    await p.goto(`${WEB_URL}/#/claims`);
    await p.getByText(/Chính sách hỗ trợ bán xe/).click();
    await p.getByPlaceholder('Mã', { exact: true }).fill(`CS-E2E-${tail}`);
    await p.getByPlaceholder('Tên chính sách').fill('Chính sách giả để thử');
    await p.getByLabel('Số tiền mỗi xe').fill('1000000');
    await p.getByRole('button', { name: 'Lưu chính sách' }).click();
    await p.getByRole('cell', { name: `CS-E2E-${tail}` }).waitFor();
    await p.getByText(/xe đủ điều kiện/).waitFor();
    await noError();
    await shot('w5b-claim.png');

    if (errs.length) throw new Error('Lỗi trang: ' + errs.join('; '));
    console.log('W5b OK');
  } catch (e) {
    await p.screenshot({ path: '/tmp/w5b-loi.png', fullPage: true, style: '.topbar{position:static!important}' });
    console.error('W5b LỖI:', e.message, errs);
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
