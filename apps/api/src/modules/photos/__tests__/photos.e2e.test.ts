/** Ảnh: tải lên (chỉ nhận ảnh thật), đọc lại cùng chi nhánh, chi nhánh khác không đọc được. */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';
import { sniffImage } from '../services/photo.service.js';

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));

describe('nhận diện ảnh', () => {
  it('theo byte đầu, không theo tên', () => {
    expect(sniffImage(PNG)).toBe('image/png');
    expect(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg');
    expect(sniffImage(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
  });
});

describe.skipIf(!TEST_DB_URL)('ảnh qua HTTP', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, branch] of [
      ['ktvgia', env.hb.branchId],
      ['ktvkhac', env.kb.branchId],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'manager'`, [u.rows[0].id, branch]);
    }
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['ktvgia', 'ktvkhac']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });
  const up = async (bytes: Uint8Array, name: string) => {
    const fd = new FormData();
    fd.append('file', new Blob([bytes]), name);
    const r = await fetch(`${base}/photos`, { method: 'POST', headers: { authorization: `Bearer ${tokens.ktvgia}`, 'x-branch-id': env.hb.branchId }, body: fd });
    return { status: r.status, body: (await r.json()) as any };
  };

  it('tải ảnh PNG → photo:<id>; đọc lại đúng byte; chi nhánh khác 404; file không phải ảnh bị từ chối', async () => {
    const r = await up(PNG, 'a.png');
    expect(r.status).toBe(201);
    expect(r.body.ref).toBe(`photo:${r.body.id}`);
    const g = await fetch(`${base}/photos/${r.body.id}`, { headers: { authorization: `Bearer ${tokens.ktvgia}`, 'x-branch-id': env.hb.branchId } });
    expect(g.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await g.arrayBuffer())).toEqual(PNG);
    const other = await fetch(`${base}/photos/${r.body.id}`, { headers: { authorization: `Bearer ${tokens.ktvkhac}`, 'x-branch-id': env.kb.branchId } });
    expect(other.status).toBe(404);
    const bad = await up(new TextEncoder().encode('<svg onload=alert(1)>'), 'x.png');
    expect([bad.status, bad.body.code]).toEqual([400, 'PHOTO_NOT_IMAGE']);
  });
});
