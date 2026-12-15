/**
 * W42 (anh dặn): "kiểm tra lại phân quyền 110 ô trên máy thật: tick mà lỗi, không tick mà vẫn làm được".
 * Chạy trên BẢN ĐÃ CÀI (API + web đóng gói) với DỮ LIỆU GIẢ, trình duyệt Chrome thật (không màn hình).
 *
 * Mỗi lượt: chủ (qua API) đặt vai trò chỉ có 1 ô (kèm các ô bắt buộc), rồi nhân viên giả đăng nhập web và:
 *  1. Đọc menu: mục nào hiện / ẩn so với ô đang có.
 *  2. Mở MỌI màn (cả màn có mã, dùng mã thật): không có ô → phải báo "chưa có quyền"; có ô → màn mở được,
 *     không bị máy chủ chặn khi tải dữ liệu (tick mà lỗi), không lỗi 500, không lỗi trang.
 *  3. Không tick "SĐT khách" mà chữ trên màn có số điện thoại khách đầy đủ → lộ.
 * Thêm 5 nhân viên mẫu. Lỗi ghi ra BAO_CAO (mặc định ./w42-phan-quyen.txt).
 *
 * Cần: DATABASE_URL (CSDL của bản cài, dữ liệu giả), WEB_URL (vd http://localhost:4174), PW (đường dẫn playwright / playwright-core).
 * Tự tạo tài khoản chủ giả và nhân viên giả, mật khẩu giả. KHÔNG chạy trên máy chủ thật.
 */
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const ROOT = join(__dirname, '../../..');
const WEB = process.env.WEB_URL || 'http://localhost:4174';
const API = `${WEB}/api/v1`;
const { addSession, loginCookie } = require('./phien.cjs');
const PASS = 'matkhau-gia-42ui';
const GUARD_MSG = 'Bạn không có quyền làm việc này ở chi nhánh này';
const NOT_ALLOWED = 'chưa có quyền làm việc này';
const WORKERS = Number(process.env.WORKERS || 4);
const ONLY = process.env.CHI_O ? process.env.CHI_O.split(',') : null;

const { chromium } = require(process.env.PW || 'playwright');
const pg = require(join(ROOT, 'apps/api/node_modules/pg'));

/** Màn hình (đường dẫn + ô) đọc từ ROUTES trong App.tsx; menu đọc từ menu.ts. */
function readScreens() {
  const s = readFileSync(join(ROOT, 'apps/web/src/App.tsx'), 'utf8');
  const out = [];
  for (const m of s.matchAll(/\{\s*pattern:\s*'([^']+)'(?:,\s*perm:\s*(\[[^\]]*\]|'[^']*'))?/g)) {
    const perm = m[2] ? [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]) : null;
    out.push({ pattern: m[1], perm });
  }
  return out;
}
function readMenu() {
  const s = readFileSync(join(ROOT, 'apps/web/src/menu.ts'), 'utf8');
  return [...s.matchAll(/\{\s*path:\s*'([^']+)',\s*label:\s*'([^']+)',\s*perm:\s*(\[[^\]]*\]|'[^']*')/g)].map((m) => ({ path: m[1], label: m[2], perm: [...m[3].matchAll(/'([^']+)'/g)].map((x) => x[1]) }));
}

