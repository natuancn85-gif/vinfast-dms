/**
 * W43 (anh báo "vào một số menu bị trắng xóa"): mở web từ máy khác qua wifi (http://192.168.x.x, không https)
 * thì trình duyệt TẮT `crypto.randomUUID` (chỉ có ở localhost / https) → mọi màn tạo mã phiếu lúc mở bị văng, trắng màn.
 * Bù lại bằng `crypto.getRandomValues` (có sẵn cả khi không https). Phải import đầu tiên ở main.tsx.
 */
function uuidV4(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

if (typeof crypto !== 'undefined' && typeof crypto.randomUUID !== 'function') {
  Object.defineProperty(crypto, 'randomUUID', { value: uuidV4, configurable: true, writable: true });
}

export {};
