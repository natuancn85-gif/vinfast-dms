/**
 * W47 trên trình duyệt thật: thêm đơn vị trả góp, bán 2 xe trả góp (khách trả trước một phần), giao xe, rồi ghi một lần tiền về
 * gộp 2 xe (chia tự động), xem công nợ trả góp về 0. Dữ liệu giả (scripts/du-lieu-gia/nap-du-lieu-thu.mjs), chi nhánh N64703.
 * Chạy: E2E_USER=.. E2E_PASS=.. [SHOTS=thư mục ảnh] node apps/web/e2e/w47-tra-gop.cjs
 */
const { chromium } = require(process.env.PW || 'playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS) {
  console.error('Đặt E2E_USER, E2E_PASS');
  process.exit(1);
}
const tail = String(Date.now()).slice(-6);
const FC = `Tài chính Giả ${tail}`;

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  p.on('dialog', (d) => void d.accept());
  const shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}`, fullPage: true });
  try {
    await p.goto(WEB_URL);
    await p.getByLabel('Tên đăng nhập').fill(E2E_USER);
    await p.getByLabel('Mật khẩu').fill(E2E_PASS);
    await p.getByRole('button', { name: 'Đăng nhập' }).click();
    const pick = p.getByRole('button', { name: /N64703/ });
    await pick.or(p.locator('nav.w-menu, .tiles')).first().waitFor({ state: 'attached' });
    if (await pick.isVisible()) await pick.click();
    await p.locator('nav.w-menu, .tiles').first().waitFor({ state: 'attached' });

    // Ca thu ngân (tiền về ngân hàng ghi vào ca như mọi khoản thu chuyển khoản).
    await p.goto(`${WEB_URL}/#/cash`);
    const openBtn = p.getByRole('button', { name: 'Mở ca' });
    await openBtn.or(p.getByText(/Ca mở lúc/)).first().waitFor();
    if (await openBtn.isVisible()) {
      await p.getByLabel('Tiền mặt đầu ca').fill('0');
      await openBtn.click();
    }
    await p.getByText(/Ca mở lúc/).waitFor();

    // 1. Thêm đơn vị trả góp.
    await p.goto(`${WEB_URL}/#/installments`);
    await p.getByRole('button', { name: 'Đơn vị trả góp' }).click();
    await p.getByRole('button', { name: '+ Thêm đơn vị' }).click();
    await p.getByLabel('Tên đơn vị').fill(FC);
    await p.getByRole('button', { name: 'Lưu' }).click();
    await p.getByRole('cell', { name: FC }).waitFor();
    await p.getByRole('button', { name: 'Đóng', exact: true }).last().click();

    // 2. Bán 2 xe trả góp: khách trả 40%, đơn vị trả góp trả phần còn lại; giao xe.
    const vins = [];
    for (const i of [1, 2]) {
      await p.goto(`${WEB_URL}/#/sales/vehicles/new`);
      await p.getByRole('button', { name: '+ Thêm khách mới' }).click();
      await p.getByLabel(/Tên khách hàng/).fill(`Khách Giả Góp ${tail}-${i}`);
      await p.getByLabel(/^Điện thoại/).fill(`090${i}${tail}`);
      await p.getByLabel(/^Số CCCD/).fill(`00109${i}${tail}`);
      await p.getByRole('button', { name: 'Xong' }).click();
      // W46 (PR 53): ô Số khung là ô gõ có danh sách gợi ý (datalist #so-khung), không còn là ô chọn.
      const vinOpt = p.locator('#so-khung option').nth(i);
      await vinOpt.waitFor({ state: 'attached' });
      const vin = await vinOpt.getAttribute('value');
      vins.push(vin);
      await p.getByLabel('Số khung', { exact: true }).fill(vin);
      const sum = p.getByText('Thành tiền', { exact: true }).locator('..');
      await sum.waitFor();
      const total = Number((await sum.innerText()).replace(/\D/g, ''));
      const down = Math.floor((total * 0.4) / 1000) * 1000;
      await p.getByLabel('Tiền mặt').fill(String(down));
      // W48: ô tròn ẩn dưới nút bầu, người dùng bấm vào chữ.
      await p.locator('.installment-box label', { hasText: 'Trả góp' }).click();
      await p.getByLabel('Đơn vị trả góp').selectOption({ label: FC });
      await p.getByLabel('Số tiền trả góp').fill(String(total - down));
      await p.getByLabel('Số hợp đồng vay').fill(`HD-GIA-${tail}-${i}`);
      if (i === 1) await shot('1-ban-xe-tra-gop.png');
      await p.getByRole('button', { name: 'Thanh toán' }).click();
      await p.getByText('Bước 1: Khách hàng', { exact: false }).waitFor();
      await p.getByText(/ghi công nợ khi giao xe/).waitFor();
      const deliver = p.locator('.card', { has: p.getByRole('heading', { name: 'Giao xe' }) });
      await deliver.waitFor();
      for (const c of await deliver.locator('input[type=checkbox]').all()) await c.check();
      const pad = p.getByLabel('Ô ký tên');
      await pad.scrollIntoViewIfNeeded();
      const bb = await pad.boundingBox();
      await p.mouse.move(bb.x + 20, bb.y + 40);
      await p.mouse.down();
      await p.mouse.move(bb.x + 120, bb.y + 90, { steps: 8 });
      await p.mouse.move(bb.x + 220, bb.y + 50, { steps: 8 });
      await p.mouse.up();
      await p.getByRole('button', { name: 'Xác nhận đã giao xe' }).click();
      await p.getByText('Đã giao xe, xuất kho.').waitFor();
      if (i === 1) await shot('2-don-da-giao.png');
    }

    // 3. Công nợ trả góp: 2 xe đang nợ → ghi một lần tiền về gộp 2 xe, chia tự động.
    await p.goto(`${WEB_URL}/#/installments`);
    const card = p.locator('.kpi', { hasText: FC });
    await card.waitFor();
    await card.click();
    for (const v of vins) await p.getByRole('cell', { name: v }).first().waitFor();
    await shot('3-cong-no-tra-gop.png');
    const owed = (await card.locator('.kpi-num').innerText()).replace(/\D/g, '');
    await p.getByRole('button', { name: '+ Ghi tiền về' }).click();
    await p.getByLabel('Số tiền về').fill(owed);
    await p.getByLabel('Mã giao dịch').fill(`FT26348${tail}`);
    await p.getByRole('button', { name: /Chia tự động/ }).click();
    await p.getByText(/Khớp\./).waitFor();
    await shot('4-ghi-tien-ve.png');
    await p.getByRole('button', { name: 'Lưu' }).click();
    await p.getByText(/Đã ghi TG-/).waitFor();
    await p.getByText('Không còn xe nào chờ tiền trả góp.').waitFor();
    await p.getByRole('cell', { name: `FT26348${tail}` }).waitFor();
    await shot('5-tien-da-ve.png');
    if (errs.length) throw new Error(errs.join('\n'));
    console.log('W47 trả góp: xong', vins.join(', '));
  } catch (e) {
    await p.screenshot({ path: '/tmp/w47-loi.png', fullPage: true }).catch(() => undefined);
    console.error('LỖI', e);
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
