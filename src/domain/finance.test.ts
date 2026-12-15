import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateConstructionBillTax,
  extractStateCodeFromGstin,
  formatINR,
  formatINRCompact,
  formatISTDateTime,
  isValidGstin,
  rupeesToPaise,
  summarizePortfolioFinances,
} from './finance';
import type { PaymentRequest, Project } from './types';

test('validates Indian GSTIN format and extracts 2-digit state code', () => {
  assert.equal(isValidGstin('27AABCR4821K1Z5'), true);
  assert.equal(isValidGstin('29AABCD7719M1Z2'), true);
  assert.equal(isValidGstin('INVALID-GSTIN'), false);
  assert.equal(extractStateCodeFromGstin('27AABCR4821K1Z5'), '27');
});

test('calculates intra-state CGST + SGST, Sec 194C (2%) TDS on taxable base, and 5% retention in exact paise', () => {
  // ₹10,00,000 taxable value in Maharashtra (27) to Maharashtra (27)
  const taxablePaise = rupeesToPaise(1_000_000);
  const result = calculateConstructionBillTax({
    taxablePaise,
    gstRatePercent: 18,
    companyStateCode: '27',
    vendorStateCode: '27',
    tdsSection: '194C_COMPANY',
    retentionPercent: 5,
  });

  assert.equal(result.supplyType, 'INTRA_STATE');
  assert.equal(result.totalGstPaise, rupeesToPaise(180_000));
  assert.equal(result.cgstPaise, rupeesToPaise(90_000));
  assert.equal(result.sgstPaise, rupeesToPaise(90_000));
  assert.equal(result.igstPaise, 0);
  assert.equal(result.grossInvoicePaise, rupeesToPaise(1_180_000));
  // CBDT Circular 23/2017: 2% of ₹10,00,000 = ₹20,000
  assert.equal(result.tdsPaise, rupeesToPaise(20_000));
  // 5% retention of ₹10,00,000 = ₹50,000
  assert.equal(result.retentionPaise, rupeesToPaise(50_000));
  // Net payable = ₹11,80,000 - ₹20,000 - ₹50,000 = ₹11,10,000
  assert.equal(result.netPayablePaise, rupeesToPaise(1_110_000));
});

test('calculates inter-state IGST and Sec 194J (10%) professional TDS deterministically', () => {
  // Maharashtra company (27) engaging Karnataka structural consultant (29)
  const result = calculateConstructionBillTax({
    taxablePaise: rupeesToPaise(500_000),
    gstRatePercent: 18,
    companyStateCode: '27',
    vendorStateCode: '29',
    tdsSection: '194J_PROFESSIONAL',
    retentionPercent: 0,
  });

  assert.equal(result.supplyType, 'INTER_STATE');
  assert.equal(result.cgstPaise, 0);
  assert.equal(result.sgstPaise, 0);
  assert.equal(result.igstPaise, rupeesToPaise(90_000));
  assert.equal(result.tdsPaise, rupeesToPaise(50_000));
  assert.equal(result.retentionPaise, 0);
  assert.equal(result.netPayablePaise, rupeesToPaise(540_000));
});

test('preserves exact paise sum on odd GST splits (CGST + SGST === Total GST)', () => {
  // ₹100.01 at 5% GST -> 500.05 -> 500 paise; try taxablePaise = 101 at 5% -> 5 paise total
  const result = calculateConstructionBillTax({
    taxablePaise: 101,
    gstRatePercent: 5,
    companyStateCode: '27',
    vendorStateCode: '27',
    tdsSection: 'NONE',
    retentionPercent: 0,
  });
  assert.equal(result.totalGstPaise, 5);
  assert.equal(result.cgstPaise + result.sgstPaise, result.totalGstPaise);
});

test('formats INR with Indian numbering commas and Cr/L compact labels', () => {
  assert.equal(formatINR(rupeesToPaise(12_450_000)), '₹1,24,50,000');
  assert.equal(formatINR(rupeesToPaise(12_450_000), { showDecimals: true }), '₹1,24,50,000.00');
  assert.equal(formatINRCompact(rupeesToPaise(485_000_000)), '₹48.50 Cr');
  assert.equal(formatINRCompact(rupeesToPaise(4_250_000)), '₹42.50 L');
});

