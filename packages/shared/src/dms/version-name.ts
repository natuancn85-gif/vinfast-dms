/**
 * W25: đọc "Tên phiên bản" xe trên DMS (vd FELIZ_2025_HT_Marble_Green_GNW, EVO_GRAND_II_HP_Dark_Green_GNQ_VN)
 * thành Dòng xe + Màu dễ hiểu cho người bán và khách ("Feliz 2025", "Xanh lá (Marble Green)").
 *
 * Quy ước đọc được từ tên DMS: phần dòng xe viết HOA (EVO, GRAND, II, FELIZ, 2025, LITE…), phần màu bắt đầu từ chữ
 * đầu tiên có chữ thường (Marble, Dark, Black…), cuối là mã màu 3 chữ HOA (GNW, BAR…) và có thể thêm "VN".
 * Phiên bản kỹ thuật (HP, HT, VFHT…) tách riêng để vẫn phân biệt hai xe cùng dòng cùng màu.
 * Tên không theo quy ước → trả nguyên tên làm dòng xe, màu trống (người dùng vẫn chọn được theo mã).
 */
export interface VersionName {
  /** Dòng xe để chọn đầu tiên, vd "Feliz 2025", "Evo Grand II". */
  line: string;
  /** Phiên bản kỹ thuật, vd "HT", "VFHT"; trống nếu không có. */
  trim: string;
  /** Tên màu tiếng Anh như DMS, vd "Marble Green". */
  colorEn: string;
  /** Tên màu tiếng Việt dễ hiểu, vd "Xanh lá"; trống nếu không dịch được. */
  colorVi: string;
  /** Mã màu 3 chữ, vd "GNW". */
  colorCode: string;
  /** Nhãn màu hiển thị: "Xanh lá (Marble Green)". */
  colorLabel: string;
}

/** Hậu tố phiên bản kỹ thuật thường gặp (không phải tên dòng xe). */
const TRIMS = new Set(["HP", "HT", "VFHT", "LFP", "NMC"]);
const HUES: Record<string, string> = {
  black: "Đen",
  white: "Trắng",
  green: "Xanh lá",
  blue: "Xanh dương",
  navy: "Xanh than",
  cyan: "Xanh ngọc",
  mint: "Xanh bạc hà",
  red: "Đỏ",
  grey: "Xám",
  gray: "Xám",
  silver: "Bạc",
  yellow: "Vàng",
  gold: "Vàng đồng",
  orange: "Cam",
  pink: "Hồng",
  purple: "Tím",
  brown: "Nâu",
  beige: "Be",
  cream: "Kem",
  ivory: "Trắng ngà",
};
const SHADES: Record<string, string> = {
  dark: "đậm",
  light: "nhạt",
  lght: "nhạt",
  matt: "nhám",
  matte: "nhám",
  pearl: "ngọc trai",
  metallic: "ánh kim",
};

const title = (w: string) =>
  /^[IVX]+$/.test(w) || /\d/.test(w)
    ? w
    : w.charAt(0) + w.slice(1).toLowerCase();

export function parseVersionName(
  raw: string | null | undefined,
): VersionName | null {
  const name = (raw ?? "").trim();
  if (!name) return null;
  const tokens = name
    .replace(/\(new\)/gi, "")
    .split(/[_\s]+/)
    .filter(Boolean);
  if (tokens.at(-1)?.toUpperCase() === "VN") tokens.pop();
  const start = tokens.findIndex((t) => /[a-z]/.test(t));
  if (start <= 0)
    return {
      line: name,
      trim: "",
      colorEn: "",
      colorVi: "",
      colorCode: "",
      colorLabel: "",
    };
  let end = tokens.length;
  const colorCode =
    end - 1 > start && /^[A-Z]{3}$/.test(tokens[end - 1]!)
      ? tokens[--end]!
      : "";
  const head = tokens.slice(0, start);
  const trims: string[] = [];
  while (head.length > 1 && TRIMS.has(head.at(-1)!.toUpperCase()))
    trims.unshift(head.pop()!.toUpperCase());
  const colorWords = tokens.slice(start, end);
  const colorEn = colorWords.join(" ");
  const hue = colorWords.map((w) => HUES[w.toLowerCase()]).find(Boolean) ?? "";
  const shades = [
    ...new Set(colorWords.map((w) => SHADES[w.toLowerCase()]).filter(Boolean)),
  ];
  const colorVi = hue ? [hue, ...shades].join(" ") : "";
  return {
    line: head.map(title).join(" "),
    trim: trims.join(" "),
    colorEn,
    colorVi,
    colorCode,
    colorLabel: colorVi ? `${colorVi} (${colorEn})` : colorEn,
  };
}
