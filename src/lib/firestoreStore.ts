import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type QueryConstraint,
} from 'firebase/firestore';
import {
  ALLOWED_GST_RATES,
  MAX_SAFE_BUDGET_PAISE,
  MAX_SAFE_TAXABLE_PAISE,
  calculateConstructionBillTax,
  rupeesToPaise,
} from '../domain/finance.ts';
import { authorizeAction, hasCompanyWideProjectScope } from '../domain/rbac.ts';
import {
  calculateEvaluationComposite,
  computeGstinCheckDigit,
  isValidComplianceStatus,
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
  GstnGatewayStatus,
  GstnLiveLookupResult,
  GstRatePercent,
  PaymentRequest,
  Project,
  SafeUser,
  SiteDpr,
  TdsSection,
  UserRole,
  Vendor,
  VendorComplianceItem,
  VendorEvaluation,
  VendorRoleType,
  WorkspacePayload,
} from '../domain/types.ts';
import { OperationType, auth, db, handleFirestoreError } from './firebase.ts';

const BOOTSTRAP_ADMIN_EMAIL = 'officialraj0080@gmail.com';
const QUERY_LIMIT = 200;

interface FirestoreCompanyDoc extends Company {
  ownerUid: string;
  createdAtIso: string;
}

interface FirestoreMemberDoc extends SafeUser {
  createdAtIso: string;
}

interface FirestoreUserProfileDoc {
  uid: string;
  companyId: string;
  fullName: string;
  email: string;
  designation: string;
  role: UserRole;
  assignedProjectIds: string[];
  active: boolean;
  dataOrigin: 'DEMO' | 'LIVE';
  createdAtIso: string;
  updatedAtIso: string;
}

