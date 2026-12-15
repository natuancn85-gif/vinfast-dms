/**
 * W51 vòng 7 (tiêu chí 3.15): CI chặn câu nguy hiểm trong migration (chạy trong pnpm test).
 * Cấm: DROP (bảng, cột, chỉ mục, ràng buộc, kiểu…), đổi kiểu cột, đổi tên, SET NOT NULL, thêm cột NOT NULL không có DEFAULT,
 * DELETE / TRUNCATE (xóa dữ liệu). Lý do: migration chỉ thêm, mã bản cũ phải chạy được trên CSDL mới (lùi bản an toàn).
 * Câu thật sự cần (hiếm): đặt dòng chú thích `-- an-toan: <lý do>` ngay trong câu đó, người duyệt PR đọc lý do.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(import.meta.dirname, '../../../../../packages/db/migrations');

/** Migration đã gộp từ trước luật này (chỉ bỏ chỉ mục để thay bằng chỉ mục mới, không mất dữ liệu). */
const BASELINE: Record<string, string> = {
  '0020_canh_bao_theo_chi_nhanh.sql': 'đổi chỉ mục duy nhất cảnh báo sang theo chi nhánh (tạo lại ngay sau)',
  '0039_w45_huy_phieu_nhan_tiep.sql': 'đổi chỉ mục duy nhất dòng nhận DO (tạo lại có điều kiện)',
};

const RULES: [RegExp, string][] = [
  [/\bdrop\s+(table|column|index|constraint|type|schema|view|materialized|sequence|trigger|function)\b/i, 'DROP (xóa bảng / cột / chỉ mục / ràng buộc…)'],
  [/\balter\s+column\s+"?\w+"?\s+(set\s+data\s+)?type\b/i, 'đổi kiểu cột'],
  [/\brename\s+(to|column)\b/i, 'đổi tên'],
  [/\bset\s+not\s+null\b/i, 'SET NOT NULL trên cột đã có'],
  [/\badd\s+column\s+"?\w+"?(?![^;]*\bdefault\b)[^;]*\bnot\s+null\b/i, 'thêm cột NOT NULL không có DEFAULT'],
  [/\bdelete\s+from\b/i, 'DELETE (xóa dữ liệu)'],
  [/\btruncate\b/i, 'TRUNCATE (xóa dữ liệu)'],
];

/** Câu SQL của một file (bỏ chú thích để luật không bắt nhầm chữ trong chú thích). */
function statements(sql: string) {
  return sql.split('--> statement-breakpoint').map((s) => ({ raw: s, code: s.replace(/--.*$/gm, '') }));
}

export function migrationProblems(name: string, sql: string): string[] {
  const out: string[] = [];
  for (const s of statements(sql)) {
    if (/--\s*an-toan:\s*\S/.test(s.raw)) continue;
    for (const [re, what] of RULES) if (re.test(s.code)) out.push(`${name}: ${what} — ${s.code.trim().split('\n')[0]!.slice(0, 120)}`);
  }
  return out;
}

describe('migration an toàn', () => {
  it('luật bắt đúng câu nguy hiểm, cho qua câu chỉ thêm', () => {
    expect(migrationProblems('x', 'ALTER TABLE "a" DROP COLUMN "b";')).toHaveLength(1);
    expect(migrationProblems('x', 'ALTER TABLE "a" ALTER COLUMN "b" SET DATA TYPE text;')).toHaveLength(1);
    expect(migrationProblems('x', 'ALTER TABLE "a" ADD COLUMN "b" text NOT NULL;')).toHaveLength(1);
    expect(migrationProblems('x', 'DELETE FROM "a";')).toHaveLength(1);
    expect(migrationProblems('x', 'ALTER TABLE "a" RENAME COLUMN "b" TO "c";')).toHaveLength(1);
    expect(migrationProblems('x', 'ALTER TABLE "a" ADD COLUMN "b" text NOT NULL DEFAULT \'\';')).toEqual([]);
    expect(migrationProblems('x', 'ALTER TABLE "a" ADD COLUMN "b" text;--> statement-breakpoint\nCREATE INDEX "i" ON "a" ("b");')).toEqual([]);
    expect(migrationProblems('x', '-- an-toan: chỉ mục tạo lại ngay sau\nDROP INDEX "i";')).toEqual([]);
    expect(migrationProblems('x', '-- không DROP gì cả\nALTER TABLE "a" ADD COLUMN "b" text;')).toEqual([]);
  });

  it('mọi migration (trừ danh sách cũ có lý do) không có câu nguy hiểm', () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
    expect(files.length).toBeGreaterThan(40);
    const problems = files.filter((f) => !BASELINE[f]).flatMap((f) => migrationProblems(f, readFileSync(join(DIR, f), 'utf8')));
    expect(problems).toEqual([]);
    // Danh sách cũ không được dài thêm, và file trong danh sách phải còn tồn tại.
    for (const f of Object.keys(BASELINE)) expect(files).toContain(f);
  });
});
