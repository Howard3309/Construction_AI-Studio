import crypto from 'node:crypto';
import {
  calculateConstructionBillTax,
  MAX_SAFE_BUDGET_PAISE,
  rupeesToPaise,
} from '../domain/finance.ts';
import { canAccessProject, hasCompanyWideProjectScope } from '../domain/rbac.ts';
import {
  calculateEvaluationComposite,
  computeGstinCheckDigit,
  isValidIsoDate,
  verifyIndianGstin,
} from '../domain/vendors.ts';
import type {
  AuditAction,
  AuditLog,
  BoqCostHead,
  BudgetRevision,
  Company,
  ComplianceCategory,
  ComplianceItemStatus,
  ContractorType,
  GstinVerificationResult,
  GstnLiveLookupResult,
  GstRatePercent,
  PaymentRequest,
  Project,
  SafeUser,
  SandboxPersonaPreview,
  SiteDpr,
  StorageMode,
  TdsSection,
  UserRole,
  Vendor,
  VendorComplianceItem,
  VendorEvaluation,
  VendorRoleType,
  WorkspacePayload,
} from '../domain/types.ts';
import { burnLoginWorkFactor, hashPassword, verifyPassword } from './auth.ts';
import { getGstnGatewayStatus } from './gstnClient.ts';

interface StoredUser extends SafeUser {
  passwordHash: string | null; // Null until claimed via first-run setup or set by Company Admin
}

class RajbuildStore {
  public readonly storageMode: StorageMode;
  private companies: Company[] = [];
  private users: StoredUser[] = [];
  private projects: Project[] = [];
  private vendors: Vendor[] = [];
  private vendorEvaluations: VendorEvaluation[] = [];
  private vendorComplianceItems: VendorComplianceItem[] = [];
  private costHeads: BoqCostHead[] = [];
  private paymentRequests: PaymentRequest[] = [];
  private budgetRevisions: BudgetRevision[] = [];
  private dprs: SiteDpr[] = [];
  private auditLogs: AuditLog[] = [];
  private primaryAdminClaimed = false;

  constructor() {
    // Never fabricate a live PostgreSQL connection: only switch modes when a live PostgreSQL driver is wired & configured.
    this.storageMode = 'SANDBOX_DEMO';
    this.seedSandboxTenants();
  }

  public isSandboxAvailable(): boolean {
    return this.storageMode === 'SANDBOX_DEMO' && process.env.NODE_ENV !== 'production';
  }

  public isAdminBootstrapConfiguredViaEnv(): boolean {
    return Boolean(
      process.env.ADMIN_BOOTSTRAP_PASSCODE &&
        process.env.ADMIN_BOOTSTRAP_PASSCODE.trim().length >= 8,
    );
  }

  public isPrimaryAdminClaimed(): boolean {
    return this.primaryAdminClaimed || this.isAdminBootstrapConfiguredViaEnv();
  }

  private toSafeUser(user: StoredUser): SafeUser {
    const { passwordHash: _passwordHash, ...safe } = user;
    return {
      ...safe,
      assignedProjectIds: [...safe.assignedProjectIds],
    };
  }