function generateId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}-${raw}`;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      clean[key] = value;
    }
  }
  return clean as T;
}

function requireFirebaseUser(): FirebaseUser {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    throw new Error('Verified Google Sign-In session is required.');
  }
  return user;
}

function companyCollection(companyId: string, subcollection: string) {
  return collection(db, 'companies', companyId, subcollection);
}

function companyDoc(companyId: string, subcollection: string, id: string) {
  return doc(db, 'companies', companyId, subcollection, id);
}

async function queryCollection<T>(
  companyId: string,
  subcollection: string,
  constraints: QueryConstraint[] = [],
): Promise<T[]> {
  const path = `companies/${companyId}/${subcollection}`;
  try {
    const q = query(companyCollection(companyId, subcollection), ...constraints, limit(QUERY_LIMIT));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as T);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

async function queryProjectScopedCollection<T>(
  companyId: string,
  subcollection: string,
  member: SafeUser,
  projectIdField: 'id' | 'projectId' = 'projectId',
): Promise<T[]> {
  if (hasCompanyWideProjectScope(member.role)) {
    return queryCollection<T>(companyId, subcollection);
  }
  const projectIds = member.assignedProjectIds.slice(0, 30);
  if (projectIds.length === 0) {
    return [];
  }
  return queryCollection<T>(companyId, subcollection, [where(projectIdField, 'in', projectIds)]);
}

function buildAuditDoc(params: {
  companyId: string;
  projectId?: string;
  actor: SafeUser;
  action: AuditAction;
  entityType: AuditLog['entityType'];
  entityId: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
}): AuditLog {
  return stripUndefined({
    id: generateId('aud'),
    companyId: params.companyId,
    projectId: params.projectId,
    actorUserId: params.actor.id,
    actorName: params.actor.fullName,
    actorRole: params.actor.role,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    summary: params.summary.slice(0, 600),
    metadata: params.metadata,
    createdAtIso: new Date().toISOString(),
    dataOrigin: 'LIVE' as const,
  });
}

async function appendAuditLog(params: {
  companyId: string;
  projectId?: string;
  actor: SafeUser;
  action: AuditAction;
  entityType: AuditLog['entityType'];
  entityId: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
}): Promise<AuditLog> {
  const log = buildAuditDoc(params);
  const path = `companies/${params.companyId}/auditLogs/${log.id}`;
  try {
    await setDoc(companyDoc(params.companyId, 'auditLogs', log.id), log);
    return log;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

const inFlightWorkspaceEnsures = new Map<
  string,
  Promise<{ company: Company; member: SafeUser }>
>();

export async function ensureUserWorkspace(
  fbUser: FirebaseUser,
): Promise<{ company: Company; member: SafeUser }> {
  const existing = inFlightWorkspaceEnsures.get(fbUser.uid);
  if (existing) {
    return existing;
  }
  const promise = ensureUserWorkspaceInternal(fbUser).finally(() => {
    inFlightWorkspaceEnsures.delete(fbUser.uid);
  });
  inFlightWorkspaceEnsures.set(fbUser.uid, promise);
  return promise;
}

async function ensureUserWorkspaceInternal(
  fbUser: FirebaseUser,
): Promise<{ company: Company; member: SafeUser }> {
  const uid = fbUser.uid;
  const email = (fbUser.email || '').trim().toLowerCase();
  const displayName = (fbUser.displayName || email.split('@')[0] || 'Workspace Admin')
    .trim()
    .slice(0, 120);
  const safeName = displayName.length >= 2 ? displayName : 'Workspace Admin';

  const userRef = doc(db, 'users', uid);
  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }

  let companyId: string;
  if (userSnap.exists()) {
    const profile = userSnap.data() as FirestoreUserProfileDoc;
    companyId = profile.companyId;
  } else {
    companyId = email === BOOTSTRAP_ADMIN_EMAIL ? 'comp-raj' : `comp-${uid}`;
  }

  const compRef = doc(db, 'companies', companyId);
  let compSnap;
  try {
    compSnap = await getDoc(compRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `companies/${companyId}`);
  }

  const nowIso = new Date().toISOString();
  let companyCreatedNow = false;
  let company: Company;

  if (compSnap.exists()) {
    const data = compSnap.data() as FirestoreCompanyDoc;
    company = {
      id: data.id,
      name: data.name,
      legalName: data.legalName,
      gstin: data.gstin,
      pan: data.pan,
      stateCode: data.stateCode,
      stateName: data.stateName,
      city: data.city,
      dataOrigin: data.dataOrigin,
    };
  } else {
    const isRajTenant = companyId === 'comp-raj';
    const rawGstinPrefix = '27AABCR4821K1Z';
    const validGstin = `${rawGstinPrefix}${computeGstinCheckDigit(rawGstinPrefix)}`;
    const companyDocPayload: FirestoreCompanyDoc = {
      id: companyId,
      name: isRajTenant ? 'RAJ ENTERPRISES' : `${safeName} Developers`.slice(0, 120),
      legalName: isRajTenant
        ? 'Raj Enterprises Infrastructure & Developers LLP'
        : `${safeName} Infrastructure & Developers LLP`.slice(0, 180),
      gstin: validGstin,
      pan: 'AABCR4821K',
      stateCode: '27',
      stateName: 'Maharashtra',
      city: 'Mumbai',
      ownerUid: uid,
      dataOrigin: 'LIVE',
      createdAtIso: nowIso,
    };
    try {
      await setDoc(compRef, companyDocPayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `companies/${companyId}`);
    }
    companyCreatedNow = true;
    const { ownerUid: _o, createdAtIso: _c, ...cleanCompany } = companyDocPayload;
    company = cleanCompany;
  }

  const memberRef = companyDoc(companyId, 'members', uid);
  let memberSnap;
  try {
    memberSnap = await getDoc(memberRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `companies/${companyId}/members/${uid}`);
  }

  let member: SafeUser;
  if (memberSnap.exists()) {
    const data = memberSnap.data() as FirestoreMemberDoc;
    const { createdAtIso: _c, ...safe } = data;
    member = safe;
  } else {
    const memberPayload: FirestoreMemberDoc = {
      id: uid,
      companyId,
      fullName: safeName,
      email,
      designation: 'Managing Director',
      role: 'COMPANY_ADMIN',
      assignedProjectIds: [],
      active: true,
      dataOrigin: 'LIVE',
      createdAtIso: nowIso,
    };
    try {
      await setDoc(memberRef, memberPayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `companies/${companyId}/members/${uid}`);
    }
    const { createdAtIso: _c, ...safe } = memberPayload;
    member = safe;
  }

  if (!userSnap.exists()) {
    const profilePayload: FirestoreUserProfileDoc = {
      uid,
      companyId,
      fullName: member.fullName,
      email: member.email,
      designation: member.designation,
      role: member.role,
      assignedProjectIds: member.assignedProjectIds,
      active: member.active,
      dataOrigin: 'LIVE',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    try {
      await setDoc(userRef, profilePayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uid}`);
    }
  }

  // One-time starter construction workspace seed strictly when this tenant is newly created (9 docs atomic batch).
  if (companyCreatedNow) {
    const starterProjectId = 'proj-starter-01';
    const budgetPaise = rupeesToPaise(485_000_000); // ₹48.50 Cr
    const civilPaise = Math.round(budgetPaise * 0.5);
    const mepPaise = Math.round(budgetPaise * 0.3);
    const overheadPaise = budgetPaise - civilPaise - mepPaise;

    const mkGstin = (prefix14: string) => `${prefix14}${computeGstinCheckDigit(prefix14)}`;
    const sahyadriGstin = mkGstin('27AADCS3910B1Z');
    const kutchGstin = mkGstin('24AABCK9014H1Z');

    const batch = writeBatch(db);

    const starterProject: Project = {
      id: starterProjectId,
      companyId,
      code: 'RAJ-THN-01',
      name: 'Raj Residency — Tower A & B',
      reraNumber: 'P51900048211',
      city: 'Thane West',
      stateCode: '27',
      stateName: 'Maharashtra',
      projectType: 'RESIDENTIAL_HIGHRISE',
      status: 'ACTIVE',
      originalBudgetPaise: budgetPaise,
      revisedBudgetPaise: budgetPaise,
      startDate: '2025-04-15',
      targetCompletionDate: '2028-03-31',
      physicalProgressPercent: 46,
      dataOrigin: 'DEMO',
    };
    batch.set(companyDoc(companyId, 'projects', starterProject.id), starterProject);

    const starterCostHeads: BoqCostHead[] = [
      {
        id: 'ch-starter-civil',
        companyId,
        projectId: starterProjectId,
        costCode: 'BOQ-01',
        title: 'Civil Superstructure, RCC & Masonry',
        originalBudgetPaise: civilPaise,
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: civilPaise,
        dataOrigin: 'DEMO',
      },
      {
        id: 'ch-starter-mep',
        companyId,
        projectId: starterProjectId,
        costCode: 'BOQ-02',
        title: 'MEP, Elevators & Finishing Works',
        originalBudgetPaise: mepPaise,
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: mepPaise,
        dataOrigin: 'DEMO',
      },
      {
        id: 'ch-starter-ovh',
        companyId,
        projectId: starterProjectId,
        costCode: 'BOQ-03',
        title: 'Site Overheads, Safety & Statutory Compliances',
        originalBudgetPaise: overheadPaise,
        approvedAmendmentsPaise: 0,
        revisedBudgetPaise: overheadPaise,
        dataOrigin: 'DEMO',
      },
    ];
    for (const ch of starterCostHeads) {
      batch.set(companyDoc(companyId, 'costHeads', ch.id), ch);
    }

    const starterVendors: Vendor[] = [
      {
        id: 'vnd-sahyadri-rcc',
        companyId,
        name: 'Sahyadri Civil & RCC Contractors Pvt. Ltd.',
        vendorRole: 'CONTRACTOR',
        tradeCategory: 'RCC Superstructure & Shuttering',
        gstin: sahyadriGstin,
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
        gstinVerifiedAtIso: nowIso,
        gstinVerifiedByName: member.fullName,
        dataOrigin: 'DEMO',
      },
      {
        id: 'vnd-kutch-steel',
        companyId,
        name: 'Kutch TMT & Structural Steel Mills Ltd.',
        vendorRole: 'MATERIAL_SUPPLIER',
        tradeCategory: 'Fe-550D TMT Reinforcement Steel',
        gstin: kutchGstin,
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
        gstinVerifiedAtIso: nowIso,
        gstinVerifiedByName: member.fullName,
        dataOrigin: 'DEMO',
      },
    ];
    for (const v of starterVendors) {
      batch.set(companyDoc(companyId, 'vendors', v.id), v);
    }

    const starterCompliance: VendorComplianceItem[] = [
      {
        id: 'cmp-starter-gstr1',
        companyId,
        vendorId: 'vnd-sahyadri-rcc',
        category: 'GSTR_1_FILING',
        title: 'Monthly GSTR-1 Invoice Upload Reconciliation',
        dueDate: '2026-12-20',
        status: 'PENDING',
        notes: 'Verify B2B RA bill invoices reflect in GSTR-2B before release.',
        updatedAtIso: nowIso,
        dataOrigin: 'DEMO',
      },
      {
        id: 'cmp-starter-epf',
        companyId,
        vendorId: 'vnd-sahyadri-rcc',
        category: 'EPF_ESIC_CHALLAN',
        title: 'Monthly Site Labour EPF & ESIC ECR Challan',
        dueDate: '2026-12-25',
        status: 'PENDING',
        notes: 'Mandatory proof for principal employer statutory compliance.',
        updatedAtIso: nowIso,
        dataOrigin: 'DEMO',
      },
    ];
    for (const item of starterCompliance) {
      batch.set(companyDoc(companyId, 'vendorComplianceItems', item.id), item);
    }

    const initAudit = buildAuditDoc({
      companyId,
      projectId: starterProjectId,
      actor: member,
      action: 'AUTH_ADMIN_CLAIMED',
      entityType: 'AUTH',
      entityId: companyId,
      summary: `Initialized persistent cloud workspace for ${company.name} with starter project RAJ-THN-01.`,
    });
    batch.set(companyDoc(companyId, 'auditLogs', initAudit.id), initAudit);

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `companies/${companyId}/starter-seed`);
    }
  }

  return { company, member };
}

