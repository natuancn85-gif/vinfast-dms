# Hướng dẫn dùng phần mềm cửa hàng

Mỗi trang dưới đây là **một trang giấy** cho một nhóm người, in ra dán ở chỗ làm được. Ảnh chụp trên **dữ liệu giả**.

| Ai đọc | Trang |
|---|---|
| Mọi người (đăng nhập, menu, mất mạng) | [chung.md](chung.md) |
| Mọi người: cài lên điện thoại Android, iPhone | [cai-tren-dien-thoai.md](cai-tren-dien-thoai.md) |
| Thu ngân | [thu-ngan.md](thu-ngan.md) |
| Tư vấn bán hàng (bán xe, khách web) | [ban-xe.md](ban-xe.md) |
| Cố vấn dịch vụ, KTV | [xuong.md](xuong.md) |
| Thủ kho | [kho.md](kho.md) |
| Người khai DMS | [khai-dms.md](khai-dms.md) |
| Quản lý, kế toán | [quan-ly-ke-toan.md](quan-ly-ke-toan.md) |
| Chủ cửa hàng: chuyển từ KiotViet | [chuyen-tu-kiotviet.md](chuyen-tu-kiotviet.md) |
| Chủ cửa hàng: chuẩn bị máy chủ | [lap-may-chu.md](lap-may-chu.md) (người kỹ thuật đọc thêm [trien-khai.md](trien-khai.md)) |
| Người kỹ thuật: máy thử, cập nhật, lùi bản, theo dõi, sự cố | [van-hanh.md](van-hanh.md) |

## Chụp lại ảnh khi giao diện đổi (người kỹ thuật)
Trên máy thử có dữ liệu giả, API và web đang chạy:
```
SHOTS=/tmp/anh E2E_USER=<tài khoản thử> E2E_PASS=<mật khẩu> node apps/web/e2e/chay-het.cjs   # chạy hết kịch bản, lưu ảnh từng bước
E2E_USER=<tài khoản thử> E2E_PASS=<mật khẩu> node apps/web/e2e/chup-huong-dan.cjs            # chụp từng màn hình vào docs/huong-dan/anh
```
Ảnh trong `/tmp/anh` là PNG: đổi sang JPG (chất lượng 70) rồi chép vào `docs/huong-dan/anh` cùng tên. **Không bao giờ chụp trên máy chủ thật** (có tên, số điện thoại khách).
