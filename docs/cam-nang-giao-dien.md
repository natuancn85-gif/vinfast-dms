# Cẩm nang thiết kế giao diện

> Anh gửi ngày 14/12/2026 (W48), dặn: mọi giao diện về sau làm theo cẩm nang này.
> Bảng token đã chọn cho app vin-dms (màu nhấn xanh VinFast, cỡ chữ, lưới): `docs/giao-dien/bang-token.md`.
> Bản dưới đây chép nguyên văn.

> **Dành cho AI và người dựng phần mềm.** Đọc toàn bộ file này trước khi viết dòng giao diện đầu tiên, và làm đúng theo. Đây là gu thẩm mỹ của chủ sản phẩm: tĩnh, thoáng, tự tin, đáng tin, kiểu Apple/iOS hiện đại. Cao cấp nhờ **tiết chế**, không nhờ hiệu ứng.
>
> Thứ tự ưu tiên khi các quy tắc xung đột: (1) yêu cầu cụ thể của chủ sản phẩm trong lần làm đó → (2) file này → (3) thói quen mặc định của bạn.

---

## 0. Tóm tắt trong 12 dòng

1. Mỗi màn hình trả lời **một câu hỏi chính**. Câu trả lời to nhất, nằm trên cùng.
2. Thứ bậc: **1 chính, vài phụ, còn lại ẩn** sau "›" hoặc "Xem thêm".
3. Cắt đến khi không cắt được nữa. Hỏi: "bỏ đi người dùng có thiếu không?"
4. **Một màu nhấn**, còn lại trung tính. Màu ngữ nghĩa chỉ để mang nghĩa.
5. **Một nút chính (đặc)** mỗi màn hình. Còn lại là nút viền, link, icon.
6. Viết bằng **ngôn ngữ người dùng**: câu tự nhiên, nói kết quả, viết hoa kiểu câu.
7. Số liệu **hiểu ngay**: làm tròn, có so sánh, tiêu đề nói kết luận.
8. Hình ảnh hóa **chỉ khi giúp hiểu nhanh hơn**. Mỗi biểu đồ một câu hỏi.
9. **Tôn trọng người dùng**: không khẩn cấp giả, không ồn ào, chủ động giải tỏa lo lắng.
10. Dùng **thành phần quen thuộc**, nhất quán, thoáng. Không tự chế.
11. Tầng lớp bằng **chênh lệch màu nền**, không bằng bóng và viền.
12. Táo bạo **ở đúng một chỗ**. Mọi thứ khác im lặng và kỷ luật.

---

## 1. Quy trình bắt buộc (làm theo thứ tự)

### Bước 1. Xác định câu hỏi chính
Viết ra một câu: *"Màn hình này giúp người dùng biết/làm ___."* Nếu không viết được một câu, màn hình đang làm quá nhiều việc: tách ra.

### Bước 2. Liệt kê rồi gạch bỏ
Liệt kê mọi thứ có thể hiện. Gạch bỏ từng món bằng câu hỏi "bỏ đi người dùng có thiếu không?". Món nào chỉ "có thì hay" thì chuyển ra sau "Xem thêm" hoặc màn hình chi tiết.

### Bước 3. Xếp thứ bậc
Chọn đúng **1** thứ chính (to nhất, trên cùng), **2–4** thứ phụ, phần còn lại ẩn.

### Bước 4. Lập bảng token trước khi viết code
Viết ngắn gọn, trước khi dựng:
- **Màu:** 4–6 mã hex có tên (nền, thẻ, chữ 3 cấp, màu nhấn, màu ngữ nghĩa).
- **Chữ:** font, 3–4 cỡ, 2 độ đậm.
- **Bố cục:** một câu mô tả + khung ASCII; ghi rõ căn trái/phải.
- **Điểm nhấn duy nhất:** thứ gì là điểm đáng nhớ của màn hình này.

Sau đó **tự rà lại**: phần nào trông như mẫu mặc định mà bạn sẽ làm cho bất kỳ app nào (xem mục 9 "Dấu hiệu giao diện AI rập khuôn") thì sửa và ghi rõ đã sửa gì.