export async function loadFirestoreWorkspace(
  gstnGateway: GstnGatewayStatus,
): Promise<WorkspacePayload> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const canViewAudit = authorizeAction({
    user: member,
    action: 'VIEW_AUDIT_LOGS',
    targetCompanyId: company.id,
  }).allowed;

  const [
    projects,
    costHeads,
    vendors,
    vendorEvaluations,
    vendorComplianceItems,
    paymentRequests,
    budgetRevisions,
    dprs,
    membersRaw,
    auditLogs,
  ] = await Promise.all([
    queryProjectScopedCollection<Project>(company.id, 'projects', member, 'id'),
    queryProjectScopedCollection<BoqCostHead>(company.id, 'costHeads', member, 'projectId'),
    queryCollection<Vendor>(company.id, 'vendors'),
    queryProjectScopedCollection<VendorEvaluation>(
      company.id,
      'vendorEvaluations',
      member,
      'projectId',
    ),
    queryCollection<VendorComplianceItem>(company.id, 'vendorComplianceItems'),
    queryProjectScopedCollection<PaymentRequest>(
      company.id,
      'paymentRequests',
      member,
      'projectId',
    ),
    queryProjectScopedCollection<BudgetRevision>(
      company.id,
      'budgetRevisions',
      member,
      'projectId',
    ),
    queryProjectScopedCollection<SiteDpr>(company.id, 'dprs', member, 'projectId'),
    queryCollection<FirestoreMemberDoc>(company.id, 'members'),
    canViewAudit
      ? queryProjectScopedCollection<AuditLog>(company.id, 'auditLogs', member, 'projectId')
      : Promise.resolve([]),
  ]);

  const employees: SafeUser[] = membersRaw.map(({ createdAtIso: _c, ...safe }) => safe);

  return {
    storageMode: 'FIRESTORE',
    gstnGateway,
    company,
    currentUser: member,
    projects: projects.sort((a, b) => a.code.localeCompare(b.code)),
    vendors: vendors.sort((a, b) => a.name.localeCompare(b.name)),
    vendorEvaluations: vendorEvaluations.sort((a, b) =>
      b.evaluatedAtIso.localeCompare(a.evaluatedAtIso),
    ),
    vendorComplianceItems: vendorComplianceItems.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    costHeads: costHeads.sort((a, b) => a.costCode.localeCompare(b.costCode)),
    paymentRequests: paymentRequests.sort((a, b) =>
      b.submittedAtIso.localeCompare(a.submittedAtIso),
    ),
    budgetRevisions: budgetRevisions.sort((a, b) =>
      b.submittedAtIso.localeCompare(a.submittedAtIso),
    ),
    dprs: dprs.sort((a, b) => b.reportDate.localeCompare(a.reportDate)),
    employees: employees.sort((a, b) => a.fullName.localeCompare(b.fullName)),
    auditLogs: auditLogs.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso)),
  };
}

export async function createFirestoreProject(input: {
  code: string;
  name: string;
  reraNumber: string;
  city: string;
  stateCode: string;
  stateName: string;
  projectType: Project['projectType'];
  budgetRupees: number;
  startDate: string;
  targetCompletionDate: string;
}): Promise<{ project: Project }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const authz = authorizeAction({
    user: member,
    action: 'MANAGE_COMPANY_PROJECTS',
    targetCompanyId: company.id,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  const reraNumber = input.reraNumber.trim();
  const city = input.city.trim();
  const stateCode = input.stateCode.trim();
  const stateName = input.stateName.trim();
  const budgetPaise = rupeesToPaise(input.budgetRupees);

  if (
    code.length < 3 ||
    name.length < 3 ||
    reraNumber.length < 5 ||
    city.length < 2 ||
    !/^[0-9]{2}$/.test(stateCode) ||
    !stateName ||
    budgetPaise < 10_000_000 ||
    budgetPaise > MAX_SAFE_BUDGET_PAISE ||
    !isValidIsoDate(input.startDate) ||
    !isValidIsoDate(input.targetCompletionDate) ||
    input.startDate > input.targetCompletionDate
  ) {
    throw new Error(
      'Provide valid project code, name, RERA number, location, 2-digit GST state code, budget (min ₹1,00,000), and valid chronological dates.',
    );
  }

  const existing = await queryCollection<Project>(company.id, 'projects', [
    where('code', '==', code),
  ]);
  if (existing.length > 0) {
    throw new Error(`Project code ${code} already exists in ${company.name}.`);
  }

  const project: Project = {
    id: generateId('proj'),
    companyId: company.id,
    code,
    name,
    reraNumber,
    city,
    stateCode,
    stateName,
    projectType: input.projectType,
    status: 'PLANNING',
    originalBudgetPaise: budgetPaise,
    revisedBudgetPaise: budgetPaise,
    startDate: input.startDate,
    targetCompletionDate: input.targetCompletionDate,
    physicalProgressPercent: 0,
    dataOrigin: 'LIVE',
  };

  const civilPaise = Math.round(budgetPaise * 0.5);
  const mepPaise = Math.round(budgetPaise * 0.3);
  const overheadPaise = budgetPaise - civilPaise - mepPaise;

  const costHeads: BoqCostHead[] = [
    {
      id: generateId('ch'),
      companyId: company.id,
      projectId: project.id,
      costCode: 'BOQ-01',
      title: 'Civil Superstructure, RCC & Masonry',
      originalBudgetPaise: civilPaise,
      approvedAmendmentsPaise: 0,
      revisedBudgetPaise: civilPaise,
      dataOrigin: 'LIVE',
    },
    {
      id: generateId('ch'),
      companyId: company.id,
      projectId: project.id,
      costCode: 'BOQ-02',
      title: 'MEP, Elevators & Finishing Works',
      originalBudgetPaise: mepPaise,
      approvedAmendmentsPaise: 0,
      revisedBudgetPaise: mepPaise,
      dataOrigin: 'LIVE',
    },
    {
      id: generateId('ch'),
      companyId: company.id,
      projectId: project.id,
      costCode: 'BOQ-03',
      title: 'Site Overheads, Safety & Statutory Compliances',
      originalBudgetPaise: overheadPaise,
      approvedAmendmentsPaise: 0,
      revisedBudgetPaise: overheadPaise,
      dataOrigin: 'LIVE',
    },
  ];

  const audit = buildAuditDoc({
    companyId: company.id,
    projectId: project.id,
    actor: member,
    action: 'PROJECT_CREATED',
    entityType: 'PROJECT',
    entityId: project.id,
    summary: `Created project ${project.code} (${project.name}) in ${project.city}, ${project.stateName}.`,
  });

  const batch = writeBatch(db);
  batch.set(companyDoc(company.id, 'projects', project.id), project);
  for (const ch of costHeads) {
    batch.set(companyDoc(company.id, 'costHeads', ch.id), ch);
  }
  batch.set(companyDoc(company.id, 'auditLogs', audit.id), audit);

  try {
    await batch.commit();
    return { project };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `companies/${company.id}/projects/${project.id}`);
  }
}

