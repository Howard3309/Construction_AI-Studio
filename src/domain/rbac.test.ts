import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeAction, canAccessProject } from './rbac';

const companyAdmin = {
  id: 'u-admin',
  companyId: 'comp-raj',
  role: 'COMPANY_ADMIN' as const,
  assignedProjectIds: [],
  active: true,
};

const financeController = {
  id: 'u-fin',
  companyId: 'comp-raj',
  role: 'FINANCE_CONTROLLER' as const,
  assignedProjectIds: [],
  active: true,
};

const projectManager = {
  id: 'u-pm',
  companyId: 'comp-raj',
  role: 'PROJECT_MANAGER' as const,
  assignedProjectIds: ['proj-tower-a'],
  active: true,
};

const siteEngineer = {
  id: 'u-se',
  companyId: 'comp-raj',
  role: 'SITE_ENGINEER' as const,
  assignedProjectIds: ['proj-tower-a'],
  active: true,
};

const auditor = {
  id: 'u-aud',
  companyId: 'comp-raj',
  role: 'AUDITOR' as const,
  assignedProjectIds: [],
  active: true,
};

test('blocks cross-tenant access regardless of admin role', () => {
  const decision = canAccessProject(companyAdmin, 'comp-deccan', 'proj-villas');
  assert.equal(decision.allowed, false);
  assert.match(decision.reason ?? '', /Cross-tenant/);
});

test('scopes Project Manager strictly to assigned projects', () => {
  assert.equal(canAccessProject(projectManager, 'comp-raj', 'proj-tower-a').allowed, true);
  assert.equal(canAccessProject(projectManager, 'comp-raj', 'proj-park-2').allowed, false);
});

test('prevents Project Manager and Site Engineer from approving payments', () => {
  const pmApproval = authorizeAction({
    user: projectManager,
    action: 'APPROVE_PAYMENT_REQUEST',
    targetCompanyId: 'comp-raj',
    targetProjectId: 'proj-tower-a',
    submittedByUserId: 'u-other',
  });
  assert.equal(pmApproval.allowed, false);

  const seApproval = authorizeAction({
    user: siteEngineer,
    action: 'APPROVE_PAYMENT_REQUEST',
    targetCompanyId: 'comp-raj',
    targetProjectId: 'proj-tower-a',
    submittedByUserId: 'u-other',
  });
  assert.equal(seApproval.allowed, false);
});

test('enforces maker-checker control: Finance Controller or Admin cannot self-approve own submission', () => {
  const selfApprove = authorizeAction({
    user: financeController,
    action: 'APPROVE_PAYMENT_REQUEST',
    targetCompanyId: 'comp-raj',
    targetProjectId: 'proj-tower-a',
    submittedByUserId: financeController.id,
  });
  assert.equal(selfApprove.allowed, false);
  assert.match(selfApprove.reason ?? '', /Maker-checker/);

  const peerApprove = authorizeAction({
    user: financeController,
    action: 'APPROVE_PAYMENT_REQUEST',
    targetCompanyId: 'comp-raj',
    targetProjectId: 'proj-tower-a',
    submittedByUserId: projectManager.id,
  });
  assert.equal(peerApprove.allowed, true);
});

test('keeps External Auditor strictly read-only', () => {
  assert.equal(
    authorizeAction({
      user: auditor,
      action: 'VIEW_AUDIT_LOGS',
      targetCompanyId: 'comp-raj',
    }).allowed,
    true,
  );
  assert.equal(
    authorizeAction({
      user: auditor,
      action: 'SUBMIT_PAYMENT_REQUEST',
      targetCompanyId: 'comp-raj',
      targetProjectId: 'proj-tower-a',
    }).allowed,
    false,
  );
  assert.equal(
    authorizeAction({
      user: auditor,
      action: 'LOOKUP_GST_PORTAL',
      targetCompanyId: 'comp-raj',
    }).allowed,
    false,
  );
  assert.equal(
    authorizeAction({
      user: siteEngineer,
      action: 'LOOKUP_GST_PORTAL',
      targetCompanyId: 'comp-raj',
    }).allowed,
    false,
  );
  assert.equal(
    authorizeAction({
      user: projectManager,
      action: 'LOOKUP_GST_PORTAL',
      targetCompanyId: 'comp-raj',
    }).allowed,
    true,
  );
});

test('blocks payment submitter from recording bank disbursement UTR on own submission', () => {
  const selfDisburse = authorizeAction({
    user: financeController,
    action: 'MARK_PAYMENT_PAID',
    targetCompanyId: 'comp-raj',
    targetProjectId: 'proj-tower-a',
    submittedByUserId: financeController.id,
  });
  assert.equal(selfDisburse.allowed, false);
  assert.match(selfDisburse.reason ?? '', /Maker-checker/);

  const peerDisburse = authorizeAction({
    user: companyAdmin,
    action: 'MARK_PAYMENT_PAID',
    targetCompanyId: 'comp-raj',
    targetProjectId: 'proj-tower-a',
    submittedByUserId: financeController.id,
  });
  assert.equal(peerDisburse.allowed, true);
});
