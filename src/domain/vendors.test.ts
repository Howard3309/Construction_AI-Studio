import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEvaluationComposite,
  calculateVendorRatingSummary,
  computeGstinCheckDigit,
  diffCalendarDays,
  evaluateComplianceItem,
  isValidIsoDate,
  summarizeComplianceItems,
  verifyIndianGstin,
} from './vendors.ts';
import { authorizeAction } from './rbac.ts';
import type { SafeUser, VendorComplianceItem, VendorEvaluation } from './types.ts';

test('computes GSTN Mod-36 check digit and verifies valid intra-state Maharashtra GSTIN', () => {
  const prefix = '27AADCS3910B1Z';
  const checkDigit = computeGstinCheckDigit(prefix);
  const fullGstin = `${prefix}${checkDigit}`;

  const result = verifyIndianGstin(fullGstin, '27');
  assert.equal(result.valid, true);
  assert.equal(result.formatValid, true);
  assert.equal(result.stateCodeValid, true);
  assert.equal(result.checksumValid, true);
  assert.equal(result.stateCode, '27');
  assert.equal(result.stateName, 'Maharashtra');
  assert.equal(result.pan, 'AADCS3910B');
  assert.equal(result.entityTypeCode, 'C');
  assert.equal(result.recommendedTdsSection, '194C_COMPANY');
  assert.equal(result.supplyTypeRelativeToCompany, 'INTRA_STATE');
  assert.equal(result.issues.length, 0);
});

test('detects inter-state Gujarat GSTIN and flags corrupted Mod-36 check digit', () => {
  const prefix = '24AABCK9014H1Z';
  const validDigit = computeGstinCheckDigit(prefix);
  const wrongDigit = validDigit === '9' ? '8' : '9';

  const validResult = verifyIndianGstin(`${prefix}${validDigit}`, '27');
  assert.equal(validResult.valid, true);
  assert.equal(validResult.stateName, 'Gujarat');
  assert.equal(validResult.supplyTypeRelativeToCompany, 'INTER_STATE');

  const invalidResult = verifyIndianGstin(`${prefix}${wrongDigit}`, '27');
  assert.equal(invalidResult.valid, false);
  assert.equal(invalidResult.formatValid, true);
  assert.equal(invalidResult.checksumValid, false);
  assert.equal(invalidResult.expectedCheckDigit, validDigit);
  assert.ok(invalidResult.issues.some((i) => i.includes('Mod-36 check digit mismatch')));
});

test('rejects unknown Indian GST state codes such as 99', () => {
  const prefix = '99AADCS3910B1Z';
  const digit = computeGstinCheckDigit(prefix);
  const result = verifyIndianGstin(`${prefix}${digit}`, '27');
  assert.equal(result.valid, false);
  assert.equal(result.stateCodeValid, false);
  assert.ok(result.issues.some((i) => i.includes('not a valid Indian GST State/UT code')));
});

test('computes deterministic weighted vendor rating scores and performance tiers', () => {
  // Quality 5*0.3=1.5 + Timeliness 4*0.3=1.2 + Safety 5*0.2=1.0 + Docs 4*0.2=0.8 => 4.50
  const composite = calculateEvaluationComposite({
    qualityScore: 5,
    timelinessScore: 4,
    safetyScore: 5,
    documentationScore: 4,
  });
  assert.equal(composite, 4.5);

  const evaluations: VendorEvaluation[] = [
    {
      id: 'ev-1',
      companyId: 'comp-raj',
      vendorId: 'vnd-1',
      qualityScore: 5,
      timelinessScore: 4,
      safetyScore: 5,
      documentationScore: 4,
      compositeScore: 4.5,
      remarks: 'Consistent cube test strength.',
      evaluatedByUserId: 'usr-1',
      evaluatedByName: 'Vikram Deshmukh',
      evaluatedAtIso: '2026-12-10T10:00:00.000Z',
      dataOrigin: 'DEMO',
    },
    {
      id: 'ev-2',
      companyId: 'comp-raj',
      vendorId: 'vnd-1',
      qualityScore: 4,
      timelinessScore: 4,
      safetyScore: 4,
      documentationScore: 5,
      compositeScore: 4.2,
      remarks: 'Clean GSTR-1 invoice matching.',
      evaluatedByUserId: 'usr-2',
      evaluatedByName: 'Meera Kulkarni',
      evaluatedAtIso: '2026-12-12T10:00:00.000Z',
      dataOrigin: 'DEMO',
    },
  ];

  const summary = calculateVendorRatingSummary(evaluations);
  assert.equal(summary.evaluationCount, 2);
  assert.equal(summary.overallScore, 4.35);
  assert.equal(summary.tier, 'PREFERRED');
  assert.equal(summary.avgQuality, 4.5);
  assert.equal(summary.avgDocumentation, 4.5);
});

