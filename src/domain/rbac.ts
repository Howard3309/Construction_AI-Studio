import type { SafeUser, UserRole } from './types.ts';

export const ROLE_LABELS: Record<UserRole, string> = {
  COMPANY_ADMIN: 'Company Admin',
  FINANCE_CONTROLLER: 'Finance Controller',
  PROJECT_MANAGER: 'Project Manager',
  SITE_ENGINEER: 'Site Engineer',
  AUDITOR: 'External Auditor',
};

export type PermissionAction =
  | 'MANAGE_COMPANY_PROJECTS'
  | 'MANAGE_EMPLOYEES'
  | 'MANAGE_VENDORS'
  | 'LOOKUP_GST_PORTAL'
  | 'RATE_VENDORS'
  | 'VIEW_PROJECT'
  | 'SUBMIT_PAYMENT_REQUEST'
  | 'APPROVE_PAYMENT_REQUEST'
  | 'MARK_PAYMENT_PAID'
  | 'PROPOSE_BUDGET_REVISION'
  | 'APPROVE_BUDGET_REVISION'
  | 'LOG_SITE_DPR'
  | 'VIEW_AUDIT_LOGS';

export interface AuthDecision {
  allowed: boolean;
  reason?: string;
}

/**
 * Checks whether a user has company-wide visibility across all projects in their own tenant.
 */
export function hasCompanyWideProjectScope(role: UserRole): boolean {
  return role === 'COMPANY_ADMIN' || role === 'FINANCE_CONTROLLER' || role === 'AUDITOR';
}

/**
 * Enforces strict multi-tenant boundary + project-level assignment check.
 */
export function canAccessProject(
  user: Pick<SafeUser, 'companyId' | 'role' | 'assignedProjectIds' | 'active'>,
  projectCompanyId: string,
  projectId: string,
): AuthDecision {
  if (!user.active) {
    return { allowed: false, reason: 'Employee account is inactive.' };
  }
  if (user.companyId !== projectCompanyId) {
    return { allowed: false, reason: 'Cross-tenant access denied.' };
  }
  if (hasCompanyWideProjectScope(user.role)) {
    return { allowed: true };
  }
  if (user.assignedProjectIds.includes(projectId)) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: 'Access denied: employee is not assigned to this project.',
  };
}

/**
 * Deterministic role-based and project-scoped authorization engine.
 * Executed on the server on every request and mirrored in UI affordances.
 */
export function authorizeAction(params: {
  user: Pick<SafeUser, 'id' | 'companyId' | 'role' | 'assignedProjectIds' | 'active'>;
  action: PermissionAction;
  targetCompanyId: string;
  targetProjectId?: string;
  submittedByUserId?: string;
}): AuthDecision {
  const { user, action, targetCompanyId, targetProjectId, submittedByUserId } = params;

  if (!user.active) {
    return { allowed: false, reason: 'Employee account is inactive.' };
  }
  if (user.companyId !== targetCompanyId) {
    return { allowed: false, reason: 'Cross-tenant operation is strictly prohibited.' };
  }

  if (targetProjectId) {
    const projectAccess = canAccessProject(user, targetCompanyId, targetProjectId);
    if (!projectAccess.allowed) {
      return projectAccess;
    }
  }

  switch (action) {
    case 'MANAGE_COMPANY_PROJECTS':
    case 'MANAGE_EMPLOYEES':
      if (user.role === 'COMPANY_ADMIN') return { allowed: true };
      return { allowed: false, reason: 'Only Company Admins can manage projects and employees.' };

    case 'MANAGE_VENDORS':
      if (
        user.role === 'COMPANY_ADMIN' ||
        user.role === 'FINANCE_CONTROLLER' ||
        user.role === 'PROJECT_MANAGER'
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason:
          'Only Company Admins, Finance Controllers, or Project Managers can onboard vendors or update statutory compliance trackers.',
      };

    case 'LOOKUP_GST_PORTAL':
      if (
        user.role === 'COMPANY_ADMIN' ||
        user.role === 'FINANCE_CONTROLLER' ||
        user.role === 'PROJECT_MANAGER'
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason:
          'Live GST portal, GSTR filing, and HSN lookups require Company Admin, Finance Controller, or Project Manager role.',
      };

    case 'RATE_VENDORS':
      if (
        user.role === 'COMPANY_ADMIN' ||
        user.role === 'FINANCE_CONTROLLER' ||
        user.role === 'PROJECT_MANAGER' ||
        user.role === 'SITE_ENGINEER'
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: 'External Auditors have read-only access and cannot submit vendor evaluations.',
      };

    case 'VIEW_PROJECT':
      return { allowed: true };

    case 'SUBMIT_PAYMENT_REQUEST':
      if (
        user.role === 'COMPANY_ADMIN' ||
        user.role === 'FINANCE_CONTROLLER' ||
        user.role === 'PROJECT_MANAGER'
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: 'Only Project Managers, Finance Controllers, or Company Admins may submit RA bills.',
      };

    case 'APPROVE_PAYMENT_REQUEST':
      if (user.role !== 'COMPANY_ADMIN' && user.role !== 'FINANCE_CONTROLLER') {
        return {
          allowed: false,
          reason: 'Authorised payment approval requires Finance Controller or Company Admin role.',
        };
      }
      if (submittedByUserId && submittedByUserId === user.id) {
        return {
          allowed: false,
          reason:
            'Maker-checker control: the employee who submitted a payment request cannot self-approve it.',
        };
      }
      return { allowed: true };

    case 'MARK_PAYMENT_PAID':
      if (user.role !== 'COMPANY_ADMIN' && user.role !== 'FINANCE_CONTROLLER') {
        return {
          allowed: false,
          reason: 'Only Finance Controllers or Company Admins can record payment disbursement UTRs.',
        };
      }
      if (submittedByUserId && submittedByUserId === user.id) {
        return {
          allowed: false,
          reason:
            'Maker-checker control: the employee who submitted a payment request cannot record its bank disbursement.',
        };
      }
      return { allowed: true };

    case 'PROPOSE_BUDGET_REVISION':
      if (
        user.role === 'COMPANY_ADMIN' ||
        user.role === 'FINANCE_CONTROLLER' ||
        user.role === 'PROJECT_MANAGER'
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: 'Only Project Managers, Finance Controllers, or Company Admins can propose budget amendments.',
      };

    case 'APPROVE_BUDGET_REVISION':
      if (user.role !== 'COMPANY_ADMIN' && user.role !== 'FINANCE_CONTROLLER') {
        return {
          allowed: false,
          reason: 'Authorised budget approval requires Finance Controller or Company Admin role.',
        };
      }
      if (submittedByUserId && submittedByUserId === user.id) {
        return {
          allowed: false,
          reason:
            'Maker-checker control: the employee who proposed a budget change cannot self-approve it.',
        };
      }
      return { allowed: true };

    case 'LOG_SITE_DPR':
      if (
        user.role === 'COMPANY_ADMIN' ||
        user.role === 'PROJECT_MANAGER' ||
        user.role === 'SITE_ENGINEER'
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: 'Only Site Engineers, Project Managers, or Company Admins can submit site DPRs.',
      };

    case 'VIEW_AUDIT_LOGS':
      if (
        user.role === 'COMPANY_ADMIN' ||
        user.role === 'FINANCE_CONTROLLER' ||
        user.role === 'AUDITOR' ||
        user.role === 'PROJECT_MANAGER'
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: 'Site Engineers do not have access to financial audit logs.',
      };

    default:
      return { allowed: false, reason: 'Unknown permission action.' };
  }
}