async function main() {
  const shared = await import(join(ROOT, 'packages/shared/dist/index.js'));
  const { hashPassword } = await import(join(ROOT, 'apps/api/dist/modules/platform/index.js'));
  const { PERMISSIONS, withRequires, effectivePermissions, hasPermission, BRANCH_MEMBER } = shared;
  const may = (perms, need) => need.some((n) => n === BRANCH_MEMBER || hasPermission(perms, n));

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const q = async (sql, args = []) => (await pool.query(sql, args)).rows;
  const branch = (await q(`select branch_id from vehicle_sales group by branch_id order by count(*) desc limit 1`))[0].branch_id;
  const one = async (sql) => (await q(sql, [branch]))[0]?.v;
  const real = {
    customers: await one(`select customer_id v from vehicle_sales where branch_id = $1 order by created_at desc limit 1`),
    'sales/vehicles': await one(`select id v from vehicle_sales where branch_id = $1 order by created_at desc limit 1`),
    workshop: await one(`select id v from repair_orders where branch_id = $1 order by created_at desc limit 1`),
    warranty: await one(`select id v from repair_orders where branch_id = $1 order by created_at desc limit 1`),
    transfers: await one(`select id v from transfers where from_branch_id = $1 order by created_at desc limit 1`),
    counts: await one(`select id v from stock_counts where branch_id = $1 order by created_at desc limit 1`),
    alerts: await one(`select id v from alerts where branch_id = $1 order by opened_at desc limit 1`).catch(() => null),
    claims: await one(`select id v from claim_batches where branch_id = $1 limit 1`).catch(() => null),
  };
  const phones = new Set((await q(`select phone from customers where phone is not null`)).map((r) => r.phone));
  const tag = Date.now().toString(36).slice(-5);

  // Chủ giả.
  const ownerRole = (await q(`select id from roles where code = 'owner'`))[0].id;
  const ownerName = `chu_ui_${tag}`;
  const u = await q(`insert into users (username, full_name, password_hash, must_change_password) values ($1, 'Chủ thử giao diện (giả)', $2, false) returning id`, [ownerName, await hashPassword(PASS)]);
  await q(`insert into user_branch_roles values ($1, $2, $3)`, [u[0].id, branch, ownerRole]);
  const login = async (username) => {
    const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PASS }) });
    const j = await r.json();
    if (!j.token) throw new Error(`Đăng nhập ${username} không được: ${r.status}`);
    return j.token;
  };
  const ownerTok = await login(ownerName);
  const asOwner = async (method, path, body) => {
    const r = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${ownerTok}`, 'x-branch-id': branch, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${j?.message}`);
    return j;
  };

  const screens = readScreens();
  const menu = readMenu();
  const fill = (p) =>
    p.replace(/^\/([a-z/-]+)\/:id/, (all, base) => {
      const key = Object.keys(real).find((k) => base === k || base.startsWith(k + '/') || k === base.replace(/\/[^/]+$/, ''));
      return real[base] ? `/${base}/${real[base]}` : key && real[key] ? `/${base}/${real[key]}` : `/${base}/00000000-0000-4000-8000-000000000000`;
    }).replace(/:[A-Za-z]+/g, '00000000-0000-4000-8000-000000000000');
  const pages = screens.filter((s) => !/^\/(password|queue)$/.test(s.pattern)).map((s) => ({ ...s, url: fill(s.pattern) }));

  const lots = (ONLY ?? Object.keys(PERMISSIONS)).map((p) => ({ name: `chỉ ô ${p}`, perms: withRequires([p]) }));
  if (!ONLY)
    for (const [name, ps] of [
      ['Thủ kho kiểm mù', ['count.view', 'count.create', 'count.complete', 'transfer.receive', 'stock.view']],
      ['Bán hàng hạn chế', ['invoice.create', 'invoice.view', 'customer.view', 'customer.create', 'customer.update', 'vehicle_sale.view', 'vehicle_sale.create']],
      ['Bán hàng đầy đủ', ['invoice.create', 'invoice.view', 'customer.view', 'customer.phone', 'customer.owner', 'pos.edit_discount', 'pos.edit_seller', 'pos.edit_price']],
      ['Kế toán chỉ xem', ['product.view', 'supplier.view', 'cashbook.view', 'report.daily', 'customer_debt.view', 'supplier_debt.view']],
      ['Cố vấn dịch vụ', ['ro.view', 'ro.create', 'ro.update', 'ro.parts', 'customer.view']],
    ])
      lots.push({ name, perms: withRequires(ps) });

  const loi = new Set();
  const browser = await chromium.launch({ headless: true, ...(process.env.PW_CHANNEL !== '' ? { channel: process.env.PW_CHANNEL || 'chrome' } : {}) });
  let done = 0;

  async function worker(w) {
    const role = await asOwner('POST', '/staff/roles', { name: `ui${w} ${tag}`, permissions: ['product.view'] });
    const username = `nv_ui${w}_${tag}`;
    const nu = await asOwner('POST', '/staff/users', { username, fullName: `NV thử giao diện ${w} (giả)`, tempPassword: PASS, roles: [{ branchId: branch, roleId: role.id }] });
    await q(`update users set must_change_password = false where id = $1`, [nu.id]);
    while (lots.length) {
      const lot = lots.shift();
      await asOwner('PUT', `/staff/roles/${role.id}`, { name: `ui${w} ${tag}`, permissions: lot.perms });
      const eff = effectivePermissions(lot.perms);
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      await addSession(ctx, WEB, (await loginCookie(API, username, PASS)).refresh);
      await ctx.addInitScript((b) => localStorage.setItem('vin.branch', b), branch);
      const page = await ctx.newPage();
      let pending = 0;
      let cur = '';
      page.on('request', (r) => r.url().includes('/api/') && pending++);
      const fin = () => (pending = Math.max(0, pending - 1));
      page.on('requestfailed', fin);
      page.on('pageerror', (e) => loi.add(`LỖI TRANG: màn ${cur} — ${String(e.message).slice(0, 120)} [${lot.name}]`));
      page.on('response', async (r) => {
        fin();
        if (!r.url().includes('/api/v1/')) return;
        const api = r.url().split('/api/v1')[1].split('?')[0];
        if (r.status() >= 500) loi.add(`LỖI MÁY CHỦ ${r.status()}: màn ${cur} gọi ${r.request().method()} ${api} [${lot.name}]`);
        if (r.status() === 403) {
          const j = await r.json().catch(() => null);
          if (j?.message === GUARD_MSG) loi.add(`TICK MÀ LỖI: màn ${cur} mở được nhưng gọi ${r.request().method()} ${api.replace(/[0-9a-f-]{36}/g, ':id')} bị chặn [${lot.name}]`);
        }
      });
      const settle = async () => {
        const t0 = Date.now();
        await page.waitForTimeout(150);
        while (Date.now() - t0 < 6000) {
          if (pending === 0) {
            await page.waitForTimeout(200);
            if (pending === 0) break;
          }
          await page.waitForTimeout(100);
        }
      };
      await page.goto(`${WEB}/#/`);
      await page.waitForSelector('nav.w-menu', { timeout: 15000 }).catch(() => loi.add(`Không vào được trang đầu [${lot.name}]`));
      await settle();
      // 1. Menu.
      const shown = new Set(await page.$$eval('nav.w-menu a[role=menuitem]', (as) => as.map((a) => a.getAttribute('href') || '')));
      const shownPaths = new Set([...shown].map((h) => h.replace(/^#/, '')));
      for (const m of menu) {
        const want = may(eff, m.perm);
        const has = shownPaths.has(m.path);
        if (want && !has) loi.add(`TICK MÀ KHÔNG THẤY MENU: "${m.label}" (${m.path}) [${lot.name}]`);
        if (!want && has) loi.add(`LỖ HỔNG MENU: không có ô mà vẫn hiện "${m.label}" (${m.path}) [${lot.name}]`);
      }
      let nBlocked = 0;
      let nPhone = 0;
      // 2 + 3. Mở từng màn.
      for (const pg2 of pages) {
        cur = pg2.pattern;
        await page.evaluate((u) => (location.hash = '#' + u), pg2.url);
        await settle();
        const text = await page.evaluate(() => document.querySelector('main')?.innerText ?? document.body.innerText);
        const want = !pg2.perm || may(eff, pg2.perm);
        const blocked = text.includes(NOT_ALLOWED);
        if (want && blocked) loi.add(`TICK MÀ KHÔNG MỞ ĐƯỢC MÀN: ${pg2.pattern} [${lot.name}]`);
        if (blocked) nBlocked++;
        nPhone += (text.match(/0\d{2}\*\*\*\d{3}|0\d{9,10}/g) || []).length;
        if (!want && !blocked) loi.add(`LỖ HỔNG MÀN: không có ô mà mở được ${pg2.pattern} [${lot.name}]`);
        if (!hasPermission(eff, 'customer.phone')) {
          const leak = (text.match(/0\d{9,10}/g) || []).find((x) => phones.has(x));
          if (leak) loi.add(`LỘ SĐT KHÁCH TRÊN MÀN: ${pg2.pattern} hiện số đầy đủ khi không tick "SĐT khách" [${lot.name}]`);
        }
      }
      if (process.env.DEBUG) console.log(`\n[${lot.name}] menu hiện ${shownPaths.size}: ${[...shownPaths].join(' ')} | màn bị chặn ${nBlocked}/${pages.length} | số ĐT thấy ${nPhone}`);
      await ctx.close();
      done++;
      process.stdout.write(`\r${done} lượt xong`);
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, (_, i) => worker(i + 1)));
  await browser.close();
  await pool.end();
  const out = process.env.BAO_CAO || 'w42-phan-quyen.txt';
  writeFileSync(out, loi.size ? [...loi].sort().map((x, i) => `${i + 1}. ${x}`).join('\n') + '\n' : 'Không có lỗi.\n');
  console.log(`\n${loi.size} lỗi → ${out}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