### Bước 5. Dựng, rồi tự phê bình
Chụp màn hình nếu môi trường cho phép và nhìn lại. Áp dụng **kiểm tra 3 giây** (mục 10). Như lời khuyên của Chanel: trước khi ra khỏi nhà, nhìn gương và **bỏ bớt một món phụ kiện**.

---

## 2. Bố cục

| Quy tắc | Giá trị |
|---|---|
| Lưới | 8pt: chỉ dùng 4, 8, 12, 16, 24, 32, 48, 64 |
| Lề màn hình (điện thoại) | 16–20px |
| Khoảng cách **giữa** các thẻ | 12–16px |
| Padding **trong** thẻ | 16–24px (luôn lớn hơn khoảng cách giữa thẻ) |
| Khoảng cách giữa các nhóm/khối lớn | 24–32px |
| Độ dài dòng chữ | tối đa ~70 ký tự (dưới 80) |
| Vùng bấm tối thiểu | 44×44px |

**Căn lề**
- Căn trái là trục chính. Giá trị phụ (số, trạng thái, "›") căn phải.
- Hầu như không căn giữa, trừ màn hình chỉ có một con số hoặc trạng thái trống.

**Cấu trúc màn hình chuẩn**
```
┌──────────────────────────┐
│ Tiêu đề gọn      [icon]  │  ← header ít icon
│                          │
│ Số dư khả dụng           │  ← nhãn nhỏ, xám
│ 28,1 triệu ₫             │  ← HERO: con số chính, rất to
│ +12% so với tháng trước  │  ← bối cảnh, màu ngữ nghĩa
│                          │
│ [   Nút chính (đặc)   ]  │  ← đúng 1 nút đặc
│                          │
│ ┌──────────────────────┐ │
│ │ ◎  Tiêu đề        ›  │ │  ← danh sách trong thẻ
│ │    dòng phụ xám      │ │
│ │ ──────────────────── │ │  ← đường chia thụt sau icon
│ │ ◎  Tiêu đề   1,2tr › │ │
│ └──────────────────────┘ │
└──────────────────────────┘
```

**Dòng danh sách chuẩn:** `[icon/avatar]` → `[tiêu đề + dòng phụ xám]` → `[giá trị hoặc ›]`.

**Trên điện thoại**
- Bảng nhiều cột → chuyển thành danh sách.
- Lưới icon không chữ → danh sách có chữ.
- Header gọn, tối đa 1–2 icon.
- Hành động chính đặt nơi ngón cái chạm được (giữa hoặc dưới màn hình).

**Trên máy tính:** giữ nguyên quy luật, chỉ thêm cột. Nội dung không giãn quá ~1200px; chữ đọc không quá ~70 ký tự/dòng.

---

## 3. Độ sâu và tầng lớp

- Tạo tầng bằng **chênh lệch màu nền**, không bằng bóng.
  - Sáng: nền `#F2F2F7`, thẻ `#FFFFFF`.
  - Tối: nền `#000000`, thẻ `#1C1C1E`, thành phần nổi `#2C2C2E`.
  - Nền có màu: thẻ đậm hơn nền 5–8%.
- **Tối đa 3 tầng:** nền → thẻ → thành phần nổi (sheet, menu, popover).
- **Không lồng thẻ trong thẻ.** Bên trong thẻ chỉ dùng khoảng trắng và đường chia.
- **Không viền** quanh thẻ. Đường chia dòng mảnh (0.5–1px), nhạt, **thụt vào** sau icon.
- Bóng gần như không dùng. Nếu cần (chỉ cho thành phần nổi): blur 20–40px, độ mờ 4–8%.
- Không phải thẻ nào cũng là thẻ: chỉ nhóm thành thẻ khi các thứ bên trong thật sự thuộc về nhau.

---

## 4. Màu sắc

**Tỉ lệ 60-30-10:** 60% nền trung tính, 30% thẻ và chữ, 10% màu nhấn.

