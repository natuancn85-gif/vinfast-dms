/**
 * W43 (anh dặn): "điều khiển máy thử các tính năng trên web thật, phát hiện lỗi và sửa; vào một số menu bị trắng xóa".
 * Chủ đại lý giả đăng nhập web bản đã cài (DỮ LIỆU GIẢ), mở mọi màn, bấm các tab / dòng bảng / nút mở phiếu trên từng màn,
 * ghi lại: trắng màn, lỗi trang (React văng), lỗi máy chủ 500, khung báo lỗi. KHÔNG chạy trên máy chủ thật.
 * Không bấm nút ghi sổ / xóa / hủy / đăng xuất / in / tải file.
 * Cần: DATABASE_URL (CSDL của bản cài, dữ liệu giả), WEB_URL, PW (playwright / playwright-core). Báo cáo: BAO_CAO.
 */
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const ROOT = join(__dirname, '../../..');
const WEB = process.env.WEB_URL || 'http://localhost:4174';
const API = `${WEB}/api/v1`;
const { addSession, loginCookie } = require('./phien.cjs');
const PASS = 'matkhau-gia-43';
const MAX_CLICKS = Number(process.env.MAX_CLICKS || 25);
const { chromium } = require(process.env.PW || 'playwright');
const pg = require(join(ROOT, 'apps/api/node_modules/pg'));
/** Nút KHÔNG bấm (ghi dữ liệu, rời trang, in, tải). */
const SKIP = /đăng xuất|xóa|hủy|khóa|đóng ca|kết ca|lưu|xác nhận|gửi|hoàn thành|duyệt|giao xe|ghi sổ|ghi phiếu|in |in$|tải|xuất file|xuất excel|đồng ý|thu tiền|chi tiền|nhận hàng|nhận xe|chuyển đi|kết thúc|đổi mật khẩu|chép|copy|thoát|trả hàng|ghép|bỏ qua|đóng|×|✕/i;

