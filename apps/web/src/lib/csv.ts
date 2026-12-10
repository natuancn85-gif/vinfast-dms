/**
 * W44 vòng 1 (Gemini): một ô CSV an toàn khi mở bằng Excel.
 * Ô bắt đầu bằng = + - @ (hoặc tab, xuống dòng) Excel coi là công thức → ai gõ "=HYPERLINK(...)" vào tên hàng / ghi chú
 * có thể cài bẫy vào file xuất. Thêm dấu ' phía trước để Excel hiện nguyên chữ. Số âm thường ("-1000") giữ nguyên.
 */
export function csvCell(v: string): string {
  const s = /^[=+\-@\t\r]/.test(v) && !/^-\d+(\.\d+)?$/.test(v) ? `'${v}` : v;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
