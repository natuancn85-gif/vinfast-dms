/**
 * Kịch bản W5b trên trình duyệt (máy tính): tồn kho + thẻ xe, lập phiếu đặt phụ tùng + tải file đặt, sổ quỹ, khách nợ,
 * báo cuối ngày, công nợ VinFast (các thẻ), claim: thêm chính sách. Bấm qua mọi màn hình kế toán, không có lỗi trang.
 * Dữ liệu giả cần có ở N64703: phụ tùng E2E_PART còn tồn; số khung E2E_VIN có trong sổ kho.
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> E2E_PART=PT-E2E-01 E2E_VIN=<số khung> node apps/web/e2e/w5b-ke-toan.cjs
 */
const { chromium } = require(process.env.PW || 'playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, E2E_PART, E2E_VIN, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS || !E2E_PART || !E2E_VIN) {
  console.error('Đặt E2E_USER, E2E_PASS, E2E_PART, E2E_VIN');
  process.exit(1);
}
const tail = String(Date.now()).slice(-5);

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  p.on('dialog', (d) => void d.accept()); // W41: sửa (PUT/PATCH) hỏi "Lưu thay đổi?": người thật bấm OK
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
    await pick.or(p.locator('nav.w-menu, .tiles')).first().waitFor({ state: 'attached' });
    if (await pick.isVisible()) await pick.click();
    await p.locator('nav.w-menu, .tiles').first().waitFor({ state: 'attached' });

    // 1. Thẻ kho (W31: khuôn danh sách): tìm phụ tùng, tìm số khung.
    await p.goto(`${WEB_URL}/#/stock`);
    await p.getByLabel('Kho phụ tùng', { exact: true }).check();
    await p.getByPlaceholder(/Tìm mã hoặc tên hàng trong kho/).fill(E2E_PART);
    await p.getByText(E2E_PART, { exact: true }).first().waitFor();
    await p.getByText('Thẻ xe / pin (quét số khung)').click();
    const box = p.getByPlaceholder(/Gõ hoặc dán mã/).first();
    await box.fill(E2E_VIN);
    await box.press('Enter');
    await p.getByText(/Đang ở|Không còn trong kho/).first().waitFor();
    await noError();
    await shot('w5b-ton-kho.png');

    // 2. Đặt phụ tùng: phiếu dự trữ 3 cái, tải file đặt.
    await p.goto(`${WEB_URL}/#/purchasing/new`);
    await p.getByPlaceholder(/Tìm theo mã, tên/).fill(E2E_PART);
    await p.getByRole('button', { name: new RegExp(E2E_PART) }).first().click();
    const qty = p.getByLabel(new RegExp(`Số lượng.*${E2E_PART}|^Số lượng`)).first();
    if (await qty.count()) await qty.fill('3');
    await p.getByRole('button', { name: 'Lưu phiếu đặt' }).click();
    await p.waitForURL(/#\/purchasing(\/[\w-]+)?$/);
    await p.goto(`${WEB_URL}/#/purchasing`);
    const dl = p.waitForEvent('download');
    await p.getByRole('button', { name: 'Tải file đặt' }).first().click();
    const f = await dl;
    if (!f.suggestedFilename().endsWith('.xlsx')) throw new Error('file đặt: ' + f.suggestedFilename());
    await noError();
    await shot('w5b-dat-phu-tung.png');

    // 3. Sổ quỹ, khách nợ, báo cuối ngày.
    await p.goto(`${WEB_URL}/#/money`);
    await p.getByRole('button', { name: '+ Phiếu thu' }).waitFor();
    await p.getByRole('button', { name: 'Khách còn nợ' }).click();
    await p.waitForTimeout(500);
    await noError();
    await p.goto(`${WEB_URL}/#/reports/daily`);
    await p.getByRole('heading', { name: 'Báo cuối ngày' }).waitFor();
    await p.waitForLoadState('networkidle');
    await noError();
    await shot('w5b-bao-ngay.png');

    // 4. Công nợ VinFast: bấm qua các mục xem.
    await p.goto(`${WEB_URL}/#/vf-ledger`);
    await p.getByRole('heading', { name: 'Công nợ VinFast' }).waitFor();
    for (const t of ['Khoản còn mở', 'Chờ ghi sổ', 'Sổ theo kỳ', 'Đối soát', 'VinFast còn nợ']) {
      await p.getByLabel(t, { exact: true }).check();
      await p.waitForTimeout(300);
      await noError();
    }
    await shot('w5b-cong-no-vf.png');

    // 5. Chương trình VinFast (W31: tách khỏi Claim): thêm chương trình giả.
    await p.goto(`${WEB_URL}/#/vf-programs`);
    await p.getByRole('button', { name: '+ Chương trình VinFast' }).click();
    await p.getByLabel(/^Mã chương trình/).fill(`CS-E2E-${tail}`);
    await p.getByLabel(/^Tên chương trình/).fill('Chương trình giả để thử');
    await p.getByLabel('Số tiền giảm mỗi xe').fill('1000000');
    await p.getByLabel('Từ ngày', { exact: true }).fill(new Date().toISOString().slice(0, 10));
    await p.getByRole('button', { name: 'Lưu chương trình' }).click();
    await p.getByText(`CS-E2E-${tail}`).first().waitFor();
    await p.goto(`${WEB_URL}/#/claims`);
    await p.getByRole('heading', { name: /Claim VinFast/ }).waitFor();
    await noError();
    await shot('w5b-claim.png');

    if (errs.length) throw new Error('Lỗi trang: ' + errs.join('; '));
    console.log('W5b OK');
  } catch (e) {
    await p.screenshot({ path: `${SHOTS || require('node:os').tmpdir()}/w5b-loi.png`, fullPage: true, style: '.topbar{position:static!important}' });
    console.error('W5b LỖI:', e.message, errs);
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