async function main() {
  const { hashPassword } = await import(join(ROOT, 'apps/api/dist/modules/platform/index.js'));
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const q = async (s, a = []) => (await pool.query(s, a)).rows;
  const branch = process.env.BRANCH_ID || ((await q(`select branch_id from vehicle_sales group by branch_id order by count(*) desc limit 1`))[0] ?? (await q(`select ubr.branch_id from user_branch_roles ubr join roles r on r.id = ubr.role_id where r.code = 'owner' limit 1`))[0]).branch_id;
  const one = async (s) => (await q(s, [branch]).catch(() => []))[0]?.v ?? null;
  const ids = {
    customers: await one(`select customer_id v from vehicle_sales where branch_id = $1 order by created_at desc limit 1`),
    'sales/vehicles': await one(`select id v from vehicle_sales where branch_id = $1 order by created_at desc limit 1`),
    workshop: await one(`select id v from repair_orders where branch_id = $1 order by created_at desc limit 1`),
    warranty: await one(`select id v from repair_orders where branch_id = $1 order by created_at desc limit 1`),
    transfers: await one(`select id v from transfers where from_branch_id = $1 order by created_at desc limit 1`),
    counts: await one(`select id v from stock_counts where branch_id = $1 order by created_at desc limit 1`),
    alerts: await one(`select id v from alerts where branch_id = $1 limit 1`),
    claims: await one(`select id v from claim_batches where branch_id = $1 limit 1`),
  };
  const tag = Date.now().toString(36).slice(-5);
  const owner = (await q(`select id from roles where code = $1`, [process.env.VAI_TRO || 'owner']))[0].id;
  const u = await q(`insert into users (username, full_name, password_hash, must_change_password) values ($1, 'Chủ bấm thử (giả)', $2, false) returning id`, [`chu_bam_${tag}`, await hashPassword(PASS)]);
  await q(`insert into user_branch_roles values ($1, $2, $3)`, [u[0].id, branch, owner]);
  const sess = await loginCookie(API, `chu_bam_${tag}`, PASS);

  const app = readFileSync(join(ROOT, 'apps/web/src/App.tsx'), 'utf8');
  const menu = readFileSync(join(ROOT, 'apps/web/src/menu.ts'), 'utf8');
  const pats = new Set([...app.matchAll(/pattern:\s*'([^']+)'/g)].map((m) => m[1]));
  for (const m of menu.matchAll(/path:\s*'([^']+)'/g)) pats.add(m[1]);
  const fill = (p) =>
    p.replace(/^\/([a-z/-]+?)\/:[A-Za-z]+$/, (all, base) => {
      const k = Object.keys(ids).find((x) => base === x || base.startsWith(x));
      return `/${base}/${(k && ids[k]) || '00000000-0000-4000-8000-000000000000'}`;
    });
  const pages = [...pats].filter((p) => !/^\/(password)$/.test(p)).map(fill);

  const loi = new Map();
  const add = (k, v) => loi.has(k) || loi.set(k, v);
  const browser = await chromium.launch({ headless: true, ...(process.env.PW_CHANNEL !== '' ? { channel: process.env.PW_CHANNEL || 'chrome' } : {}) });
  const ctx = await browser.newContext(process.env.DIEN_THOAI ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1400, height: 900 } });
  await addSession(ctx, WEB, sess.refresh);
  await ctx.addInitScript((b) => {
    localStorage.setItem('vin.branch', b);
    window.print = () => undefined;
  }, branch);
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.dismiss().catch(() => undefined));
  let where = '';
  let pending = 0;
  page.on('request', (r) => r.url().includes('/api/') && pending++);
  page.on('requestfailed', () => (pending = Math.max(0, pending - 1)));
  // W51 vòng 7 (1.31): trang chạy dưới CSP chặt (vite preview đặt đúng chuỗi của Caddyfile): bị chặn gì cũng là lỗi.
  page.on('console', (m) => m.type() === 'error' && /Content Security Policy/i.test(m.text()) && add(`CSP ${where}: ${m.text().slice(0, 200)}`, ''));
  page.on('pageerror', (e) => add(`LỖI TRANG ${where}: ${String(e.message).slice(0, 160)}`, e.stack?.split('\n').slice(0, 4).join(' | ')));
  page.on('response', (r) => {
    pending = Math.max(0, pending - 1);
    // Trợ lý AI tắt (không có khóa dịch vụ) trả 503: đúng thiết kế, không tính lỗi.
    if (r.status() === 503 && r.url().includes('/api/v1/agent/ask')) return;
    if (r.url().includes('/api/v1/') && r.status() >= 500) add(`LỖI MÁY CHỦ ${r.status()} ${where}: ${r.request().method()} ${r.url().split('/api/v1')[1].split('?')[0]}`, '');
  });
  const settle = async () => {
    const t0 = Date.now();
    await page.waitForTimeout(150);
    while (Date.now() - t0 < 5000) {
      if (pending === 0) {
        await page.waitForTimeout(250);
        if (pending === 0) break;
      }
      await page.waitForTimeout(100);
    }
  };
  const blank = async (label) => {
    const [t, crash] = await page.evaluate(() => {
      const s = document.getElementById('root')?.innerText.trim() ?? '';
      return [s.length, s.includes('Màn này gặp lỗi') ? (document.querySelector('[role=alert] code')?.textContent ?? '') : null];
    });
    if (t < 3) add(`TRẮNG MÀN ${label}`, '');
    if (crash !== null) add(`MÀN VĂNG LỖI ${label}: ${crash.slice(0, 160)}`, '');
    return t < 3 || crash !== null;
  };
  const go = async (p) => {
    await page.evaluate((u) => (location.hash = '#' + u), p);
    await settle();
  };
  /** Gõ vào mọi ô, chọn lần lượt các lựa chọn, tick các ô trong vùng `scope` (không bấm Lưu). */
  const fillForm = async (scope, label) => {
    const els = await page.$$(`${scope} input, ${scope} select, ${scope} textarea`);
    for (const el of els.slice(0, 30)) {
      if (!(await el.isVisible().catch(() => false)) || !(await el.isEnabled().catch(() => false))) continue;
      const info = await el.evaluate((e) => ({ tag: e.tagName, type: e.type, n: e.tagName === 'SELECT' ? e.options.length : 0, ph: e.placeholder || e.getAttribute('aria-label') || e.name || '' }));
      const what = `${label} → ô "${info.ph || info.type}"`;
      where = what;
      try {
        if (info.tag === 'SELECT') {
          for (let i = 0; i < Math.min(info.n, 6); i++) {
            await el.selectOption({ index: i }, { timeout: 1500 });
            await settle();
            if (await blank(`${what} chọn lựa chọn ${i + 1}`)) return true;
          }
        } else if (info.type === 'checkbox' || info.type === 'radio') {
          await el.click({ timeout: 1500 });
        } else if (['file', 'hidden', 'submit', 'button'].includes(info.type)) {
          continue;
        } else {
          const v = { number: '12', date: '2026-12-09', month: '2026-12', tel: '0900000000', 'datetime-local': '2026-12-09T08:00', time: '08:00' }[info.type] ?? 'Thử 12';
          await el.fill(v, { timeout: 1500 });
        }
      } catch {
        continue;
      }
      await settle();
      if (await blank(what)) return true;
    }
    return false;
  };
  // W51 vòng 7 (5.10): AXE=1 thì chạy axe-core trên mỗi màn (sau khi tải xong), lỗi mức nghiêm trọng (critical, serious) tính là lỗi.
  // Nạp axe bằng evaluate (không phải thẻ <script> chèn thêm) nên trang vẫn chạy đúng CSP chặt.
  const axeSrc = process.env.AXE ? readFileSync(require.resolve('axe-core/axe.min.js', { paths: [join(ROOT, 'apps/web')] }), 'utf8') : '';
  let axeScreens = 0;
  const axeScan = async (label) => {
    if (!axeSrc) return;
    if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axeSrc);
    const run = () => page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
      return r.violations.filter((x) => x.impact === 'critical' || x.impact === 'serious').map((x) => ({ id: x.id, impact: x.impact, help: x.help, n: x.nodes.length, el: x.nodes[0]?.target?.join(' ') ?? '' }));
    });
    // Màu đang chuyển dần (hiệu ứng 0,2 giây) có thể đo nhầm: thấy lỗi thì chờ hiệu ứng xong, đo lại, chỉ tính lỗi còn ở lần sau.
    let v = await run();
    if (v.length) {
      await page.waitForTimeout(800);
      const again = await run();
      v = v.filter((x) => again.some((y) => y.id === x.id && y.el === x.el));
    }
    axeScreens++;
    for (const x of v) add(`TIẾP CẬN (${x.impact}) ${x.id} ở ${label}: ${x.help}`, `${x.n} chỗ, vd. ${x.el}`);
  };
  await page.goto(`${WEB}/#/`);
  await settle();
  let n = 0;
  for (const p of pages) {
    where = p;
    await go(p);
    if (await blank(`khi mở ${p}`)) {
      await page.goto(`${WEB}/#/`);
      await settle();
      continue;
    }
    if (process.env.GO_O && (await fillForm('main', `${p} (gõ ô trên màn)`))) {
      await page.goto(`${WEB}/#/`);
      await settle();
      continue;
    }
    await go(p);
    await axeScan(p);
    // Bấm thử: tab, dòng bảng, nút mở phiếu (+ Thêm …), mục lọc.
    const targets = await page.$$eval('main button, main tbody tr, main [role=tab], main a[href^="#/"]', (els, skip) => {
      const re = new RegExp(skip, 'i');
      const out = [];
      els.forEach((el, i) => {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || el.disabled) return;
        const t = (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40);
        if (el.tagName === 'BUTTON' && (re.test(t) || el.type === 'submit')) return;
        out.push({ i, t, tag: el.tagName });
      });
      return out;
    }, SKIP.source);
    const seen = new Set();
    let clicks = 0;
    for (const tg of targets) {
      const sig = `${tg.tag}:${tg.tag === 'TR' ? 'dòng' : tg.t}`;
      if (seen.has(sig) || clicks >= MAX_CLICKS) continue;
      seen.add(sig);
      clicks++;
      where = `${p} → bấm ${tg.tag === 'TR' ? 'dòng bảng' : `"${tg.t}"`}`;
      const el = (await page.$$('main button, main tbody tr, main [role=tab], main a[href^="#/"]'))[tg.i];
      if (!el) continue;
      await el.click({ timeout: 2000 }).catch(() => undefined);
      await settle();
      n++;
      if (await blank(where)) {
        await page.goto(`${WEB}/#${p}`);
        await settle();
        continue;
      }
      if (process.env.GO_O && (await page.$('[role=dialog]'))) {
        if (await fillForm('[role=dialog]', `${where} (phiếu)`)) {
          await page.goto(`${WEB}/#${p}`);
          await settle();
          continue;
        }
      }
      await page.keyboard.press('Escape').catch(() => undefined);
      const h = await page.evaluate(() => location.hash);
      if (h !== '#' + p) await go(p);
    }
    process.stdout.write(`\r${pages.indexOf(p) + 1}/${pages.length} màn, ${n} lần bấm`);
  }
  await browser.close();
  await pool.end();
  const out = process.env.BAO_CAO || 'w43-bam-het.txt';
  writeFileSync(out, loi.size ? [...loi].map(([k, v], i) => `${i + 1}. ${k}${v ? `\n     ${v}` : ''}`).join('\n') + '\n' : 'Không có lỗi.\n');
  console.log(`\n${loi.size} lỗi → ${out}${axeSrc ? ` (axe đã quét ${axeScreens} màn)` : ''}`);
  // W51 vòng 5 (tiêu chí 7.5): CI đặt STRICT=1, có lỗi thì đỏ (in luôn báo cáo vào log).
  if (process.env.STRICT && loi.size) {
    console.log(readFileSync(out, 'utf8'));
    process.exit(1);
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