**Màu nhấn (một màu duy nhất)** chỉ dùng cho:
- nút chính,
- tab/mục đang chọn,
- chấm thông báo, link quan trọng,
- nền nhạt 10% phía sau icon.

**Màu ngữ nghĩa giữ đúng nghĩa, không dùng trang trí:**
| Nghĩa | Màu |
|---|---|
| Tăng, ổn, thành công | xanh lá |
| Giảm, lỗi, nguy hiểm | đỏ |
| Cảnh báo, chờ | vàng/cam |

**Chữ 3 cấp xám:**
| Cấp | Độ đậm màu | Dùng cho |
|---|---|---|
| Chính | 100% | tiêu đề, giá trị |
| Phụ | ~60% | dòng phụ, nhãn |
| Mờ | ~40% | gợi ý, placeholder, chú thích |

**Giao diện tối**
- Không dùng đen tuyệt đối cho thẻ.
- Giảm độ bão hòa màu nhấn một chút để không chói.
- Gradient nếu có thì rất nhẹ, không làm trang trí.

**Chọn màu nhấn theo chủ đề sản phẩm**, không mặc định. Ví dụ: tài chính → xanh dương đậm tin cậy; sức khỏe → xanh lá dịu; bán hàng → màu thương hiệu của cửa hàng. Tránh màu nhấn cam đất `#D97757` và nền kem `#F4F1EA` (dấu hiệu giao diện AI).

**Tương phản:** chữ thường đạt tối thiểu 4.5:1, chữ lớn 3:1 (chuẩn WCAG AA).

---

## 5. Chữ

- **Một họ font sans-serif.** Ưu tiên font hệ thống: `-apple-system, "SF Pro", "Inter", "Segoe UI", Roboto, sans-serif`. Font phải hỗ trợ đầy đủ tiếng Việt có dấu.
- **3–4 cỡ chữ, không hơn:**

| Vai trò | Cỡ | Độ đậm |
|---|---|---|
| Hero (con số chính) | 40–64px | Semibold |
| Tiêu đề | 17–20px | Semibold |
| Nội dung | 15–17px | Regular |
| Phụ, chú thích | 13px | Regular |

- **Chỉ 2 độ đậm:** Regular (400) và Semibold (600).
- Số hero to gấp **3–4 lần** chữ thường. Đơn vị (₫, %, kg) **nhỏ hơn** con số.
- Số dùng **tabular** (`font-variant-numeric: tabular-nums`) để cột số thẳng hàng.
- Line-height: nội dung 1.4–1.5; tiêu đề 1.2–1.3.
- **Không:**
  - VIẾT HOA cho nhãn hoặc tiêu đề;
  - tô màu/in nghiêng/in đậm riêng **một chữ** trong tiêu đề để "làm điểm nhấn";
  - thêm nhãn nhỏ thừa phía trên mỗi khối;
  - dùng font monospace cho nhãn số liệu nhỏ.

---

## 6. Hình khối, icon, chuyển động

**Bo góc**
- Lớn và nhất quán: thẻ 16–24px; nút dạng viên thuốc (pill) hoặc tròn.
- **Bo góc đồng tâm:** góc trong = góc ngoài − padding. (Thẻ bo 20, padding 8 → phần tử bên trong bo 12.)
- Hình tròn cho: nút icon, checkbox, avatar, vòng tiến độ.
- Bo góc có thứ bậc: thành phần lớn bo nhiều hơn thành phần nhỏ, không cào bằng một giá trị cho mọi thứ.

**Icon**
- Một bộ icon duy nhất, nét outline đều 1.5–2px (ví dụ SF Symbols, Lucide).
- Màu icon theo màu chữ đi cùng.
- Icon đi kèm chữ. Chỉ đứng riêng khi cực kỳ quen: chuông, tìm kiếm, gọi, chat, đóng, quay lại.
- Không dùng emoji thay icon trong giao diện.