  private seedSandboxTenants(): void {
    // TENANT 1: RAJ ENTERPRISES (Maharashtra)
    const rajCompany: Company = {
      id: 'comp-raj',
      name: 'RAJ ENTERPRISES',
      legalName: 'Raj Enterprises Infrastructure & Developers LLP',
      gstin: '27AABCR4821K1Z5',
      pan: 'AABCR4821K',
      stateCode: '27',
      stateName: 'Maharashtra',
      city: 'Mumbai',
      dataOrigin: 'DEMO',
    };

    // TENANT 2: Deccan Infra Developers (Karnataka) — proves strict multi-tenant isolation
    const deccanCompany: Company = {
      id: 'comp-deccan',
      name: 'Deccan Infra Developers',
      legalName: 'Deccan Infra Developers Pvt. Ltd.',
      gstin: '29AABCD7719M1Z2',
      pan: 'AABCD7719M',
      stateCode: '29',
      stateName: 'Karnataka',
      city: 'Bengaluru',
      dataOrigin: 'DEMO',
    };

    this.companies = [rajCompany, deccanCompany];

    // Projects
    const rajTower: Project = {
      id: 'proj-raj-tower',
      companyId: 'comp-raj',
      code: 'RAJ-THN-01',
      name: 'Raj Residency — Tower A & B',
      reraNumber: 'P51900048211',
      city: 'Thane West',
      stateCode: '27',
      stateName: 'Maharashtra',
      projectType: 'RESIDENTIAL_HIGHRISE',
      status: 'ACTIVE',
      originalBudgetPaise: rupeesToPaise(485_000_000), // ₹48.50 Cr
      revisedBudgetPaise: rupeesToPaise(485_000_000),
      startDate: '2025-04-15',
      targetCompletionDate: '2028-03-31',
      physicalProgressPercent: 46,
      dataOrigin: 'DEMO',
    };

    const rajPark: Project = {
      id: 'proj-raj-park',
      companyId: 'comp-raj',
      code: 'RAJ-PUN-02',
      name: 'Raj Industrial Logistics Park Ph-II',
      reraNumber: 'P52100051904',
      city: 'Chakan MIDC, Pune',
      stateCode: '27',
      stateName: 'Maharashtra',
      projectType: 'INDUSTRIAL_LOGISTICS',
      status: 'ACTIVE',
      originalBudgetPaise: rupeesToPaise(320_000_000), // ₹32.00 Cr
      revisedBudgetPaise: rupeesToPaise(320_000_000),
      startDate: '2025-11-01',
      targetCompletionDate: '2027-09-30',
      physicalProgressPercent: 28,
      dataOrigin: 'DEMO',
    };

    const deccanVillas: Project = {
      id: 'proj-deccan-villas',
      companyId: 'comp-deccan',
      code: 'DEC-BLR-01',
      name: 'Deccan Veranda Villas',
      reraNumber: 'PRM/KA/RERA/1251/446/PR/240912',
      city: 'Sarjapur Road, Bengaluru',
      stateCode: '29',
      stateName: 'Karnataka',
      projectType: 'VILLA_TOWNSHIP',
      status: 'ACTIVE',
      originalBudgetPaise: rupeesToPaise(640_000_000), // ₹64.00 Cr
      revisedBudgetPaise: rupeesToPaise(640_000_000),
      startDate: '2025-02-10',
      targetCompletionDate: '2027-12-15',
      physicalProgressPercent: 54,
      dataOrigin: 'DEMO',
    };

    this.projects = [rajTower, rajPark, deccanVillas];

    // Individual Employees (no hardcoded plaintext passwords)
    this.users = [
      {
        id: 'usr-raj-admin',
        companyId: 'comp-raj',
        fullName: 'Rajesh Sharma',
        email: 'rajesh.sharma@rajenterprises.in',
        designation: 'Managing Director',
        role: 'COMPANY_ADMIN',
        assignedProjectIds: ['proj-raj-tower', 'proj-raj-park'],
        active: true,
        passwordHash: null,
        dataOrigin: 'DEMO',
      },
      {
        id: 'usr-raj-fin',
        companyId: 'comp-raj',
        fullName: 'Meera Kulkarni',
        email: 'meera.kulkarni@rajenterprises.in',
        designation: 'VP Finance & Accounts',
        role: 'FINANCE_CONTROLLER',
        assignedProjectIds: ['proj-raj-tower', 'proj-raj-park'],
        active: true,
        passwordHash: null,
        dataOrigin: 'DEMO',
      },
      {
        id: 'usr-raj-pm',
        companyId: 'comp-raj',
        fullName: 'Vikram Deshmukh',
        email: 'vikram.deshmukh@rajenterprises.in',
        designation: 'Senior Project Manager',
        role: 'PROJECT_MANAGER',
        assignedProjectIds: ['proj-raj-tower'], // Strictly scoped to Tower A & B only
        active: true,
        passwordHash: null,
        dataOrigin: 'DEMO',
      },
      {
        id: 'usr-raj-se',
        companyId: 'comp-raj',
        fullName: 'Arjun Nair',
        email: 'arjun.nair@rajenterprises.in',
        designation: 'Site Civil Engineer',
        role: 'SITE_ENGINEER',
        assignedProjectIds: ['proj-raj-tower'], // Strictly scoped to Tower A & B only
        active: true,
        passwordHash: null,
        dataOrigin: 'DEMO',
      },
      {
        id: 'usr-raj-aud',
        companyId: 'comp-raj',
        fullName: 'Kavita Joshi',
        email: 'kavita.joshi@rajenterprises.in',
        designation: 'Statutory Internal Auditor (CA)',
        role: 'AUDITOR',
        assignedProjectIds: ['proj-raj-tower', 'proj-raj-park'],
        active: true,
        passwordHash: null,
        dataOrigin: 'DEMO',
      },
      {
        id: 'usr-dec-admin',
        companyId: 'comp-deccan',
        fullName: 'Suresh Reddy',
        email: 'suresh.reddy@deccaninfra.in',
        designation: 'Director — Operations',
        role: 'COMPANY_ADMIN',
        assignedProjectIds: ['proj-deccan-villas'],
        active: true,
        passwordHash: null,
        dataOrigin: 'DEMO',
      },
      {
        id: 'usr-dec-pm',
        companyId: 'comp-deccan',
        fullName: 'Ananya Rao',
        email: 'ananya.rao@deccaninfra.in',
        designation: 'Project Manager — Villas',
        role: 'PROJECT_MANAGER',
        assignedProjectIds: ['proj-deccan-villas'],
        active: true,
        passwordHash: null,
        dataOrigin: 'DEMO',
      },
    ];

    const mkGstin = (prefix14: string) => `${prefix14}${computeGstinCheckDigit(prefix14)}`;

    // Vendors (Intra-state & Inter-state — mathematically valid Mod-36 GSTINs)
    this.vendors = [
      {
        id: 'vnd-sahyadri-rcc',
        companyId: 'comp-raj',
        name: 'Sahyadri Civil & RCC Contractors Pvt. Ltd.',
        vendorRole: 'CONTRACTOR',
        tradeCategory: 'RCC Superstructure & Shuttering',
        gstin: mkGstin('27AADCS3910B1Z'),
        pan: 'AADCS3910B',
        stateCode: '27',
        stateName: 'Maharashtra',
        contractorType: 'COMPANY_FIRM',
        defaultTdsSection: '194C_COMPANY',
        contactPerson: 'Rajeshwar Patil',
        contactPhone: '+91 98204 51190',
        contactEmail: 'billing@sahyadricivil.in',
        msmeRegistered: false,
        empanelmentStatus: 'ACTIVE',
        gstinVerificationStatus: 'VERIFIED_CHECKSUM',
        gstinEntityType: 'Company (Pvt. Ltd. / Public Ltd.)',
        gstinVerifiedAtIso: '2026-12-01T06:00:00.000Z',
        gstinVerifiedByName: 'Meera Kulkarni',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vnd-bharat-steel',
        companyId: 'comp-raj',
        name: 'Kutch TMT & Structural Steel Mills Ltd.',
        vendorRole: 'MATERIAL_SUPPLIER',
        tradeCategory: 'Fe-550D TMT Reinforcement Steel',
        gstin: mkGstin('24AABCK9014H1Z'), // Gujarat (24) -> Inter-state IGST for Maharashtra (27)
        pan: 'AABCK9014H',
        stateCode: '24',
        stateName: 'Gujarat',
        contractorType: 'COMPANY_FIRM',
        defaultTdsSection: 'NONE',
        contactPerson: 'Harshad Patel',
        contactPhone: '+91 98250 77214',
        contactEmail: 'dispatch@kutchtmt.in',
        msmeRegistered: false,
        empanelmentStatus: 'ACTIVE',
        gstinVerificationStatus: 'VERIFIED_CHECKSUM',
        gstinEntityType: 'Company (Pvt. Ltd. / Public Ltd.)',
        gstinVerifiedAtIso: '2026-12-02T07:30:00.000Z',
        gstinVerifiedByName: 'Meera Kulkarni',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vnd-axis-arch',
        companyId: 'comp-raj',
        name: 'Studio Vastu & Structural Consultants LLP',
        vendorRole: 'CONSULTANT',
        tradeCategory: 'Architectural & Structural Engineering',
        gstin: mkGstin('27AAAFS7120E1Z'),
        pan: 'AAAFS7120E',
        stateCode: '27',
        stateName: 'Maharashtra',
        contractorType: 'PROFESSIONAL',
        defaultTdsSection: '194J_PROFESSIONAL',
        contactPerson: 'Ar. Devika Deshpande',
        contactPhone: '+91 98211 30482',
        contactEmail: 'accounts@studiovastu.in',
        msmeRegistered: true,
        empanelmentStatus: 'ACTIVE',
        gstinVerificationStatus: 'VERIFIED_CHECKSUM',
        gstinEntityType: 'Partnership Firm / LLP',
        gstinVerifiedAtIso: '2026-12-03T08:15:00.000Z',
        gstinVerifiedByName: 'Rajesh Sharma',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vnd-konkan-mep',
        companyId: 'comp-raj',
        name: 'Konkan MEP & Fire Safety Works',
        vendorRole: 'CONTRACTOR',
        tradeCategory: 'Electrical, Plumbing & Fire Fighting',
        gstin: mkGstin('27ABKPK5582R1Z'),
        pan: 'ABKPK5582R',
        stateCode: '27',
        stateName: 'Maharashtra',
        contractorType: 'INDIVIDUAL_HUF',
        defaultTdsSection: '194C_INDIVIDUAL',
        contactPerson: 'Pradeep Sawant',
        contactPhone: '+91 97690 88421',
        contactEmail: 'projects@konkanmep.in',
        msmeRegistered: true,
        empanelmentStatus: 'ACTIVE',
        gstinVerificationStatus: 'PENDING_CHECK',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vnd-cauvery-build',
        companyId: 'comp-deccan',
        name: 'Cauvery Civil Works & Infra Pvt. Ltd.',
        vendorRole: 'CONTRACTOR',
        tradeCategory: 'Villa Masonry & Civil Package',
        gstin: mkGstin('29AABCC6140D1Z'),
        pan: 'AABCC6140D',
        stateCode: '29',
        stateName: 'Karnataka',
        contractorType: 'COMPANY_FIRM',
        defaultTdsSection: '194C_COMPANY',
        contactPerson: 'Naveen Gowda',
        contactPhone: '+91 98450 61209',
        contactEmail: 'contracts@cauveryinfra.in',
        msmeRegistered: false,
        empanelmentStatus: 'ACTIVE',
        gstinVerificationStatus: 'VERIFIED_CHECKSUM',
        gstinEntityType: 'Company (Pvt. Ltd. / Public Ltd.)',
        gstinVerifiedAtIso: '2026-12-05T06:45:00.000Z',
        gstinVerifiedByName: 'Suresh Reddy',
        dataOrigin: 'DEMO',
      },
    ];

    // Seeded Demo Vendor Performance Evaluations
    this.vendorEvaluations = [
      {
        id: 'vev-101',
        companyId: 'comp-raj',
        vendorId: 'vnd-sahyadri-rcc',
        projectId: 'proj-raj-tower',
        qualityScore: 5,
        timelinessScore: 4,
        safetyScore: 5,
        documentationScore: 4,
        compositeScore: calculateEvaluationComposite({
          qualityScore: 5,
          timelinessScore: 4,
          safetyScore: 5,
          documentationScore: 4,
        }),
        remarks: 'Consistent M40 cube test strength on Tower A slabs 10–13; zero EHS violations.',
        evaluatedByUserId: 'usr-raj-pm',
        evaluatedByName: 'Vikram Deshmukh',
        evaluatedAtIso: '2026-12-08T10:30:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vev-102',
        companyId: 'comp-raj',
        vendorId: 'vnd-sahyadri-rcc',
        projectId: 'proj-raj-park',
        qualityScore: 4,
        timelinessScore: 4,
        safetyScore: 4,
        documentationScore: 5,
        compositeScore: calculateEvaluationComposite({
          qualityScore: 4,
          timelinessScore: 4,
          safetyScore: 4,
          documentationScore: 5,
        }),
        remarks: 'Accurate measurement sheets and timely e-invoice upload.',
        evaluatedByUserId: 'usr-raj-fin',
        evaluatedByName: 'Meera Kulkarni',
        evaluatedAtIso: '2026-12-12T08:15:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vev-103',
        companyId: 'comp-raj',
        vendorId: 'vnd-bharat-steel',
        projectId: 'proj-raj-tower',
        qualityScore: 5,
        timelinessScore: 4,
        safetyScore: 4,
        documentationScore: 5,
        compositeScore: calculateEvaluationComposite({
          qualityScore: 5,
          timelinessScore: 4,
          safetyScore: 4,
          documentationScore: 5,
        }),
        remarks: 'Lot #19 Fe-550D TMT delivered with Mill Test Certificates and weighbridge slips.',
        evaluatedByUserId: 'usr-raj-se',
        evaluatedByName: 'Arjun Nair',
        evaluatedAtIso: '2026-12-13T09:00:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vev-104',
        companyId: 'comp-raj',
        vendorId: 'vnd-axis-arch',
        projectId: 'proj-raj-tower',
        qualityScore: 5,
        timelinessScore: 5,
        safetyScore: 5,
        documentationScore: 4,
        compositeScore: calculateEvaluationComposite({
          qualityScore: 5,
          timelinessScore: 5,
          safetyScore: 5,
          documentationScore: 4,
        }),
        remarks: 'GFC structural drawings released ahead of Tower A slab 15 schedule.',
        evaluatedByUserId: 'usr-raj-pm',
        evaluatedByName: 'Vikram Deshmukh',
        evaluatedAtIso: '2026-12-10T11:20:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vev-105',
        companyId: 'comp-raj',
        vendorId: 'vnd-konkan-mep',
        projectId: 'proj-raj-tower',
        qualityScore: 4,
        timelinessScore: 3,
        safetyScore: 3,
        documentationScore: 3,
        compositeScore: calculateEvaluationComposite({
          qualityScore: 4,
          timelinessScore: 3,
          safetyScore: 3,
          documentationScore: 3,
        }),
        remarks: 'Fire riser pressure testing delayed by 4 days; EPF challan submission pending.',
        evaluatedByUserId: 'usr-raj-pm',
        evaluatedByName: 'Vikram Deshmukh',
        evaluatedAtIso: '2026-12-11T12:10:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vev-201',
        companyId: 'comp-deccan',
        vendorId: 'vnd-cauvery-build',
        projectId: 'proj-deccan-villas',
        qualityScore: 4,
        timelinessScore: 5,
        safetyScore: 4,
        documentationScore: 5,
        compositeScore: calculateEvaluationComposite({
          qualityScore: 4,
          timelinessScore: 5,
          safetyScore: 4,
          documentationScore: 5,
        }),
        remarks: 'Cluster A–C villa masonry ahead of schedule with clean GST compliance.',
        evaluatedByUserId: 'usr-dec-admin',
        evaluatedByName: 'Suresh Reddy',
        evaluatedAtIso: '2026-12-09T11:00:00.000Z',
        dataOrigin: 'DEMO',
      },
    ];

    // Seeded Demo Statutory & Contractual Compliance Due Dates (IST calendar dates)
    this.vendorComplianceItems = [
      {
        id: 'cmp-101',
        companyId: 'comp-raj',
        vendorId: 'vnd-sahyadri-rcc',
        category: 'GSTR_1_FILING',
        title: 'GSTR-1 Nov 2026 ITC Reconciliation',
        dueDate: '2026-12-11', // Overdue as of Dec 15, 2026
        status: 'PENDING',
        notes: 'Confirm RA-THN-2026-014 invoice reflection in GSTR-2B before next release.',
        updatedAtIso: '2026-12-01T08:00:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'cmp-102',
        companyId: 'comp-raj',
        vendorId: 'vnd-sahyadri-rcc',
        category: 'EPF_ESIC_CHALLAN',
        title: 'EPF & ESIC Labour Wage Challan (Nov 2026)',
        dueDate: '2026-12-20', // Due soon (within 15d)
        status: 'PENDING',
        notes: 'ECR receipt required for 140 deployed RCC crew at Thane site.',
        updatedAtIso: '2026-12-05T09:00:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'cmp-103',
        companyId: 'comp-raj',
        vendorId: 'vnd-sahyadri-rcc',
        category: 'CAR_WC_INSURANCE',
        title: 'Workmen Compensation Policy (FY 26–27)',
        dueDate: '2027-03-31',
        status: 'COMPLIANT',
        referenceNumber: 'ICICI-WC-2026-88412',
        notes: 'Covers up to 250 site workers under Thane & Pune sites.',
        verifiedByName: 'Meera Kulkarni',
        verifiedAtIso: '2026-11-28T06:30:00.000Z',
        updatedAtIso: '2026-11-28T06:30:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'cmp-104',
        companyId: 'comp-raj',
        vendorId: 'vnd-konkan-mep',
        category: 'EPF_ESIC_CHALLAN',
        title: 'EPF & ESIC Monthly Return (Nov 2026)',
        dueDate: '2026-12-10', // Overdue
        status: 'PENDING',
        notes: 'Hold RA bill release until paid challan TRRN is submitted.',
        updatedAtIso: '2026-12-02T10:00:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'cmp-105',
        companyId: 'comp-raj',
        vendorId: 'vnd-konkan-mep',
        category: 'BOCW_LABOUR_LICENSE',
        title: 'Maharashtra CLRA / BOCW Labour License Renewal',
        dueDate: '2026-12-28', // Due soon
        status: 'PENDING',
        notes: 'Site labour strength crossing 35 technicians during MEP peak.',
        updatedAtIso: '2026-12-04T09:30:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'cmp-106',
        companyId: 'comp-raj',
        vendorId: 'vnd-bharat-steel',
        category: 'SAFETY_TEST_CERT',
        title: 'NABL Chemical & Tensile Test Certificate (Batch Q4)',
        dueDate: '2027-01-25', // Upcoming
        status: 'PENDING',
        notes: 'Required for next 200 MT Fe-550D dispatch lot.',
        updatedAtIso: '2026-12-10T07:00:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'cmp-107',
        companyId: 'comp-raj',
        vendorId: 'vnd-axis-arch',
        category: 'MSME_UDYAM',
        title: 'MSME Udyam Declaration (Income Tax Sec 43B(h))',
        dueDate: '2027-03-31',
        status: 'COMPLIANT',
        referenceNumber: 'UDYAM-MH-19-0248811',
        notes: 'Small enterprise — 45-day payment cycle tracked by Finance.',
        verifiedByName: 'Meera Kulkarni',
        verifiedAtIso: '2026-12-03T10:00:00.000Z',
        updatedAtIso: '2026-12-03T10:00:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'cmp-201',
        companyId: 'comp-deccan',
        vendorId: 'vnd-cauvery-build',
        category: 'BOCW_LABOUR_LICENSE',
        title: 'Karnataka BOCW Site Contractor License',
        dueDate: '2026-12-24', // Due soon
        status: 'PENDING',
        notes: 'Renewal docket submitted to Bengaluru Labour Commissioner.',
        updatedAtIso: '2026-12-06T08:00:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'cmp-202',
        companyId: 'comp-deccan',
        vendorId: 'vnd-cauvery-build',
        category: 'GSTR_1_FILING',
        title: 'GSTR-1 Nov 2026 Invoice Matching',
        dueDate: '2026-12-11',
        status: 'COMPLIANT',
        referenceNumber: 'ARN-AA291226009481K',
        verifiedByName: 'Suresh Reddy',
        verifiedAtIso: '2026-12-10T09:15:00.000Z',
        updatedAtIso: '2026-12-10T09:15:00.000Z',
        dataOrigin: 'DEMO',
      },
    ];

    // BOQ Cost Heads
    this.costHeads = [
      {
        id: 'ch-tower-rcc',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        costCode: 'BOQ-01',
        title: 'Excavation, Piling & RCC Superstructure',
        originalBudgetPaise: rupeesToPaise(210_000_000),
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: rupeesToPaise(210_000_000),
        dataOrigin: 'DEMO',
      },
      {
        id: 'ch-tower-steel',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        costCode: 'BOQ-02',
        title: 'Reinforcement Steel & RMC Material Supply',
        originalBudgetPaise: rupeesToPaise(125_000_000),
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: rupeesToPaise(125_000_000),
        dataOrigin: 'DEMO',
      },
      {
        id: 'ch-tower-mep',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        costCode: 'BOQ-03',
        title: 'MEP, Elevators & Fire Safety Systems',
        originalBudgetPaise: rupeesToPaise(95_000_000),
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: rupeesToPaise(95_000_000),
        dataOrigin: 'DEMO',
      },
      {
        id: 'ch-tower-consult',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        costCode: 'BOQ-04',
        title: 'Architecture, PMC & RERA Statutory Fees',
        originalBudgetPaise: rupeesToPaise(55_000_000),
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: rupeesToPaise(55_000_000),
        dataOrigin: 'DEMO',
      },
      {
        id: 'ch-park-peb',
        companyId: 'comp-raj',
        projectId: 'proj-raj-park',
        costCode: 'BOQ-01',
        title: 'PEB Steel Warehouse Frame & FM2 Flooring',
        originalBudgetPaise: rupeesToPaise(220_000_000),
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: rupeesToPaise(220_000_000),
        dataOrigin: 'DEMO',
      },
      {
        id: 'ch-park-infra',
        companyId: 'comp-raj',
        projectId: 'proj-raj-park',
        costCode: 'BOQ-02',
        title: 'Internal Concrete Roads, Stormwater & STP',
        originalBudgetPaise: rupeesToPaise(100_000_000),
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: rupeesToPaise(100_000_000),
        dataOrigin: 'DEMO',
      },
      {
        id: 'ch-deccan-civil',
        companyId: 'comp-deccan',
        projectId: 'proj-deccan-villas',
        costCode: 'BOQ-01',
        title: 'Villa Cluster A–C Civil & Structural Shell',
        originalBudgetPaise: rupeesToPaise(420_000_000),
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: rupeesToPaise(420_000_000),
        dataOrigin: 'DEMO',
      },
    ];

    // Seed deterministic Payment Requests (RA Bills)
    const bill1Tax = calculateConstructionBillTax({
      taxablePaise: rupeesToPaise(18_500_000), // ₹1.85 Cr
      gstRatePercent: 18,
      companyStateCode: '27',
      vendorStateCode: '27',
      tdsSection: '194C_COMPANY',
      retentionPercent: 5,
    });

    const bill2Tax = calculateConstructionBillTax({
      taxablePaise: rupeesToPaise(9_200_000), // ₹92 L
      gstRatePercent: 18,
      companyStateCode: '27',
      vendorStateCode: '24', // Inter-state Gujarat -> IGST
      tdsSection: 'NONE',
      retentionPercent: 0,
    });

    const bill3Tax = calculateConstructionBillTax({
      taxablePaise: rupeesToPaise(2_400_000), // ₹24 L
      gstRatePercent: 18,
      companyStateCode: '27',
      vendorStateCode: '27',
      tdsSection: '194J_PROFESSIONAL',
      retentionPercent: 0,
    });

    const bill4Tax = calculateConstructionBillTax({
      taxablePaise: rupeesToPaise(14_000_000), // ₹1.40 Cr
      gstRatePercent: 18,
      companyStateCode: '27',
      vendorStateCode: '27',
      tdsSection: '194C_COMPANY',
      retentionPercent: 5,
    });

    const deccanBillTax = calculateConstructionBillTax({
      taxablePaise: rupeesToPaise(21_000_000),
      gstRatePercent: 18,
      companyStateCode: '29',
      vendorStateCode: '29',
      tdsSection: '194C_COMPANY',
      retentionPercent: 5,
    });

    this.paymentRequests = [
      {
        id: 'pay-raj-101',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        costHeadId: 'ch-tower-rcc',
        vendorId: 'vnd-sahyadri-rcc',
        billNumber: 'RA-THN-2026-014',
        workDescription: 'Tower A — 12th & 13th Floor Slab RCC Casting & Aluminium Formwork',
        ...bill1Tax,
        status: 'PAID',
        submittedByUserId: 'usr-raj-pm',
        submittedByName: 'Vikram Deshmukh',
        submittedAtIso: '2026-12-04T05:45:00.000Z',
        reviewedByUserId: 'usr-raj-fin',
        reviewedByName: 'Meera Kulkarni',
        reviewedAtIso: '2026-12-05T08:15:00.000Z',
        reviewNotes: 'Quantity verified against QS measurement book MB-412. Approved for disbursement.',
        paidByUserId: 'usr-raj-fin',
        paidByName: 'Meera Kulkarni',
        paidAtIso: '2026-12-06T09:30:00.000Z',
        utrReference: 'HDFCR52026120600814219',
        dataOrigin: 'DEMO',
      },
      {
        id: 'pay-raj-102',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        costHeadId: 'ch-tower-steel',
        vendorId: 'vnd-bharat-steel',
        billNumber: 'INV-KSM-26-8841',
        workDescription: '142 MT Fe-550D TMT Bars (16mm / 20mm) — Lot #19 with MTC & Weighbridge Slip',
        ...bill2Tax,
        status: 'PENDING_APPROVAL',
        submittedByUserId: 'usr-raj-pm',
        submittedByName: 'Vikram Deshmukh',
        submittedAtIso: '2026-12-13T06:20:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'pay-raj-103',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        costHeadId: 'ch-tower-consult',
        vendorId: 'vnd-axis-arch',
        billNumber: 'SVS-2026-Q4-09',
        workDescription: 'GFC Structural Working Drawings — Floors 15 to 22 & Wind Tunnel Sign-off',
        ...bill3Tax,
        status: 'APPROVED',
        submittedByUserId: 'usr-raj-pm',
        submittedByName: 'Vikram Deshmukh',
        submittedAtIso: '2026-12-10T07:10:00.000Z',
        reviewedByUserId: 'usr-raj-admin',
        reviewedByName: 'Rajesh Sharma',
        reviewedAtIso: '2026-12-11T11:05:00.000Z',
        reviewNotes: 'Milestone deliverables signed off by structural peer reviewer. Ready for RTGS.',
        dataOrigin: 'DEMO',
      },
      {
        id: 'pay-raj-104',
        companyId: 'comp-raj',
        projectId: 'proj-raj-park',
        costHeadId: 'ch-park-peb',
        vendorId: 'vnd-sahyadri-rcc',
        billNumber: 'RA-PUN-2026-006',
        workDescription: 'Warehouse Bay 2 — Pedestal Footings & Laser-Screed FM2 Floor Preparation',
        ...bill4Tax,
        status: 'PENDING_APPROVAL',
        submittedByUserId: 'usr-raj-fin',
        submittedByName: 'Meera Kulkarni',
        submittedAtIso: '2026-12-12T10:15:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'pay-dec-201',
        companyId: 'comp-deccan',
        projectId: 'proj-deccan-villas',
        costHeadId: 'ch-deccan-civil',
        vendorId: 'vnd-cauvery-build',
        billNumber: 'DEC-RA-2026-019',
        workDescription: 'Cluster B Villas (14 Units) — Roof Slab & Internal AAC Block Masonry',
        ...deccanBillTax,
        status: 'PAID',
        submittedByUserId: 'usr-dec-pm',
        submittedByName: 'Ananya Rao',
        submittedAtIso: '2026-12-08T06:00:00.000Z',
        reviewedByUserId: 'usr-dec-admin',
        reviewedByName: 'Suresh Reddy',
        reviewedAtIso: '2026-12-08T11:30:00.000Z',
        reviewNotes: 'Roof slab cube test reports and AAC masonry measurement book verified.',
        paidByUserId: 'usr-dec-admin',
        paidByName: 'Suresh Reddy',
        paidAtIso: '2026-12-09T09:00:00.000Z',
        utrReference: 'ICICR52026120900441902',
        dataOrigin: 'DEMO',
      },
    ];

    // Seed Pending Budget Amendment
    this.budgetRevisions = [
      {
        id: 'brev-raj-01',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        costHeadId: 'ch-tower-mep',
        revisionNumber: 'BCR-THN-003',
        deltaPaise: rupeesToPaise(4_500_000), // +₹45 L
        justification:
          'Upgraded high-speed regenerative passenger lifts and MSEDCL dual-transformer switchgear per revised Thane Municipal Fire NOC.',
        status: 'PENDING_APPROVAL',
        submittedByUserId: 'usr-raj-pm',
        submittedByName: 'Vikram Deshmukh',
        submittedAtIso: '2026-12-13T09:00:00.000Z',
        dataOrigin: 'DEMO',
      },
    ];

    // Seed Site DPRs
    this.dprs = [
      {
        id: 'dpr-raj-01',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        reportDate: '2026-12-14',
        weather: 'CLEAR',
        skilledLabourCount: 84,
        unskilledLabourCount: 112,
        concretePouredCum: 148.5,
        steelConsumedMt: 18.4,
        milestoneSummary:
          'Tower A 14th floor slab pour completed (M40 RMC batch cubes sampled for 7-day & 28-day crushing). Tower B core shear wall shuttering aligned.',
        safetyIncidentCount: 0,
        loggedByUserId: 'usr-raj-se',
        loggedByName: 'Arjun Nair',
        loggedAtIso: '2026-12-14T11:00:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'dpr-raj-02',
        companyId: 'comp-raj',
        projectId: 'proj-raj-park',
        reportDate: '2026-12-14',
        weather: 'CLEAR',
        skilledLabourCount: 42,
        unskilledLabourCount: 65,
        concretePouredCum: 92.0,
        steelConsumedMt: 11.2,
        milestoneSummary:
          'Bay 2 column pedestals cured; crane erection scheduled for grid lines D1–D8.',
        safetyIncidentCount: 0,
        loggedByUserId: 'usr-raj-admin',
        loggedByName: 'Rajesh Sharma',
        loggedAtIso: '2026-12-14T10:20:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'dpr-dec-01',
        companyId: 'comp-deccan',
        projectId: 'proj-deccan-villas',
        reportDate: '2026-12-14',
        weather: 'HUMID',
        skilledLabourCount: 68,
        unskilledLabourCount: 94,
        concretePouredCum: 76.0,
        steelConsumedMt: 9.1,
        milestoneSummary: 'Cluster B waterproof sunken slab testing passed for 12 villas.',
        safetyIncidentCount: 0,
        loggedByUserId: 'usr-dec-admin',
        loggedByName: 'Suresh Reddy',
        loggedAtIso: '2026-12-14T08:40:00.000Z',
        dataOrigin: 'DEMO',
      },
    ];

    // Seed Audit Logs
    this.auditLogs = [
      {
        id: 'aud-101',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        actorUserId: 'usr-raj-fin',
        actorName: 'Meera Kulkarni',
        actorRole: 'FINANCE_CONTROLLER',
        action: 'PAYMENT_PAID',
        entityType: 'PAYMENT_REQUEST',
        entityId: 'pay-raj-101',
        summary:
          'Disbursed RA-THN-2026-014 (Net ₹2,05,35,000) to Sahyadri Civil & RCC Contractors via UTR HDFCR52026120600814219.',
        createdAtIso: '2026-12-06T09:30:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'aud-102',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        actorUserId: 'usr-raj-admin',
        actorName: 'Rajesh Sharma',
        actorRole: 'COMPANY_ADMIN',
        action: 'PAYMENT_APPROVED',
        entityType: 'PAYMENT_REQUEST',
        entityId: 'pay-raj-103',
        summary:
          'Approved consultancy invoice SVS-2026-Q4-09 (Gross ₹28,32,000; Sec 194J TDS ₹2,40,000).',
        createdAtIso: '2026-12-11T11:05:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'aud-103',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        actorUserId: 'usr-raj-pm',
        actorName: 'Vikram Deshmukh',
        actorRole: 'PROJECT_MANAGER',
        action: 'BUDGET_REVISION_PROPOSED',
        entityType: 'BUDGET_REVISION',
        entityId: 'brev-raj-01',
        summary:
          'Proposed budget amendment BCR-THN-003 (+₹45,00,000) on BOQ-03 MEP & Fire Safety Systems. Awaiting human approval.',
        createdAtIso: '2026-12-13T09:00:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'aud-104',
        companyId: 'comp-raj',
        projectId: 'proj-raj-tower',
        actorUserId: 'usr-raj-se',
        actorName: 'Arjun Nair',
        actorRole: 'SITE_ENGINEER',
        action: 'DPR_LOGGED',
        entityType: 'SITE_DPR',
        entityId: 'dpr-raj-01',
        summary: 'Logged site DPR for 2026-12-14 (196 workforce, 148.5 m³ RMC, 18.4 MT steel).',
        createdAtIso: '2026-12-14T11:00:00.000Z',
        dataOrigin: 'DEMO',
      },
      {
        id: 'aud-201',
        companyId: 'comp-deccan',
        projectId: 'proj-deccan-villas',
        actorUserId: 'usr-dec-admin',
        actorName: 'Suresh Reddy',
        actorRole: 'COMPANY_ADMIN',
        action: 'PAYMENT_PAID',
        entityType: 'PAYMENT_REQUEST',
        entityId: 'pay-dec-201',
        summary: 'Disbursed DEC-RA-2026-019 via UTR ICICR52026120900441902.',
        createdAtIso: '2026-12-09T09:00:00.000Z',
        dataOrigin: 'DEMO',
      },
    ];
  }