export async function createFirestoreEmployee(input: {
  fullName: string;
  email: string;
  designation: string;
  role: UserRole;
  assignedProjectIds: string[];
}): Promise<{ employee: SafeUser }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const authz = authorizeAction({
    user: member,
    action: 'MANAGE_EMPLOYEES',
    targetCompanyId: company.id,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  const fullName = input.fullName.trim();
  const email = input.email.trim().toLowerCase();
  const designation = input.designation.trim();
  if (
    fullName.length < 2 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    designation.length < 2
  ) {
    throw new Error('Provide valid employee full name, work email, and designation.');
  }

  const existing = await queryCollection<FirestoreMemberDoc>(company.id, 'members', [
    where('email', '==', email),
  ]);
  if (existing.length > 0) {
    throw new Error(`An employee with email ${email} already exists in ${company.name}.`);
  }

  const companyProjects = await queryCollection<Project>(company.id, 'projects');
  const validProjectIds = new Set(companyProjects.map((p) => p.id));
  const assignedProjectIds = hasCompanyWideProjectScope(input.role)
    ? Array.from(validProjectIds)
    : input.assignedProjectIds.filter((id) => validProjectIds.has(id));

  if (!hasCompanyWideProjectScope(input.role) && assignedProjectIds.length === 0) {
    throw new Error('Assign at least one company project for project-scoped roles.');
  }

  const newMember: FirestoreMemberDoc = {
    id: generateId('emp'),
    companyId: company.id,
    fullName,
    email,
    designation,
    role: input.role,
    assignedProjectIds,
    active: true,
    dataOrigin: 'LIVE',
    createdAtIso: new Date().toISOString(),
  };

  const audit = buildAuditDoc({
    companyId: company.id,
    actor: member,
    action: 'EMPLOYEE_CREATED',
    entityType: 'EMPLOYEE',
    entityId: newMember.id,
    summary: `Onboarded ${newMember.fullName} (${newMember.email}) as ${newMember.role}.`,
  });

  const batch = writeBatch(db);
  batch.set(companyDoc(company.id, 'members', newMember.id), newMember);
  batch.set(companyDoc(company.id, 'auditLogs', audit.id), audit);

  try {
    await batch.commit();
    const { createdAtIso: _c, ...employee } = newMember;
    return { employee };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `companies/${company.id}/members/${newMember.id}`,
    );
  }
}

export async function createFirestoreVendor(input: {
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
}): Promise<{ vendor: Vendor; verification: GstinVerificationResult }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const authz = authorizeAction({
    user: member,
    action: 'MANAGE_VENDORS',
    targetCompanyId: company.id,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  const verification = verifyIndianGstin(input.gstin, company.stateCode);
  if (!verification.valid) {
    throw new Error(verification.issues[0] ?? 'Provided GSTIN failed Mod-36 checksum validation.');
  }

  const existing = await queryCollection<Vendor>(company.id, 'vendors', [
    where('gstin', '==', verification.gstin),
  ]);
  if (existing.length > 0) {
    throw new Error(`A vendor with GSTIN ${verification.gstin} is already empaneled in ${company.name}.`);
  }

  const nowIso = new Date().toISOString();
  const vendor: Vendor = stripUndefined({
    id: generateId('vnd'),
    companyId: company.id,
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
    contactEmail: input.contactEmail.trim(),
    msmeRegistered: Boolean(input.msmeRegistered),
    empanelmentStatus: 'ACTIVE' as const,
    gstinVerificationStatus: 'VERIFIED_CHECKSUM' as const,
    gstinEntityType: verification.entityTypeLabel,
    gstinVerifiedAtIso: nowIso,
    gstinVerifiedByName: member.fullName,
    dataOrigin: 'LIVE' as const,
  });

  const audit = buildAuditDoc({
    companyId: company.id,
    actor: member,
    action: 'VENDOR_CREATED',
    entityType: 'VENDOR',
    entityId: vendor.id,
    summary: `Empaneled ${vendor.name} (${vendor.gstin}, ${vendor.stateName}) as ${vendor.vendorRole}.`,
  });

  const batch = writeBatch(db);
  batch.set(companyDoc(company.id, 'vendors', vendor.id), vendor);
  batch.set(companyDoc(company.id, 'auditLogs', audit.id), audit);

  try {
    await batch.commit();
    return { vendor, verification };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `companies/${company.id}/vendors/${vendor.id}`);
  }
}

