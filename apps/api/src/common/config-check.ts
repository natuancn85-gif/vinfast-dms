/**
 * W51 vòng 7 (tiêu chí 1.29): máy chủ thật (NODE_ENV=production) không khởi động khi cấu hình thiếu hoặc yếu.
 * Trả danh sách câu lỗi tiếng Việt; rỗng = được chạy. main.ts in ra rồi thoát mã 1.
 */
type Env = Record<string, string | undefined>;

/** Mật khẩu / khóa hay bị để nguyên từ ví dụ. */
const WEAK = new Set(['vin', 'postgres', 'password', 'matkhau', '123456', '12345678', 'changeme', 'secret', 'admin', 'test', 'vin-dms']);

function weakSecret(v: string) {
  // Một ký tự lặp (ssss…), hoặc ít hơn 8 ký tự khác nhau: đoán được.
  return new Set(v).size < 8 || WEAK.has(v.toLowerCase());
}

export function productionConfigProblems(env: Env = process.env): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const out: string[] = [];
  const auth = env.AUTH_SECRET ?? '';
  if (auth.length < 32) out.push('AUTH_SECRET thiếu hoặc ngắn hơn 32 ký tự. Tạo: openssl rand -hex 32, ghi vào deploy/.env.');
  else if (weakSecret(auth)) out.push('AUTH_SECRET quá dễ đoán (ký tự lặp / từ mẫu). Tạo lại: openssl rand -hex 32.');

  const dataKey = env.DATA_KEY ?? '';
  if (!dataKey)
    out.push('DATA_KEY chưa đặt (khóa mã hóa CCCD). Máy mới: openssl rand -hex 32. Máy đang chạy đã có dữ liệu: đặt DATA_KEY đúng bằng AUTH_SECRET hiện tại (khóa cũ), không đổi về sau.');
  else if (dataKey.length < 32) out.push('DATA_KEY ngắn hơn 32 ký tự.');
  else if (weakSecret(dataKey)) out.push('DATA_KEY quá dễ đoán. Tạo: openssl rand -hex 32 (máy đã có dữ liệu thì không đổi khóa, hỏi người hỗ trợ).');

  const url = env.DATABASE_URL ?? '';
  if (!url) out.push('DATABASE_URL chưa đặt.');
  else {
    let pw = '';
    try {
      pw = decodeURIComponent(new URL(url).password);
    } catch {
      out.push('DATABASE_URL viết sai dạng (postgres://người:mật-khẩu@máy:5432/tên-csdl).');
    }
    if (pw !== '' || url.includes('@')) {
      if (pw.length < 12) out.push('Mật khẩu CSDL (POSTGRES_PASSWORD) ngắn hơn 12 ký tự.');
      else if (weakSecret(pw)) out.push('Mật khẩu CSDL là mật khẩu mặc định / dễ đoán. Đổi POSTGRES_PASSWORD (openssl rand -hex 16).');
    }
  }
  if (env.REQUIRE_2FA === '0') out.push('REQUIRE_2FA=0 chỉ dùng trên máy thử dữ liệu giả; máy thật phải bật mã 2 bước (xóa dòng này trong .env).');
  return out;
}