  public appendAuditLog(entry: {
    companyId: string;
    projectId?: string;
    actor: SafeUser;
    action: AuditAction;
    entityType: AuditLog['entityType'];
    entityId: string;
    summary: string;
    metadata?: Record<string, string | number | boolean>;
  }): AuditLog {
    const log: AuditLog = {
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      companyId: entry.companyId,
      projectId: entry.projectId,
      actorUserId: entry.actor.id,
      actorName: entry.actor.fullName,
      actorRole: entry.actor.role,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      summary: entry.summary,
      metadata: entry.metadata,
      createdAtIso: new Date().toISOString(),
      dataOrigin: 'LIVE',
    };
    this.auditLogs.unshift(log);
    return log;
  }

  public getSandboxPersonas(): SandboxPersonaPreview[] {
    if (!this.isSandboxAvailable()) return [];
    return this.users
      .filter((u) => u.active && u.dataOrigin === 'DEMO')
      .map((u) => {
        const company = this.companies.find((c) => c.id === u.companyId);
        let scopeSummary = 'All company projects';
        if (u.role === 'PROJECT_MANAGER' || u.role === 'SITE_ENGINEER') {
          const names = this.projects
            .filter((p) => u.assignedProjectIds.includes(p.id))
            .map((p) => p.code);
          scopeSummary = names.length ? `Scoped to ${names.join(', ')}` : 'No projects assigned';
        } else if (u.role === 'AUDITOR') {
          scopeSummary = 'Read-only financial & audit access';
        }
        return {
          userId: u.id,
          companyId: u.companyId,
          companyName: company?.name ?? u.companyId,
          fullName: u.fullName,
          email: u.email,
          designation: u.designation,
          role: u.role,
          scopeSummary,
        };
      });
  }