test('classifies compliance due dates accurately relative to Asia/Kolkata reference date', () => {
  const refDate = '2026-12-15';
  const items: VendorComplianceItem[] = [
    {
      id: 'c-1',
      companyId: 'comp-raj',
      vendorId: 'vnd-1',
      category: 'GSTR_1_FILING',
      title: 'GSTR-1 Nov 2026 Return',
      dueDate: '2026-12-11', // 4 days overdue
      status: 'PENDING',
      updatedAtIso: '2026-12-01T10:00:00.000Z',
      dataOrigin: 'DEMO',
    },
    {
      id: 'c-2',
      companyId: 'comp-raj',
      vendorId: 'vnd-1',
      category: 'EPF_ESIC_CHALLAN',
      title: 'EPF & ESIC Wage Challan',
      dueDate: '2026-12-22', // Due in 7 days (DUE_SOON)
      status: 'PENDING',
      updatedAtIso: '2026-12-01T10:00:00.000Z',
      dataOrigin: 'DEMO',
    },
    {
      id: 'c-3',
      companyId: 'comp-raj',
      vendorId: 'vnd-1',
      category: 'CAR_WC_INSURANCE',
      title: 'Workmen Compensation Renewal',
      dueDate: '2027-02-15', // > 15 days (UPCOMING)
      status: 'PENDING',
      updatedAtIso: '2026-12-01T10:00:00.000Z',
      dataOrigin: 'DEMO',
    },
    {
      id: 'c-4',
      companyId: 'comp-raj',
      vendorId: 'vnd-1',
      category: 'MSME_UDYAM',
      title: 'MSME Udyam Declaration',
      dueDate: '2026-11-30',
      status: 'COMPLIANT',
      referenceNumber: 'UDYAM-MH-33-0192841',
      updatedAtIso: '2026-11-28T10:00:00.000Z',
      dataOrigin: 'DEMO',
    },
  ];

  const evalOverdue = evaluateComplianceItem(items[0], refDate);
  assert.equal(evalOverdue.urgency, 'OVERDUE');
  assert.equal(evalOverdue.daysUntilDue, -4);
  assert.equal(evalOverdue.statusLabel, 'Overdue by 4d');

  const evalDueSoon = evaluateComplianceItem(items[1], refDate);
  assert.equal(evalDueSoon.urgency, 'DUE_SOON');
  assert.equal(evalDueSoon.daysUntilDue, 7);

  const evalUpcoming = evaluateComplianceItem(items[2], refDate);
  assert.equal(evalUpcoming.urgency, 'UPCOMING');

  const evalCompliant = evaluateComplianceItem(items[3], refDate);
  assert.equal(evalCompliant.urgency, 'COMPLIANT');

  const portfolio = summarizeComplianceItems(items, refDate);
  assert.equal(portfolio.totalTracked, 4);
  assert.equal(portfolio.overdueCount, 1);
  assert.equal(portfolio.dueSoonCount, 1);
  assert.equal(portfolio.upcomingCount, 1);
  assert.equal(portfolio.compliantCount, 1);
});

test('enforces RBAC and multi-tenant isolation on MANAGE_VENDORS and RATE_VENDORS', () => {
  const siteEngineer: SafeUser = {
    id: 'usr-se',
    companyId: 'comp-raj',
    fullName: 'Arjun Nair',
    email: 'arjun@raj.in',
    designation: 'Site Engineer',
    role: 'SITE_ENGINEER',
    assignedProjectIds: ['proj-1'],
    active: true,
    dataOrigin: 'DEMO',
  };
  const auditor: SafeUser = {
    ...siteEngineer,
    id: 'usr-aud',
    role: 'AUDITOR',
  };
  const finance: SafeUser = {
    ...siteEngineer,
    id: 'usr-fin',
    role: 'FINANCE_CONTROLLER',
  };

  assert.equal(
    authorizeAction({ user: siteEngineer, action: 'MANAGE_VENDORS', targetCompanyId: 'comp-raj' })
      .allowed,
    false,
  );
  assert.equal(
    authorizeAction({ user: siteEngineer, action: 'RATE_VENDORS', targetCompanyId: 'comp-raj' })
      .allowed,
    true,
  );
  assert.equal(
    authorizeAction({ user: auditor, action: 'RATE_VENDORS', targetCompanyId: 'comp-raj' }).allowed,
    false,
  );
  assert.equal(
    authorizeAction({ user: finance, action: 'MANAGE_VENDORS', targetCompanyId: 'comp-raj' })
      .allowed,
    true,
  );
  assert.equal(
    authorizeAction({ user: finance, action: 'MANAGE_VENDORS', targetCompanyId: 'comp-deccan' })
      .allowed,
    false,
  );
});

test('rejects impossible calendar dates such as 2026-02-31 and validates leap years', () => {
  assert.equal(isValidIsoDate('2026-12-15'), true);
  assert.equal(isValidIsoDate('2024-02-29'), true);
  assert.equal(isValidIsoDate('2026-02-29'), false);
  assert.equal(isValidIsoDate('2026-02-31'), false);
  assert.equal(isValidIsoDate('2026-13-01'), false);
  assert.equal(isValidIsoDate('2026-00-10'), false);
  assert.throws(() => diffCalendarDays('2026-12-15', '2026-02-31'), /valid calendar dates/i);
});
