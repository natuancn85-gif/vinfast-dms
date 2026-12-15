/**
 * W51 vòng 7: chuỗi băm nhật ký thao tác (1.30), băm lại mật khẩu theo tham số mới khi đăng nhập (1.32).
 */
import { randomBytes, scryptSync } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { audit } from '../services/audit.service.js';
import { verifyAuditChain } from '../services/audit-chain.js';
import { AuthService } from '../services/auth.service.js';
import { needsRehash, verifyPassword } from '../services/password.js';
import { passwordStamp } from '../services/token.js';
import { selfCheck } from '../../reports/services/self-check.service.js';

/** Băm kiểu cũ (trước vòng 7): N=16384, r=8, p=1. */
function oldHash(pw: string) {
  const salt = randomBytes(16);
  const key = scryptSync(pw.normalize('NFC'), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
}

describe.skipIf(!TEST_DB_URL)('W51 vòng 7: nhật ký chống sửa lén, nâng mức băm mật khẩu', () => {
  let env: Awaited<ReturnType<typeof freshDb>>;
  let pool: pg.Pool;

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('1.30: mỗi dòng nhật ký nối băm dòng trước, ghi song song vẫn đúng thứ tự', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => env.db.transaction((tx) => audit(tx, { actor: `nv${i}`, action: 'thu', entity: 'customers', entityId: String(i), after: { i, ten: 'Khách giả' } }))),
    );
    await pool.query(`insert into audit_log (actor, action, entity) values ('lenh-cli', 'user_create', 'users')`);
    const r = await verifyAuditChain(env.db, 7);
    expect(r.ok).toBe(true);
    expect(r.rows).toBeGreaterThanOrEqual(21);
    const rows = (await pool.query(`select seq, prev_hash, hash from audit_log order by seq`)).rows as { seq: string; prev_hash: string; hash: string }[];
    rows.forEach((x, i) => i && expect(x.prev_hash).toBe(rows[i - 1]!.hash));
    expect(r.lastHash).toBe(rows.at(-1)!.hash);
  });

  it('1.30: vẫn không sửa / xóa được qua phần mềm (trigger chỉ ghi thêm)', async () => {
    await expect(pool.query(`update audit_log set actor = 'x'`)).rejects.toThrow(/chỉ ghi thêm/);
  });

  it('1.30: sửa tay một dòng (tắt trigger) → kiểm chuỗi phát hiện, tự đối soát báo chủ', async () => {
    await pool.query(`alter table audit_log disable trigger audit_log_no_update_delete`);
    const [mid] = (await pool.query(`select id, seq from audit_log order by seq offset 5 limit 1`)).rows;
    await pool.query(`update audit_log set actor = 'nguoi-khac' where id = $1`, [mid.id]);
    await pool.query(`alter table audit_log enable trigger audit_log_no_update_delete`);
    const r = await verifyAuditChain(env.db);
    expect(r.ok).toBe(false);
    expect(r.broken).toEqual([{ seq: Number(mid.seq), id: mid.id, reason: expect.stringContaining('bị sửa') }]);
    const s = await selfCheck(env.db, env.hb.branchId);
    expect(s.issues).toBeGreaterThanOrEqual(1);
    const a = await pool.query(`select message from alerts where code = 'SELF_AUDIT_CHAIN' and branch_id = $1 and resolved_at is null`, [env.hb.branchId]);
    expect(a.rows[0].message).toContain(`dòng ${mid.seq}`);
  });

  it('1.30: xóa một dòng giữa chuỗi, hoặc chèn khi tắt trigger băm → phát hiện', async () => {
    await pool.query(`alter table audit_log disable trigger audit_log_no_update_delete`);
    const [x] = (await pool.query(`select id, seq from audit_log order by seq offset 10 limit 1`)).rows;
    await pool.query(`delete from audit_log where id = $1`, [x.id]);
    await pool.query(`alter table audit_log enable trigger audit_log_no_update_delete`);
    await pool.query(`alter table audit_log disable trigger audit_log_chain`);
    await pool.query(`insert into audit_log (actor, action, entity) values ('lén', 'x', 'users')`);
    await pool.query(`alter table audit_log enable trigger audit_log_chain`);
    const r = await verifyAuditChain(env.db);
    expect(r.broken.some((b) => b.reason.includes('Thiếu hoặc chèn'))).toBe(true);
    expect(r.broken.some((b) => b.seq === null && b.reason.includes('trigger'))).toBe(true);
  });

  it('1.32: mật khẩu băm kiểu cũ → đăng nhập đúng thì băm lại theo tham số mới, máy ghi nhớ giữ nguyên', async () => {
    const old = oldHash('matkhau-cu-gia-7');
    expect(needsRehash(old)).toBe(true);
    const u = (await pool.query(`insert into users (username, full_name, password_hash) values ('nangbam', 'Người giả', $1) returning id`, [old])).rows[0];
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'cashier'`, [u.id, env.hb.branchId]);
    await pool.query(`insert into trusted_devices (user_id, secret_hash, pin_hash, password_stamp) values ($1, 'x', $2, $3)`, [u.id, oldHash('2468'), passwordStamp(old)]);
    const auth = new AuthService(env.db, 'k'.repeat(40));

    await expect(auth.login('nangbam', 'sai-mat-khau-gia')).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    expect((await pool.query(`select password_hash from users where id = $1`, [u.id])).rows[0].password_hash).toBe(old);

    const r = await auth.login('nangbam', 'matkhau-cu-gia-7', '10.0.0.7');
    expect(r).toHaveProperty('token');
    const now = (await pool.query(`select password_hash from users where id = $1`, [u.id])).rows[0].password_hash as string;
    expect(now).toMatch(/^scrypt\$32768\$8\$3\$/);
    expect(needsRehash(now)).toBe(false);
    expect(await verifyPassword('matkhau-cu-gia-7', now)).toBe(true);
    expect((await pool.query(`select password_stamp from trusted_devices where user_id = $1`, [u.id])).rows[0].password_stamp).toBe(passwordStamp(now));
    expect((await pool.query(`select count(*)::int n from audit_log where action = 'password_rehash' and entity_id = $1`, [u.id])).rows[0].n).toBe(1);

    // Lần sau đăng nhập vẫn được, không băm lại nữa.
    await expect(auth.login('nangbam', 'matkhau-cu-gia-7', '10.0.0.7')).resolves.toHaveProperty('token');
    expect((await pool.query(`select password_hash from users where id = $1`, [u.id])).rows[0].password_hash).toBe(now);
  });
});
