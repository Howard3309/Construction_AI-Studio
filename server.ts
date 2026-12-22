import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  isValidHsnOrSacCode,
  isValidIndianFinancialYear,
} from './src/domain/appyflowProtocol.ts';
import {
  ALLOWED_GST_RATES,
  MAX_SAFE_BUDGET_PAISE,
  MAX_SAFE_TAXABLE_PAISE,
  rupeesToPaise,
} from './src/domain/finance.ts';
import { authorizeAction, hasCompanyWideProjectScope } from './src/domain/rbac.ts';
import {
  isValidComplianceStatus,
  isValidIsoDate,
  verifyIndianGstin,
} from './src/domain/vendors.ts';
import type {
  ComplianceCategory,
  ContractorType,
  GstRatePercent,
  SafeUser,
  TdsSection,
  UserRole,
  VendorRoleType,
} from './src/domain/types.ts';
import {
  fetchGstrFilingDetailsViaAppyflow,
  fetchGstrFilingFrequencyViaAppyflow,
  lookupHsnCodeViaAppyflow,
} from './src/server/appyflowClient.ts';
import { revokeSessionToken, signSessionToken, verifySessionToken } from './src/server/auth.ts';
import { verifyFirebaseIdToken } from './src/server/firebaseTokenVerify.ts';
import { getGstnGatewayStatus, lookupTaxpayerByGstin } from './src/server/gstnClient.ts';
import { FixedWindowRateLimiter } from './src/server/rateLimit.ts';
import { store } from './src/server/store.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const MAX_SAFE_TAXABLE_RUPEES = MAX_SAFE_TAXABLE_PAISE / 100;
const MAX_SAFE_BUDGET_RUPEES = MAX_SAFE_BUDGET_PAISE / 100;

const authLoginLimiter = new FixedWindowRateLimiter({
  maxRequests: 15,
  windowMs: 15 * 60 * 1000,
});
const authBootstrapLimiter = new FixedWindowRateLimiter({
  maxRequests: 5,
  windowMs: 15 * 60 * 1000,
});
const externalGstApiLimiter = new FixedWindowRateLimiter({
  maxRequests: 30,
  windowMs: 10 * 60 * 1000,
});

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

interface AuthenticatedRequest extends Request {
  user?: SafeUser;
  authMode?: 'PASSWORD' | 'SANDBOX_DEMO' | 'FIREBASE_GOOGLE';
  bearerToken?: string;
}

const VALID_ROLES: readonly UserRole[] = [
  'COMPANY_ADMIN',
  'FINANCE_CONTROLLER',
  'PROJECT_MANAGER',
  'SITE_ENGINEER',
  'AUDITOR',
];

const VALID_TDS_SECTIONS: readonly TdsSection[] = [
  'NONE',
  '194C_INDIVIDUAL',
  '194C_COMPANY',
  '194J_PROFESSIONAL',
];

const VALID_WEATHER = ['CLEAR', 'HUMID', 'LIGHT_RAIN', 'HEAVY_RAIN'] as const;
const VALID_PROJECT_TYPES = [
  'RESIDENTIAL_HIGHRISE',
  'COMMERCIAL_PARK',
  'INDUSTRIAL_LOGISTICS',
  'VILLA_TOWNSHIP',
] as const;

const VALID_VENDOR_ROLES: readonly VendorRoleType[] = [
  'CONTRACTOR',
  'MATERIAL_SUPPLIER',
  'CONSULTANT',
];

const VALID_CONTRACTOR_TYPES: readonly ContractorType[] = [
  'INDIVIDUAL_HUF',
  'COMPANY_FIRM',
  'PROFESSIONAL',
];

const VALID_COMPLIANCE_CATEGORIES: readonly ComplianceCategory[] = [
  'GSTR_1_FILING',
  'EPF_ESIC_CHALLAN',
  'BOCW_LABOUR_LICENSE',
  'CAR_WC_INSURANCE',
  'MSME_UDYAM',
  'SAFETY_TEST_CERT',
];

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (payload) {
    const user = store.findUserById(payload.userId);
    if (!user || !user.active || user.companyId !== payload.companyId) {
      res.status(401).json({ error: 'Employee account is inactive or unavailable.' });
      return;
    }
    req.user = user;
    req.authMode = payload.authMode;
    req.bearerToken = token;
    next();
    return;
  }

  // Fallback: verify Firebase Auth RS256 ID token for persistent Cloud Workspace users (zero IAM needed)
  const firebaseUser = await verifyFirebaseIdToken(token);
  if (firebaseUser) {
    req.user = {
      id: firebaseUser.uid,
      companyId: `comp-${firebaseUser.uid}`,
      fullName: firebaseUser.name,
      email: firebaseUser.email,
      designation: 'Cloud Workspace User',
      role: 'COMPANY_ADMIN',
      assignedProjectIds: [],
      active: true,
      dataOrigin: 'LIVE',
    };
    req.authMode = 'FIREBASE_GOOGLE';
    req.bearerToken = token;
    next();
    return;
  }

  res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
}

