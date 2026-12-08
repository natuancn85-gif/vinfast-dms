/**
 * Kịch bản W5 xưởng trên trình duyệt thật (điện thoại): tiếp nhận xe (quét số khung → khách cũ, hạn bảo hành), lập lệnh,
 * thêm công việc + phụ tùng, khách đồng ý, xuất phụ tùng, KTV bắt đầu → chụp ảnh → xong, đóng lệnh thu tiền, bảng chép trả xe, tra bảo hành.
 * Dữ liệu giả cần có ở N64703: xe E2E_VIN đã giao qua PM; mã công việc E2E_LABOR và phụ tùng E2E_PART có giá, phụ tùng còn tồn;
 * ảnh thử E2E_PHOTO (file png/jpg bất kỳ).
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> E2E_VIN=<số khung> E2E_LABOR=CV-E2E-01 E2E_PART=PT-E2E-01 E2E_PHOTO=/tmp/anh.png node apps/web/e2e/w5-xuong.cjs
 */
const { chromium } = require('playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, E2E_VIN, E2E_LABOR, E2E_PART, E2E_PHOTO, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS || !E2E_VIN || !E2E_LABOR || !E2E_PART || !E2E_PHOTO) {
  console.error('Đặt E2E_USER, E2E_PASS, E2E_VIN, E2E_LABOR, E2E_PART, E2E_PHOTO');
  process.exit(1);
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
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
    await pick.or(p.locator('.tiles').first()).waitFor();
    if (await pick.isVisible()) await pick.click();
    await p.locator('.tiles').first().waitFor();

    // 0. Mở ca thu ngân (đóng lệnh thu tiền vào ca).
    await p.goto(`${WEB_URL}/#/cash`);
    const openBtn = p.getByRole('button', { name: 'Mở ca' });
    await openBtn.or(p.getByText(/Ca mở lúc/)).first().waitFor();
    if (await openBtn.isVisible()) {
      await p.getByLabel('Tiền mặt đầu ca').fill('500000');
      await openBtn.click();
    }
    await p.getByText(/Ca mở lúc/).waitFor();

    // 1. Tiếp nhận: quét số khung → khách cũ, hạn bảo hành.
    await p.goto(`${WEB_URL}/#/workshop/new`);
    await scan(E2E_VIN);
    await p.getByText(/Còn bảo hành|Hết bảo hành|Chưa rõ hạn/).first().waitFor();
    await p.getByRole('button', { name: 'Đổi' }).or(p.getByRole('button', { name: 'Khách mới' })).first().waitFor();
    await p.getByLabel('Số km hiện tại').fill('1200');
    await p.getByLabel('Loại dịch vụ').fill('Bảo dưỡng');
    await shot('w5-tiep-nhan.png');
    await p.getByRole('button', { name: 'Lập lệnh' }).click();
    await p.locator('.status-steps').waitFor();
    const roNo = (await p.getByRole('heading', { name: /^Lệnh / }).textContent()).replace('Lệnh ', '');

    // 2. Thêm dòng, khách đồng ý.
    await addItem('labor', E2E_LABOR);
    await addItem('part', E2E_PART);
    await p.getByRole('button', { name: 'Lưu dòng lệnh' }).click();
    await p.getByText('Đã lưu dòng lệnh.').waitFor();
    await p.getByRole('button', { name: 'Khách đồng ý, cho làm' }).click();
    await p.getByText(/Khách đồng ý: lệnh chuyển/).waitFor();
    const roUrl = p.url();

    // 3. Xuất phụ tùng.
    await p.getByRole('button', { name: 'Xuất 1 dòng' }).click();
    await p.getByText('Đã xuất phụ tùng theo lệnh.').waitFor();
    await p.getByText('Lần ngồi 1').waitFor();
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
    const total = (await p.locator('.kv strong').first().textContent()).replace(/\D/g, '');
    await p.getByLabel('Tiền mặt').fill(total);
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
    await p.screenshot({ path: '/tmp/w5-loi.png', fullPage: true, style: '.topbar{position:static!important}' });
    console.error('W5 LỖI:', e.message, errs);
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
