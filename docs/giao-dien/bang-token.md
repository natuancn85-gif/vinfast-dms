# Bảng token giao diện vin-dms (W48, theo `docs/cam-nang-giao-dien.md`)

Lập trước khi viết code (cẩm nang mục 1, bước 4). Mọi giá trị nằm ở đầu `apps/web/src/styles.css` dưới dạng biến CSS;
màn hình chỉ dùng biến, không gõ mã màu rời.

## Màu

| Tên | Sáng | Tối | Dùng cho |
| --- | --- | --- | --- |
| `--bg` nền | `#F2F2F7` | `#000000` | nền trang |
| `--card` thẻ | `#FFFFFF` | `#1C1C1E` | thẻ, bảng, thanh menu |
| `--elevated` nổi | `#FFFFFF` + bóng nhẹ | `#2C2C2E` | khung phiếu, ô xổ, menu xổ |
| `--fill` vùng lõm | `rgba(118,118,128,.12)` | `rgba(118,118,128,.24)` | ô nhập, nút chọn đoạn, vùng trong thẻ |
| `--text` chữ chính | `#000000` | `#FFFFFF` | tiêu đề, giá trị |
| `--text-2` chữ phụ | `#636366` | `rgba(235,235,245,.64)` | nhãn, dòng phụ |
| `--text-3` chữ mờ | `#8A8A8E` | `rgba(235,235,245,.38)` | gợi ý trong ô, chú thích không quan trọng |
| `--separator` đường chia | `rgba(60,60,67,.18)` | `rgba(84,84,88,.6)` | đường kẻ dòng |
| `--accent` **màu nhấn** | `#0F56D6` | `#4D8DFF` | nút chính, mục đang chọn, link |
| `--positive` | `#167031` | `#3FB950` | đã thu, đã giao, ổn |
| `--negative` | `#B8202A` | `#FF6B6B` | lỗi, còn nợ, hủy |
| `--warning` | `#7F5600` | `#E3A008` | chờ, cảnh báo |

**Màu nhấn: xanh VinFast `#1464F4`**: cẩm nang dặn bán hàng thì dùng màu thương hiệu cửa hàng, đây là đại lý VinFast.
Chữ trắng trên nền nhấn: 5,05:1 (đạt AA).

Khác cẩm nang (có lý do): chữ phụ dùng `#6C6C70` thay `rgba(60,60,67,.6)` vì mức 60% chỉ đạt 3,4:1 trên nền trắng, không đủ AA
cho chữ nhỏ (cẩm nang mục 12 bắt đạt AA). Chữ mờ `#8A8A8E` chỉ dùng cho gợi ý trong ô nhập.

## Chữ

