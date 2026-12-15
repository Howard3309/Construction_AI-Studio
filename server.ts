import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { ALLOWED_GST_RATES, rupeesToPaise } from './src/domain/finance.ts';
import { authorizeAction } from './src/domain/rbac.ts';
import type { GstRatePercent, SafeUser, TdsSection, UserRole } from './src/domain/types.ts';
import { revokeSessionToken, signSessionToken, verifySessionToken } from './src/server/auth.ts';
import { store } from './src/server/store.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;

interface AuthenticatedRequest extends Request {
  user?: SafeUser;
  authMode?: 'PASSWORD' | 'SANDBOX_DEMO';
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

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const user = store.findUserById(payload.userId);
  if (!user || !user.active || user.companyId !== payload.companyId) {
    res.status(401).json({ error: 'Employee account is inactive or unavailable.' });
    return;
  }
  req.user = user;
  req.authMode = payload.authMode;
  req.bearerToken = token;
  next();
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

  // 1. Public bootstrap status (never leaks credentials or tenant business data)
  app.get('/api/system/bootstrap-status', (_req, res) => {
    res.json({
      storageMode: store.storageMode,
      adminClaimed: store.isPrimaryAdminClaimed(),
      adminBootstrapEnvConfigured: store.isAdminBootstrapConfiguredViaEnv(),
      sandboxAvailable: store.isSandboxAvailable(),
      sandboxPersonas: store.getSandboxPersonas(),
    });
  });

  // 2. First-run Company Admin password claim (one-time bootstrap when env passcode is unset)
  app.post('/api/auth/bootstrap-admin', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Admin password must be between 8 and 128 characters.' });
      return;
    }
    try {
      const admin = store.claimPrimaryAdminPassword(password);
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

  // 3. Individual Employee Login (scrypt-verified on server)
  app.post('/api/auth/login', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const user = store.authenticateWithPassword(email, password);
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
      !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(targetCompletionDate)
    ) {
      res.status(400).json({
        error:
          'Please provide valid project code, name, RERA number, location, 2-digit GST state code, budget (min ₹1,00,000), and dates.',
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
  app.post('/api/employees', requireAuth, (req: AuthenticatedRequest, res) => {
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
      designation.length < 2 ||
      !VALID_ROLES.includes(role)
    ) {
      res.status(400).json({
        error:
          'Provide valid employee name, work email, password (min 8 characters), designation, and role.',
      });
      return;
    }

    try {
      const employee = store.createEmployee(user, {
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
      !ALLOWED_GST_RATES.includes(gstRatePercent) ||
      !VALID_TDS_SECTIONS.includes(tdsSection) ||
      !Number.isFinite(retentionPercent) ||
      retentionPercent < 0 ||
      retentionPercent > 25
    ) {
      res.status(400).json({
        error:
          'Provide valid project, BOQ cost head, vendor, bill number, description, positive taxable INR amount, GST slab, TDS section, and retention (0–25%).',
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
      justification.length < 10
    ) {
      res.status(400).json({
        error:
          'Provide a non-zero INR delta amount and a clear engineering/commercial justification (min 10 characters).',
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
      !/^\d{4}-\d{2}-\d{2}$/.test(reportDate) ||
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
        error: 'Provide valid DPR date, weather, non-negative quantities, and milestone summary (min 8 chars).',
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