test('formats timestamps explicitly in Asia/Kolkata (IST)', () => {
  const formatted = formatISTDateTime('2026-12-14T10:30:00.000Z');
  assert.ok(formatted.includes('IST'));
  assert.ok(formatted.includes('04:00'));
});

test('aggregates portfolio financial metrics deterministically across statuses', () => {
  const projects: Project[] = [
    {
      id: 'p1',
      companyId: 'c1',
      code: 'RR-01',
      name: 'Raj Residency',
      reraNumber: 'P51900048211',
      city: 'Thane',
      stateCode: '27',
      stateName: 'Maharashtra',
      projectType: 'RESIDENTIAL_HIGHRISE',
      status: 'ACTIVE',
      originalBudgetPaise: rupeesToPaise(10_000_000),
      revisedBudgetPaise: rupeesToPaise(12_000_000),
      startDate: '2025-01-01',
      targetCompletionDate: '2028-01-01',
      physicalProgressPercent: 40,
      dataOrigin: 'DEMO',
    },
  ];

  const payments: PaymentRequest[] = [
    {
      id: 'pay1',
      companyId: 'c1',
      projectId: 'p1',
      costHeadId: 'ch1',
      vendorId: 'v1',
      billNumber: 'RA-01',
      workDescription: 'RCC Slab',
      taxablePaise: rupeesToPaise(2_000_000),
      gstRatePercent: 18,
      supplyType: 'INTRA_STATE',
      cgstPaise: rupeesToPaise(180_000),
      sgstPaise: rupeesToPaise(180_000),
      igstPaise: 0,
      totalGstPaise: rupeesToPaise(360_000),
      grossInvoicePaise: rupeesToPaise(2_360_000),
      tdsSection: '194C_COMPANY',
      tdsRatePercent: 2,
      tdsPaise: rupeesToPaise(40_000),
      retentionPercent: 5,
      retentionPaise: rupeesToPaise(100_000),
      netPayablePaise: rupeesToPaise(2_220_000),
      status: 'PAID',
      submittedByUserId: 'u1',
      submittedByName: 'PM',
      submittedAtIso: '2026-12-01T10:00:00.000Z',
      dataOrigin: 'DEMO',
    },
    {
      id: 'pay2',
      companyId: 'c1',
      projectId: 'p1',
      costHeadId: 'ch1',
      vendorId: 'v1',
      billNumber: 'RA-02',
      workDescription: 'Steel',
      taxablePaise: rupeesToPaise(1_000_000),
      gstRatePercent: 18,
      supplyType: 'INTRA_STATE',
      cgstPaise: rupeesToPaise(90_000),
      sgstPaise: rupeesToPaise(90_000),
      igstPaise: 0,
      totalGstPaise: rupeesToPaise(180_000),
      grossInvoicePaise: rupeesToPaise(1_180_000),
      tdsSection: '194C_COMPANY',
      tdsRatePercent: 2,
      tdsPaise: rupeesToPaise(20_000),
      retentionPercent: 5,
      retentionPaise: rupeesToPaise(50_000),
      netPayablePaise: rupeesToPaise(1_110_000),
      status: 'PENDING_APPROVAL',
      submittedByUserId: 'u1',
      submittedByName: 'PM',
      submittedAtIso: '2026-12-10T10:00:00.000Z',
      dataOrigin: 'LIVE',
    },
  ];

  const summary = summarizePortfolioFinances(projects, payments);
  assert.equal(summary.totalRevisedBudgetPaise, rupeesToPaise(12_000_000));
  assert.equal(summary.totalApprovedAndPaidGrossPaise, rupeesToPaise(2_360_000));
  assert.equal(summary.totalPendingApprovalGrossPaise, rupeesToPaise(1_180_000));
  assert.equal(summary.totalRetentionHeldPaise, rupeesToPaise(100_000));
  assert.equal(summary.remainingBudgetPaise, rupeesToPaise(9_640_000));
});

test('rejects taxable values that would overflow safe integer arithmetic during GST multiplication', () => {
  assert.throws(
    () =>
      calculateConstructionBillTax({
        taxablePaise: 5e15, // Previously passed isSafeInteger, then overflowed at * 18
        gstRatePercent: 18,
        companyStateCode: '27',
        vendorStateCode: '27',
        tdsSection: '194C_COMPANY',
        retentionPercent: 5,
      }),
    /safe accounting bounds/i,
  );
  assert.throws(() => rupeesToPaise(1e15), /safe integer paise precision/i);
});
