import assert from 'node:assert/strict';
import test from 'node:test';
import { rupeesToPaise } from '../domain/finance.ts';
import {
  getRevokedTokenCountForTest,
  hashPassword,
  revokeSessionToken,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './auth.ts';
import { FixedWindowRateLimiter } from './rateLimit.ts';
import { store } from './store.ts';

test('verifyPassword rejects malformed/non-hex hashes and verifies valid async scrypt hashes', async () => {
  const validHash = await hashPassword('StrongPass!2026');
  assert.equal(await verifyPassword('StrongPass!2026', validHash), true);
  assert.equal(await verifyPassword('WrongPass!2026', validHash), false);

  // Previously bypassed authentication via 0-byte Buffer.from('zzzz', 'hex')
  assert.equal(
    await verifyPassword('anything', 'scrypt$00112233445566778899aabbccddeeff$zzzz'),
    false,
  );
  assert.equal(
    await verifyPassword('anything', 'scrypt$00112233445566778899aabbccddeeff$'),
    false,
  );
  assert.equal(await verifyPassword('anything', 'scrypt$bad$0011'), false);
});

test('session token signing, verification, and revocation work cleanly', () => {
  const token = signSessionToken({
    userId: 'usr-raj-admin',
    companyId: 'comp-raj',
    role: 'COMPANY_ADMIN',
    authMode: 'PASSWORD',
  });
  const verified = verifySessionToken(token);
  assert.equal(verified?.userId, 'usr-raj-admin');

  revokeSessionToken(token);
  assert.equal(verifySessionToken(token), null);
  assert.ok(getRevokedTokenCountForTest() >= 1);
});

test('FixedWindowRateLimiter throttles bursts, resets after window, and bounds memory', () => {
  const limiter = new FixedWindowRateLimiter({ maxRequests: 2, windowMs: 1000, maxKeys: 3 });
  assert.equal(limiter.consume('ip1', 100).allowed, true);
  assert.equal(limiter.consume('ip1', 200).allowed, true);
  const blocked = limiter.consume('ip1', 300);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 1);

  // Resets after window elapses
  assert.equal(limiter.consume('ip1', 1200).allowed, true);

  // Bounded eviction works without throwing
  assert.equal(limiter.consume('ip2', 1200).allowed, true);
  assert.equal(limiter.consume('ip3', 1200).allowed, true);
  assert.equal(limiter.consume('ip4', 1200).allowed, true);
});

test('store prevents sequential negative budget revisions from driving BOQ budget <= 0', () => {
  const admin = store.findUserById('usr-raj-admin')!;
  const pm = store.findUserById('usr-raj-pm')!;
  const project = store.createProject(admin, {
    code: 'TEST-NEG-01',
    name: 'Negative Budget Guard Tower',
    reraNumber: 'P51900099901',
    city: 'Pune',
    stateCode: '27',
    stateName: 'Maharashtra',
    projectType: 'RESIDENTIAL_HIGHRISE',
    originalBudgetPaise: rupeesToPaise(10_000_000), // ₹1 Cr -> BOQ-02 MEP = ₹25 L
    startDate: '2026-01-01',
    targetCompletionDate: '2028-01-01',
  });

  const ws = store.getScopedWorkspace(admin);
  const mepHead = ws.costHeads.find((ch) => ch.projectId === project.id && ch.costCode === 'BOQ-02')!;
  assert.equal(mepHead.revisedBudgetPaise, rupeesToPaise(2_500_000));

  // Two independent -₹15 L proposals both pass at proposal time (25 - 15 = 10 > 0)
  const rev1 = store.proposeBudgetRevision(pm, {
    projectId: project.id,
    costHeadId: mepHead.id,
    deltaPaise: rupeesToPaise(-1_500_000),
    justification: 'Value engineering phase 1 scope reduction.',
  });
  const rev2 = store.proposeBudgetRevision(pm, {
    projectId: project.id,
    costHeadId: mepHead.id,
    deltaPaise: rupeesToPaise(-1_500_000),
    justification: 'Value engineering phase 2 scope reduction.',
  });

  // First approval succeeds (25L -> 10L)
  store.decideBudgetRevision(admin, rev1.id, 'APPROVED', 'Phase 1 verified.');
  assert.equal(store.getCostHeadById(mepHead.id)!.revisedBudgetPaise, rupeesToPaise(1_000_000));

  // Second approval must fail instead of driving revised budget to -₹5 L
  assert.throws(
    () => store.decideBudgetRevision(admin, rev2.id, 'APPROVED', 'Phase 2 attempt.'),
    /zero or below/i,
  );
  assert.equal(store.getCostHeadById(mepHead.id)!.revisedBudgetPaise, rupeesToPaise(1_000_000));
  assert.equal(store.getBudgetRevisionById(rev2.id)!.status, 'PENDING_APPROVAL');
});

