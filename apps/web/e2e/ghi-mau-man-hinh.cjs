/**
 * W51 vòng 7 (7.10): ghi lại dữ liệu mẫu cho test `w51-man-hinh.test.tsx` (mở mọi màn). CHỈ chạy trên CSDL thử dữ liệu giả.
 * Cần: API + web (vite preview) đang chạy, DATABASE_URL của CSDL đó, playwright.
 *   DATABASE_URL=postgres://vin:vin@localhost:5432/vin_e2e node apps/web/e2e/ghi-mau-man-hinh.cjs
 */
const { writeFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const ROOT = join(__dirname, '../../..');
const WEB = process.env.WEB_URL || 'http://localhost:4174', API = `${WEB}/api/v1`;
const { addSession, loginCookie } = require(join(ROOT, 'apps/web/e2e/phien.cjs'));
const { chromium } = require('playwright');
const pg = require(join(ROOT, 'apps/api/node_modules/pg'));
(async () => {
  const { hashPassword } = await import(join(ROOT, 'apps/api/dist/modules/platform/index.js'));
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const q = async (s, a = []) => (await pool.query(s, a)).rows;
  const branch = (await q(`select id from branches where dms_dealer_code = $1`, [process.env.DEALER || 'N64703']))[0].id;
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
  const owner = (await q(`select id from roles where code = 'owner'`))[0].id;
  const u = await q(`insert into users (username, full_name, password_hash, must_change_password) values ($1, 'Chủ giả', $2, false) returning id`, [`mau_${tag}`, await hashPassword('matkhau-gia-43')]);
  await q(`insert into user_branch_roles values ($1, $2, $3)`, [u[0].id, branch, owner]);
  const sess = await loginCookie(API, `mau_${tag}`, 'matkhau-gia-43');
  const app = readFileSync(join(ROOT, 'apps/web/src/App.tsx'), 'utf8');
  const pats = [...new Set([...app.matchAll(/pattern:\s*'([^']+)'/g)].map((m) => m[1]))];
  const fill = (p) => p.replace(/^\/([a-z/-]+?)\/:[A-Za-z]+$/, (all, base) => { const k = Object.keys(ids).find((x) => base === x || base.startsWith(x)); return `/${base}/${(k && ids[k]) || '00000000-0000-4000-8000-000000000000'}`; });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await addSession(ctx, WEB, sess.refresh);
  await ctx.addInitScript((b) => localStorage.setItem('vin.branch', b), branch);
  const page = await ctx.newPage();
  const out = {};
  page.on('response', async (r) => {
    const url = r.url(); if (!url.includes('/api/v1/') || r.request().method() !== 'GET' || r.status() !== 200) return;
    const ct = r.headers()['content-type'] || ''; if (!ct.includes('json')) return;
    const p = url.split('/api/v1')[1].split('?')[0];
    try { const j = await r.json(); if (!(p in out)) out[p] = j; } catch {}
  });
  const routes = {};
  for (const pat of pats) { const p = pat.includes(':') ? fill(pat) : pat; routes[pat] = p; await page.goto(`${WEB}/#${p}`); await page.waitForTimeout(900); }
  // Mỗi danh sách giữ 3 dòng; bỏ mọi trường token / mật khẩu / băm.
  const trim = (v) => (Array.isArray(v) ? v.slice(0, 3).map(trim) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !/token|hash|secret|password/i.test(k)).map(([k, x]) => [k, trim(x)])) : v);
  writeFileSync(join(ROOT, 'apps/web/src/__tests__/mau/man-hinh.json'), JSON.stringify({ routes, api: trim(out) }));
  console.log(`Ghi ${Object.keys(out).length} đường dẫn API, ${Object.keys(routes).length} màn.`);
  await browser.close(); await pool.end();
})();