- Font hệ thống: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, sans-serif` (Windows ra Segoe UI, đủ dấu tiếng Việt).
- 4 cỡ: **hero 48px** (điện thoại 40px) · **tiêu đề 18px** · **nội dung 15px** (điện thoại 16px để iPhone không tự phóng ô nhập) · **phụ 13px**.
- 2 độ đậm: 400 và 600. `b`, `strong`, `th` đều 600.
- Số: `tabular-nums` cho mọi ô `.num`, tiền, số lượng. Đơn vị ₫ nhỏ hơn số ở số hero.
- Không chữ hoa toàn bộ, không giãn chữ, không chữ monospace (số khung dùng font thường, `tabular-nums`).

## Khoảng cách, bo góc

- Lưới 8pt: 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64 (`--s-1` … `--s-8`).
- Giữa thẻ 12px, trong thẻ 16–24px (trong > giữa). Giữa khối lớn 24px.
- Bo: thẻ 20px, khung phiếu 24px, ô nhập / vùng trong thẻ 12px, nút và chip viên thuốc (999px), nút icon tròn.
- Vùng bấm ≥ 44px. Nút chính cao 48px.

## Bố cục

Thanh trên cùng (thẻ trắng) hai hàng: tên cửa hàng + chi nhánh + người dùng; hàng dưới là các nhóm menu, icon nét
đều (Lucide) + chữ, nhóm đang mở chữ xanh trên nền xanh nhạt. Dưới là trang trên nền xám. Căn trái là trục chính;
số tiền, số lượng, "›" căn phải.

```
┌───────────────────────────────────────────────────────────────┐
│ ▣ Cửa hàng VinFast              [Hòa Bình ▾]   chu   Đăng xuất │  ← thẻ trắng
│ ◧ Tổng quan  ⌂ Bán xe  ⌕ Tìm xe  🔧 Sửa chữa …                  │  ← nhóm đang chọn: chữ xanh, nền xanh 10%
├───────────────────────────────────────────────────────────────┤
│ Tiêu đề trang                       [Nút phụ] [Nút chính đặc] │  ← nền xám
│ ┌──────────────┐ ┌──────────────────────────────────────────┐ │
│ │ Bộ lọc       │ │ Bảng: chữ căn trái, số căn phải          │ │
│ └──────────────┘ └──────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────┘
```

Anh dặn W35 "trang dùng hết bề ngang" nên trang danh sách vẫn trải hết bề ngang (lời anh > cẩm nang mục 2 "~1200px").
Chữ đoạn văn (ghi chú, hướng dẫn) vẫn giới hạn ~70 ký tự/dòng.

## Điểm nhấn duy nhất

- Toàn app: **con số hero** ở đầu Tổng quan (doanh thu kỳ, ví dụ "359,9 triệu ₫") với dòng bối cảnh bên dưới.
- Màn Bán xe: số **Khách cần trả** to, màu chữ chính; nút đặc duy nhất **Thanh toán**.
- Mọi thứ khác: thẻ trắng phẳng, không bóng, không viền, không dải màu.

## Tự rà lại (chỗ trông như mẫu mặc định, đã sửa)

| Trước (W26–W46) | Sửa thành |
| --- | --- |
| Nền có quầng màu loang (radial-gradient) | nền xám phẳng `#F2F2F7` |
| Thanh menu xanh đậm có dải màu + vạch vàng dưới mục chọn | thanh trắng, mục chọn chữ xanh trên nền xanh nhạt (chỉ một màu nhấn) |
| Ô số "Xe bán" nền xanh dải màu, 6 ô số giống hệt nhau cùng bóng | một con số hero (doanh thu) + danh sách "từ đâu ra" trong một thẻ |
| Emoji làm icon menu (🛵 🔍 🛒 👥 🔧 ⚙) và ký hiệu lẫn lộn (◧ ▦ ₫ ⇪) | một bộ icon nét đều Lucide |
| Thẻ có viền trắng + bóng xanh + kính mờ | thẻ phẳng, không viền, không bóng; chỉ khung phiếu / ô xổ có bóng nhẹ 6% |
| Nhãn bộ lọc VIẾT HOA giãn chữ | chữ thường, 13px, màu chữ phụ |
| Độ đậm 700/800 rải rác | chỉ 400 / 600 |
| Nút xóa / hủy nền đỏ đặc | chữ đỏ không khung |
| Số khung, mã chứng từ font monospace | font thường + `tabular-nums` |
| Biểu đồ 3 màu (xanh đậm, xanh nhạt, cam) + chú giải | một màu nhấn cho phần xe, xám cho phần còn lại, nhãn ghi ngay trên cột |

## Lần 2 (14/12/2026, anh góp ý "nhìn quá nhợt, không có điểm nhấn; tick Trả thẳng phải là nút xanh")

Lời anh thắng cẩm nang ở chỗ khác nhau. Đã đổi (cuối `styles.css`, mục 16):

- Thanh menu nền **xanh VinFast đặc**, nhóm đang mở là viên thuốc trắng chữ xanh.
- Mục đang chọn **xanh đặc chữ trắng**: nút chọn kỳ, ô số đang lọc (Công nợ trả góp, Ngân hàng), tab kho, chip.
- Lựa chọn dạng nút `.choice` (Cách trả: Trả thẳng / Trả góp): nút đang chọn xanh đặc, kể cả khi khóa.
- Ô tròn / ô vuông đang tick: chữ xanh đậm.
- Số chính màu xanh: doanh thu (Tổng quan), Khách cần trả / Thành tiền (Bán xe), Còn xe (Tìm xe).
- Nền `#ECEFF4` đậm hơn, thẻ có bóng rất nhẹ cho nổi khối; đầu bảng nền xanh rất nhạt; icon danh sách nền xanh đặc.

> W51 vòng 7 (tiêu chí 5.10): năm màu trên được làm đậm hơn để chữ trên nền nhạt đạt tương phản WCAG AA ≥ 4,5:1 (axe quét mọi màn trong CI).