export async function persistFirestoreVendorGstinVerification(
  vendorId: string,
  verification: GstinVerificationResult,
): Promise<{ vendor: Vendor; verification: GstinVerificationResult }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const authz = authorizeAction({
    user: member,
    action: 'MANAGE_VENDORS',
    targetCompanyId: company.id,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  const vendorRef = companyDoc(company.id, 'vendors', vendorId);
  let snap;
  try {
    snap = await getDoc(vendorRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `companies/${company.id}/vendors/${vendorId}`);
  }
  if (!snap.exists()) {
    throw new Error('Vendor not found in your company.');
  }

  const vendor = snap.data() as Vendor;
  const liveLookup: GstnLiveLookupResult | undefined = verification.liveLookup;
  const nowIso = new Date().toISOString();

  const updateFields = stripUndefined({
    gstinVerificationStatus: verification.valid ? ('VERIFIED_CHECKSUM' as const) : ('MISMATCH' as const),
    gstinEntityType: verification.entityTypeLabel,
    gstinVerifiedAtIso: nowIso,
    gstinVerifiedByName: member.fullName,
    gstinLiveStatus: liveLookup?.taxpayer?.registrationStatus,
    gstinLegalName: liveLookup?.taxpayer?.legalName,
  });

  try {
    await updateDoc(vendorRef, updateFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `companies/${company.id}/vendors/${vendorId}`);
  }

  await appendAuditLog({
    companyId: company.id,
    actor: member,
    action: 'VENDOR_GSTIN_VERIFIED',
    entityType: 'VENDOR',
    entityId: vendor.id,
    summary: `Verified GSTIN ${vendor.gstin} for ${vendor.name} (${liveLookup?.status ?? 'DETERMINISTIC_CHECKSUM'}).`,
  });

  return {
    vendor: { ...vendor, ...updateFields },
    verification,
  };
}

export async function addFirestoreVendorEvaluation(
  vendorId: string,
  input: {
    projectId?: string;
    qualityScore: number;
    timelinessScore: number;
    safetyScore: number;
    documentationScore: number;
    remarks: string;
  },
): Promise<{ evaluation: VendorEvaluation }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const projectId = input.projectId?.trim() || undefined;
  if (!hasCompanyWideProjectScope(member.role) && !projectId) {
    throw new Error('Project-scoped employees must link vendor evaluations to an assigned project.');
  }

  const authz = authorizeAction({
    user: member,
    action: 'RATE_VENDORS',
    targetCompanyId: company.id,
    targetProjectId: projectId,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  const scores = [
    input.qualityScore,
    input.timelinessScore,
    input.safetyScore,
    input.documentationScore,
  ];
  if (scores.some((s) => !Number.isInteger(s) || s < 1 || s > 5) || input.remarks.trim().length < 6) {
    throw new Error('Provide integer scores from 1 to 5 and remarks (min 6 characters).');
  }

  const evaluation: VendorEvaluation = stripUndefined({
    id: generateId('evl'),
    companyId: company.id,
    vendorId,
    projectId,
    qualityScore: input.qualityScore,
    timelinessScore: input.timelinessScore,
    safetyScore: input.safetyScore,
    documentationScore: input.documentationScore,
    compositeScore: calculateEvaluationComposite({
      qualityScore: input.qualityScore,
      timelinessScore: input.timelinessScore,
      safetyScore: input.safetyScore,
      documentationScore: input.documentationScore,
    }),
    remarks: input.remarks.trim(),
    evaluatedByUserId: member.id,
    evaluatedByName: member.fullName,
    evaluatedAtIso: new Date().toISOString(),
    dataOrigin: 'LIVE' as const,
  });

  const audit = buildAuditDoc({
    companyId: company.id,
    projectId,
    actor: member,
    action: 'VENDOR_RATED',
    entityType: 'VENDOR',
    entityId: vendorId,
    summary: `Recorded vendor evaluation (${evaluation.compositeScore.toFixed(2)}/5.00) for vendor ${vendorId}.`,
  });

  const batch = writeBatch(db);
  batch.set(companyDoc(company.id, 'vendorEvaluations', evaluation.id), evaluation);
  batch.set(companyDoc(company.id, 'auditLogs', audit.id), audit);

  try {
    await batch.commit();
    return { evaluation };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `companies/${company.id}/vendorEvaluations/${evaluation.id}`,
    );
  }
}

export async function addFirestoreVendorCompliance(
  vendorId: string,
  input: {
    category: ComplianceCategory;
    title: string;
    dueDate: string;
    referenceNumber?: string;
    notes?: string;
  },
): Promise<{ complianceItem: VendorComplianceItem }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const authz = authorizeAction({
    user: member,
    action: 'MANAGE_VENDORS',
    targetCompanyId: company.id,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  if (input.title.trim().length < 4 || !isValidIsoDate(input.dueDate.trim())) {
    throw new Error('Provide a valid compliance title (min 4 chars) and valid IST calendar date.');
  }

  const nowIso = new Date().toISOString();
  const complianceItem: VendorComplianceItem = stripUndefined({
    id: generateId('cmp'),
    companyId: company.id,
    vendorId,
    category: input.category,
    title: input.title.trim(),
    dueDate: input.dueDate.trim(),
    status: 'PENDING' as const,
    referenceNumber: input.referenceNumber?.trim() || undefined,
    notes: input.notes?.trim() || undefined,
    updatedAtIso: nowIso,
    dataOrigin: 'LIVE' as const,
  });

  const audit = buildAuditDoc({
    companyId: company.id,
    actor: member,
    action: 'VENDOR_COMPLIANCE_UPDATED',
    entityType: 'VENDOR',
    entityId: vendorId,
    summary: `Added compliance tracker "${complianceItem.title}" due ${complianceItem.dueDate}.`,
  });

  const batch = writeBatch(db);
  batch.set(companyDoc(company.id, 'vendorComplianceItems', complianceItem.id), complianceItem);
  batch.set(companyDoc(company.id, 'auditLogs', audit.id), audit);

  try {
    await batch.commit();
    return { complianceItem };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `companies/${company.id}/vendorComplianceItems/${complianceItem.id}`,
    );
  }
}

export async function updateFirestoreVendorComplianceStatus(
  vendorId: string,
  itemId: string,
  input: {
    status: ComplianceItemStatus;
    referenceNumber?: string;
    dueDate?: string;
    notes?: string;
  },
): Promise<{ complianceItem: VendorComplianceItem }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const authz = authorizeAction({
    user: member,
    action: 'MANAGE_VENDORS',
    targetCompanyId: company.id,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  if (!isValidComplianceStatus(input.status)) {
    throw new Error('Status must be PENDING or COMPLIANT.');
  }
  const referenceNumber = input.referenceNumber?.trim();
  if (input.status === 'COMPLIANT' && (!referenceNumber || referenceNumber.length < 4)) {
    throw new Error('Provide a filing ARN, challan TRRN, or policy reference number (min 4 characters).');
  }
  const dueDate = input.dueDate?.trim();
  if (dueDate && !isValidIsoDate(dueDate)) {
    throw new Error('Due date must be a valid calendar date formatted as YYYY-MM-DD.');
  }

  const itemRef = companyDoc(company.id, 'vendorComplianceItems', itemId);
  let snap;
  try {
    snap = await getDoc(itemRef);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.GET,
      `companies/${company.id}/vendorComplianceItems/${itemId}`,
    );
  }
  if (!snap.exists()) {
    throw new Error('Compliance tracker item not found.');
  }
  const existing = snap.data() as VendorComplianceItem;
  if (existing.vendorId !== vendorId) {
    throw new Error('Compliance item does not belong to the specified vendor.');
  }

  const nowIso = new Date().toISOString();
  const updateFields = stripUndefined({
    status: input.status,
    referenceNumber: referenceNumber ?? existing.referenceNumber,
    dueDate: dueDate ?? existing.dueDate,
    notes: input.notes?.trim() !== undefined ? input.notes.trim() : existing.notes,
    verifiedByName: input.status === 'COMPLIANT' ? member.fullName : existing.verifiedByName,
    verifiedAtIso: input.status === 'COMPLIANT' ? nowIso : existing.verifiedAtIso,
    updatedAtIso: nowIso,
  });

  try {
    await updateDoc(itemRef, updateFields);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `companies/${company.id}/vendorComplianceItems/${itemId}`,
    );
  }

  await appendAuditLog({
    companyId: company.id,
    actor: member,
    action: 'VENDOR_COMPLIANCE_UPDATED',
    entityType: 'VENDOR',
    entityId: vendorId,
    summary: `Marked compliance item "${existing.title}" as ${input.status}${
      referenceNumber ? ` (Ref: ${referenceNumber})` : ''
    }.`,
  });

  return { complianceItem: { ...existing, ...updateFields } };
}

