import crypto from 'node:crypto';
import {
  calculateConstructionBillTax,
  rupeesToPaise,
} from '../domain/finance.ts';
import { canAccessProject } from '../domain/rbac.ts';
import type {
  AuditAction,
  AuditLog,
  BoqCostHead,
  BudgetRevision,
  Company,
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
  WorkspacePayload,
} from '../domain/types.ts';
import { hashPassword, verifyPassword } from './auth.ts';

interface StoredUser extends SafeUser {
  passwordHash: string | null; // Null until claimed via first-run setup or set by Company Admin
}

class RajbuildStore {
  public readonly storageMode: StorageMode;
  private companies: Company[] = [];
  private users: StoredUser[] = [];
  private projects: Project[] = [];
  private vendors: Vendor[] = [];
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
    ];

    // Vendors (Intra-state & Inter-state)
    this.vendors = [
      {
        id: 'vnd-sahyadri-rcc',
        companyId: 'comp-raj',
        name: 'Sahyadri Civil & RCC Contractors Pvt. Ltd.',
        tradeCategory: 'RCC Superstructure & Shuttering',
        gstin: '27AADCS3910B1Z8',
        pan: 'AADCS3910B',
        stateCode: '27',
        stateName: 'Maharashtra',
        contractorType: 'COMPANY_FIRM',
        defaultTdsSection: '194C_COMPANY',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vnd-bharat-steel',
        companyId: 'comp-raj',
        name: 'Kutch TMT & Structural Steel Mills Ltd.',
        tradeCategory: 'Fe-550D TMT Reinforcement Steel',
        gstin: '24AABCK9014H1Z1', // Gujarat (24) -> Inter-state IGST for Maharashtra (27)
        pan: 'AABCK9014H',
        stateCode: '24',
        stateName: 'Gujarat',
        contractorType: 'COMPANY_FIRM',
        defaultTdsSection: 'NONE',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vnd-axis-arch',
        companyId: 'comp-raj',
        name: 'Studio Vastu & Structural Consultants LLP',
        tradeCategory: 'Architectural & Structural Engineering',
        gstin: '27AAAFS7120E1Z3',
        pan: 'AAAFS7120E',
        stateCode: '27',
        stateName: 'Maharashtra',
        contractorType: 'PROFESSIONAL',
        defaultTdsSection: '194J_PROFESSIONAL',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vnd-konkan-mep',
        companyId: 'comp-raj',
        name: 'Konkan MEP & Fire Safety Works',
        tradeCategory: 'Electrical, Plumbing & Fire Fighting',
        gstin: '27ABKPK5582R1Z9',
        pan: 'ABKPK5582R',
        stateCode: '27',
        stateName: 'Maharashtra',
        contractorType: 'INDIVIDUAL_HUF',
        defaultTdsSection: '194C_INDIVIDUAL',
        dataOrigin: 'DEMO',
      },
      {
        id: 'vnd-cauvery-build',
        companyId: 'comp-deccan',
        name: 'Cauvery Civil Works & Infra Pvt. Ltd.',
        tradeCategory: 'Villa Masonry & Civil Package',
        gstin: '29AABCC6140D1Z4',
        pan: 'AABCC6140D',
        stateCode: '29',
        stateName: 'Karnataka',
        contractorType: 'COMPANY_FIRM',
        defaultTdsSection: '194C_COMPANY',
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
        submittedByUserId: 'usr-dec-admin',
        submittedByName: 'Suresh Reddy',
        submittedAtIso: '2026-12-08T06:00:00.000Z',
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

  public claimPrimaryAdminPassword(password: string): SafeUser {
    if (this.isPrimaryAdminClaimed()) {
      throw new Error('Company Admin account has already been configured.');
    }
    const admin = this.users.find((u) => u.id === 'usr-raj-admin');
    if (!admin) {
      throw new Error('Primary admin account not found.');
    }
    admin.passwordHash = hashPassword(password);
    this.primaryAdminClaimed = true;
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

  public authenticateWithPassword(email: string, password: string): SafeUser | null {
    const normalizedEmail = email.trim().toLowerCase();
    const user = this.users.find(
      (u) => u.email.toLowerCase() === normalizedEmail && u.active,
    );
    if (!user) return null;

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
      return null;
    }

    if (!user.passwordHash) return null;
    if (!verifyPassword(password, user.passwordHash)) return null;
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

    const vendors = this.vendors.filter((v) => v.companyId === user.companyId);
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

    const employees =
      user.role === 'COMPANY_ADMIN' || user.role === 'FINANCE_CONTROLLER' || user.role === 'AUDITOR'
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
                (!log.projectId || visibleProjectIds.has(log.projectId)),
            )
            .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));

    return {
      storageMode: this.storageMode,
      company,
      currentUser: user,
      projects: visibleProjects,
      vendors,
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
    const projectId = `proj-${crypto.randomUUID().slice(0, 8)}`;
    const project: Project = {
      id: projectId,
      companyId: actor.companyId,
      code: input.code.trim().toUpperCase(),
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

  public createEmployee(
    actor: SafeUser,
    input: {
      fullName: string;
      email: string;
      password: string;
      designation: string;
      role: UserRole;
      assignedProjectIds: string[];
    },
  ): SafeUser {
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

    const stored: StoredUser = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      companyId: actor.companyId,
      fullName: input.fullName.trim(),
      email: normalizedEmail,
      designation: input.designation.trim(),
      role: input.role,
      assignedProjectIds: scopedProjectIds,
      active: true,
      passwordHash: hashPassword(input.password),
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
      billNumber: input.billNumber.trim().toUpperCase(),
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

    bill.status = 'PAID';
    bill.paidByUserId = actor.id;
    bill.paidByName = actor.fullName;
    bill.paidAtIso = new Date().toISOString();
    bill.utrReference = utrReference.trim().toUpperCase();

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
    if (costHead.revisedBudgetPaise + input.deltaPaise <= 0) {
      throw new Error('Proposed revision would reduce cost head budget to zero or below.');
    }

    const seq = this.budgetRevisions.filter((b) => b.projectId === project.id).length + 1;
    const rev: BudgetRevision = {
      id: `brev-${crypto.randomUUID().slice(0, 8)}`,
      companyId: actor.companyId,
      projectId: project.id,
      costHeadId: costHead.id,
      revisionNumber: `BCR-${project.code.split('-')[1] ?? 'PRJ'}-${String(seq).padStart(3, '0')}`,
      deltaPaise: Math.round(input.deltaPaise),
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

    rev.status = decision;
    rev.reviewedByUserId = actor.id;
    rev.reviewedByName = actor.fullName;
    rev.reviewedAtIso = new Date().toISOString();
    rev.reviewNotes = reviewNotes.trim();

    if (decision === 'APPROVED') {
      const costHead = this.getCostHeadById(rev.costHeadId);
      const project = this.getProjectById(rev.projectId);
      if (costHead && project) {
        costHead.approvedAmendmentsPaise += rev.deltaPaise;
        costHead.revisedBudgetPaise += rev.deltaPaise;
        project.revisedBudgetPaise += rev.deltaPaise;
      }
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
}

export const store = new RajbuildStore();
