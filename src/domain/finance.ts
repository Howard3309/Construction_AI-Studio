import type {
  BoqCostHead,
  GstRatePercent,
  PaymentRequest,
  Project,
  TdsSection,
} from './types.ts';

export const ALLOWED_GST_RATES: readonly GstRatePercent[] = [0, 5, 12, 18, 28];

export const TDS_SECTION_META: Record<
  TdsSection,
  { label: string; ratePercent: number; statutoryBasis: string }
> = {
  NONE: {
    label: 'Nil TDS',
    ratePercent: 0,
    statutoryBasis: 'Exempt / Material Supply Only',
  },
  '194C_INDIVIDUAL': {
    label: 'Sec 194C (1% — Ind./HUF)',
    ratePercent: 1,
    statutoryBasis: 'Income Tax Act Sec 194C — Individual / HUF Contractor',
  },
  '194C_COMPANY': {
    label: 'Sec 194C (2% — Company/Firm)',
    ratePercent: 2,
    statutoryBasis: 'Income Tax Act Sec 194C — Company / Partnership Contractor',
  },
  '194J_PROFESSIONAL': {
    label: 'Sec 194J (10% — Technical/Arch.)',
    ratePercent: 10,
    statutoryBasis: 'Income Tax Act Sec 194J — Professional & Technical Consultancy',
  },
};

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function isValidGstin(gstin: string): boolean {
  return GSTIN_REGEX.test(gstin.trim().toUpperCase());
}

export function extractStateCodeFromGstin(gstin: string): string {
  const normalized = gstin.trim().toUpperCase();
  if (!isValidGstin(normalized)) {
    throw new Error('Invalid Indian GSTIN format.');
  }
  return normalized.slice(0, 2);
}

/**
 * Maximum safe taxable invoice value in paise (₹1,00,000 Cr = 1e13 paise).
 * Guarantees taxablePaise * 28 (max Indian GST rate) stays orders of magnitude below Number.MAX_SAFE_INTEGER (9.007e15).
 */
export const MAX_SAFE_TAXABLE_PAISE = 10_000_000_000_000;
export const MAX_SAFE_BUDGET_PAISE = 100_000_000_000_000; // ₹10,00,000 Cr

/**
 * Converts a rupee numeric amount into exact integer paise to prevent IEEE-754 rounding drift.
 */
export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) {
    throw new Error('Rupee amount must be a finite number.');
  }
  const paise = Math.round(rupees * 100);
  if (!Number.isSafeInteger(paise)) {
    throw new Error('Rupee amount exceeds safe integer paise precision.');
  }
  return paise;
}

export function paiseToRupees(paise: number): number {
  return paise / 100;
}

/**
 * Deterministic Indian GST + TDS (CBDT Circular 23/2017: TDS on taxable base excl. GST) + Retention calculation.
 * All arithmetic uses integer paise.
 */
export interface TaxCalculationInput {
  taxablePaise: number;
  gstRatePercent: GstRatePercent;
  companyStateCode: string;
  vendorStateCode: string;
  tdsSection: TdsSection;
  retentionPercent: number;
}

export interface TaxCalculationResult {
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
}

export function calculateConstructionBillTax(
  input: TaxCalculationInput,
): TaxCalculationResult {
  const taxablePaise = Math.round(input.taxablePaise);
  if (
    !Number.isSafeInteger(taxablePaise) ||
    taxablePaise <= 0 ||
    taxablePaise > MAX_SAFE_TAXABLE_PAISE
  ) {
    throw new Error(
      'Taxable value must be a positive integer paise amount within safe accounting bounds.',
    );
  }
  if (!ALLOWED_GST_RATES.includes(input.gstRatePercent)) {
    throw new Error(`Unsupported Indian GST rate: ${String(input.gstRatePercent)}%`);
  }
  if (
    !Number.isFinite(input.retentionPercent) ||
    input.retentionPercent < 0 ||
    input.retentionPercent > 25
  ) {
    throw new Error('Retention percentage must be between 0% and 25%.');
  }

  const tdsMeta = TDS_SECTION_META[input.tdsSection];
  if (!tdsMeta) {
    throw new Error(`Unsupported TDS section: ${String(input.tdsSection)}`);
  }

  const companyState = input.companyStateCode.trim();
  const vendorState = input.vendorStateCode.trim();
  if (!/^[0-9]{2}$/.test(companyState) || !/^[0-9]{2}$/.test(vendorState)) {
    throw new Error('Company and vendor GST state codes must be 2-digit Indian state codes.');
  }

  const supplyType = companyState === vendorState ? 'INTRA_STATE' : 'INTER_STATE';
  const totalGstPaise = Math.round((taxablePaise * input.gstRatePercent) / 100);

  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;

  if (supplyType === 'INTRA_STATE') {
    cgstPaise = Math.floor(totalGstPaise / 2);
    sgstPaise = totalGstPaise - cgstPaise;
  } else {
    igstPaise = totalGstPaise;
  }

  const grossInvoicePaise = taxablePaise + totalGstPaise;
  // Per CBDT Circular No. 23/2017, TDS applies to taxable value excluding separately indicated GST.
  const tdsPaise = Math.round((taxablePaise * tdsMeta.ratePercent) / 100);
  const retentionPaise = Math.round((taxablePaise * input.retentionPercent) / 100);
  const netPayablePaise = grossInvoicePaise - tdsPaise - retentionPaise;

  if (netPayablePaise <= 0) {
    throw new Error('Calculated net payable amount must be greater than zero.');
  }

  return {
    taxablePaise,
    gstRatePercent: input.gstRatePercent,
    supplyType,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalGstPaise,
    grossInvoicePaise,
    tdsSection: input.tdsSection,
    tdsRatePercent: tdsMeta.ratePercent,
    tdsPaise,
    retentionPercent: input.retentionPercent,
    retentionPaise,
    netPayablePaise,
  };
}