export async function createFirestorePaymentRequest(input: {
  projectId: string;
  costHeadId: string;
  vendorId: string;
  billNumber: string;
  workDescription: string;
  taxableRupees: number;
  gstRatePercent: GstRatePercent;
  tdsSection: TdsSection;
  retentionPercent: number;
}): Promise<{ paymentRequest: PaymentRequest }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const authz = authorizeAction({
    user: member,
    action: 'SUBMIT_PAYMENT_REQUEST',
    targetCompanyId: company.id,
    targetProjectId: input.projectId,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  const taxablePaise = rupeesToPaise(input.taxableRupees);
  if (
    !Number.isInteger(taxablePaise) ||
    taxablePaise <= 0 ||
    taxablePaise > MAX_SAFE_TAXABLE_PAISE ||
    !ALLOWED_GST_RATES.includes(input.gstRatePercent) ||
    input.retentionPercent < 0 ||
    input.retentionPercent > 25 ||
    input.billNumber.trim().length < 3 ||
    input.workDescription.trim().length < 5
  ) {
    throw new Error('Provide valid bill details, taxable INR amount, GST slab, and retention (0-25%).');
  }

  const [projSnap, chSnap, vendorSnap] = await Promise.all([
    getDoc(companyDoc(company.id, 'projects', input.projectId)),
    getDoc(companyDoc(company.id, 'costHeads', input.costHeadId)),
    getDoc(companyDoc(company.id, 'vendors', input.vendorId)),
  ]);
  if (!projSnap.exists()) throw new Error('Project not found.');
  if (!chSnap.exists()) throw new Error('BOQ cost head not found.');
  if (!vendorSnap.exists()) throw new Error('Vendor not found.');

  const project = projSnap.data() as Project;
  const costHead = chSnap.data() as BoqCostHead;
  const vendor = vendorSnap.data() as Vendor;

  if (costHead.projectId !== project.id) {
    throw new Error('Selected BOQ cost head does not belong to the chosen project.');
  }
  if (vendor.empanelmentStatus !== 'ACTIVE') {
    throw new Error(`Vendor "${vendor.name}" is currently ON_HOLD and cannot be billed.`);
  }

  const normalizedBillNo = input.billNumber.trim();
  const existingBills = await queryCollection<PaymentRequest>(company.id, 'paymentRequests', [
    where('vendorId', '==', vendor.id),
    where('billNumber', '==', normalizedBillNo),
  ]);
  if (existingBills.some((b) => b.status !== 'REJECTED')) {
    throw new Error(`Duplicate RA bill number "${normalizedBillNo}" already exists for ${vendor.name}.`);
  }

  const tax = calculateConstructionBillTax({
    taxablePaise,
    gstRatePercent: input.gstRatePercent,
    vendorStateCode: vendor.stateCode,
    companyStateCode: project.stateCode,
    tdsSection: input.tdsSection,
    retentionPercent: input.retentionPercent,
  });

  const paymentRequest: PaymentRequest = {
    id: generateId('pay'),
    companyId: company.id,
    projectId: project.id,
    costHeadId: costHead.id,
    vendorId: vendor.id,
    billNumber: normalizedBillNo,
    workDescription: input.workDescription.trim(),
    taxablePaise: tax.taxablePaise,
    gstRatePercent: tax.gstRatePercent,
    supplyType: tax.supplyType,
    cgstPaise: tax.cgstPaise,
    sgstPaise: tax.sgstPaise,
    igstPaise: tax.igstPaise,
    totalGstPaise: tax.totalGstPaise,
    grossInvoicePaise: tax.grossInvoicePaise,
    tdsSection: tax.tdsSection,
    tdsRatePercent: tax.tdsRatePercent,
    tdsPaise: tax.tdsPaise,
    retentionPercent: tax.retentionPercent,
    retentionPaise: tax.retentionPaise,
    netPayablePaise: tax.netPayablePaise,
    status: 'PENDING_APPROVAL',
    submittedByUserId: member.id,
    submittedByName: member.fullName,
    submittedAtIso: new Date().toISOString(),
    dataOrigin: 'LIVE',
  };

  const audit = buildAuditDoc({
    companyId: company.id,
    projectId: project.id,
    actor: member,
    action: 'PAYMENT_SUBMITTED',
    entityType: 'PAYMENT_REQUEST',
    entityId: paymentRequest.id,
    summary: `Submitted RA bill ${paymentRequest.billNumber} for ${vendor.name} (${tax.supplyType}).`,
  });

  const batch = writeBatch(db);
  batch.set(companyDoc(company.id, 'paymentRequests', paymentRequest.id), paymentRequest);
  batch.set(companyDoc(company.id, 'auditLogs', audit.id), audit);

  try {
    await batch.commit();
    return { paymentRequest };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `companies/${company.id}/paymentRequests/${paymentRequest.id}`,
    );
  }
}