**Chuyển động**
- Chuyển động phải **trả lời hành động** của người dùng (mở, mở rộng, xác nhận) và cho thấy cái gì vừa thay đổi. Thời lượng 150–300ms, easing mượt.
- **Không** hiệu ứng tự chạy rải rác: không fade-trượt-lên cho từng khối khi tải trang, không hover nhấp nháy trên mọi thẻ.
- Nếu muốn một khoảnh khắc ấn tượng, chỉ **một** khoảnh khắc được dàn dựng kỹ.
- Tôn trọng `prefers-reduced-motion`.

---

## 7. Thành phần

**Nút**
| Loại | Hình thức | Số lượng |
|---|---|---|
| Chính | nền đặc màu nhấn, chữ trắng, pill, cao 48–52px | đúng 1 mỗi màn hình |
| Phụ | viền hoặc nền nhạt, chữ màu nhấn | vài cái |
| Thứ ba | link chữ hoặc icon | tùy ý |
| Nguy hiểm (xóa, hủy) | chữ đỏ, **không khung**, đặt cuối | dễ tìm nhưng không mời bấm |

- Chữ trên nút nói **chính xác điều sẽ xảy ra**: "Lưu thay đổi", không "Gửi". Không thêm "→" vào chữ nút.
- Một hành động giữ **cùng một tên** suốt luồng: nút "Xuất bản" → thông báo "Đã xuất bản".

**Thành phần quen thuộc, dùng thay vì tự chế:** danh sách nhóm (grouped list), segmented control, bottom sheet, tab bar, toggle, stepper, thanh tìm kiếm, toast.

**Trạng thái trống:** một câu nói đây là gì + một nút để bắt đầu. Trạng thái trống là lời mời hành động, không phải chỗ trang trí.

**Lỗi:** nói rõ chuyện gì xảy ra và cách sửa. Không xin lỗi lan man, không mơ hồ. Ví dụ: "Số điện thoại thiếu 1 chữ số" thay vì "Đã có lỗi xảy ra".

**Đang tải:** dùng skeleton đúng hình nội dung sắp hiện, không spinner toàn màn hình nếu tránh được.

**Bảng giá**
- Làm nổi **một gói**: viền màu nhấn, nhãn "Phổ biến nhất", nút đặc.
- Các gói khác: nút viền.
- Nêu rõ tiết kiệm bao nhiêu và giá tính thế nào ("2,4 triệu ₫/năm, tức 200.000 ₫/tháng").
- Mỗi gói đúng một nút.

**Dấu cấu trúc phải mang thông tin:** viền, đường kẻ, đánh số, nhãn chỉ dùng khi chúng nói lên điều gì. Chỉ đánh số 01/02/03 khi nội dung thật sự là chuỗi bước.

---

## 8. Chữ trong giao diện (UX writing)

- Viết từ góc nhìn người dùng, gọi tên theo cách họ hiểu, không theo cách hệ thống được xây. ("Thông báo", không "Cấu hình webhook".)
- Câu tự nhiên, chủ động, động từ rõ. **Nói kết quả thay vì tính năng.** ("Nhận tiền trong 2 phút" thay vì "Tính năng chuyển khoản nhanh".)
- Viết hoa kiểu câu: chỉ chữ đầu câu và tên riêng.
- Không VIẾT HOA cả câu, không "!!!", không từ cường điệu.
- Từ dễ hiểu thay thuật ngữ.
- Mỗi đoạn chữ làm **đúng một việc**. Cắt chữ thừa như cắt pixel thừa.
- Dùng nội dung thật hoặc sát thật, không "Lorem ipsum", không "Tiêu đề 1".

---

## 9. Số liệu và biểu đồ

**Số liệu**
- Làm tròn để đọc nhanh: `28,1 triệu ₫`, `14%`, `1,2K`.
- Định dạng tiền tệ đúng vùng (Việt Nam: `1.250.000 ₫`, dấu chấm phân cách nghìn).
- **Luôn có bối cảnh:** "+12% so với tháng trước", "cao nhất 6 tháng".
- Hiện **"còn lại"** thay vì "đã dùng" khi người dùng quan tâm đến giới hạn.
- **Tiêu đề nói kết luận:** "Doanh thu tăng 12%" thay vì "Tổng quan".

