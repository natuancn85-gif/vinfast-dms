# Mô hình rủi ro (threat model) — W51 vòng 4

Phạm vi: máy chủ trong cửa hàng (Docker: Caddy → API NestJS → PostgreSQL), máy tính và điện thoại nhân viên trong mạng cửa hàng, trang web bán hàng `/shop` công khai, bản sao lưu ra ngoài. Cách đọc: STRIDE (giả mạo, sửa trộm, chối bỏ, lộ tin, làm sập, vượt quyền).

## 1. Tài sản cần giữ
1. Sổ tiền, sổ kho, chứng từ (`documents`, `money_ledger`, `stock_ledger`): sai là mất tiền, sai thuế.
2. Dữ liệu cá nhân khách (xem `du-lieu-ca-nhan.md`).
3. Tài khoản chủ đại lý, quản lý, kế toán (duyệt chi, khóa sổ, sửa giá).
4. Khóa bí mật: `AUTH_SECRET`, `DATA_KEY`, khóa sao lưu, `ANTHROPIC_API_KEY`.

## 2. Ranh giới tin cậy
| Ranh giới | Ai đi qua | Kiểm |
|---|---|---|
| Internet → `/shop`, `/api/v1/shop/*` | Bất kỳ ai | Chỉ các đường dẫn `@Public()` (xem `docs/api.md` cột Quyền = công khai), giới hạn tần suất, zod |
| Mạng cửa hàng → Caddy | Nhân viên, khách dùng wifi | HTTPS bắt buộc, header bảo mật |
| Caddy → API | Yêu cầu đã đăng nhập | Token ký `AUTH_SECRET` 12 giờ + phiên trong CSDL (thu hồi được), `@Can` từng đường dẫn, phạm vi chi nhánh `X-Branch-Id`, khung giờ, thiết bị |
| API → CSDL | Chỉ API | Cổng CSDL không mở ra mạng; sổ chỉ ghi qua bộ ghi sổ; `audit_log` có trigger chặn sửa/xóa |
| Máy chủ → ngoài | Sao lưu, AI, cập nhật | Sao lưu mã hóa; AI che dữ liệu khách; ảnh Docker ghim theo mã băm |

## 3. Rủi ro và cách chặn
| # | Rủi ro (STRIDE) | Chặn bằng | Còn lại |
|---|---|---|---|
| R1 | Dò mật khẩu nhân viên (S) | Mật khẩu ≥10 ký tự, chặn mật khẩu phổ biến; khóa sau nhiều lần sai; mã 2 bước bắt buộc với chủ / quản lý / kế toán; giới hạn tần suất mọi API; bị khóa vì sai nhiều thì báo chủ (`SEC_LOGIN_LOCKED`), đăng nhập máy lạ báo chủ (`SEC_NEW_DEVICE`) | Nhân viên dùng chung tài khoản: quy định nội bộ |
| R2 | Mất điện thoại đã ghi nhớ PIN (S) | PIN sai 5 lần bỏ ghi nhớ; chủ đại lý "đăng xuất mọi thiết bị"; thiết bị 90 ngày không dùng tự bỏ | |
| R3 | Nhân viên sửa giá, xóa phiếu để ăn tiền (T, R) | Đổi quyền báo chủ (`SEC_ROLE_CHANGED`); Không xóa chứng từ (đảo), quyền mức trường (sửa giá, giá vốn), vượt ngưỡng phải duyệt, tự duyệt bị chặn, khóa sổ, lịch sử thao tác chỉ ghi thêm | Thông đồng giữa người lập và người duyệt |
| R4 | Sổ lệch do lỗi phần mềm (T) | Bộ ghi sổ duy nhất, ràng buộc CSDL, tự đối soát 6 giờ/lần → Cảnh báo lệch, test e2e | |
| R5 | Lộ dữ liệu khách khi trộm ổ đĩa / bản sao (I) | CCCD mã hóa khi lưu, bản sao ngoài mã hóa, che SĐT theo quyền | Ổ đĩa máy chủ chưa mã hóa toàn bộ: khuyên bật LUKS khi lắp máy |
| R6 | Lộ dữ liệu qua AI (I) | Che PII trước khi gửi, AI chỉ đề xuất, lệnh ghi phải người duyệt | |
| R7 | XSS, chèn SQL (T, E) | React tự thoát chữ; token chỉ trong bộ nhớ trang, mã làm mới ở cookie HttpOnly; truy vấn tham số (drizzle `sql```); ESLint security + regexp (ReDoS) chặn trong CI; CSP từ Caddy | |
| R8 | File Excel độc (zip bomb, công thức) (D, E) | `assertXlsxSafe` trước khi đọc, giới hạn cỡ | |
| R9 | Làm sập bằng gọi dồn (D) | Giới hạn tần suất 600 lần/phút/IP, `/health` theo dõi 5 phút/lần báo `ALERT_URL` | Mạng cửa hàng chỉ một đường |
| R10 | Thư viện có lỗ hổng, ảnh Docker bị tráo (E) | Dependabot, `pnpm audit` trong CI, ảnh Docker ghim mã băm, gitleaks quét khóa lộ | |
| R11 | Vượt quyền chi nhánh (E) | `X-Branch-Id` kiểm vai trò tại chi nhánh đó, test "thử từng ô mọi đường dẫn" (w42) | |
| R12 | Mất dữ liệu (D) | Sao lưu đêm + Chủ nhật, chép ngoài mã hóa, thử phục hồi hằng tuần so số chứng từ, RPO 24 giờ / RTO 2 giờ | Chưa diễn tập trên máy thật (anh làm, `van-hanh.md` mục 9) |

## 4. Xem lại
Mỗi khi thêm đường dẫn công khai, thêm dịch vụ ngoài, hoặc mỗi 6 tháng: đọc lại bảng mục 3, chạy `/security-review` và cập nhật ngày dưới đây.

Lần xem gần nhất: 15/12/2026 (W51 vòng 4).