export async function decideFirestorePaymentRequest(
  paymentId: string,
  decision: 'APPROVED' | 'REJECTED',
  reviewNotes: string,
): Promise<{ paymentRequest: PaymentRequest }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const billRef = companyDoc(company.id, 'paymentRequests', paymentId);
  let snap;
  try {
    snap = await getDoc(billRef);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.GET,
      `companies/${company.id}/paymentRequests/${paymentId}`,
    );
  }
  if (!snap.exists()) throw new Error('Payment request not found.');
  const bill = snap.data() as PaymentRequest;

  const authz = authorizeAction({
    user: member,
    action: 'APPROVE_PAYMENT_REQUEST',
    targetCompanyId: company.id,
    targetProjectId: bill.projectId,
    submittedByUserId: bill.submittedByUserId,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  if (bill.status !== 'PENDING_APPROVAL') {
    throw new Error(`Payment request is already ${bill.status} and cannot be re-decided.`);
  }
  const cleanNotes = reviewNotes.trim();
  if (cleanNotes.length < 4) {
    throw new Error('Provide a concise review note (min 4 characters) for the audit trail.');
  }

  const updateFields = {
    status: decision,
    reviewedByUserId: member.id,
    reviewedByName: member.fullName,
    reviewedAtIso: new Date().toISOString(),
    reviewNotes: cleanNotes,
  };

  try {
    await updateDoc(billRef, updateFields);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `companies/${company.id}/paymentRequests/${paymentId}`,
    );
  }

  await appendAuditLog({
    companyId: company.id,
    projectId: bill.projectId,
    actor: member,
    action: decision === 'APPROVED' ? 'PAYMENT_APPROVED' : 'PAYMENT_REJECTED',
    entityType: 'PAYMENT_REQUEST',
    entityId: bill.id,
    summary: `${decision === 'APPROVED' ? 'Approved' : 'Rejected'} RA bill ${bill.billNumber}: ${cleanNotes}`,
  });

  return { paymentRequest: { ...bill, ...updateFields } };
}

export async function markFirestorePaymentPaid(
  paymentId: string,
  utrReference: string,
): Promise<{ paymentRequest: PaymentRequest }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const billRef = companyDoc(company.id, 'paymentRequests', paymentId);
  let snap;
  try {
    snap = await getDoc(billRef);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.GET,
      `companies/${company.id}/paymentRequests/${paymentId}`,
    );
  }
  if (!snap.exists()) throw new Error('Payment request not found.');
  const bill = snap.data() as PaymentRequest;

  const authz = authorizeAction({
    user: member,
    action: 'MARK_PAYMENT_PAID',
    targetCompanyId: company.id,
    targetProjectId: bill.projectId,
    submittedByUserId: bill.submittedByUserId,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  if (bill.status !== 'APPROVED') {
    throw new Error('Only human-approved payment requests can be marked as PAID.');
  }
  const cleanUtr = utrReference.trim().toUpperCase();
  if (cleanUtr.length < 6 || !/^[A-Za-z0-9-]+$/.test(cleanUtr)) {
    throw new Error('Provide a valid alphanumeric UTR / NEFT / RTGS reference (min 6 chars).');
  }

  const dupUtr = await queryCollection<PaymentRequest>(company.id, 'paymentRequests', [
    where('utrReference', '==', cleanUtr),
  ]);
  if (dupUtr.length > 0) {
    throw new Error(`UTR reference ${cleanUtr} is already recorded on another disbursement.`);
  }

  const updateFields = {
    status: 'PAID' as const,
    paidByUserId: member.id,
    paidByName: member.fullName,
    paidAtIso: new Date().toISOString(),
    utrReference: cleanUtr,
  };

  try {
    await updateDoc(billRef, updateFields);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `companies/${company.id}/paymentRequests/${paymentId}`,
    );
  }

  await appendAuditLog({
    companyId: company.id,
    projectId: bill.projectId,
    actor: member,
    action: 'PAYMENT_PAID',
    entityType: 'PAYMENT_REQUEST',
    entityId: bill.id,
    summary: `Recorded bank disbursement for RA bill ${bill.billNumber} (UTR: ${cleanUtr}).`,
  });

  return { paymentRequest: { ...bill, ...updateFields } };
}

export async function proposeFirestoreBudgetRevision(input: {
  projectId: string;
  costHeadId: string;
  deltaRupees: number;
  justification: string;
}): Promise<{ budgetRevision: BudgetRevision }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const authz = authorizeAction({
    user: member,
    action: 'PROPOSE_BUDGET_REVISION',
    targetCompanyId: company.id,
    targetProjectId: input.projectId,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  const deltaPaise = rupeesToPaise(input.deltaRupees);
  const justification = input.justification.trim();
  if (
    deltaPaise === 0 ||
    Math.abs(deltaPaise) > MAX_SAFE_BUDGET_PAISE ||
    justification.length < 10
  ) {
    throw new Error('Provide a non-zero INR delta amount and clear justification (min 10 chars).');
  }

  const [projSnap, chSnap] = await Promise.all([
    getDoc(companyDoc(company.id, 'projects', input.projectId)),
    getDoc(companyDoc(company.id, 'costHeads', input.costHeadId)),
  ]);
  if (!projSnap.exists() || !chSnap.exists()) {
    throw new Error('Project or BOQ cost head not found.');
  }
  const costHead = chSnap.data() as BoqCostHead;
  if (costHead.projectId !== input.projectId) {
    throw new Error('Selected BOQ cost head does not belong to the chosen project.');
  }
  if (costHead.revisedBudgetPaise + deltaPaise <= 0) {
    throw new Error('Proposed budget reduction would make the BOQ cost head budget zero or negative.');
  }

  const existingRevs = await queryCollection<BudgetRevision>(company.id, 'budgetRevisions', [
    where('projectId', '==', input.projectId),
  ]);
  const revisionNumber = `REV-${String(existingRevs.length + 1).padStart(3, '0')}`;

  const budgetRevision: BudgetRevision = {
    id: generateId('rev'),
    companyId: company.id,
    projectId: input.projectId,
    costHeadId: input.costHeadId,
    revisionNumber,
    deltaPaise,
    justification,
    status: 'PENDING_APPROVAL',
    submittedByUserId: member.id,
    submittedByName: member.fullName,
    submittedAtIso: new Date().toISOString(),
    dataOrigin: 'LIVE',
  };

  const audit = buildAuditDoc({
    companyId: company.id,
    projectId: input.projectId,
    actor: member,
    action: 'BUDGET_REVISION_PROPOSED',
    entityType: 'BUDGET_REVISION',
    entityId: budgetRevision.id,
    summary: `Proposed ${revisionNumber} on ${costHead.costCode} (${costHead.title}).`,
  });

  const batch = writeBatch(db);
  batch.set(companyDoc(company.id, 'budgetRevisions', budgetRevision.id), budgetRevision);
  batch.set(companyDoc(company.id, 'auditLogs', audit.id), audit);

  try {
    await batch.commit();
    return { budgetRevision };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `companies/${company.id}/budgetRevisions/${budgetRevision.id}`,
    );
  }
}

