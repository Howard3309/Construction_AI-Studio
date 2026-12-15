export type DataOrigin = 'DEMO' | 'LIVE';

export type StorageMode = 'FIRESTORE' | 'SANDBOX_DEMO' | 'POSTGRESQL';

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

export type VendorRoleType = 'CONTRACTOR' | 'MATERIAL_SUPPLIER' | 'CONSULTANT';

export type GstinVerificationStatus = 'VERIFIED_CHECKSUM' | 'PENDING_CHECK' | 'MISMATCH';

export type VendorRatingTier = 'PREFERRED' | 'APPROVED' | 'WATCHLIST' | 'RESTRICTED' | 'UNRATED';

export type ComplianceCategory =
  | 'GSTR_1_FILING'
  | 'EPF_ESIC_CHALLAN'
  | 'BOCW_LABOUR_LICENSE'
  | 'CAR_WC_INSURANCE'
  | 'MSME_UDYAM'
  | 'SAFETY_TEST_CERT';

export type ComplianceItemStatus = 'PENDING' | 'COMPLIANT';

export type ComplianceUrgency = 'OVERDUE' | 'DUE_SOON' | 'UPCOMING' | 'COMPLIANT';

export type GstLiveProvider = 'APPYFLOW' | 'GSTN_DIRECT' | 'NONE';

export interface GstnGatewayStatus {
  configured: boolean;
  activeProvider: GstLiveProvider;
  appyflowConfigured: boolean;
  appyflowHost?: string;
  gstnDirectConfigured: boolean;
  protocolVersion: string;
  endpointHost?: string;
  missingEnvVars: string[];
}

export interface GstnAddressBreakdown {
  buildingNo?: string;
  floorNo?: string;
  buildingName?: string;
  street?: string;
  locality?: string;
  city?: string;
  district?: string;
  state?: string;
  pincode?: string;
  latitude?: string;
  longitude?: string;
}

export interface GstnAdditionalPlace {
  nature?: string;
  address: string;
}

export interface GstnLiveTaxpayerProfile {
  gstin: string;
  legalName: string;
  tradeName: string;
  panNumber?: string;
  registrationStatus: 'ACTIVE' | 'CANCELLED' | 'SUSPENDED' | 'UNKNOWN';
  registrationStatusRaw: string;
  constitution: string;
  taxpayerType: string;
  registrationDate?: string;
  cancellationDate?: string;
  lastUpdated?: string;
  stateJurisdiction?: string;
  stateJurisdictionCode?: string;
  centralJurisdiction?: string;
  centralJurisdictionCode?: string;
  principalPlaceNature?: string;
  principalAddress?: string;
  principalAddressParts?: GstnAddressBreakdown;
  additionalPlaces: GstnAdditionalPlace[];
  natureOfBusiness: string[];
  complianceFilingFrequency?: string | null;
  embeddedFilings?: GstrFilingRecord[];
}

export interface GstnLiveLookupResult {
  status: 'LIVE_VERIFIED' | 'SANDBOX_SAMPLE' | 'NOT_CONFIGURED' | 'NOT_FOUND' | 'GATEWAY_ERROR';
  provider?: GstLiveProvider;
  httpStatus?: number;
  errorCode?: string;
  message: string;
  providerMessage?: string;
  requestedGstin?: string;
  returnedGstin?: string;
  endpointPath: string;
  checkedAtIso: string;
  missingEnvVars?: string[];
  taxpayer?: GstnLiveTaxpayerProfile;
}

export interface GstinVerificationResult {
  gstin: string;
  valid: boolean;
  formatValid: boolean;
  stateCodeValid: boolean;
  checksumValid: boolean;
  expectedCheckDigit?: string;
  pan: string;
  stateCode: string;
  stateName: string;
  entityTypeCode: string;
  entityTypeLabel: string;
  recommendedContractorType: ContractorType;
  recommendedTdsSection: TdsSection;
  supplyTypeRelativeToCompany: 'INTRA_STATE' | 'INTER_STATE' | null;
  verificationBasis: 'DETERMINISTIC_CHECKSUM' | 'GSTN_PUBLIC_API' | 'APPYFLOW_GST_API';
  issues: string[];
  liveLookup?: GstnLiveLookupResult;
}

export interface GstrFilingRecord {
  arn: string;
  dateOfFiling: string;
  modeOfFiling: string;
  returnPeriod: string;
  returnPeriodLabel: string;
  returnType: string;
  status: string;
  valid?: string;
}

