/** W27: đọc mã QR trên ảnh (ảnh căn cước tải lên). Có BarcodeDetector (Chrome) thì dùng, không thì @zxing. Không thấy mã → null. */
export async function readQrFromImage(file: File): Promise<string | null> {
  const BD = (window as unknown as { BarcodeDetector?: new (o?: unknown) => { detect: (v: ImageBitmap) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
  if (BD && typeof createImageBitmap === 'function') {
    try {
      const r = await new BD({ formats: ['qr_code'] }).detect(await createImageBitmap(file));
      if (r[0]?.rawValue) return r[0].rawValue;
    } catch {
      /* thử cách dưới */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const { BrowserQRCodeReader } = await import('@zxing/browser');
    // 3 = DecodeHintType.TRY_HARDER của @zxing/library (gói này không khai trực tiếp).
    const reader = new BrowserQRCodeReader(new Map([[3, true]]) as never);
    const img = new Image();
    img.src = url;
    await img.decode();
    // Ảnh chụp điện thoại rất to (4000px): thử ảnh gốc rồi thu nhỏ dần, mã QR nhỏ trên ảnh lớn dễ đọc hơn khi thu nhỏ.
    for (const max of [0, 1600, 1000, 700]) {
      const k = max && Math.max(img.naturalWidth, img.naturalHeight) > max ? max / Math.max(img.naturalWidth, img.naturalHeight) : 1;
      if (max && k === 1) continue;
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      try {
        const t = reader.decodeFromCanvas(c).getText();
        if (t) return t;
      } catch {
        /* thử cỡ khác */
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** QR trên CCCD gắn chip: "số CCCD|số CMND cũ|họ tên|ngày sinh|giới tính|địa chỉ|ngày cấp". */
export const looksLikeCccdQr = (s: string) => /^\d{12}\|/.test(s.trim());
