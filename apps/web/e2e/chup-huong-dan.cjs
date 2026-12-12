/**
 * Chụp ảnh màn hình cho tài liệu hướng dẫn (docs/huong-dan/anh) trên DỮ LIỆU GIẢ. Chỉ mở và chụp, không bấm lưu gì.
 * Chạy sau chay-het.cjs (để màn hình có số liệu): E2E_USER=chu E2E_PASS=<mật khẩu> node apps/web/e2e/chup-huong-dan.cjs
 * Ảnh chụp trong các kịch bản (SHOTS=…) cũng chép vào cùng thư mục, xem docs/huong-dan/README.md.
 */
const { chromium } = require(process.env.PW || 'playwright');
const { join } = require('node:path');

const { WEB_URL = 'http://localhost:4173', E2E_USER, E2E_PASS, OUT = join(__dirname, '../../../docs/huong-dan/anh') } = process.env;
if (!E2E_USER || !E2E_PASS) {
  console.error('Đặt E2E_USER, E2E_PASS');
  process.exit(1);
}

/** [tên ảnh, đường dẫn, 'pc' | 'dt' (điện thoại)] */
const SCREENS = [
  ['trang-chu', '/', 'pc'],
  ['dms-hom-nay', '/dms', 'pc'],
  ['viec-cua-toi', '/my-work', 'dt'],
  ['bang-lech', '/alerts', 'pc'],
  ['cho-duyet', '/approvals', 'dt'],
  ['bao-sang', '/morning', 'pc'],
  ['thu-ngan', '/cash', 'dt'],
  ['khach-web', '/online-leads', 'dt'],
  ['ton-kho', '/stock', 'pc'],
  ['phu-tung-xuong', '/workshop/parts', 'dt'],
  ['claim', '/claims', 'pc'],
  ['cong-no-vf', '/vf-ledger', 'pc'],
  ['bao-cuoi-ngay', '/reports/daily', 'pc'],
];

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const login = async (viewport) => {
    const ctx = await b.newContext({ viewport, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    await p.goto(WEB_URL);
    await p.getByLabel('Tên đăng nhập').fill(E2E_USER);
    await p.getByLabel('Mật khẩu').fill(E2E_PASS);
    await p.getByRole('button', { name: 'Đăng nhập' }).click();
    const pick = p.getByRole('button', { name: /N64703/ });
    await pick.or(p.locator('nav.w-menu, .tiles')).first().waitFor({ state: 'attached' });
    if (await pick.isVisible()) await pick.click();
    await p.locator('nav.w-menu, .tiles').first().waitFor({ state: 'attached' });
    return p;
  };
  const pages = { pc: await login({ width: 1280, height: 860 }), dt: await login({ width: 390, height: 844 }) };
  for (const [name, path, dev] of SCREENS) {
    const p = pages[dev];
    await p.goto(`${WEB_URL}/#${path}`);
    await p.waitForLoadState('networkidle');
    await p.waitForTimeout(400);
    await p.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 70 });
    console.log('Đã chụp', name);
  }
  await b.close();
})();
