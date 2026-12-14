/**
 * W46 (anh dặn): tên màu xe tô đúng màu đó cho dễ nhìn: đen chữ đen, đỏ chữ đỏ, xanh chữ xanh…
 * Đoán màu từ tên (tiếng Việt hoặc tiếng Anh trong ngoặc, VD "Xanh lá (Marble Green)"). Màu sáng (trắng, vàng, bạc) chữ vẫn để tối, chỉ chấm màu.
 */
const RULES: [RegExp, string, boolean?][] = [
  [/trắng|white|pearl/i, '#ffffff', true],
  // W48: đen dùng màu chữ chính (đen ở giao diện sáng, trắng ở giao diện tối) để không mất chữ trên nền tối.
  [/đen|black|matt?e? black/i, '#111111', true],
  [/đỏ|red|candy/i, '#c62828'],
  [/xanh dương|xanh da trời|xanh lam|blue|navy|cyan/i, '#1565c0'],
  [/xanh|green|olive|mint/i, '#2e7d32'],
  [/xám|ghi|grey|gray|bạc|silver|titan/i, '#616161'],
  [/vàng|yellow|gold/i, '#f2c200', true],
  [/cam|orange/i, '#e65100'],
  [/hồng|pink/i, '#c2185b'],
  [/tím|purple|violet/i, '#6a1b9a'],
  [/nâu|brown|be\b|beige|kem|cream/i, '#795548'],
];

/** Mã màu (dot) và màu chữ cho một tên màu xe; không đoán được thì null. */
export function colorOf(name: string | null | undefined): { dot: string; text: string | undefined } | null {
  if (!name) return null;
  for (const [re, hex, light] of RULES) if (re.test(name)) return { dot: hex, text: light ? undefined : hex };
  return null;
}

/** Tên màu xe kèm chấm màu, chữ tô màu. */
export function CarColor({ name, children }: { name: string | null | undefined; children?: React.ReactNode }) {
  const c = colorOf(name);
  return (
    <span className="car-color" style={c?.text ? { color: c.text } : undefined}>
      {c && <span className="car-color__dot" aria-hidden style={{ background: c.dot }} />}
      {children ?? name}
    </span>
  );
}