**Biểu đồ: chỉ dùng khi giúp hiểu nhanh hơn con số**
| Câu hỏi | Dạng |
|---|---|
| Đi được bao nhiêu rồi? | thanh hoặc vòng tiến độ |
| Đang lên hay xuống? | đường |
| Cái nào hơn cái nào? | cột |
| Chiếm bao nhiêu phần? | thanh chồng 100% (tránh biểu đồ tròn nhiều lát) |

- Mỗi biểu đồ trả lời **một câu hỏi**, câu hỏi đó chính là tiêu đề.
- Nhãn ghi **ngay trên dữ liệu**, bỏ chú giải (legend) khi có thể.
- Chỉ tô màu nhấn cho thứ cần chú ý; phần còn lại xám.
- Bỏ lưới nền đậm, bỏ khung, bỏ trục thừa.
- Cái không bao giờ thay đổi thì không cần biểu đồ.

---

## 10. Tôn trọng người dùng

- Không khẩn cấp giả ("Chỉ còn 2 phút!"), không đồng hồ đếm ngược giả.
- Không banner ồn ào, không popup chặn ngay khi mở.
- Bán hàng nhẹ nhàng: nói lợi ích một lần, rõ ràng.
- Chủ động giải tỏa nỗi lo ngay cạnh nút: "Không cần thẻ", "Hủy bất cứ lúc nào", "Dữ liệu chỉ mình bạn xem được".
- Hành động không hoàn tác được thì hỏi xác nhận, và nói rõ hậu quả.

---

## 11. Dấu hiệu giao diện AI rập khuôn: tránh trừ khi được yêu cầu

- Mọi nội dung bị chặt thành các thẻ giống hệt nhau, cùng một bo góc, cùng bóng xám `rgba(0,0,0,.1)` dưới mỗi thẻ.
- Gradient loang làm trang trí.
- Nhãn VIẾT HOA giãn chữ phía trên mỗi tiêu đề.
- Chuỗi thông tin nối bằng dấu chấm giữa "A · B · C" ở khắp nơi.
- Dấu "→" gắn sau chữ link và nút.
- Màu đen pha (`#0B0B0B`, `#111`) thay cho màu nền tối có chủ đích.
- Nền kem + font serif tương phản cao + màu nhấn cam đất.
- Nền gần đen + một màu nhấn xanh chanh hoặc đỏ cam chói.
- Hero "con số to + nhãn nhỏ + vài chỉ số phụ + gradient" dùng cho mọi thứ. (Với app dữ liệu của anh, con số hero là đúng, nhưng **bỏ gradient** và chỉ dùng khi con số đó thật sự là câu trả lời chính.)
- Emoji làm icon, icon trộn nhiều bộ.

---

## 12. Mức chất lượng tối thiểu (không cần nhắc, luôn phải đạt)

- Chạy tốt từ điện thoại 360px đến màn hình rộng.
- Có focus bàn phím nhìn thấy được.
- Tương phản đạt WCAG AA.
- Tôn trọng `prefers-reduced-motion`.
- Có giao diện sáng và tối nếu nền tảng hỗ trợ.
- Có đủ trạng thái: trống, đang tải, lỗi, thành công.
- CSS gọn: tránh selector chồng chéo đè nhau (đặc biệt padding/margin giữa các khối); dùng biến token thay vì giá trị rải rác.

---

## 13. Token mẫu (CSS) để bắt đầu

Thay `--accent` bằng màu thương hiệu của từng sản phẩm. Giữ nguyên phần còn lại trừ khi có lý do.