/**
 * Formats integer paise using the Indian numbering system (Lakhs / Crores), e.g., ₹1,24,50,000.00
 */
export function formatINR(paise: number, options?: { showDecimals?: boolean }): string {
  const showDecimals = options?.showDecimals ?? false;
  const rupees = paise / 100;
  const formatter = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  });
  return formatter.format(rupees);
}

/**
 * Compact Indian unit formatting (Cr for Crores, L for Lakhs) for executive summaries.
 */
export function formatINRCompact(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const absRupees = Math.abs(paise) / 100;
  if (absRupees >= 10_000_000) {
    return `${sign}₹${(absRupees / 10_000_000).toFixed(2)} Cr`;
  }
  if (absRupees >= 100_000) {
    return `${sign}₹${(absRupees / 100_000).toFixed(2)} L`;
  }
  return formatINR(paise, { showDecimals: false });
}

/**
 * Formats an ISO timestamp strictly in Asia/Kolkata (IST).
 */
export function formatISTDateTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return 'Invalid timestamp';
  }
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
  return `${formatted} IST`;
}

export function getTodayISTDateString(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export interface PortfolioFinancialSummary {
  totalOriginalBudgetPaise: number;
  totalRevisedBudgetPaise: number;
  totalApprovedAndPaidGrossPaise: number;
  totalPaidNetPaise: number;
  totalPendingApprovalGrossPaise: number;
  totalRetentionHeldPaise: number;
  totalTdsPayablePaise: number;
  totalInputGstCreditPaise: number;
  remainingBudgetPaise: number;
  utilizationPercent: number;
}

export function summarizePortfolioFinances(
  projects: Project[],
  payments: PaymentRequest[],
): PortfolioFinancialSummary {
  const totalOriginalBudgetPaise = projects.reduce((sum, p) => sum + p.originalBudgetPaise, 0);
  const totalRevisedBudgetPaise = projects.reduce((sum, p) => sum + p.revisedBudgetPaise, 0);

  let totalApprovedAndPaidGrossPaise = 0;
  let totalPaidNetPaise = 0;
  let totalPendingApprovalGrossPaise = 0;
  let totalRetentionHeldPaise = 0;
  let totalTdsPayablePaise = 0;
  let totalInputGstCreditPaise = 0;

  for (const bill of payments) {
    if (bill.status === 'APPROVED' || bill.status === 'PAID') {
      totalApprovedAndPaidGrossPaise += bill.grossInvoicePaise;
      totalRetentionHeldPaise += bill.retentionPaise;
      totalTdsPayablePaise += bill.tdsPaise;
      totalInputGstCreditPaise += bill.totalGstPaise;
    }
    if (bill.status === 'PAID') {
      totalPaidNetPaise += bill.netPayablePaise;
    }
    if (bill.status === 'PENDING_APPROVAL') {
      totalPendingApprovalGrossPaise += bill.grossInvoicePaise;
    }
  }

  const remainingBudgetPaise = totalRevisedBudgetPaise - totalApprovedAndPaidGrossPaise;
  const utilizationPercent =
    totalRevisedBudgetPaise > 0
      ? Number(((totalApprovedAndPaidGrossPaise / totalRevisedBudgetPaise) * 100).toFixed(1))
      : 0;

  return {
    totalOriginalBudgetPaise,
    totalRevisedBudgetPaise,
    totalApprovedAndPaidGrossPaise,
    totalPaidNetPaise,
    totalPendingApprovalGrossPaise,
    totalRetentionHeldPaise,
    totalTdsPayablePaise,
    totalInputGstCreditPaise,
    remainingBudgetPaise,
    utilizationPercent,
  };
}

export interface CostHeadUtilization {
  costHead: BoqCostHead;
  certifiedGrossPaise: number;
  pendingGrossPaise: number;
  availablePaise: number;
  utilizationPercent: number;
  isOverBudget: boolean;
}

export function calculateCostHeadUtilizations(
  costHeads: BoqCostHead[],
  payments: PaymentRequest[],
): CostHeadUtilization[] {
  return costHeads.map((head) => {
    let certifiedGrossPaise = 0;
    let pendingGrossPaise = 0;

    for (const bill of payments) {
      if (bill.costHeadId !== head.id) continue;
      if (bill.status === 'APPROVED' || bill.status === 'PAID') {
        certifiedGrossPaise += bill.grossInvoicePaise;
      } else if (bill.status === 'PENDING_APPROVAL') {
        pendingGrossPaise += bill.grossInvoicePaise;
      }
    }

    const availablePaise = head.revisedBudgetPaise - certifiedGrossPaise;
    const utilizationPercent =
      head.revisedBudgetPaise > 0
        ? Number(((certifiedGrossPaise / head.revisedBudgetPaise) * 100).toFixed(1))
        : 0;

    return {
      costHead: head,
      certifiedGrossPaise,
      pendingGrossPaise,
      availablePaise,
      utilizationPercent,
      isOverBudget: certifiedGrossPaise > head.revisedBudgetPaise,
    };
  });
}