test('store strictly scopes vendorEvaluations and auditLogs to assigned projects for PROJECT_MANAGER', () => {
  const pm = store.findUserById('usr-raj-pm')!; // Assigned ONLY to proj-raj-tower
  const ws = store.getScopedWorkspace(pm);

  assert.ok(ws.projects.every((p) => p.id === 'proj-raj-tower'));
  // Must NOT receive vev-102 (which belongs to proj-raj-park) or unscoped company evaluations
  assert.ok(ws.vendorEvaluations.every((ev) => ev.projectId === 'proj-raj-tower'));
  assert.equal(
    ws.vendorEvaluations.some((ev) => ev.id === 'vev-102'),
    false,
  );
  // Must NOT receive company-wide audit logs lacking projectId (e.g. AUTH_LOGIN / EMPLOYEE_CREATED)
  assert.ok(ws.auditLogs.every((log) => log.projectId === 'proj-raj-tower'));
});

test('store blocks duplicate RA bill numbers, duplicate UTRs, and duplicate project codes', () => {
  const admin = store.findUserById('usr-raj-admin')!;
  const fin = store.findUserById('usr-raj-fin')!;

  // Duplicate project code blocked
  assert.throws(
    () =>
      store.createProject(admin, {
        code: 'RAJ-THN-01', // Already exists in comp-raj
        name: 'Duplicate Code Project',
        reraNumber: 'P51900099902',
        city: 'Thane',
        stateCode: '27',
        stateName: 'Maharashtra',
        projectType: 'COMMERCIAL_PARK',
        originalBudgetPaise: rupeesToPaise(10_000_000),
        startDate: '2026-01-01',
        targetCompletionDate: '2028-01-01',
      }),
    /already exists/i,
  );

  const ws = store.getScopedWorkspace(admin);
  const towerCostHead = ws.costHeads.find((ch) => ch.projectId === 'proj-raj-tower')!;
  const existingPaidUtr = ws.paymentRequests.find((pr) => pr.status === 'PAID' && pr.utrReference)!.utrReference!;

  // Duplicate RA bill number in same project blocked
  const firstBill = store.createPaymentRequest(fin, {
    projectId: 'proj-raj-tower',
    costHeadId: towerCostHead.id,
    vendorId: 'vnd-sahyadri-rcc',
    billNumber: 'RA-DUP-TEST-001',
    workDescription: 'Slab 18 reinforcement steel fixing and shuttering',
    taxablePaise: rupeesToPaise(500_000),
    gstRatePercent: 18,
    tdsSection: '194C_COMPANY',
    retentionPercent: 5,
  });

  assert.throws(
    () =>
      store.createPaymentRequest(fin, {
        projectId: 'proj-raj-tower',
        costHeadId: towerCostHead.id,
        vendorId: 'vnd-sahyadri-rcc',
        billNumber: 'ra-dup-test-001',
        workDescription: 'Duplicate submission attempt',
        taxablePaise: rupeesToPaise(500_000),
        gstRatePercent: 18,
        tdsSection: '194C_COMPANY',
        retentionPercent: 5,
      }),
    /already exists/i,
  );

  // Approve by peer (admin)
  store.decidePaymentRequest(admin, firstBill.id, 'APPROVED', 'Verified quantities.');

  // Submitter (fin) cannot self-disburse
  assert.throws(
    () => store.markPaymentPaid(fin, firstBill.id, 'HDFCR52026121599999901'),
    /Maker-checker/i,
  );

  // Duplicate UTR already recorded on another paid bill must be rejected
  assert.throws(
    () => store.markPaymentPaid(admin, firstBill.id, existingPaidUtr),
    /already been recorded/i,
  );
});