async function startServer(): Promise<void> {
  const app = express();

  // Baseline security headers (avoid wildcard CORS on authenticated endpoints)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  // Return clean JSON 400 on malformed JSON payloads instead of Express default HTML stack page
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (
      req.path.startsWith('/api') &&
      err instanceof SyntaxError &&
      typeof (err as { status?: unknown }).status === 'number'
    ) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    next(err);
  });

  // 1. Public bootstrap status (never leaks credentials or tenant business data)
  app.get('/api/system/bootstrap-status', (_req, res) => {
    res.json({
      storageMode: 'FIRESTORE',
      gstnGateway: getGstnGatewayStatus(),
      adminClaimed: store.isPrimaryAdminClaimed(),
      adminBootstrapEnvConfigured: store.isAdminBootstrapConfiguredViaEnv(),
      sandboxAvailable: store.isSandboxAvailable(),
      sandboxPersonas: store.getSandboxPersonas(),
    });
  });

  // 2. First-run Company Admin password claim (disabled in production unless ADMIN_BOOTSTRAP_TOKEN is verified)
  app.post('/api/auth/bootstrap-admin', async (req, res) => {
    const limit = authBootstrapLimiter.consume(`bootstrap:${getClientIp(req)}`);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.status(429).json({
        error: `Too many bootstrap attempts. Please try again in ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const requiredBootstrapToken = process.env.ADMIN_BOOTSTRAP_TOKEN?.trim();
    if (process.env.NODE_ENV === 'production' && !requiredBootstrapToken) {
      res.status(403).json({
        error: 'First-run admin password claim is disabled in production without ADMIN_BOOTSTRAP_TOKEN.',
      });
      return;
    }
    if (requiredBootstrapToken) {
      const providedToken =
        typeof req.body?.bootstrapToken === 'string' ? req.body.bootstrapToken.trim() : '';
      const expectedBuf = Buffer.from(requiredBootstrapToken, 'utf8');
      const providedBuf = Buffer.from(providedToken, 'utf8');
      if (
        expectedBuf.length !== providedBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, providedBuf)
      ) {
        res.status(403).json({ error: 'Invalid or missing admin bootstrap token.' });
        return;
      }
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Admin password must be between 8 and 128 characters.' });
      return;
    }
    try {
      const admin = await store.claimPrimaryAdminPassword(password);
      const token = signSessionToken({
        userId: admin.id,
        companyId: admin.companyId,
        role: admin.role,
        authMode: 'PASSWORD',
      });
      res.status(201).json({
        token,
        authMode: 'PASSWORD',
        user: admin,
      });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : 'Unable to claim admin account.',
      });
    }
  });

  // 3. Individual Employee Login (async scrypt-verified on server with rate limiting)
  app.post('/api/auth/login', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const limitKey = `login:${getClientIp(req)}:${email.toLowerCase()}`;
    const limit = authLoginLimiter.consume(limitKey);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.status(429).json({
        error: `Too many sign-in attempts. Please try again in ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const user = await store.authenticateWithPassword(email, password);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const token = signSessionToken({
      userId: user.id,
      companyId: user.companyId,
      role: user.role,
      authMode: 'PASSWORD',
    });
    store.appendAuditLog({
      companyId: user.companyId,
      actor: user,
      action: 'AUTH_LOGIN',
      entityType: 'AUTH',
      entityId: user.id,
      summary: `Employee ${user.email} signed in with verified credentials.`,
    });
    res.json({ token, authMode: 'PASSWORD', user });
  });

  // 4. Sandbox Preview Session (non-production local sandbox mode only — issues real server-signed token)
  app.post('/api/auth/sandbox-session', (req, res) => {
    if (!store.isSandboxAvailable()) {
      res.status(403).json({
        error: 'Sandbox role preview is disabled in live PostgreSQL / production environments.',
      });
      return;
    }
    const userId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    const user = store.findUserById(userId);
    if (!user || user.dataOrigin !== 'DEMO' || !user.active) {
      res.status(404).json({ error: 'Requested sandbox demo persona was not found.' });
      return;
    }
    const token = signSessionToken({
      userId: user.id,
      companyId: user.companyId,
      role: user.role,
      authMode: 'SANDBOX_DEMO',
    });
    res.json({ token, authMode: 'SANDBOX_DEMO', user });
  });

  // 5. Logout (revokes server-side session JTI)
  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.bearerToken) {
      revokeSessionToken(req.bearerToken);
    }
    res.json({ ok: true });
  });

  // 6. Authenticated Workspace Snapshot (strictly company- and project-scoped)
  app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const payload = store.getScopedWorkspace(req.user!);
      res.json(payload);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to load workspace.',
      });
    }
  });

  // 7. Create Project (Company Admin only)
  app.post('/api/projects', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const authz = authorizeAction({
      user,
      action: 'MANAGE_COMPANY_PROJECTS',
      targetCompanyId: user.companyId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    const body = req.body ?? {};
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const reraNumber = typeof body.reraNumber === 'string' ? body.reraNumber.trim() : '';
    const city = typeof body.city === 'string' ? body.city.trim() : '';
    const stateCode = typeof body.stateCode === 'string' ? body.stateCode.trim() : '';
    const stateName = typeof body.stateName === 'string' ? body.stateName.trim() : '';
    const projectType = body.projectType;
    const budgetRupees = Number(body.budgetRupees);
    const startDate = typeof body.startDate === 'string' ? body.startDate : '';
    const targetCompletionDate =
      typeof body.targetCompletionDate === 'string' ? body.targetCompletionDate : '';

    if (
      code.length < 3 ||
      name.length < 3 ||
      reraNumber.length < 5 ||
      city.length < 2 ||
      !/^[0-9]{2}$/.test(stateCode) ||
      !stateName ||
      !VALID_PROJECT_TYPES.includes(projectType) ||
      !Number.isFinite(budgetRupees) ||
      budgetRupees < 100_000 ||
      budgetRupees > MAX_SAFE_BUDGET_RUPEES ||
      !isValidIsoDate(startDate) ||
      !isValidIsoDate(targetCompletionDate) ||
      startDate > targetCompletionDate
    ) {
      res.status(400).json({
        error:
          'Please provide valid project code, name, RERA number, location, 2-digit GST state code, budget within safe bounds (min ₹1,00,000), and valid chronological dates.',
      });
      return;
    }

    try {
      const project = store.createProject(user, {
        code,
        name,
        reraNumber,
        city,
        stateCode,
        stateName,
        projectType,
        originalBudgetPaise: rupeesToPaise(budgetRupees),
        startDate,
        targetCompletionDate,
      });
      res.status(201).json({ project });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to create project.',
      });
    }
  });

  // 8. Create Individual Employee Account (Company Admin only)
  app.post('/api/employees', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const authz = authorizeAction({
      user,
      action: 'MANAGE_EMPLOYEES',
      targetCompanyId: user.companyId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    const body = req.body ?? {};
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const designation = typeof body.designation === 'string' ? body.designation.trim() : '';
    const role = body.role as UserRole;
    const assignedProjectIds = Array.isArray(body.assignedProjectIds)
      ? body.assignedProjectIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];

    if (
      fullName.length < 2 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      password.length < 8 ||
      password.length > 128 ||
      designation.length < 2 ||
      !VALID_ROLES.includes(role)
    ) {
      res.status(400).json({
        error:
          'Provide valid employee name, work email, password (8–128 characters), designation, and role.',
      });
      return;
    }

    try {
      const employee = await store.createEmployee(user, {
        fullName,
        email,
        password,
        designation,
        role,
        assignedProjectIds,
      });
      res.status(201).json({ employee });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to onboard employee.',
      });
    }
  });

  // 9. Submit RA Bill / Vendor Payment Request (Server calculates all GST/TDS/Retention deterministically)
  app.post('/api/payment-requests', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const body = req.body ?? {};
    const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    const costHeadId = typeof body.costHeadId === 'string' ? body.costHeadId.trim() : '';
    const vendorId = typeof body.vendorId === 'string' ? body.vendorId.trim() : '';
    const billNumber = typeof body.billNumber === 'string' ? body.billNumber.trim() : '';
    const workDescription =
      typeof body.workDescription === 'string' ? body.workDescription.trim() : '';
    const taxableRupees = Number(body.taxableRupees);
    const gstRatePercent = Number(body.gstRatePercent) as GstRatePercent;
    const tdsSection = body.tdsSection as TdsSection;
    const retentionPercent = Number(body.retentionPercent);

    const project = store.getProjectById(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const authz = authorizeAction({
      user,
      action: 'SUBMIT_PAYMENT_REQUEST',
      targetCompanyId: project.companyId,
      targetProjectId: project.id,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    if (
      !costHeadId ||
      !vendorId ||
      billNumber.length < 3 ||
      workDescription.length < 5 ||
      !Number.isFinite(taxableRupees) ||
      taxableRupees <= 0 ||
      taxableRupees > MAX_SAFE_TAXABLE_RUPEES ||
      !ALLOWED_GST_RATES.includes(gstRatePercent) ||
      !VALID_TDS_SECTIONS.includes(tdsSection) ||
      !Number.isFinite(retentionPercent) ||
      retentionPercent < 0 ||
      retentionPercent > 25
    ) {
      res.status(400).json({
        error:
          'Provide valid project, BOQ cost head, vendor, bill number, description, positive taxable INR amount within safe bounds, GST slab, TDS section, and retention (0–25%).',
      });
      return;
    }

    try {
      const paymentRequest = store.createPaymentRequest(user, {
        projectId,
        costHeadId,
        vendorId,
        billNumber,
        workDescription,
        taxablePaise: rupeesToPaise(taxableRupees),
        gstRatePercent,
        tdsSection,
        retentionPercent,
      });
      res.status(201).json({ paymentRequest });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to submit payment request.',
      });
    }
  });

  // 10. Human Approval / Rejection of Payment Request (Enforces Role + Maker-Checker on Server)
  app.post('/api/payment-requests/:id/decision', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const bill = store.getPaymentRequestById(req.params.id);
    if (!bill) {
      res.status(404).json({ error: 'Payment request not found.' });
      return;
    }

    const authz = authorizeAction({
      user,
      action: 'APPROVE_PAYMENT_REQUEST',
      targetCompanyId: bill.companyId,
      targetProjectId: bill.projectId,
      submittedByUserId: bill.submittedByUserId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    const decision = req.body?.decision;
    const reviewNotes = typeof req.body?.reviewNotes === 'string' ? req.body.reviewNotes.trim() : '';
    if (decision !== 'APPROVED' && decision !== 'REJECTED') {
      res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
      return;
    }
    if (reviewNotes.length < 4) {
      res.status(400).json({
        error: 'Please enter a concise review note (min 4 characters) for the audit trail.',
      });
      return;
    }

    try {
      const updated = store.decidePaymentRequest(user, bill.id, decision, reviewNotes);
      res.json({ paymentRequest: updated });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to update payment decision.',
      });
    }
  });

  // 11. Record Bank Disbursement (UTR / NEFT / RTGS)
  app.post('/api/payment-requests/:id/mark-paid', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const bill = store.getPaymentRequestById(req.params.id);
    if (!bill) {
      res.status(404).json({ error: 'Payment request not found.' });
      return;
    }

    const authz = authorizeAction({
      user,
      action: 'MARK_PAYMENT_PAID',
      targetCompanyId: bill.companyId,
      targetProjectId: bill.projectId,
      submittedByUserId: bill.submittedByUserId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    const utrReference =
      typeof req.body?.utrReference === 'string' ? req.body.utrReference.trim() : '';
    if (utrReference.length < 6 || !/^[A-Za-z0-9-]+$/.test(utrReference)) {
      res.status(400).json({
        error: 'Provide a valid alphanumeric UTR / NEFT / RTGS reference number (min 6 chars).',
      });
      return;
    }

    try {
      const updated = store.markPaymentPaid(user, bill.id, utrReference);
      res.json({ paymentRequest: updated });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to mark payment as paid.',
      });
    }
  });

  // 12. Propose BOQ Budget Revision (Requires Human Approval)
  app.post('/api/budget-revisions', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const body = req.body ?? {};
    const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    const costHeadId = typeof body.costHeadId === 'string' ? body.costHeadId.trim() : '';
    const deltaRupees = Number(body.deltaRupees);
    const justification =
      typeof body.justification === 'string' ? body.justification.trim() : '';

    const project = store.getProjectById(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const authz = authorizeAction({
      user,
      action: 'PROPOSE_BUDGET_REVISION',
      targetCompanyId: project.companyId,
      targetProjectId: project.id,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    if (
      !costHeadId ||
      !Number.isFinite(deltaRupees) ||
      deltaRupees === 0 ||
      Math.abs(deltaRupees) > MAX_SAFE_BUDGET_RUPEES ||
      justification.length < 10
    ) {
      res.status(400).json({
        error:
          'Provide a non-zero INR delta amount within safe bounds and a clear engineering/commercial justification (min 10 characters).',
      });
      return;
    }

    try {
      const revision = store.proposeBudgetRevision(user, {
        projectId,
        costHeadId,
        deltaPaise: rupeesToPaise(deltaRupees),
        justification,
      });
      res.status(201).json({ budgetRevision: revision });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to propose budget revision.',
      });
    }
  });

  // 13. Human Approval / Rejection of Budget Revision (Enforces Maker-Checker)
  app.post('/api/budget-revisions/:id/decision', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const rev = store.getBudgetRevisionById(req.params.id);
    if (!rev) {
      res.status(404).json({ error: 'Budget revision not found.' });
      return;
    }

    const authz = authorizeAction({
      user,
      action: 'APPROVE_BUDGET_REVISION',
      targetCompanyId: rev.companyId,
      targetProjectId: rev.projectId,
      submittedByUserId: rev.submittedByUserId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    const decision = req.body?.decision;
    const reviewNotes = typeof req.body?.reviewNotes === 'string' ? req.body.reviewNotes.trim() : '';
    if (decision !== 'APPROVED' && decision !== 'REJECTED') {
      res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
      return;
    }
    if (reviewNotes.length < 4) {
      res.status(400).json({ error: 'Please provide an approval or rejection note (min 4 chars).' });
      return;
    }

    try {
      const updated = store.decideBudgetRevision(user, rev.id, decision, reviewNotes);
      res.json({ budgetRevision: updated });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to process budget revision.',
      });
    }
  });

  // 14. Log Site Daily Progress Report (DPR)
  app.post('/api/dprs', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const body = req.body ?? {};
    const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    const reportDate = typeof body.reportDate === 'string' ? body.reportDate.trim() : '';
    const weather = body.weather;
    const skilledLabourCount = Number(body.skilledLabourCount);
    const unskilledLabourCount = Number(body.unskilledLabourCount);
    const concretePouredCum = Number(body.concretePouredCum);
    const steelConsumedMt = Number(body.steelConsumedMt);
    const safetyIncidentCount = Number(body.safetyIncidentCount ?? 0);
    const milestoneSummary =
      typeof body.milestoneSummary === 'string' ? body.milestoneSummary.trim() : '';

    const project = store.getProjectById(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const authz = authorizeAction({
      user,
      action: 'LOG_SITE_DPR',
      targetCompanyId: project.companyId,
      targetProjectId: project.id,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    if (
      !isValidIsoDate(reportDate) ||
      !VALID_WEATHER.includes(weather) ||
      !Number.isInteger(skilledLabourCount) ||
      skilledLabourCount < 0 ||
      !Number.isInteger(unskilledLabourCount) ||
      unskilledLabourCount < 0 ||
      !Number.isFinite(concretePouredCum) ||
      concretePouredCum < 0 ||
      !Number.isFinite(steelConsumedMt) ||
      steelConsumedMt < 0 ||
      !Number.isInteger(safetyIncidentCount) ||
      safetyIncidentCount < 0 ||
      milestoneSummary.length < 8
    ) {
      res.status(400).json({
        error: 'Provide valid calendar DPR date (YYYY-MM-DD), weather, non-negative quantities, and milestone summary (min 8 chars).',
      });
      return;
    }

    try {
      const dpr = store.createDpr(user, {
        projectId,
        reportDate,
        weather,
        skilledLabourCount,
        unskilledLabourCount,
        concretePouredCum,
        steelConsumedMt,
        milestoneSummary,
        safetyIncidentCount,
      });
      res.status(201).json({ dpr });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to log site DPR.',
      });
    }
  });

  // 15. Indian GSTIN Verification (Deterministic Mod-36 + Server-Side GSTN Public API Lookup)
  app.post('/api/vendors/verify-gstin', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const company = store.getCompanyById(user.companyId);
    const requestedStateCode =
      typeof req.body?.companyStateCode === 'string' && /^[0-9]{2}$/.test(req.body.companyStateCode.trim())
        ? req.body.companyStateCode.trim()
        : undefined;
    const companyStateCode = company?.stateCode ?? (req.authMode === 'FIREBASE_GOOGLE' ? requestedStateCode ?? '27' : undefined);

    if (!companyStateCode) {
      res.status(404).json({ error: 'Tenant company record not found.' });
      return;
    }

    const vendorId = typeof req.body?.vendorId === 'string' ? req.body.vendorId.trim() : '';
    const gstin = typeof req.body?.gstin === 'string' ? req.body.gstin.trim() : '';

    if (vendorId && req.authMode !== 'FIREBASE_GOOGLE') {
      const authz = authorizeAction({
        user,
        action: 'MANAGE_VENDORS',
        targetCompanyId: user.companyId,
      });
      if (!authz.allowed) {
        res.status(403).json({ error: authz.reason });
        return;
      }
      const existingVendor = store.getVendorById(vendorId);
      if (!existingVendor || existingVendor.companyId !== user.companyId) {
        res.status(404).json({ error: 'Vendor not found in your company.' });
        return;
      }

      const limit = externalGstApiLimiter.consume(`gst:${user.id}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        res.status(429).json({
          error: `GST verification rate limit reached. Try again in ${limit.retryAfterSeconds} seconds.`,
        });
        return;
      }

      const preCheck = verifyIndianGstin(existingVendor.gstin, companyStateCode);
      const liveLookup = preCheck.valid
        ? await lookupTaxpayerByGstin(preCheck.gstin)
        : undefined;

      try {
        const result = store.verifyExistingVendorGstin(user, vendorId, liveLookup);
        res.json(result);
      } catch (error) {
        res.status(404).json({
          error: error instanceof Error ? error.message : 'Vendor not found.',
        });
      }
      return;
    }

    if (!gstin) {
      res.status(400).json({ error: 'Enter a 15-character Indian GSTIN to verify.' });
      return;
    }

    const verification = verifyIndianGstin(gstin, companyStateCode);
    if (verification.valid) {
      const liveAuthz = authorizeAction({
        user,
        action: 'LOOKUP_GST_PORTAL',
        targetCompanyId: user.companyId,
      });
      if (!liveAuthz.allowed) {
        verification.liveLookup = {
          status: 'GATEWAY_ERROR',
          httpStatus: 403,
          errorCode: 'ROLE_RESTRICTED',
          message: liveAuthz.reason ?? 'Live GST portal lookup is restricted to authorized commercial roles.',
          endpointPath: '/api/vendors/verify-gstin',
          checkedAtIso: new Date().toISOString(),
        };
      } else {
        const limit = externalGstApiLimiter.consume(`gst:${user.id}`);
        if (!limit.allowed) {
          res.setHeader('Retry-After', String(limit.retryAfterSeconds));
          res.status(429).json({
            error: `GST verification rate limit reached. Try again in ${limit.retryAfterSeconds} seconds.`,
          });
          return;
        }
        const liveLookup = await lookupTaxpayerByGstin(verification.gstin);
        verification.liveLookup = liveLookup;
        if (liveLookup.status === 'LIVE_VERIFIED' && liveLookup.taxpayer) {
          verification.verificationBasis =
            liveLookup.provider === 'APPYFLOW' ? 'APPYFLOW_GST_API' : 'GSTN_PUBLIC_API';
        }
      }
    }
    res.json({ verification });
  });

  // 15b. Appyflow GSTR Filing Details Lookup (Role-scoped & rate-limited)
  app.post('/api/gst/filing-details', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const authz = authorizeAction({
      user,
      action: 'LOOKUP_GST_PORTAL',
      targetCompanyId: user.companyId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }
    const limit = externalGstApiLimiter.consume(`gst:${user.id}`);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.status(429).json({
        error: `GST filing lookup rate limit reached. Try again in ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const gstin = typeof req.body?.gstin === 'string' ? req.body.gstin.trim().toUpperCase() : '';
    const year = typeof req.body?.year === 'string' ? req.body.year.trim() : '';

    const check = verifyIndianGstin(gstin);
    if (!check.valid) {
      res.status(400).json({
        error: check.issues[0] ?? 'Provide a valid 15-character Indian GSTIN.',
      });
      return;
    }
    if (!isValidIndianFinancialYear(year)) {
      res.status(400).json({
        error: 'Provide a valid Indian Financial Year in YYYY-YY format (e.g. 2025-26).',
      });
      return;
    }

    const result = await fetchGstrFilingDetailsViaAppyflow(check.gstin, year);
    res.json({ result });
  });

  // 15c. Appyflow GSTR Filing Frequency (M/Q) Lookup (Role-scoped & rate-limited)
  app.post('/api/gst/filing-frequency', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const authz = authorizeAction({
      user,
      action: 'LOOKUP_GST_PORTAL',
      targetCompanyId: user.companyId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }
    const limit = externalGstApiLimiter.consume(`gst:${user.id}`);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.status(429).json({
        error: `GST frequency lookup rate limit reached. Try again in ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const gstin = typeof req.body?.gstin === 'string' ? req.body.gstin.trim().toUpperCase() : '';
    const year = typeof req.body?.year === 'string' ? req.body.year.trim() : '';

    const check = verifyIndianGstin(gstin);
    if (!check.valid) {
      res.status(400).json({
        error: check.issues[0] ?? 'Provide a valid 15-character Indian GSTIN.',
      });
      return;
    }
    if (!isValidIndianFinancialYear(year)) {
      res.status(400).json({
        error: 'Provide a valid Indian Financial Year in YYYY-YY format (e.g. 2025-26).',
      });
      return;
    }

    const result = await fetchGstrFilingFrequencyViaAppyflow(check.gstin, year);
    res.json({ result });
  });

  // 15d. Appyflow HSN / SAC Code Details Lookup (Role-scoped & rate-limited)
  app.post('/api/gst/hsn-lookup', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const authz = authorizeAction({
      user,
      action: 'LOOKUP_GST_PORTAL',
      targetCompanyId: user.companyId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }
    const limit = externalGstApiLimiter.consume(`gst:${user.id}`);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.status(429).json({
        error: `HSN/SAC lookup rate limit reached. Try again in ${limit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const hsnCode = typeof req.body?.hsnCode === 'string' ? req.body.hsnCode.trim() : '';
    if (!isValidHsnOrSacCode(hsnCode)) {
      res.status(400).json({
        error: 'Provide a valid 2 to 8 digit numeric HSN or SAC code (e.g. 9954, 7214, 998319).',
      });
      return;
    }

    const result = await lookupHsnCodeViaAppyflow(hsnCode);
    res.json({ result });
  });

  // 16. Onboard Supplier / Contractor (Company Admin, Finance Controller, or Project Manager)
  app.post('/api/vendors', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const authz = authorizeAction({
      user,
      action: 'MANAGE_VENDORS',
      targetCompanyId: user.companyId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const vendorRole = body.vendorRole as VendorRoleType;
    const tradeCategory = typeof body.tradeCategory === 'string' ? body.tradeCategory.trim() : '';
    const gstin = typeof body.gstin === 'string' ? body.gstin.trim() : '';
    const contractorType = body.contractorType as ContractorType;
    const defaultTdsSection = body.defaultTdsSection as TdsSection;
    const contactPerson = typeof body.contactPerson === 'string' ? body.contactPerson.trim() : '';
    const contactPhone = typeof body.contactPhone === 'string' ? body.contactPhone.trim() : '';
    const contactEmail = typeof body.contactEmail === 'string' ? body.contactEmail.trim() : '';
    const msmeRegistered = Boolean(body.msmeRegistered);

    if (
      name.length < 3 ||
      !VALID_VENDOR_ROLES.includes(vendorRole) ||
      tradeCategory.length < 3 ||
      gstin.length !== 15 ||
      !VALID_CONTRACTOR_TYPES.includes(contractorType) ||
      !VALID_TDS_SECTIONS.includes(defaultTdsSection) ||
      contactPerson.length < 2 ||
      contactPhone.length < 7 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)
    ) {
      res.status(400).json({
        error:
          'Provide valid legal vendor name, vendor role, trade category, 15-character GSTIN, contractor constitution, TDS section, and contact details.',
      });
      return;
    }

    try {
      const result = store.createVendor(user, {
        name,
        vendorRole,
        tradeCategory,
        gstin,
        contractorType,
        defaultTdsSection,
        contactPerson,
        contactPhone,
        contactEmail,
        msmeRegistered,
      });
      res.status(201).json(result);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to onboard supplier or contractor.',
      });
    }
  });

  // 17. Submit Structured Vendor Performance Evaluation
  app.post('/api/vendors/:id/evaluations', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const vendor = store.getVendorById(req.params.id);
    if (!vendor) {
      res.status(404).json({ error: 'Vendor not found.' });
      return;
    }

    const projectId =
      typeof req.body?.projectId === 'string' && req.body.projectId.trim()
        ? req.body.projectId.trim()
        : undefined;

    if (!hasCompanyWideProjectScope(user.role) && !projectId) {
      res.status(403).json({
        error:
          'Project-scoped employees must link vendor evaluations to an assigned project.',
      });
      return;
    }

    const authz = authorizeAction({
      user,
      action: 'RATE_VENDORS',
      targetCompanyId: vendor.companyId,
      targetProjectId: projectId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    const qualityScore = Number(req.body?.qualityScore);
    const timelinessScore = Number(req.body?.timelinessScore);
    const safetyScore = Number(req.body?.safetyScore);
    const documentationScore = Number(req.body?.documentationScore);
    const remarks = typeof req.body?.remarks === 'string' ? req.body.remarks.trim() : '';

    const scores = [qualityScore, timelinessScore, safetyScore, documentationScore];
    if (
      scores.some((s) => !Number.isInteger(s) || s < 1 || s > 5) ||
      remarks.length < 6
    ) {
      res.status(400).json({
        error:
          'Provide integer scores from 1 to 5 for quality, timeliness, safety, and documentation, plus concise remarks (min 6 characters).',
      });
      return;
    }

    try {
      const evaluation = store.addVendorEvaluation(user, {
        vendorId: vendor.id,
        projectId,
        qualityScore,
        timelinessScore,
        safetyScore,
        documentationScore,
        remarks,
      });
      res.status(201).json({ evaluation });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to record vendor rating.',
      });
    }
  });

  // 18. Create Statutory / Contractual Compliance Due Date Item
  app.post('/api/vendors/:id/compliance', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const vendor = store.getVendorById(req.params.id);
    if (!vendor) {
      res.status(404).json({ error: 'Vendor not found.' });
      return;
    }

    const authz = authorizeAction({
      user,
      action: 'MANAGE_VENDORS',
      targetCompanyId: vendor.companyId,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    const category = req.body?.category as ComplianceCategory;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const dueDate = typeof req.body?.dueDate === 'string' ? req.body.dueDate.trim() : '';
    const referenceNumber =
      typeof req.body?.referenceNumber === 'string' ? req.body.referenceNumber.trim() : undefined;
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : undefined;

    if (
      !VALID_COMPLIANCE_CATEGORIES.includes(category) ||
      title.length < 4 ||
      !isValidIsoDate(dueDate)
    ) {
      res.status(400).json({
        error: 'Provide a valid compliance category, tracker title (min 4 chars), and valid IST calendar due date (YYYY-MM-DD).',
      });
      return;
    }

    try {
      const complianceItem = store.addVendorComplianceItem(user, {
        vendorId: vendor.id,
        category,
        title,
        dueDate,
        referenceNumber,
        notes,
      });
      res.status(201).json({ complianceItem });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to add compliance tracker.',
      });
    }
  });

  // 19. Record Filing / Update Compliance Tracker Status
  app.post(
    '/api/vendors/:id/compliance/:itemId/status',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const vendor = store.getVendorById(req.params.id);
      if (!vendor) {
        res.status(404).json({ error: 'Vendor not found.' });
        return;
      }

      const authz = authorizeAction({
        user,
        action: 'MANAGE_VENDORS',
        targetCompanyId: vendor.companyId,
      });
      if (!authz.allowed) {
        res.status(403).json({ error: authz.reason });
        return;
      }

      const status = req.body?.status;
      const referenceNumber =
        typeof req.body?.referenceNumber === 'string' ? req.body.referenceNumber.trim() : undefined;
      const dueDate =
        typeof req.body?.dueDate === 'string' && req.body.dueDate.trim()
          ? req.body.dueDate.trim()
          : undefined;
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : undefined;

      if (!isValidComplianceStatus(status)) {
        res.status(400).json({ error: 'Status must be PENDING or COMPLIANT.' });
        return;
      }
      if (status === 'COMPLIANT' && (!referenceNumber || referenceNumber.length < 4)) {
        res.status(400).json({
          error:
            'Provide a filing ARN, challan TRRN, or policy reference number (min 4 characters) to mark compliant.',
        });
        return;
      }
      if (dueDate && !isValidIsoDate(dueDate)) {
        res.status(400).json({ error: 'Due date must be a valid calendar date formatted as YYYY-MM-DD.' });
        return;
      }

      try {
        const complianceItem = store.updateVendorComplianceStatus(
          user,
          vendor.id,
          req.params.itemId,
          { status, referenceNumber, dueDate, notes },
        );
        res.json({ complianceItem });
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : 'Unable to update compliance item.',
        });
      }
    },
  );

  // Catch unmatched /api/* cleanly as JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RAJBUILD OS server listening on http://0.0.0.0:${PORT} (${store.storageMode})`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
