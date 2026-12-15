export { ApprovalsModule } from './approvals.module.js';
export { APPROVAL_DOMAIN_PERMISSION, APPROVAL_REQUEST_KINDS, assertApproveDomain, assertApproveLevel, hasBranchPermission, pendingApprovalRequests, releaseSelfApproval, requireApproval, selfApprovedToday, type ApprovalRequestKind } from './services/approval.service.js';
