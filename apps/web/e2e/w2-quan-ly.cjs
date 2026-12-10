/**
 * Kịch bản W2 trên trình duyệt thật (màn hình điện thoại): Bảng lệch → mở cảnh báo → ghi chú, giao việc;
 * Việc của tôi, Chờ duyệt, Báo sáng, Trợ lý. Người dùng là chủ đại lý / quản lý đã đổi mật khẩu.
 * Cần ít nhất một cảnh báo đang mở ở chi nhánh N64703 (dữ liệu giả).
 * Chạy: WEB_URL=http://localhost:4173 E2E_USER=chu E2E_PASS=<mật khẩu> node apps/web/e2e/w2-quan-ly.cjs
 */
const { chromium } = require(process.env.PW || 'playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS } = process.env;
if (!E2E_USER || !E2E_PASS) {
  console.error('Đặt E2E_USER, E2E_PASS');
  process.exit(1);
}

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  p.on('dialog', (d) => void d.accept()); // W41: sửa (PUT/PATCH) hỏi "Lưu thay đổi?": người thật bấm OK
  try {
    await p.goto(WEB_URL);
    await p.getByLabel('Tên đăng nhập').fill(E2E_USER);
    await p.getByLabel('Mật khẩu').fill(E2E_PASS);
    await p.getByRole('button', { name: 'Đăng nhập' }).click();
    // Nhiều chi nhánh: màn chọn chi nhánh; một chi nhánh: vào thẳng trang đầu.
    const pick = p.getByRole('button', { name: /N64703/ });
    await pick.or(p.locator('nav.w-menu, .tiles')).first().waitFor({ state: 'attached' });
    if (await pick.isVisible()) await pick.click();
    await p.goto(`${WEB_URL}/#/alerts`);
    const first = p.locator('.alert-list a').first();
    await first.waitFor();
    await first.click();
    await p.getByText('Việc cần làm:').waitFor();
    await p.getByRole('textbox').first().fill('Kịch bản W2: ghi chú thử');
    await p.getByRole('button', { name: 'Ghi chú' }).click();
    await p.getByText('Đã ghi chú.').waitFor();
    await p.getByLabel('Giao cho').selectOption({ index: 1 });
    await p.getByRole('button', { name: 'Giao', exact: true }).click();
    await p.getByText('Đã giao việc.').waitFor();
    await p.getByText(/Giao việc cho /).first().waitFor();
    await p.goto(`${WEB_URL}/#/my-work`);
    await p.getByText('Cảnh báo của tôi').waitFor();
    await p.goto(`${WEB_URL}/#/approvals`);
    await p.getByRole('heading', { name: 'Chờ duyệt' }).waitFor();
    await p.goto(`${WEB_URL}/#/morning`);
    await p.getByText('cảnh báo đỏ').waitFor();
    await p.goto(`${WEB_URL}/#/agent`);
    await p.getByPlaceholder('Hỏi trợ lý…').waitFor();
    if (errs.length) throw new Error('Lỗi trang: ' + errs.join('; '));
    console.log('W2: đạt');
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