export interface GstrFilingDetailsResult {
  status: 'LIVE_VERIFIED' | 'NOT_CONFIGURED' | 'NOT_FOUND' | 'GATEWAY_ERROR';
  provider: 'APPYFLOW';
  gstin: string;
  financialYear: string;
  endpointPath: string;
  httpStatus?: number;
  message: string;
  checkedAtIso: string;
  missingEnvVars?: string[];
  filings: GstrFilingRecord[];
}

export interface GstrQuarterFrequency {
  quarter: string;
  preference: 'M' | 'Q' | string;
  preferenceLabel: string;
}

export interface GstrFilingFrequencyResult {
  status: 'LIVE_VERIFIED' | 'NOT_CONFIGURED' | 'NOT_FOUND' | 'GATEWAY_ERROR';
  provider: 'APPYFLOW';
  gstin: string;
  financialYear: string;
  endpointPath: string;
  httpStatus?: number;
  message: string;
  checkedAtIso: string;
  missingEnvVars?: string[];
  quarters: GstrQuarterFrequency[];
}

export interface HsnCodeDetails {
  hsnCode: string;
  codeType: 'HSN' | 'SAC' | string;
  chapterNumber: number | null;
  chapterName: string;
  description: string;
  rate: string;
  rateRevision: string;
  cess: string;
  effectiveDate: string;
  parsedRatesPercent: number[];
}

export interface HsnLookupResult {
  status: 'LIVE_VERIFIED' | 'NOT_CONFIGURED' | 'NOT_FOUND' | 'GATEWAY_ERROR';
  provider: 'APPYFLOW';
  hsnCode: string;
  endpointPath: string;
  httpStatus?: number;
  message: string;
  checkedAtIso: string;
  missingEnvVars?: string[];
  details?: HsnCodeDetails;
}

export interface Vendor {
  id: string;
  companyId: string;
  name: string;
  vendorRole: VendorRoleType;
  tradeCategory: string;
  gstin: string;
  pan: string;
  stateCode: string;
  stateName: string;
  contractorType: ContractorType;
  defaultTdsSection: TdsSection;
  contactPerson: string;
  contactPhone: string;
  contactEmail: string;
  msmeRegistered: boolean;
  empanelmentStatus: 'ACTIVE' | 'ON_HOLD';
  gstinVerificationStatus: GstinVerificationStatus;
  gstinEntityType?: string;
  gstinVerifiedAtIso?: string;
  gstinVerifiedByName?: string;
  gstinLiveStatus?: GstnLiveTaxpayerProfile['registrationStatus'];
  gstinLegalName?: string;
  dataOrigin: DataOrigin;
}

export interface VendorEvaluation {
  id: string;
  companyId: string;
  vendorId: string;
  projectId?: string;
  qualityScore: number; // 1–5
  timelinessScore: number; // 1–5
  safetyScore: number; // 1–5
  documentationScore: number; // 1–5
  compositeScore: number; // Deterministic weighted score (1.00–5.00)
  remarks: string;
  evaluatedByUserId: string;
  evaluatedByName: string;
  evaluatedAtIso: string;
  dataOrigin: DataOrigin;
}

export interface VendorRatingSummary {
  evaluationCount: number;
  overallScore: number | null;
  avgQuality: number | null;
  avgTimeliness: number | null;
  avgSafety: number | null;
  avgDocumentation: number | null;
  tier: VendorRatingTier;
}

export interface VendorComplianceItem {
  id: string;
  companyId: string;
  vendorId: string;
  category: ComplianceCategory;
  title: string;
  dueDate: string; // YYYY-MM-DD (IST)
  status: ComplianceItemStatus;
  referenceNumber?: string;
  notes?: string;
  verifiedByName?: string;
  verifiedAtIso?: string;
  updatedAtIso: string;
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
  | 'VENDOR_CREATED'
  | 'VENDOR_GSTIN_VERIFIED'
  | 'VENDOR_RATED'
  | 'VENDOR_COMPLIANCE_UPDATED'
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
  entityType:
    | 'AUTH'
    | 'PROJECT'
    | 'EMPLOYEE'
    | 'VENDOR'
    | 'PAYMENT_REQUEST'
    | 'BUDGET_REVISION'
    | 'SITE_DPR';
  entityId: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
  createdAtIso: string;
  dataOrigin: DataOrigin;
}

export interface WorkspacePayload {
  storageMode: StorageMode;
  gstnGateway: GstnGatewayStatus;
  company: Company;
  currentUser: SafeUser;
  projects: Project[];
  vendors: Vendor[];
  vendorEvaluations: VendorEvaluation[];
  vendorComplianceItems: VendorComplianceItem[];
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
