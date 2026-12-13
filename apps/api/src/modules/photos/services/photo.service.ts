import { and, eq, sql } from 'drizzle-orm';
import { photos, type Db } from '@vin/db';
import { DomainError } from '../../../common/domain-error.js';

export const MAX_PHOTO_BYTES = 6 * 1024 * 1024;
/** Kiểm tra 13/12 (vòng 7, lỗi 8): mỗi người tối đa số ảnh / tài liệu tải lên trong 24 giờ (ảnh lưu trong CSDL: tải vô hạn làm đầy đĩa, hỏng sao lưu). */
export const MAX_PHOTOS_PER_DAY = Number(process.env.PHOTOS_PER_DAY) > 0 ? Number(process.env.PHOTOS_PER_DAY) : 300;

/** Nhận diện ảnh theo mấy byte đầu (không tin tên file / header người gửi). */
export function sniffImage(b: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' | null {
  // W24: tài liệu chương trình VinFast thường là PDF.
  if (b.length > 4 && String.fromCharCode(...b.slice(0, 5)) === '%PDF-') return 'application/pdf';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

export const photoRef = (id: string) => `photo:${id}`;

export async function savePhoto(db: Db, p: { branchId: string; userId: string; bytes: Uint8Array }) {
  if (!p.bytes.length) throw new DomainError('PHOTO_EMPTY', 'Chưa có ảnh.');
  if (p.bytes.length > MAX_PHOTO_BYTES) throw new DomainError('PHOTO_TOO_BIG', 'Ảnh quá 6 MB.');
  const mime = sniffImage(p.bytes);
  if (!mime) throw new DomainError('PHOTO_NOT_IMAGE', 'Chỉ nhận ảnh JPG, PNG, WEBP hoặc file PDF.');
  const used = await db.execute<{ n: number }>(sql`select count(*)::int n from photos where created_by = ${p.userId}::uuid and created_at > now() - interval '24 hours'`);
  if ((used.rows[0]?.n ?? 0) >= MAX_PHOTOS_PER_DAY) throw new DomainError('PHOTO_TOO_MANY', `Bạn đã tải ${MAX_PHOTOS_PER_DAY} ảnh trong 24 giờ qua. Mai tải tiếp, hoặc báo quản lý.`, 429);
  const [r] = await db.insert(photos).values({ branchId: p.branchId, mime, size: p.bytes.length, content: Buffer.from(p.bytes), createdBy: p.userId }).returning({ id: photos.id });
  return { id: r!.id, ref: photoRef(r!.id), mime, size: p.bytes.length };
}

export async function readPhoto(db: Db, branchId: string, id: string) {
  const [r] = await db.select().from(photos).where(and(eq(photos.id, id), eq(photos.branchId, branchId)));
  if (!r) throw new DomainError('PHOTO_NOT_FOUND', 'Không tìm thấy ảnh.', 404);
  return r;
}
