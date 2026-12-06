import { SetMetadata } from '@nestjs/common';

export const CAN_KEY = 'can';
/**
 * Quyền cần có để gọi route (quy ước 05 mục 3). Bộ kiểm quyền thật làm ở T01 (đăng nhập + phân quyền);
 * hiện chỉ ghi nhãn để route nào cũng đã khai quyền.
 */
export const Can = (permission: string) => SetMetadata(CAN_KEY, permission);