export async function decideFirestoreBudgetRevision(
  revisionId: string,
  decision: 'APPROVED' | 'REJECTED',
  reviewNotes: string,
): Promise<{ budgetRevision: BudgetRevision }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const revRef = companyDoc(company.id, 'budgetRevisions', revisionId);
  const revSnap = await getDoc(revRef);
  if (!revSnap.exists()) throw new Error('Budget revision not found.');
  const rev = revSnap.data() as BudgetRevision;

  const authz = authorizeAction({
    user: member,
    action: 'APPROVE_BUDGET_REVISION',
    targetCompanyId: company.id,
    targetProjectId: rev.projectId,
    submittedByUserId: rev.submittedByUserId,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  if (rev.status !== 'PENDING_APPROVAL') {
    throw new Error(`Budget revision is already ${rev.status}.`);
  }
  const cleanNotes = reviewNotes.trim();
  if (cleanNotes.length < 4) {
    throw new Error('Provide an approval or rejection note (min 4 characters).');
  }

  const updateFields = {
    status: decision,
    reviewedByUserId: member.id,
    reviewedByName: member.fullName,
    reviewedAtIso: new Date().toISOString(),
    reviewNotes: cleanNotes,
  };

  const batch = writeBatch(db);
  batch.update(revRef, updateFields);

  if (decision === 'APPROVED') {
    const [chSnap, projSnap] = await Promise.all([
      getDoc(companyDoc(company.id, 'costHeads', rev.costHeadId)),
      getDoc(companyDoc(company.id, 'projects', rev.projectId)),
    ]);
    if (!chSnap.exists() || !projSnap.exists()) {
      throw new Error('Referenced BOQ cost head or project no longer exists.');
    }
    const costHead = chSnap.data() as BoqCostHead;
    const project = projSnap.data() as Project;

    const nextCostHeadRevised = costHead.revisedBudgetPaise + rev.deltaPaise;
    const nextProjectRevised = project.revisedBudgetPaise + rev.deltaPaise;
    if (
      nextCostHeadRevised <= 0 ||
      nextProjectRevised <= 0 ||
      nextCostHeadRevised > MAX_SAFE_BUDGET_PAISE ||
      nextProjectRevised > MAX_SAFE_BUDGET_PAISE
    ) {
      throw new Error(
        'Cannot approve budget revision: resulting cost head or project budget would be non-positive or exceed safe bounds.',
      );
    }

    batch.update(companyDoc(company.id, 'costHeads', costHead.id), {
      approvedAmendmentsPaise: costHead.approvedAmendmentsPaise + rev.deltaPaise,
      revisedBudgetPaise: nextCostHeadRevised,
    });
    batch.update(companyDoc(company.id, 'projects', project.id), {
      revisedBudgetPaise: nextProjectRevised,
    });
  }

  const audit = buildAuditDoc({
    companyId: company.id,
    projectId: rev.projectId,
    actor: member,
    action: decision === 'APPROVED' ? 'BUDGET_REVISION_APPROVED' : 'BUDGET_REVISION_REJECTED',
    entityType: 'BUDGET_REVISION',
    entityId: rev.id,
    summary: `${decision === 'APPROVED' ? 'Approved' : 'Rejected'} ${rev.revisionNumber}: ${cleanNotes}`,
  });
  batch.set(companyDoc(company.id, 'auditLogs', audit.id), audit);

  try {
    await batch.commit();
    return { budgetRevision: { ...rev, ...updateFields } };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `companies/${company.id}/budgetRevisions/${revisionId}`,
    );
  }
}

export async function createFirestoreDpr(input: {
  projectId: string;
  reportDate: string;
  weather: SiteDpr['weather'];
  skilledLabourCount: number;
  unskilledLabourCount: number;
  concretePouredCum: number;
  steelConsumedMt: number;
  milestoneSummary: string;
  safetyIncidentCount: number;
}): Promise<{ dpr: SiteDpr }> {
  const fbUser = requireFirebaseUser();
  const { company, member } = await ensureUserWorkspace(fbUser);

  const authz = authorizeAction({
    user: member,
    action: 'LOG_SITE_DPR',
    targetCompanyId: company.id,
    targetProjectId: input.projectId,
  });
  if (!authz.allowed) throw new Error(authz.reason);

  if (
    !isValidIsoDate(input.reportDate.trim()) ||
    !Number.isInteger(input.skilledLabourCount) ||
    input.skilledLabourCount < 0 ||
    !Number.isInteger(input.unskilledLabourCount) ||
    input.unskilledLabourCount < 0 ||
    !Number.isFinite(input.concretePouredCum) ||
    input.concretePouredCum < 0 ||
    !Number.isFinite(input.steelConsumedMt) ||
    input.steelConsumedMt < 0 ||
    !Number.isInteger(input.safetyIncidentCount) ||
    input.safetyIncidentCount < 0 ||
    input.milestoneSummary.trim().length < 8
  ) {
    throw new Error('Provide valid calendar DPR date, non-negative quantities, and milestone summary (min 8 chars).');
  }

  const dpr: SiteDpr = {
    id: generateId('dpr'),
    companyId: company.id,
    projectId: input.projectId,
    reportDate: input.reportDate.trim(),
    weather: input.weather,
    skilledLabourCount: input.skilledLabourCount,
    unskilledLabourCount: input.unskilledLabourCount,
    concretePouredCum: input.concretePouredCum,
    steelConsumedMt: input.steelConsumedMt,
    milestoneSummary: input.milestoneSummary.trim(),
    safetyIncidentCount: input.safetyIncidentCount,
    loggedByUserId: member.id,
    loggedByName: member.fullName,
    loggedAtIso: new Date().toISOString(),
    dataOrigin: 'LIVE',
  };

  const audit = buildAuditDoc({
    companyId: company.id,
    projectId: input.projectId,
    actor: member,
    action: 'DPR_LOGGED',
    entityType: 'SITE_DPR',
    entityId: dpr.id,
    summary: `Logged site DPR for ${dpr.reportDate} (${dpr.skilledLabourCount + dpr.unskilledLabourCount} labour, ${dpr.concretePouredCum} m³ concrete).`,
  });

  const batch = writeBatch(db);
  batch.set(companyDoc(company.id, 'dprs', dpr.id), dpr);
  batch.set(companyDoc(company.id, 'auditLogs', audit.id), audit);

  try {
    await batch.commit();
    return { dpr };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `companies/${company.id}/dprs/${dpr.id}`);
  }
}

export async function getFirestoreVendorById(vendorId: string): Promise<Vendor | null> {
  const fbUser = requireFirebaseUser();
  const { company } = await ensureUserWorkspace(fbUser);
  const snap = await getDoc(companyDoc(company.id, 'vendors', vendorId));
  return snap.exists() ? (snap.data() as Vendor) : null;
}

export async function getFirestoreCompanyStateCode(): Promise<string> {
  const fbUser = requireFirebaseUser();
  const { company } = await ensureUserWorkspace(fbUser);
  return company.stateCode;
}
