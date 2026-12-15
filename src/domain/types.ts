export type DataOrigin = 'DEMO' | 'LIVE';

export type StorageMode = 'SANDBOX_DEMO' | 'POSTGRESQL';

export type UserRole =
  | 'COMPANY_ADMIN'
  | 'FINANCE_CONTROLLER'
  | 'PROJECT_MANAGER'
  | 'SITE_ENGINEER'
  | 'AUDITOR';

export type ProjectStatus = 'PLANNING' | 'ACTIVE' | 'HANDOVER' | 'COMPLETED';

export type PaymentStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'PAID';

export type BudgetRevisionStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export type GstRatePercent = 0 | 5 | 12 | 18 | 28;

export type TdsSection =
  | 'NONE'
  | '194C_INDIVIDUAL'
  | '194C_COMPANY'
  | '194J_PROFESSIONAL';

export type ContractorType = 'INDIVIDUAL_HUF' | 'COMPANY_FIRM' | 'PROFESSIONAL';

export interface Company {
  id: string;
  name: string;
  legalName: string;
  gstin: string;
  pan: string;
  stateCode: string;
  stateName: string;
  city: string;
  dataOrigin: DataOrigin;
}

export interface SafeUser {
  id: string;
  companyId: string;
  fullName: string;
  email: string;
  designation: string;
  role: UserRole;
  assignedProjectIds: string[];
  active: boolean;
  dataOrigin: DataOrigin;
}

export interface Project {
  id: string;
  companyId: string;
  code: string;
  name: string;
  reraNumber: string;
  city: string;
  stateCode: string;
  stateName: string;
  projectType: 'RESIDENTIAL_HIGHRISE' | 'COMMERCIAL_PARK' | 'INDUSTRIAL_LOGISTICS' | 'VILLA_TOWNSHIP';
  status: ProjectStatus;
  originalBudgetPaise: number;
  revisedBudgetPaise: number;
  startDate: string; // YYYY-MM-DD
  targetCompletionDate: string; // YYYY-MM-DD
  physicalProgressPercent: number;
  dataOrigin: DataOrigin;
}

export interface Vendor {
  id: string;
  companyId: string;
  name: string;
  tradeCategory: string;
  gstin: string;
  pan: string;
  stateCode: string;
  stateName: string;
  contractorType: ContractorType;
  defaultTdsSection: TdsSection;
  dataOrigin: DataOrigin;
}

export interface BoqCostHead {
  id: string;
  companyId: string;
  projectId: string;
  costCode: string;
  title: string;
  originalBudgetPaise: number;
  approvedAmendmentsPaise: number;
  revisedBudgetPaise: number;
  dataOrigin: DataOrigin;
}

export interface PaymentRequest {
  id: string;
  companyId: string;
  projectId: string;
  costHeadId: string;
  vendorId: string;
  billNumber: string;
  workDescription: string;
  taxablePaise: number;
  gstRatePercent: GstRatePercent;
  supplyType: 'INTRA_STATE' | 'INTER_STATE';
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalGstPaise: number;
  grossInvoicePaise: number;
  tdsSection: TdsSection;
  tdsRatePercent: number;
  tdsPaise: number;
  retentionPercent: number;
  retentionPaise: number;
  netPayablePaise: number;
  status: PaymentStatus;
  submittedByUserId: string;
  submittedByName: string;
  submittedAtIso: string;
  reviewedByUserId?: string;
  reviewedByName?: string;
  reviewedAtIso?: string;
  reviewNotes?: string;
  paidByUserId?: string;
  paidByName?: string;
  paidAtIso?: string;
  utrReference?: string;
  dataOrigin: DataOrigin;
}

export interface BudgetRevision {
  id: string;
  companyId: string;
  projectId: string;
  costHeadId: string;
  revisionNumber: string;
  deltaPaise: number;
  justification: string;
  status: BudgetRevisionStatus;
  submittedByUserId: string;
  submittedByName: string;
  submittedAtIso: string;
  reviewedByUserId?: string;
  reviewedByName?: string;
  reviewedAtIso?: string;
  reviewNotes?: string;
  dataOrigin: DataOrigin;
}

export interface SiteDpr {
  id: string;
  companyId: string;
  projectId: string;
  reportDate: string; // YYYY-MM-DD (IST)
  weather: 'CLEAR' | 'HUMID' | 'LIGHT_RAIN' | 'HEAVY_RAIN';
  skilledLabourCount: number;
  unskilledLabourCount: number;
  concretePouredCum: number;
  steelConsumedMt: number;
  milestoneSummary: string;
  safetyIncidentCount: number;
  loggedByUserId: string;
  loggedByName: string;
  loggedAtIso: string;
  dataOrigin: DataOrigin;
}

export type AuditAction =
  | 'AUTH_LOGIN'
  | 'AUTH_ADMIN_CLAIMED'
  | 'PROJECT_CREATED'
  | 'EMPLOYEE_CREATED'
  | 'PAYMENT_SUBMITTED'
  | 'PAYMENT_APPROVED'
  | 'PAYMENT_REJECTED'
  | 'PAYMENT_PAID'
  | 'BUDGET_REVISION_PROPOSED'
  | 'BUDGET_REVISION_APPROVED'
  | 'BUDGET_REVISION_REJECTED'
  | 'DPR_LOGGED';

export interface AuditLog {
  id: string;
  companyId: string;
  projectId?: string;
  actorUserId: string;
  actorName: string;
  actorRole: UserRole;
  action: AuditAction;
  entityType: 'AUTH' | 'PROJECT' | 'EMPLOYEE' | 'PAYMENT_REQUEST' | 'BUDGET_REVISION' | 'SITE_DPR';
  entityId: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
  createdAtIso: string;
  dataOrigin: DataOrigin;
}

export interface WorkspacePayload {
  storageMode: StorageMode;
  company: Company;
  currentUser: SafeUser;
  projects: Project[];
  vendors: Vendor[];
  costHeads: BoqCostHead[];
  paymentRequests: PaymentRequest[];
  budgetRevisions: BudgetRevision[];
  dprs: SiteDpr[];
  employees: SafeUser[];
  auditLogs: AuditLog[];
}

export interface SandboxPersonaPreview {
  userId: string;
  companyId: string;
  companyName: string;
  fullName: string;
  email: string;
  designation: string;
  role: UserRole;
  scopeSummary: string;
}
