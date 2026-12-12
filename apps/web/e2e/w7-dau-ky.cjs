/**
 * Kịch bản W7 trên trình duyệt thật (máy tính): màn "Chuyển từ KiotViet". Thả file Hàng hóa KiotViet GIẢ có một dòng lỗi
 * → thấy dòng lỗi, nút Ghi bị khóa → Bỏ; thả file Khách hàng GIẢ → xem trước đúng số khách, tổng nợ → Bỏ (không ghi gì vào sổ,
 * nên chạy lại bao nhiêu lần cũng được). Kiểm thêm ô ngày bắt đầu dùng hiện đúng.
 * Chạy: E2E_USER=chu E2E_PASS=<mật khẩu> node apps/web/e2e/w7-dau-ky.cjs
 */
const { chromium } = require(process.env.PW || 'playwright');
const { join } = require('node:path');
const { mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, SHOTS } = process.env;
if (!E2E_USER || !E2E_PASS) {
  console.error('Đặt E2E_USER, E2E_PASS');
  process.exit(1);
}
const ExcelJS = require(require.resolve('exceljs', { paths: [join(__dirname, '../../../packages/dms')] }));

async function xlsx(path, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('KiotViet');
  for (const r of rows) ws.addRow(r);
  await wb.xlsx.writeFile(path);
  return path;
}

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'w7-'));
  const parts = await xlsx(join(dir, 'DanhSachSanPham_GIA.xlsx'), [
    ['Mã hàng', 'Tên hàng', 'Nhóm hàng(3 Cấp)', 'Giá bán', 'Giá vốn', 'Tồn kho'],
    ['PT-W7-01', 'Phụ tùng giả W7 số 1', 'Phụ tùng', 50000, 30000, 4],
    ['PT-W7-02', 'Phụ tùng giả W7 số 2', 'Phụ kiện', 90000, 60000, -1],
  ]);
  const custs = await xlsx(join(dir, 'DanhSachKhachHang_GIA.xlsx'), [
    ['Mã khách hàng', 'Tên khách hàng', 'Điện thoại', 'Địa chỉ', 'Nợ cần thu hiện tại'],
    ['KHW701', 'Khách Giả W7 Một', '0900007001', 'Địa chỉ giả', 250000],
    ['KHW702', 'Khách Giả W7 Hai', '0900007002', '', 0],
  ]);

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

    await p.goto(`${WEB_URL}/#/opening`);
    await p.getByRole('heading', { name: '5. Ngày bắt đầu dùng phần mềm' }).waitFor();
    await shot('w7-dau-ky.png');

    // 1. Phụ tùng: dòng tồn âm → báo lỗi, không cho ghi.
    const partsCard = p.locator('.card', { has: p.getByRole('heading', { name: '1. Phụ tùng, phụ kiện' }) });
    if (await partsCard.getByText('Đã xong').isVisible()) console.log('  (phụ tùng đầu kỳ đã ghi trước đó, bỏ qua bước 1)');
    else {
      await partsCard.getByRole('button', { name: 'Làm bước này' }).click();
      await partsCard.locator('select option').first().waitFor({ state: 'attached' }); // chờ danh sách kho nhận tồn
      await p.getByLabel('File Hàng hóa KiotViet').setInputFiles(parts);
      await p.getByTestId('opening-preview').waitFor();
      await p.getByText(/Còn 1 dòng lỗi/).waitFor();
      await p.getByText(/tồn âm/).waitFor();
      if (await p.getByRole('button', { name: 'Ghi đầu kỳ' }).isEnabled()) throw new Error('còn dòng lỗi mà vẫn cho ghi');
      await shot('w7-loi-dong.png');
      await p.getByRole('button', { name: 'Bỏ', exact: true }).click();
      await p.getByText('Đã bỏ bản xem trước.').waitFor();
    }

    // 2. Khách hàng: xem trước 2 khách, tổng nợ 250.000.
    const custCard = p.locator('.card', { has: p.getByRole('heading', { name: '2. Khách hàng và nợ' }) });
    if (await custCard.getByText('Đã xong').isVisible()) console.log('  (khách đầu kỳ đã ghi trước đó, bỏ qua bước 2)');
    else {
      await custCard.getByRole('button', { name: 'Làm bước này' }).click();
      await p.getByLabel('File Khách hàng KiotViet').setInputFiles(custs);
      const pv = p.getByTestId('opening-preview');
      await pv.waitFor();
      await pv.getByText('Số khách').waitFor();
      if (!/250\.000/.test(await pv.textContent())) throw new Error('tổng nợ khác 250.000');
      if (!(await p.getByRole('button', { name: 'Ghi đầu kỳ' }).isEnabled())) throw new Error('file đúng mà không cho ghi');
      await shot('w7-xem-truoc.png');
      await p.getByRole('button', { name: 'Bỏ', exact: true }).click();
      await p.getByText('Đã bỏ bản xem trước.').waitFor();
    }
    await p.getByRole('heading', { name: 'Đã làm' }).waitFor();
    if (errs.length) throw new Error(errs.join('\n'));
    console.log('W7 OK');
  } catch (e) {
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/w7-dau-ky-loi.png`, fullPage: true }).catch(() => {});
    console.error('W7 LỖI:', e.message, errs);
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
