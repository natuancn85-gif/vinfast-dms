/**
 * Kịch bản W4 trên trình duyệt thật (điện thoại): mở ca, bán quầy, chốt đơn xe (khách mới), bảng chép DMS, thu đủ,
 * ghép số khung, giao xe (checklist + chữ ký), khách web gửi thông tin → nhận khách → đã gọi, kết ca.
 * Dữ liệu giả cần có ở N64703: mã phụ tùng E2E_PART có giá bán và tồn; xe mã E2E_CAR có giá bán; số khung E2E_VIN trong kho.
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> E2E_PART=PT-E2E-01 E2E_CAR=EH9M_2026_BLK E2E_VIN=<số khung> node apps/web/e2e/w4-ban-hang.cjs
 */
const { chromium } = require(process.env.PW || 'playwright');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, E2E_PART, E2E_CAR, E2E_VIN, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS || !E2E_PART || !E2E_CAR || !E2E_VIN) {
  console.error('Đặt E2E_USER, E2E_PASS, E2E_PART, E2E_CAR, E2E_VIN');
  process.exit(1);
}
const tail = String(Date.now()).slice(-6);

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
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

    // 1. Mở ca (nếu chưa mở).
    await p.goto(`${WEB_URL}/#/cash`);
    const openBtn = p.getByRole('button', { name: 'Mở ca' });
    await openBtn.or(p.getByText(/Ca mở lúc/)).first().waitFor();
    if (await openBtn.isVisible()) {
      await p.getByLabel('Tiền mặt đầu ca').fill('0'); // anh chốt: két chung, đầu ca 0đ (khác 0 phải quản lý duyệt)
      await openBtn.click();
    }
    await p.getByText(/Ca mở lúc/).waitFor();

    // 2. Bán quầy: tìm mã, 2 cái, trả tiền mặt đủ.
    await p.goto(`${WEB_URL}/#/pos`);
    await p.getByPlaceholder('Tìm theo mã hoặc tên hàng').fill(E2E_PART);
    await p.getByRole('button', { name: 'Tìm', exact: true }).click();
    await p.getByRole('button', { name: new RegExp(E2E_PART) }).click();
    await p.getByLabel(`Số lượng ${E2E_PART}`).fill('2');
    const total = (await p.locator('.total strong').textContent()).replace(/\D/g, '');
    await p.getByLabel('Tiền mặt').fill(total);
    await shot('w4-ban-quay.png');
    await p.getByRole('button', { name: 'Chốt phiếu bán' }).click();
    await p.getByText(/Đã bán, phiếu/).waitFor();
    await p.locator('table, .table').getByText(`${E2E_PART} × 2`).first().waitFor();

    // 3. Đơn xe (W43: màn "Bán xe"): khách mới trong khung Thêm khách, chọn thẳng số khung, thu cọc một phần → Lưu đơn cọc.
    await p.goto(`${WEB_URL}/#/sales/vehicles/new`);
    await p.getByRole('button', { name: '+ Thêm khách mới' }).click();
    await p.getByLabel(/Tên khách hàng/).fill(`Khách Giả ${tail}`);
    await p.getByLabel(/^Điện thoại/).fill(`0900${tail}`);
    await p.getByLabel(/^Số CCCD/).fill(`001099${tail}`);
    await p.getByRole('button', { name: 'Xong' }).click();
    const vinBox = p.getByLabel(/^Số khung/);
    // W46: ô Số khung gõ được; gõ đủ số khung là hiện loại xe + màu.
    await p.locator('#so-khung option', { hasText: E2E_VIN }).or(p.locator(`#so-khung option[value="${E2E_VIN}"]`)).first().waitFor({ state: 'attached' });
    await vinBox.fill(E2E_VIN);
    await p.getByRole('status', { name: 'Xe theo số khung' }).waitFor();
    const sum = p.getByText('Thành tiền', { exact: true }).locator('..');
    await sum.waitFor();
    const carTotal = Number((await sum.innerText()).replace(/\D/g, ''));
    const deposit = Math.max(1, Math.floor(carTotal / 2));
    await p.getByLabel('Tiền mặt').fill(String(deposit));
    await shot('w4-chot-don.png');
    await p.getByRole('button', { name: 'Lưu đơn cọc' }).click();
    await p.getByText('Bước 1: Khách hàng', { exact: false }).waitFor();
    await p.getByText(`Khách Giả ${tail}`).first().waitFor();
    await shot('w4-bang-chep.png');

    // 4. Thu nốt bằng chuyển khoản, giao xe (số khung đã chọn lúc lập đơn).
    await p.getByRole('button', { name: 'Trả hết chuyển khoản' }).click();
    const ref = p.getByLabel(/Mã giao dịch/);
    if (await ref.count()) await ref.first().fill(`FT-E2E-${tail}`);
    await p.getByRole('button', { name: 'Thu tiền' }).click();
    await p.getByText(/Đã thu tiền/).first().waitFor();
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
    await shot('w4-giao-xe.png');
    await p.getByRole('button', { name: 'Xác nhận đã giao xe' }).click();
    await p.getByText('Đã giao xe, xuất kho.').waitFor();
    await p.getByText('Đã giao', { exact: true }).first().waitFor();

    // 5. Khách web gửi thông tin (trang công khai) → nhận khách → đã gọi.
    const branchId = await p.evaluate(() => localStorage.getItem('vin.branch'));
    const r = await p.request.post(`${WEB_URL}/api/v1/shop/leads`, { data: { branchId, kind: 'test_ride', name: `Khách Web ${tail}`, phone: `0911${tail}`, consent: true } });
    if (r.status() !== 201) throw new Error('gửi khách web: ' + r.status() + ' ' + (await r.text()));
    await p.goto(`${WEB_URL}/#/online-leads`);
    const card = p.locator('.card', { hasText: `Khách Web ${tail}` });
    await card.getByRole('button', { name: 'Nhận khách này' }).click();
    await card.getByRole('button', { name: 'Đã gọi' }).click();
    await card.getByText('Đã gọi', { exact: true }).first().waitFor();
    await shot('w4-khach-web.png');

    // 6. Kết ca: đếm lệch (1đ) → báo lệch, chờ quản lý duyệt.
    await p.goto(`${WEB_URL}/#/cash`);
    await p.getByLabel('Tiền mặt đếm được').fill('1');
    await p.getByRole('button', { name: 'Kết ca' }).click();
    await p.getByText(/Đã kết ca/).waitFor();
    await shot('w4-ket-ca.png');

    if (errs.length) throw new Error('Lỗi trang: ' + errs.join('; '));
    console.log('W4 OK');
  } catch (e) {
    await p.screenshot({ path: `${SHOTS || require('node:os').tmpdir()}/w4-loi.png`, fullPage: true, style: '.topbar{position:static!important}' });
    console.error('W4 LỖI:', e.message, errs);
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