  public findUserById(userId: string): SafeUser | null {
    const user = this.users.find((u) => u.id === userId);
    return user ? this.toSafeUser(user) : null;
  }

  public async claimPrimaryAdminPassword(password: string): Promise<SafeUser> {
    if (this.isPrimaryAdminClaimed()) {
      throw new Error('Company Admin account has already been configured.');
    }
    const admin = this.users.find((u) => u.id === 'usr-raj-admin');
    if (!admin) {
      throw new Error('Primary admin account not found.');
    }
    // Claim synchronously before awaiting scrypt to prevent concurrent bootstrap race
    this.primaryAdminClaimed = true;
    try {
      admin.passwordHash = await hashPassword(password);
    } catch (err) {
      this.primaryAdminClaimed = false;
      throw err;
    }
    const safeAdmin = this.toSafeUser(admin);
    this.appendAuditLog({
      companyId: admin.companyId,
      actor: safeAdmin,
      action: 'AUTH_ADMIN_CLAIMED',
      entityType: 'AUTH',
      entityId: admin.id,
      summary: 'First-run Company Admin password claimed and hashed with scrypt.',
    });
    return safeAdmin;
  }

  public async authenticateWithPassword(email: string, password: string): Promise<SafeUser | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = this.users.find(
      (u) => u.email.toLowerCase() === normalizedEmail && u.active,
    );
    if (!user) {
      await burnLoginWorkFactor(password);
      return null;
    }

