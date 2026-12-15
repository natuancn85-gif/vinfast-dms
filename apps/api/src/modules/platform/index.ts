export { PlatformModule } from './platform.module.js';
export { AuthService, type CurrentUser } from './services/auth.service.js';
export { audit, snapshot } from './services/audit.service.js';
export { branchStaff, sellerOf } from './services/staff.service.js';
export { hashPassword, verifyPassword } from './services/password.js';
export { authSecret } from './services/token.js';
export { assertSaleFields, maskPhone, maskPhones } from './services/field-perms.js';
export { verifyAuditChain } from './services/audit-chain.js';
