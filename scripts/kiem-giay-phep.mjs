#!/usr/bin/env node
/**
 * W51 vòng 7 (tiêu chí 1.28): chặn thư viện CHẠY THẬT (không tính thư viện chỉ dùng khi viết / test) có giấy phép buộc mở mã
 * (GPL, AGPL, SSPL). Giấy phép kép "A OR B" được nếu có một lựa chọn cho phép. LGPL cho phép (chỉ liên kết, không sửa thư viện).
 *   pnpm licenses list --prod --json > /tmp/lic.json && node scripts/kiem-giay-phep.mjs /tmp/lic.json
 */
import { readFileSync } from 'node:fs';

const DENY = /^(A?GPL-\d(\.\d)?(-only|-or-later|\+)?|SSPL-1\.0)$/i;

/** Biểu thức SPDX đơn giản: (A OR B), A AND B. */
export function allowed(expr) {
  const e = expr.replace(/^\((.*)\)$/, '$1').trim();
  if (/\sOR\s/i.test(e)) return e.split(/\s+OR\s+/i).some((x) => allowed(x));
  if (/\sAND\s/i.test(e)) return e.split(/\s+AND\s+/i).every((x) => allowed(x));
  return !DENY.test(e);
}

const file = process.argv[2];
if (file) {
  const byLicense = JSON.parse(readFileSync(file, 'utf8'));
  const bad = Object.entries(byLicense).filter(([lic]) => !allowed(lic)).flatMap(([lic, pkgs]) => pkgs.map((p) => `${p.name}@${p.versions?.join(',') ?? p.version} (${lic})`));
  const total = Object.values(byLicense).reduce((a, v) => a + v.length, 0);
  if (bad.length) {
    console.error(`Thư viện chạy thật có giấy phép bị cấm (GPL / AGPL / SSPL):\n- ${bad.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`Giấy phép ổn: ${total} thư viện chạy thật, ${Object.keys(byLicense).length} loại giấy phép.`);
}