    // Configured env passcode always overrides claimed fallback hash for primary admin
    const envPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim();
    if (user.id === 'usr-raj-admin' && envPasscode && envPasscode.length >= 8) {
      const expectedBuf = Buffer.from(envPasscode, 'utf8');
      const providedBuf = Buffer.from(password, 'utf8');
      if (
        expectedBuf.length === providedBuf.length &&
        crypto.timingSafeEqual(expectedBuf, providedBuf)
      ) {
        return this.toSafeUser(user);
      }
      await burnLoginWorkFactor(password);
      return null;
    }

    if (!user.passwordHash) {
      await burnLoginWorkFactor(password);
      return null;
    }
    const verified = await verifyPassword(password, user.passwordHash);
    if (!verified) return null;
    return this.toSafeUser(user);
  }

  public getCompanyById(companyId: string): Company | null {
    return this.companies.find((c) => c.id === companyId) ?? null;
  }

  public getProjectById(projectId: string): Project | null {
    return this.projects.find((p) => p.id === projectId) ?? null;
  }

  public getVendorById(vendorId: string): Vendor | null {
    return this.vendors.find((v) => v.id === vendorId) ?? null;
  }

  public getCostHeadById(costHeadId: string): BoqCostHead | null {
    return this.costHeads.find((ch) => ch.id === costHeadId) ?? null;
  }

  public getPaymentRequestById(id: string): PaymentRequest | null {
    return this.paymentRequests.find((p) => p.id === id) ?? null;
  }

  public getBudgetRevisionById(id: string): BudgetRevision | null {
    return this.budgetRevisions.find((b) => b.id === id) ?? null;
  }

  /**
   * Builds a strictly tenant-scoped and project-scoped workspace payload for the authenticated user.
   */
  public getScopedWorkspace(user: SafeUser): WorkspacePayload {
    const company = this.getCompanyById(user.companyId);
    if (!company) {
      throw new Error('Tenant company record not found.');
    }

    const visibleProjects = this.projects.filter(
      (p) => canAccessProject(user, p.companyId, p.id).allowed,
    );
    const visibleProjectIds = new Set(visibleProjects.map((p) => p.id));

    const isCompanyWide = hasCompanyWideProjectScope(user.role);

    const vendors = this.vendors.filter((v) => v.companyId === user.companyId);
    const vendorEvaluations = this.vendorEvaluations
      .filter(
        (ev) =>
          ev.companyId === user.companyId &&
          (isCompanyWide || Boolean(ev.projectId && visibleProjectIds.has(ev.projectId))),
      )
      .sort((a, b) => b.evaluatedAtIso.localeCompare(a.evaluatedAtIso));
    const vendorComplianceItems = this.vendorComplianceItems
      .filter((item) => item.companyId === user.companyId)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const costHeads = this.costHeads.filter(
      (ch) => ch.companyId === user.companyId && visibleProjectIds.has(ch.projectId),
    );
    const paymentRequests = this.paymentRequests
      .filter((pr) => pr.companyId === user.companyId && visibleProjectIds.has(pr.projectId))
      .sort((a, b) => b.submittedAtIso.localeCompare(a.submittedAtIso));

    const budgetRevisions = this.budgetRevisions
      .filter((br) => br.companyId === user.companyId && visibleProjectIds.has(br.projectId))
      .sort((a, b) => b.submittedAtIso.localeCompare(a.submittedAtIso));

    const dprs = this.dprs
      .filter((d) => d.companyId === user.companyId && visibleProjectIds.has(d.projectId))
      .sort((a, b) => b.loggedAtIso.localeCompare(a.loggedAtIso));

    const employees = isCompanyWide
      ? this.users
          .filter((u) => u.companyId === user.companyId)
          .map((u) => this.toSafeUser(u))
      : this.users
          .filter(
            (u) =>
              u.companyId === user.companyId &&
              (u.id === user.id ||
                u.assignedProjectIds.some((pid) => visibleProjectIds.has(pid))),
          )
          .map((u) => this.toSafeUser(u));

    const auditLogs =
      user.role === 'SITE_ENGINEER'
        ? []
        : this.auditLogs
            .filter(
              (log) =>
                log.companyId === user.companyId &&
                (isCompanyWide
                  ? !log.projectId || visibleProjectIds.has(log.projectId)
                  : Boolean(log.projectId && visibleProjectIds.has(log.projectId))),
            )
            .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));

    return {
      storageMode: this.storageMode,
      gstnGateway: getGstnGatewayStatus(),
      company,
      currentUser: user,
      projects: visibleProjects,
      vendors,
      vendorEvaluations,
      vendorComplianceItems,
      costHeads,
      paymentRequests,
      budgetRevisions,
      dprs,
      employees,
      auditLogs,
    };
  }

  public createProject(
    actor: SafeUser,
    input: {
      code: string;
      name: string;
      reraNumber: string;
      city: string;
      stateCode: string;
      stateName: string;
      projectType: Project['projectType'];
      originalBudgetPaise: number;
      startDate: string;
      targetCompletionDate: string;
    },
  ): Project {
    const normalizedCode = input.code.trim().toUpperCase();
    if (
      this.projects.some(
        (p) => p.companyId === actor.companyId && p.code.toUpperCase() === normalizedCode,
      )
    ) {
      throw new Error(`Project code ${normalizedCode} already exists in your company.`);
    }
    if (
      !Number.isSafeInteger(input.originalBudgetPaise) ||
      input.originalBudgetPaise <= 0 ||
      input.originalBudgetPaise > MAX_SAFE_BUDGET_PAISE
    ) {
      throw new Error('Project budget must be a positive integer within safe accounting bounds.');
    }
    if (!isValidIsoDate(input.startDate) || !isValidIsoDate(input.targetCompletionDate)) {
      throw new Error('Project start and target completion dates must be valid calendar dates.');
    }
    if (input.startDate > input.targetCompletionDate) {
      throw new Error('Project start date cannot be after target completion date.');
    }

    const projectId = `proj-${crypto.randomUUID().slice(0, 8)}`;
    const project: Project = {
      id: projectId,
      companyId: actor.companyId,
      code: normalizedCode,
      name: input.name.trim(),
      reraNumber: input.reraNumber.trim().toUpperCase(),
      city: input.city.trim(),
      stateCode: input.stateCode,
      stateName: input.stateName,
      projectType: input.projectType,
      status: 'ACTIVE',
      originalBudgetPaise: input.originalBudgetPaise,
      revisedBudgetPaise: input.originalBudgetPaise,
      startDate: input.startDate,
      targetCompletionDate: input.targetCompletionDate,
      physicalProgressPercent: 0,
      dataOrigin: 'LIVE',
    };
    this.projects.push(project);

    // Seed baseline BOQ heads summing cleanly to project original budget
    const civilBudget = Math.round(input.originalBudgetPaise * 0.55);
    const mepBudget = Math.round(input.originalBudgetPaise * 0.25);
    const finishBudget = input.originalBudgetPaise - civilBudget - mepBudget;

    this.costHeads.push(
      {
        id: `ch-${crypto.randomUUID().slice(0, 8)}`,
        companyId: actor.companyId,
        projectId,
        costCode: 'BOQ-01',
        title: 'Civil, Excavation & RCC Structure',
        originalBudgetPaise: civilBudget,
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: civilBudget,
        dataOrigin: 'LIVE',
      },
      {
        id: `ch-${crypto.randomUUID().slice(0, 8)}`,
        companyId: actor.companyId,
        projectId,
        costCode: 'BOQ-02',
        title: 'MEP, Elevators & Utilities',
        originalBudgetPaise: mepBudget,
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: mepBudget,
        dataOrigin: 'LIVE',
      },
      {
        id: `ch-${crypto.randomUUID().slice(0, 8)}`,
        companyId: actor.companyId,
        projectId,
        costCode: 'BOQ-03',
        title: 'Finishing, Approvals & Consultancy',
        originalBudgetPaise: finishBudget,
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: finishBudget,
        dataOrigin: 'LIVE',
      },
    );

    this.appendAuditLog({
      companyId: actor.companyId,
      projectId,
      actor,
      action: 'PROJECT_CREATED',
      entityType: 'PROJECT',
      entityId: projectId,
      summary: `Created project ${project.code} (${project.name}) with RERA ${project.reraNumber}.`,
    });

    return project;
  }

  public async createEmployee(
    actor: SafeUser,
    input: {
      fullName: string;
      email: string;
      password: string;
      designation: string;
      role: UserRole;
      assignedProjectIds: string[];
    },
  ): Promise<SafeUser> {
    const normalizedEmail = input.email.trim().toLowerCase();
    if (this.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
      throw new Error('An employee with this email address already exists.');
    }

    // Validate all assigned projects belong to actor's tenant
    const validCompanyProjectIds = new Set(
      this.projects.filter((p) => p.companyId === actor.companyId).map((p) => p.id),
    );
    const scopedProjectIds = input.assignedProjectIds.filter((pid) =>
      validCompanyProjectIds.has(pid),
    );

    const passwordHash = await hashPassword(input.password);
    // Re-check uniqueness after async hash in case of concurrent onboarding for same email
    if (this.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
      throw new Error('An employee with this email address already exists.');
    }

    const stored: StoredUser = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      companyId: actor.companyId,
      fullName: input.fullName.trim(),
      email: normalizedEmail,
      designation: input.designation.trim(),
      role: input.role,
      assignedProjectIds: scopedProjectIds,
      active: true,
      passwordHash,
      dataOrigin: 'LIVE',
    };

    this.users.push(stored);
    const safe = this.toSafeUser(stored);

    this.appendAuditLog({
      companyId: actor.companyId,
      actor,
      action: 'EMPLOYEE_CREATED',
      entityType: 'EMPLOYEE',
      entityId: stored.id,
      summary: `Onboarded ${stored.fullName} (${stored.role}) with ${scopedProjectIds.length} assigned project(s).`,
    });

    return safe;
  }

  public createPaymentRequest(
    actor: SafeUser,
    input: {
      projectId: string;
      costHeadId: string;
      vendorId: string;
      billNumber: string;
      workDescription: string;
      taxablePaise: number;
      gstRatePercent: GstRatePercent;
      tdsSection: TdsSection;
      retentionPercent: number;
    },
  ): PaymentRequest {
    const company = this.getCompanyById(actor.companyId);
    const project = this.getProjectById(input.projectId);
    const costHead = this.getCostHeadById(input.costHeadId);
    const vendor = this.getVendorById(input.vendorId);

    if (!company || !project || project.companyId !== actor.companyId) {
      throw new Error('Project not found in your company workspace.');
    }
    if (!costHead || costHead.projectId !== project.id) {
      throw new Error('Selected BOQ cost head does not belong to this project.');
    }
    if (!vendor || vendor.companyId !== actor.companyId) {
      throw new Error('Selected vendor does not belong to your company.');
    }
    if (vendor.empanelmentStatus !== 'ACTIVE') {
      throw new Error(
        `Vendor ${vendor.name} is currently ${vendor.empanelmentStatus} and cannot receive new RA bills.`,
      );
    }

    const normalizedBillNumber = input.billNumber.trim().toUpperCase();
    const duplicateBill = this.paymentRequests.some(
      (pr) =>
        pr.companyId === actor.companyId &&
        pr.projectId === project.id &&
        pr.billNumber.toUpperCase() === normalizedBillNumber &&
        pr.status !== 'REJECTED',
    );
    if (duplicateBill) {
      throw new Error(
        `RA Bill ${normalizedBillNumber} already exists for project ${project.code}.`,
      );
    }

    // Deterministic server-side Indian GST, TDS, and Retention calculation
    const tax = calculateConstructionBillTax({
      taxablePaise: input.taxablePaise,
      gstRatePercent: input.gstRatePercent,
      companyStateCode: company.stateCode,
      vendorStateCode: vendor.stateCode,
      tdsSection: input.tdsSection,
      retentionPercent: input.retentionPercent,
    });

    const bill: PaymentRequest = {
      id: `pay-${crypto.randomUUID().slice(0, 8)}`,
      companyId: actor.companyId,
      projectId: project.id,
      costHeadId: costHead.id,
      vendorId: vendor.id,
      billNumber: normalizedBillNumber,
      workDescription: input.workDescription.trim(),
      ...tax,
      status: 'PENDING_APPROVAL',
      submittedByUserId: actor.id,
      submittedByName: actor.fullName,
      submittedAtIso: new Date().toISOString(),
      dataOrigin: 'LIVE',
    };

    this.paymentRequests.unshift(bill);

    this.appendAuditLog({
      companyId: actor.companyId,
      projectId: project.id,
      actor,
      action: 'PAYMENT_SUBMITTED',
      entityType: 'PAYMENT_REQUEST',
      entityId: bill.id,
      summary: `Submitted RA Bill ${bill.billNumber} (${vendor.name}) — Net Payable ₹${(bill.netPayablePaise / 100).toLocaleString('en-IN')}. Awaiting human approval.`,
    });

    return bill;
  }

  public decidePaymentRequest(
    actor: SafeUser,
    paymentId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNotes: string,
  ): PaymentRequest {
    const bill = this.getPaymentRequestById(paymentId);
    if (!bill || bill.companyId !== actor.companyId) {
      throw new Error('Payment request not found.');
    }
    if (bill.status !== 'PENDING_APPROVAL') {
      throw new Error(`Payment request is already in status ${bill.status}.`);
    }

    bill.status = decision;
    bill.reviewedByUserId = actor.id;
    bill.reviewedByName = actor.fullName;
    bill.reviewedAtIso = new Date().toISOString();
    bill.reviewNotes = reviewNotes.trim();

    this.appendAuditLog({
      companyId: actor.companyId,
      projectId: bill.projectId,
      actor,
      action: decision === 'APPROVED' ? 'PAYMENT_APPROVED' : 'PAYMENT_REJECTED',
      entityType: 'PAYMENT_REQUEST',
      entityId: bill.id,
      summary: `${decision === 'APPROVED' ? 'Approved' : 'Rejected'} ${bill.billNumber}: ${bill.reviewNotes}`,
    });

    return bill;
  }

  public markPaymentPaid(
    actor: SafeUser,
    paymentId: string,
    utrReference: string,
  ): PaymentRequest {
    const bill = this.getPaymentRequestById(paymentId);
    if (!bill || bill.companyId !== actor.companyId) {
      throw new Error('Payment request not found.');
    }
    if (bill.status !== 'APPROVED') {
      throw new Error('Only human-approved payment requests can be disbursed.');
    }
    if (!bill.reviewedByUserId) {
      throw new Error('Payment request is missing a recorded human approval signature.');
    }
    if (bill.submittedByUserId === actor.id) {
      throw new Error(
        'Maker-checker control: the employee who submitted a payment request cannot record its bank disbursement.',
      );
    }

    const vendor = this.getVendorById(bill.vendorId);
    if (!vendor || vendor.empanelmentStatus !== 'ACTIVE') {
      throw new Error('Disbursement blocked: vendor empanelment is not ACTIVE.');
    }

    const normalizedUtr = utrReference.trim().toUpperCase();
    const duplicateUtr = this.paymentRequests.some(
      (pr) =>
        pr.companyId === actor.companyId &&
        pr.id !== bill.id &&
        pr.utrReference?.toUpperCase() === normalizedUtr,
    );
    if (duplicateUtr) {
      throw new Error(
        `UTR reference ${normalizedUtr} has already been recorded on another payment disbursement.`,
      );
    }

    bill.status = 'PAID';
    bill.paidByUserId = actor.id;
    bill.paidByName = actor.fullName;
    bill.paidAtIso = new Date().toISOString();
    bill.utrReference = normalizedUtr;

    this.appendAuditLog({
      companyId: actor.companyId,
      projectId: bill.projectId,
      actor,
      action: 'PAYMENT_PAID',
      entityType: 'PAYMENT_REQUEST',
      entityId: bill.id,
      summary: `Recorded bank disbursement for ${bill.billNumber} via UTR ${bill.utrReference}.`,
    });

    return bill;
  }

  public proposeBudgetRevision(
    actor: SafeUser,
    input: {
      projectId: string;
      costHeadId: string;
      deltaPaise: number;
      justification: string;
    },
  ): BudgetRevision {
    const project = this.getProjectById(input.projectId);
    const costHead = this.getCostHeadById(input.costHeadId);
    if (!project || project.companyId !== actor.companyId) {
      throw new Error('Project not found.');
    }
    if (!costHead || costHead.projectId !== project.id) {
      throw new Error('BOQ cost head not found in project.');
    }
    const roundedDeltaPaise = Math.round(input.deltaPaise);
    if (
      !Number.isSafeInteger(roundedDeltaPaise) ||
      roundedDeltaPaise === 0 ||
      Math.abs(roundedDeltaPaise) > MAX_SAFE_BUDGET_PAISE
    ) {
      throw new Error('Budget revision delta must be a non-zero integer within safe accounting bounds.');
    }
    if (
      costHead.revisedBudgetPaise + roundedDeltaPaise <= 0 ||
      project.revisedBudgetPaise + roundedDeltaPaise <= 0
    ) {
      throw new Error('Proposed revision would reduce cost head or project budget to zero or below.');
    }
    if (
      costHead.revisedBudgetPaise + roundedDeltaPaise > MAX_SAFE_BUDGET_PAISE ||
      project.revisedBudgetPaise + roundedDeltaPaise > MAX_SAFE_BUDGET_PAISE
    ) {
      throw new Error('Proposed revision exceeds safe accounting budget limits.');
    }

    const seq = this.budgetRevisions.filter((b) => b.projectId === project.id).length + 1;
    const rev: BudgetRevision = {
      id: `brev-${crypto.randomUUID().slice(0, 8)}`,
      companyId: actor.companyId,
      projectId: project.id,
      costHeadId: costHead.id,
      revisionNumber: `BCR-${project.code.split('-')[1] ?? 'PRJ'}-${String(seq).padStart(3, '0')}`,
      deltaPaise: roundedDeltaPaise,
      justification: input.justification.trim(),
      status: 'PENDING_APPROVAL',
      submittedByUserId: actor.id,
      submittedByName: actor.fullName,
      submittedAtIso: new Date().toISOString(),
      dataOrigin: 'LIVE',
    };

    this.budgetRevisions.unshift(rev);

    this.appendAuditLog({
      companyId: actor.companyId,
      projectId: project.id,
      actor,
      action: 'BUDGET_REVISION_PROPOSED',
      entityType: 'BUDGET_REVISION',
      entityId: rev.id,
      summary: `Proposed budget revision ${rev.revisionNumber} on ${costHead.costCode} (${rev.deltaPaise > 0 ? '+' : ''}₹${(rev.deltaPaise / 100).toLocaleString('en-IN')}).`,
    });

    return rev;
  }

  public decideBudgetRevision(
    actor: SafeUser,
    revisionId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNotes: string,
  ): BudgetRevision {
    const rev = this.getBudgetRevisionById(revisionId);
    if (!rev || rev.companyId !== actor.companyId) {
      throw new Error('Budget revision not found.');
    }
    if (rev.status !== 'PENDING_APPROVAL') {
      throw new Error(`Budget revision is already ${rev.status}.`);
    }

    let costHead: BoqCostHead | null = null;
    let project: Project | null = null;
    if (decision === 'APPROVED') {
      costHead = this.getCostHeadById(rev.costHeadId);
      project = this.getProjectById(rev.projectId);
      if (!costHead || !project) {
        throw new Error('Associated BOQ cost head or project was not found.');
      }
      const nextCostHeadBudget = costHead.revisedBudgetPaise + rev.deltaPaise;
      const nextProjectBudget = project.revisedBudgetPaise + rev.deltaPaise;
      if (nextCostHeadBudget <= 0 || nextProjectBudget <= 0) {
        throw new Error(
          'Approval blocked: applying this revision would reduce the cost head or project revised budget to zero or below.',
        );
      }
      if (
        !Number.isSafeInteger(nextCostHeadBudget) ||
        !Number.isSafeInteger(nextProjectBudget) ||
        nextCostHeadBudget > MAX_SAFE_BUDGET_PAISE ||
        nextProjectBudget > MAX_SAFE_BUDGET_PAISE
      ) {
        throw new Error('Approval blocked: resulting revised budget exceeds safe accounting bounds.');
      }
    }

    rev.status = decision;
    rev.reviewedByUserId = actor.id;
    rev.reviewedByName = actor.fullName;
    rev.reviewedAtIso = new Date().toISOString();
    rev.reviewNotes = reviewNotes.trim();

    if (decision === 'APPROVED' && costHead && project) {
      costHead.approvedAmendmentsPaise += rev.deltaPaise;
      costHead.revisedBudgetPaise += rev.deltaPaise;
      project.revisedBudgetPaise += rev.deltaPaise;
    }

    this.appendAuditLog({
      companyId: actor.companyId,
      projectId: rev.projectId,
      actor,
      action: decision === 'APPROVED' ? 'BUDGET_REVISION_APPROVED' : 'BUDGET_REVISION_REJECTED',
      entityType: 'BUDGET_REVISION',
      entityId: rev.id,
      summary: `${decision === 'APPROVED' ? 'Approved' : 'Rejected'} ${rev.revisionNumber}: ${rev.reviewNotes}`,
    });

    return rev;
  }

  public createDpr(
    actor: SafeUser,
    input: {
      projectId: string;
      reportDate: string;
      weather: SiteDpr['weather'];
      skilledLabourCount: number;
      unskilledLabourCount: number;
      concretePouredCum: number;
      steelConsumedMt: number;
      milestoneSummary: string;
      safetyIncidentCount: number;
    },
  ): SiteDpr {
    const project = this.getProjectById(input.projectId);
    if (!project || project.companyId !== actor.companyId) {
      throw new Error('Project not found.');
    }

    const dpr: SiteDpr = {
      id: `dpr-${crypto.randomUUID().slice(0, 8)}`,
      companyId: actor.companyId,
      projectId: project.id,
      reportDate: input.reportDate,
      weather: input.weather,
      skilledLabourCount: input.skilledLabourCount,
      unskilledLabourCount: input.unskilledLabourCount,
      concretePouredCum: input.concretePouredCum,
      steelConsumedMt: input.steelConsumedMt,
      milestoneSummary: input.milestoneSummary.trim(),
      safetyIncidentCount: input.safetyIncidentCount,
      loggedByUserId: actor.id,
      loggedByName: actor.fullName,
      loggedAtIso: new Date().toISOString(),
      dataOrigin: 'LIVE',
    };

    this.dprs.unshift(dpr);

    this.appendAuditLog({
      companyId: actor.companyId,
      projectId: project.id,
      actor,
      action: 'DPR_LOGGED',
      entityType: 'SITE_DPR',
      entityId: dpr.id,
      summary: `Logged DPR for ${dpr.reportDate} (${dpr.skilledLabourCount + dpr.unskilledLabourCount} workers, ${dpr.concretePouredCum} m³ RMC, ${dpr.steelConsumedMt} MT steel).`,
    });

    return dpr;
  }

  public createVendor(
    actor: SafeUser,
    input: {
      name: string;
      vendorRole: VendorRoleType;
      tradeCategory: string;
      gstin: string;
      contractorType: ContractorType;
      defaultTdsSection: TdsSection;
      contactPerson: string;
      contactPhone: string;
      contactEmail: string;
      msmeRegistered: boolean;
    },
  ): { vendor: Vendor; verification: GstinVerificationResult } {
    const company = this.getCompanyById(actor.companyId);
    if (!company) {
      throw new Error('Tenant company record not found.');
    }

    const verification = verifyIndianGstin(input.gstin, company.stateCode);
    if (!verification.valid) {
      throw new Error(verification.issues[0] ?? 'GSTIN failed Indian structural & Mod-36 checksum verification.');
    }

    const duplicate = this.vendors.some(
      (v) => v.companyId === actor.companyId && v.gstin === verification.gstin,
    );
    if (duplicate) {
      throw new Error(`A supplier or contractor with GSTIN ${verification.gstin} is already registered.`);
    }

    const nowIso = new Date().toISOString();
    const vendor: Vendor = {
      id: `vnd-${crypto.randomUUID().slice(0, 8)}`,
      companyId: actor.companyId,
      name: input.name.trim(),
      vendorRole: input.vendorRole,
      tradeCategory: input.tradeCategory.trim(),
      gstin: verification.gstin,
      pan: verification.pan,
      stateCode: verification.stateCode,
      stateName: verification.stateName,
      contractorType: input.contractorType,
      defaultTdsSection: input.defaultTdsSection,
      contactPerson: input.contactPerson.trim(),
      contactPhone: input.contactPhone.trim(),
      contactEmail: input.contactEmail.trim().toLowerCase(),
      msmeRegistered: input.msmeRegistered,
      empanelmentStatus: 'ACTIVE',
      gstinVerificationStatus: 'VERIFIED_CHECKSUM',
      gstinEntityType: verification.entityTypeLabel,
      gstinVerifiedAtIso: nowIso,
      gstinVerifiedByName: actor.fullName,
      dataOrigin: 'LIVE',
    };

    this.vendors.unshift(vendor);

    this.appendAuditLog({
      companyId: actor.companyId,
      actor,
      action: 'VENDOR_CREATED',
      entityType: 'VENDOR',
      entityId: vendor.id,
      summary: `Onboarded ${vendor.name} (${vendor.vendorRole}) with verified GSTIN ${vendor.gstin} (${vendor.stateName}).`,
    });

    return { vendor, verification };
  }

  public verifyExistingVendorGstin(
    actor: SafeUser,
    vendorId: string,
    liveLookup?: GstnLiveLookupResult,
  ): { vendor: Vendor; verification: GstinVerificationResult } {
    const vendor = this.getVendorById(vendorId);
    if (!vendor || vendor.companyId !== actor.companyId) {
      throw new Error('Vendor not found in your company.');
    }
    const company = this.getCompanyById(actor.companyId);
    if (!company) {
      throw new Error('Tenant company record not found.');
    }

    const verification = verifyIndianGstin(vendor.gstin, company.stateCode);
    if (liveLookup) {
      verification.liveLookup = liveLookup;
      if (liveLookup.status === 'LIVE_VERIFIED' && liveLookup.taxpayer) {
        verification.verificationBasis =
          liveLookup.provider === 'APPYFLOW' ? 'APPYFLOW_GST_API' : 'GSTN_PUBLIC_API';
        vendor.gstinLiveStatus = liveLookup.taxpayer.registrationStatus;
        vendor.gstinLegalName = liveLookup.taxpayer.legalName;
      }
    }

    const nowIso = new Date().toISOString();
    vendor.gstinVerificationStatus = verification.valid ? 'VERIFIED_CHECKSUM' : 'MISMATCH';
    vendor.gstinEntityType = verification.entityTypeLabel;
    vendor.gstinVerifiedAtIso = nowIso;
    vendor.gstinVerifiedByName = actor.fullName;

    const providerLabel =
      liveLookup?.provider === 'APPYFLOW' ? 'Appyflow GST API' : 'GSTN Public API';
    const liveNote =
      liveLookup?.status === 'LIVE_VERIFIED' && liveLookup.taxpayer
        ? ` | ${providerLabel}: ${liveLookup.taxpayer.registrationStatusRaw} (${liveLookup.taxpayer.legalName})`
        : '';

    this.appendAuditLog({
      companyId: actor.companyId,
      actor,
      action: 'VENDOR_GSTIN_VERIFIED',
      entityType: 'VENDOR',
      entityId: vendor.id,
      summary: verification.valid
        ? `Verified GSTIN ${vendor.gstin} for ${vendor.name} (${verification.stateName}, ${verification.entityTypeLabel}, Mod-36 checksum passed${liveNote}).`
        : `Flagged GSTIN ${vendor.gstin} mismatch for ${vendor.name}: ${verification.issues.join(' ')}`,
    });

    return { vendor, verification };
  }

  public addVendorEvaluation(
    actor: SafeUser,
    input: {
      vendorId: string;
      projectId?: string;
      qualityScore: number;
      timelinessScore: number;
      safetyScore: number;
      documentationScore: number;
      remarks: string;
    },
  ): VendorEvaluation {
    const vendor = this.getVendorById(input.vendorId);
    if (!vendor || vendor.companyId !== actor.companyId) {
      throw new Error('Vendor not found in your company.');
    }

    if (input.projectId) {
      const project = this.getProjectById(input.projectId);
      if (!project || project.companyId !== actor.companyId) {
        throw new Error('Selected project was not found in your company.');
      }
      if (!canAccessProject(actor, project.companyId, project.id).allowed) {
        throw new Error('You are not assigned to the selected project.');
      }
    }

    const compositeScore = calculateEvaluationComposite({
      qualityScore: input.qualityScore,
      timelinessScore: input.timelinessScore,
      safetyScore: input.safetyScore,
      documentationScore: input.documentationScore,
    });

    const evaluation: VendorEvaluation = {
      id: `vev-${crypto.randomUUID().slice(0, 8)}`,
      companyId: actor.companyId,
      vendorId: vendor.id,
      projectId: input.projectId || undefined,
      qualityScore: input.qualityScore,
      timelinessScore: input.timelinessScore,
      safetyScore: input.safetyScore,
      documentationScore: input.documentationScore,
      compositeScore,
      remarks: input.remarks.trim(),
      evaluatedByUserId: actor.id,
      evaluatedByName: actor.fullName,
      evaluatedAtIso: new Date().toISOString(),
      dataOrigin: 'LIVE',
    };

    this.vendorEvaluations.unshift(evaluation);

    this.appendAuditLog({
      companyId: actor.companyId,
      projectId: evaluation.projectId,
      actor,
      action: 'VENDOR_RATED',
      entityType: 'VENDOR',
      entityId: vendor.id,
      summary: `Rated ${vendor.name} at ${compositeScore.toFixed(2)}/5.00 (Q:${input.qualityScore} T:${input.timelinessScore} S:${input.safetyScore} D:${input.documentationScore}).`,
    });

    return evaluation;
  }

  public addVendorComplianceItem(
    actor: SafeUser,
    input: {
      vendorId: string;
      category: ComplianceCategory;
      title: string;
      dueDate: string;
      referenceNumber?: string;
      notes?: string;
    },
  ): VendorComplianceItem {
    const vendor = this.getVendorById(input.vendorId);
    if (!vendor || vendor.companyId !== actor.companyId) {
      throw new Error('Vendor not found in your company.');
    }

    const nowIso = new Date().toISOString();
    const item: VendorComplianceItem = {
      id: `cmp-${crypto.randomUUID().slice(0, 8)}`,
      companyId: actor.companyId,
      vendorId: vendor.id,
      category: input.category,
      title: input.title.trim(),
      dueDate: input.dueDate,
      status: 'PENDING',
      referenceNumber: input.referenceNumber?.trim() || undefined,
      notes: input.notes?.trim() || undefined,
      updatedAtIso: nowIso,
      dataOrigin: 'LIVE',
    };

    this.vendorComplianceItems.push(item);

    this.appendAuditLog({
      companyId: actor.companyId,
      actor,
      action: 'VENDOR_COMPLIANCE_UPDATED',
      entityType: 'VENDOR',
      entityId: vendor.id,
      summary: `Added compliance tracker "${item.title}" for ${vendor.name} (Due ${item.dueDate} IST).`,
    });

    return item;
  }

  public updateVendorComplianceStatus(
    actor: SafeUser,
    vendorId: string,
    itemId: string,
    input: {
      status: ComplianceItemStatus;
      referenceNumber?: string;
      dueDate?: string;
      notes?: string;
    },
  ): VendorComplianceItem {
    const vendor = this.getVendorById(vendorId);
    if (!vendor || vendor.companyId !== actor.companyId) {
      throw new Error('Vendor not found in your company.');
    }

    const item = this.vendorComplianceItems.find(
      (entry) =>
        entry.id === itemId &&
        entry.vendorId === vendor.id &&
        entry.companyId === actor.companyId,
    );
    if (!item) {
      throw new Error('Compliance tracker item not found.');
    }

    const nowIso = new Date().toISOString();
    item.status = input.status;
    if (input.referenceNumber !== undefined) {
      item.referenceNumber = input.referenceNumber.trim() || undefined;
    }
    if (input.dueDate) {
      item.dueDate = input.dueDate;
    }
    if (input.notes !== undefined) {
      item.notes = input.notes.trim() || undefined;
    }
    item.updatedAtIso = nowIso;
    if (input.status === 'COMPLIANT') {
      item.verifiedByName = actor.fullName;
      item.verifiedAtIso = nowIso;
    } else {
      item.verifiedByName = undefined;
      item.verifiedAtIso = undefined;
    }

    this.appendAuditLog({
      companyId: actor.companyId,
      actor,
      action: 'VENDOR_COMPLIANCE_UPDATED',
      entityType: 'VENDOR',
      entityId: vendor.id,
      summary:
        input.status === 'COMPLIANT'
          ? `Marked "${item.title}" for ${vendor.name} COMPLIANT${item.referenceNumber ? ` (Ref: ${item.referenceNumber})` : ''}.`
          : `Re-opened "${item.title}" for ${vendor.name} as PENDING (Due ${item.dueDate} IST).`,
    });

    return item;
  }
}

export const store = new RajbuildStore();
