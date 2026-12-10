/**
 * Kịch bản W5 xưởng trên trình duyệt thật (điện thoại): tiếp nhận xe (quét số khung → khách cũ, hạn bảo hành), lập lệnh,
 * thêm công việc + phụ tùng, khách đồng ý, xuất phụ tùng, KTV bắt đầu → chụp ảnh → xong, đóng lệnh thu tiền, bảng chép trả xe, tra bảo hành.
 * Dữ liệu giả cần có ở N64703: xe E2E_VIN đã giao qua PM; mã công việc E2E_LABOR và phụ tùng E2E_PART có giá, phụ tùng còn tồn;
 * ảnh thử E2E_PHOTO (file png/jpg bất kỳ).
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> E2E_VIN=<số khung> E2E_LABOR=CV-E2E-01 E2E_PART=PT-E2E-01 E2E_PHOTO=/tmp/anh.png node apps/web/e2e/w5-xuong.cjs
 */
const { chromium } = require(process.env.PW || 'playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, E2E_VIN, E2E_LABOR, E2E_PART, E2E_PHOTO, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS || !E2E_VIN || !E2E_LABOR || !E2E_PART || !E2E_PHOTO) {
  console.error('Đặt E2E_USER, E2E_PASS, E2E_VIN, E2E_LABOR, E2E_PART, E2E_PHOTO');
  process.exit(1);
}

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  p.on('dialog', (d) => void d.accept()); // W41: sửa (PUT/PATCH) hỏi "Lưu thay đổi?": người thật bấm OK
  const shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}`, fullPage: true, style: '.topbar{position:static!important}' });
  const scan = async (v) => {
    const box = p.getByPlaceholder(/Gõ hoặc dán mã/).first();
    await box.fill(v);
    await box.press('Enter');
  };
  const addItem = async (kind, code) => {
    await p.getByLabel('Loại dòng').selectOption(kind);
    await p.getByPlaceholder('Mã hoặc tên').fill(code);
    await p.getByRole('button', { name: 'Tìm', exact: true }).click();
    await p.getByRole('button', { name: new RegExp(code) }).click();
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

    // 0. Mở ca thu ngân (đóng lệnh thu tiền vào ca).
    await p.goto(`${WEB_URL}/#/cash`);
    const openBtn = p.getByRole('button', { name: 'Mở ca' });
    await openBtn.or(p.getByText(/Ca mở lúc/)).first().waitFor();
    if (await openBtn.isVisible()) {
      await p.getByLabel('Tiền mặt đầu ca').fill('0'); // anh chốt: két chung, đầu ca 0đ (khác 0 phải quản lý duyệt)
      await openBtn.click();
    }
    await p.getByText(/Ca mở lúc/).waitFor();

    // 1. Tiếp nhận (W43: menu Sửa chữa → /workshop/new/sua-chua): quét số khung → khách cũ, hạn bảo hành; thêm công việc + phụ tùng.
    await p.goto(`${WEB_URL}/#/workshop/new/sua-chua`);
    await scan(E2E_VIN);
    await p.getByRole('button', { name: 'Đổi khách' }).waitFor();
    await p.getByLabel(/Số km/).first().fill('1200');
    await p.getByPlaceholder(/Tìm công việc/).fill(E2E_LABOR);
    await p.getByRole('button', { name: new RegExp(E2E_LABOR) }).first().click();
    await p.getByPlaceholder(/Tìm phụ tùng/).fill(E2E_PART);
    await p.getByRole('button', { name: new RegExp(E2E_PART) }).first().click();
    await p.getByRole('heading', { name: 'Phiếu sửa chữa' }).waitFor(); // xe còn bảo hành vẫn giữ Sửa chữa (khách trả)
    await shot('w5-tiep-nhan.png');

    // 2. Lưu lệnh (xe còn ở xưởng): phụ tùng xuất kho ngay khi lưu.
    await p.getByRole('button', { name: 'Lưu lệnh (đang sửa)' }).click();
    const saved = p.getByText(/Đã lưu lệnh RO-/);
    await saved.waitFor();
    const roNo = (await saved.textContent()).match(/RO-[\w-]+/)[0];
    await p.getByRole('link', { name: roNo }).click();
    await p.getByRole('heading', { name: `Lệnh ${roNo}` }).waitFor();
    const roUrl = p.url();
    await shot('w5-lenh.png');

    // 4. KTV: bắt đầu → ảnh → xong.
    await p.goto(`${WEB_URL}/#/workshop/tech`);
    const card = p.locator('.card', { hasText: roNo });
    await card.getByRole('button', { name: 'Bắt đầu làm' }).click();
    await card.getByLabel('Ảnh xe đã làm xong').setInputFiles(E2E_PHOTO);
    await card.locator('img.thumb').first().waitFor();
    await shot('w5-ktv.png');
    await card.getByRole('button', { name: 'Xong việc của tôi' }).click();
    await card.getByRole('button', { name: 'Bắt đầu làm' }).waitFor();

    // 5. Xong việc, đóng lệnh thu đủ.
    await p.goto(roUrl);
    await p.getByRole('button', { name: 'Xong việc', exact: true }).click();
    await p.getByText('Đã xong việc, báo khách lấy xe.').waitFor();
    await p.getByRole('button', { name: 'Trả hết tiền mặt' }).click();
    await p.getByRole('button', { name: 'Đóng lệnh' }).click();
    await p.getByText('Đã đóng lệnh, thu tiền vào ca.').waitFor();
    await p.getByText(/Lần ngồi 2/).waitFor();
    await shot('w5-dong-lenh.png');

    // 6. Tra bảo hành.
    await p.goto(`${WEB_URL}/#/warranty`);
    await scan(E2E_VIN);
    await p.getByText(/Còn bảo hành|Hết bảo hành|Chưa rõ hạn/).first().waitFor();
    await shot('w5-bao-hanh.png');

    if (errs.length) throw new Error('Lỗi trang: ' + errs.join('; '));
    console.log('W5 OK');
  } catch (e) {
    await p.screenshot({ path: `${SHOTS || require('node:os').tmpdir()}/w5-loi.png`, fullPage: true, style: '.topbar{position:static!important}' });
    console.error('W5 LỖI:', e.message, errs);
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
