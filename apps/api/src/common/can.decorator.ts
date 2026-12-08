import { SetMetadata } from '@nestjs/common';
import type { Permission } from '@vin/shared';

export const CAN_KEY = 'can';
export const PUBLIC_KEY = 'public';

/**
 * Quyền cần có để gọi route (quy ước 05 mục 3). Route có @Can phải gửi header `X-Branch-Id`
 * (chi nhánh đang chọn); người dùng phải có quyền ở chính chi nhánh đó.
 */
export const Can = (permission: Permission) => SetMetadata(CAN_KEY, permission);

/** Route không cần đăng nhập (chỉ đăng nhập). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
