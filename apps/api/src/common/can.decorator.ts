import { SetMetadata } from '@nestjs/common';
import type { PermissionNeed } from '@vin/shared';

export const CAN_KEY = 'can';
export const PUBLIC_KEY = 'public';

/**
 * Quyền cần có để gọi route (quy ước 05 mục 3). Route có @Can phải gửi header `X-Branch-Id`
 * (chi nhánh đang chọn); người dùng phải có quyền ở chính chi nhánh đó.
 * W42: nhiều quyền = có một trong các quyền là được; BRANCH_MEMBER = chỉ cần có vai trò ở chi nhánh.
 */
export const Can = (...perms: PermissionNeed[]) => SetMetadata(CAN_KEY, perms);

/** Route không cần đăng nhập (chỉ đăng nhập). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