```css
:root {
  /* Màu: giao diện sáng */
  --bg: #F2F2F7;
  --card: #FFFFFF;
  --elevated: #FFFFFF;
  --text: rgba(0, 0, 0, 1);
  --text-2: rgba(60, 60, 67, 0.6);
  --text-3: rgba(60, 60, 67, 0.4);
  --separator: rgba(60, 60, 67, 0.18);
  --accent: #0A66FF;              /* đổi theo thương hiệu */
  --accent-soft: color-mix(in srgb, var(--accent) 10%, transparent);
  --positive: #1FA34A;
  --negative: #E5383B;
  --warning: #F2A50C;

  /* Khoảng cách: lưới 8pt */
  --s-1: 4px;  --s-2: 8px;  --s-3: 12px; --s-4: 16px;
  --s-5: 24px; --s-6: 32px; --s-7: 48px; --s-8: 64px;
  --page-x: 16px;                 /* 20px trên màn hình ≥ 390px */

  /* Bo góc */
  --r-card: 20px;
  --r-inner: 12px;                /* = r-card − padding 8 */
  --r-pill: 999px;

  /* Chữ */
  --font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, sans-serif;
  --fs-hero: 48px;  --fs-title: 18px;  --fs-body: 16px;  --fs-caption: 13px;
  --fw-regular: 400; --fw-semibold: 600;

  /* Bóng: chỉ cho thành phần nổi */
  --shadow-float: 0 8px 32px rgba(0, 0, 0, 0.06);
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #000000;
    --card: #1C1C1E;
    --elevated: #2C2C2E;
    --text: rgba(255, 255, 255, 1);
    --text-2: rgba(235, 235, 245, 0.6);
    --text-3: rgba(235, 235, 245, 0.3);
    --separator: rgba(84, 84, 88, 0.6);
    --accent: #3D86FF;            /* bớt bão hòa hơn bản sáng */
  }
}

body { background: var(--bg); color: var(--text); font-family: var(--font); font-size: var(--fs-body); line-height: 1.45; }
.num { font-variant-numeric: tabular-nums; }

@media (prefers-reduced-motion: reduce) {
  * { animation: none !important; transition: none !important; }
}
```

---

## 14. Danh sách kiểm tra trước khi giao

Đi qua từng dòng. Dòng nào "không" thì sửa trước khi giao.

**Kiểm tra 3 giây**
- [ ] Nhìn 3 giây, có biết ngay màn hình nói gì không?
- [ ] Nhìn 3 giây, có biết ngay phải bấm vào đâu không?

**Nội dung**
- [ ] Màn hình trả lời đúng một câu hỏi chính, và câu trả lời to nhất, ở trên cùng.
- [ ] Đã thử bỏ từng thành phần; cái nào bỏ được đã bỏ hoặc ẩn đi.
- [ ] Tiêu đề nói kết luận; số liệu có làm tròn và có bối cảnh.
- [ ] Chữ là câu tự nhiên, viết hoa kiểu câu, không VIẾT HOA, không "!!!".
- [ ] Nút nói đúng hành động; tên hành động nhất quán suốt luồng.

**Thị giác**
- [ ] Đúng một nút đặc; hành động nguy hiểm là chữ đỏ không khung.
- [ ] Đúng một màu nhấn; màu ngữ nghĩa không dùng trang trí.
- [ ] Mọi khoảng cách nằm trên lưới 8pt; khoảng giữa thẻ < padding trong thẻ.
- [ ] Không thẻ lồng thẻ; không viền thẻ; tối đa 3 tầng.
- [ ] Tối đa 4 cỡ chữ, 2 độ đậm; số dùng tabular; đơn vị nhỏ hơn số.
- [ ] Bo góc đồng tâm; một bộ icon; vùng bấm ≥ 44px.
- [ ] Không mắc dấu hiệu nào ở mục 11.
- [ ] Chỉ có một điểm nhấn táo bạo; đã "bỏ bớt một món phụ kiện".

**Chất lượng**
- [ ] Ổn ở 360px và màn hình rộng; sáng và tối.
- [ ] Có trạng thái trống, đang tải, lỗi.
- [ ] Tương phản đạt AA; focus bàn phím thấy được; tôn trọng giảm chuyển động.

---

*Nguồn: các quy luật rút ra từ những cặp ảnh trước/sau mà chủ sản phẩm đã phân tích, gộp với skill `frontend-design` (phần quy trình, chữ, chuyển động, viết chữ, dấu hiệu rập khuôn, mức chất lượng tối thiểu). Khi skill và gu của chủ sản phẩm khác nhau, gu của chủ sản phẩm (tĩnh, kiểu iOS) được ưu tiên.*
