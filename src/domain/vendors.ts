import { getTodayISTDateString } from './finance.ts';
import type {
  ComplianceItemStatus,
  ComplianceUrgency,
  ContractorType,
  GstinVerificationResult,
  TdsSection,
  VendorComplianceItem,
  VendorEvaluation,
  VendorRatingSummary,
  VendorRatingTier,
} from './types.ts';

/**
 * Official Indian GST State / Union Territory Code Registry (GSTN).
 */
export const INDIAN_GST_STATE_CODES: Readonly<Record<string, string>> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Pre-Reorg)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};

const PAN_ENTITY_MAP: Readonly<
  Record<string, { label: string; contractorType: ContractorType; defaultTds: TdsSection }>
> = {
  C: {
    label: 'Company (Pvt. Ltd. / Public Ltd.)',
    contractorType: 'COMPANY_FIRM',
    defaultTds: '194C_COMPANY',
  },
  F: {
    label: 'Partnership Firm / LLP',
    contractorType: 'COMPANY_FIRM',
    defaultTds: '194C_COMPANY',
  },
  P: {
    label: 'Individual / Sole Proprietor',
    contractorType: 'INDIVIDUAL_HUF',
    defaultTds: '194C_INDIVIDUAL',
  },
  H: {
    label: 'Hindu Undivided Family (HUF)',
    contractorType: 'INDIVIDUAL_HUF',
    defaultTds: '194C_INDIVIDUAL',
  },
  A: {
    label: 'Association of Persons (AOP)',
    contractorType: 'COMPANY_FIRM',
    defaultTds: '194C_COMPANY',
  },
  B: {
    label: 'Body of Individuals (BOI)',
    contractorType: 'COMPANY_FIRM',
    defaultTds: '194C_COMPANY',
  },
  T: {
    label: 'Trust',
    contractorType: 'COMPANY_FIRM',
    defaultTds: '194C_COMPANY',
  },
  G: {
    label: 'Government Agency',
    contractorType: 'COMPANY_FIRM',
    defaultTds: 'NONE',
  },
  L: {
    label: 'Local Authority',
    contractorType: 'COMPANY_FIRM',
    defaultTds: 'NONE',
  },
  J: {
    label: 'Artificial Juridical Person',
    contractorType: 'COMPANY_FIRM',
    defaultTds: '194C_COMPANY',
  },
};

const GSTIN_FORMAT_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GSTIN_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Computes the official GSTN Mod-36 checksum character for the first 14 characters of an Indian GSTIN.
 */
export function computeGstinCheckDigit(gstinPrefix14: string): string {
  const normalized = gstinPrefix14.trim().toUpperCase();
  if (normalized.length !== 14) {
    throw new Error('GSTIN prefix must be exactly 14 characters to compute check digit.');
  }

  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const codePoint = GSTIN_CHARSET.indexOf(normalized[i]);
    if (codePoint < 0) {
      throw new Error(`Invalid character '${normalized[i]}' in GSTIN prefix.`);
    }
    const factor = i % 2 === 0 ? 1 : 2;
    const product = codePoint * factor;
    const hashVal = Math.floor(product / 36) + (product % 36);
    sum += hashVal;
  }

  const checkCodePoint = (36 - (sum % 36)) % 36;
  return GSTIN_CHARSET[checkCodePoint];
}

/**
 * Deterministic Indian GSTIN verification:
 * - Validates 15-character structure
 * - Validates official GSTN 2-digit State/UT code
 * - Extracts embedded 10-character PAN and entity constitution
 * - Verifies official GSTN Mod-36 check digit
 * - Computes intra-state vs. inter-state supply mode when companyStateCode is provided
 *
 * Note: Does NOT fabricate live GSTN portal API responses; explicitly reports checksum-based verification.
 */
export function verifyIndianGstin(
  rawGstin: string,
  companyStateCode?: string,
): GstinVerificationResult {
  const normalized = rawGstin.trim().toUpperCase();
  const issues: string[] = [];

  if (normalized.length !== 15) {
    return {
      gstin: normalized,
      valid: false,
      formatValid: false,
      stateCodeValid: false,
      checksumValid: false,
      pan: '',
      stateCode: normalized.slice(0, 2),
      stateName: 'Unknown',
      entityTypeCode: '',
      entityTypeLabel: 'Unknown',
      recommendedContractorType: 'COMPANY_FIRM',
      recommendedTdsSection: '194C_COMPANY',
      supplyTypeRelativeToCompany: null,
      verificationBasis: 'DETERMINISTIC_CHECKSUM',
      issues: ['Indian GSTIN must be exactly 15 alphanumeric characters.'],
    };
  }

  const formatValid = GSTIN_FORMAT_REGEX.test(normalized);
  if (!formatValid) {
    issues.push(
      'GSTIN does not match the official 15-character pattern (2-digit state + 10-char PAN + entity index + Z + check digit).',
    );
  }

  const stateCode = normalized.slice(0, 2);
  const stateName = INDIAN_GST_STATE_CODES[stateCode] ?? 'Unknown State Code';
  const stateCodeValid = Boolean(INDIAN_GST_STATE_CODES[stateCode]);
  if (!stateCodeValid) {
    issues.push(`State code '${stateCode}' is not a valid Indian GST State/UT code.`);
  }

  const pan = normalized.slice(2, 12);
  const entityTypeCode = pan[3] ?? '';
  const entityMeta = PAN_ENTITY_MAP[entityTypeCode];
  if (!entityMeta) {
    issues.push(
      `PAN 4th character '${entityTypeCode || '?'}' does not map to a recognised Indian taxpayer constitution.`,
    );
  }

  let checksumValid = false;
  let expectedCheckDigit = '';
  try {
    expectedCheckDigit = computeGstinCheckDigit(normalized.slice(0, 14));
    checksumValid = normalized[14] === expectedCheckDigit;
    if (!checksumValid) {
      issues.push(
        `Mod-36 check digit mismatch: expected '${expectedCheckDigit}' at position 15, received '${normalized[14]}'.`,
      );
    }
  } catch {
    issues.push('Unable to compute GSTN Mod-36 check digit due to invalid characters.');
  }

  const supplyTypeRelativeToCompany =
    companyStateCode && stateCodeValid
      ? companyStateCode.trim() === stateCode
        ? 'INTRA_STATE'
        : 'INTER_STATE'
      : null;

  const valid = formatValid && stateCodeValid && checksumValid && Boolean(entityMeta);

  return {
    gstin: normalized,
    valid,
    formatValid,
    stateCodeValid,
    checksumValid,
    expectedCheckDigit: expectedCheckDigit || undefined,
    pan,
    stateCode,
    stateName,
    entityTypeCode,
    entityTypeLabel: entityMeta?.label ?? 'Unrecognised Entity',
    recommendedContractorType: entityMeta?.contractorType ?? 'COMPANY_FIRM',
    recommendedTdsSection: entityMeta?.defaultTds ?? '194C_COMPANY',
    supplyTypeRelativeToCompany,
    verificationBasis: 'DETERMINISTIC_CHECKSUM',
    issues,
  };
}

/**
 * Deterministic weighted vendor rating engine (0–5 scale):
 * Quality (30%) + Timeliness (30%) + Safety/EHS (20%) + GST/Billing Documentation (20%).
 */
export const VENDOR_RATING_WEIGHTS = {
  quality: 0.3,
  timeliness: 0.3,
  safety: 0.2,
  documentation: 0.2,
} as const;

export function calculateEvaluationComposite(scores: {
  qualityScore: number;
  timelinessScore: number;
  safetyScore: number;
  documentationScore: number;
}): number {
  const fields = [
    scores.qualityScore,
    scores.timelinessScore,
    scores.safetyScore,
    scores.documentationScore,
  ];
  for (const val of fields) {
    if (!Number.isFinite(val) || val < 1 || val > 5) {
      throw new Error('Each vendor rating dimension must be between 1 and 5.');
    }
  }
  const weighted =
    scores.qualityScore * VENDOR_RATING_WEIGHTS.quality +
    scores.timelinessScore * VENDOR_RATING_WEIGHTS.timeliness +
    scores.safetyScore * VENDOR_RATING_WEIGHTS.safety +
    scores.documentationScore * VENDOR_RATING_WEIGHTS.documentation;
  return Number(weighted.toFixed(2));
}

export function classifyVendorRatingTier(score: number | null): VendorRatingTier {
  if (score === null) return 'UNRATED';
  if (score >= 4.3) return 'PREFERRED';
  if (score >= 3.5) return 'APPROVED';
  if (score >= 2.5) return 'WATCHLIST';
  return 'RESTRICTED';
}

export function calculateVendorRatingSummary(
  evaluations: VendorEvaluation[],
): VendorRatingSummary {
  if (evaluations.length === 0) {
    return {
      evaluationCount: 0,
      overallScore: null,
      avgQuality: null,
      avgTimeliness: null,
      avgSafety: null,
      avgDocumentation: null,
      tier: 'UNRATED',
    };
  }

  let qualitySum = 0;
  let timelinessSum = 0;
  let safetySum = 0;
  let documentationSum = 0;
  let compositeSum = 0;

  for (const ev of evaluations) {
    qualitySum += ev.qualityScore;
    timelinessSum += ev.timelinessScore;
    safetySum += ev.safetyScore;
    documentationSum += ev.documentationScore;
    compositeSum += calculateEvaluationComposite(ev);
  }

  const count = evaluations.length;
  const overallScore = Number((compositeSum / count).toFixed(2));

  return {
    evaluationCount: count,
    overallScore,
    avgQuality: Number((qualitySum / count).toFixed(2)),
    avgTimeliness: Number((timelinessSum / count).toFixed(2)),
    avgSafety: Number((safetySum / count).toFixed(2)),
    avgDocumentation: Number((documentationSum / count).toFixed(2)),
    tier: classifyVendorRatingTier(overallScore),
  };
}

/**
 * Validates that a YYYY-MM-DD string represents a real calendar date (rejects e.g. 2026-02-31 or 2026-13-01).
 */
export function isValidIsoDate(dateYmd: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateYmd.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Computes exact day difference between two real YYYY-MM-DD calendar dates (UTC midnight safe).
 */
export function diffCalendarDays(fromDateYmd: string, toDateYmd: string): number {
  if (!isValidIsoDate(fromDateYmd) || !isValidIsoDate(toDateYmd)) {
    throw new Error('Dates must be valid calendar dates in YYYY-MM-DD format.');
  }
  const [fy, fm, fd] = fromDateYmd.split('-').map(Number);
  const [ty, tm, td] = toDateYmd.split('-').map(Number);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.round((toMs - fromMs) / 86_400_000);
}

export interface EvaluatedComplianceItem {
  item: VendorComplianceItem;
  urgency: ComplianceUrgency;
  daysUntilDue: number; // Negative when overdue
  statusLabel: string;
}

export const COMPLIANCE_DUE_SOON_WINDOW_DAYS = 15;

export function evaluateComplianceItem(
  item: VendorComplianceItem,
  referenceDateIstYmd: string = getTodayISTDateString(),
): EvaluatedComplianceItem {
  const daysUntilDue = diffCalendarDays(referenceDateIstYmd, item.dueDate);

  if (item.status === 'COMPLIANT') {
    return {
      item,
      urgency: 'COMPLIANT',
      daysUntilDue,
      statusLabel: 'Compliant',
    };
  }

  if (daysUntilDue < 0) {
    const overdueDays = Math.abs(daysUntilDue);
    return {
      item,
      urgency: 'OVERDUE',
      daysUntilDue,
      statusLabel: `Overdue by ${overdueDays}d`,
    };
  }

  if (daysUntilDue === 0) {
    return {
      item,
      urgency: 'DUE_SOON',
      daysUntilDue: 0,
      statusLabel: 'Due Today (IST)',
    };
  }

  if (daysUntilDue <= COMPLIANCE_DUE_SOON_WINDOW_DAYS) {
    return {
      item,
      urgency: 'DUE_SOON',
      daysUntilDue,
      statusLabel: `Due in ${daysUntilDue}d`,
    };
  }

  return {
    item,
    urgency: 'UPCOMING',
    daysUntilDue,
    statusLabel: `Due in ${daysUntilDue}d`,
  };
}

export interface CompliancePortfolioSummary {
  totalTracked: number;
  overdueCount: number;
  dueSoonCount: number;
  upcomingCount: number;
  compliantCount: number;
}

export function summarizeComplianceItems(
  items: VendorComplianceItem[],
  referenceDateIstYmd: string = getTodayISTDateString(),
): CompliancePortfolioSummary {
  let overdueCount = 0;
  let dueSoonCount = 0;
  let upcomingCount = 0;
  let compliantCount = 0;

  for (const item of items) {
    const evaluated = evaluateComplianceItem(item, referenceDateIstYmd);
    if (evaluated.urgency === 'OVERDUE') overdueCount++;
    else if (evaluated.urgency === 'DUE_SOON') dueSoonCount++;
    else if (evaluated.urgency === 'UPCOMING') upcomingCount++;
    else compliantCount++;
  }

  return {
    totalTracked: items.length,
    overdueCount,
    dueSoonCount,
    upcomingCount,
    compliantCount,
  };
}

export const COMPLIANCE_CATEGORY_LABELS: Readonly<Record<VendorComplianceItem['category'], string>> = {
  GSTR_1_FILING: 'GSTR-1 / ITC Reconciliation',
  EPF_ESIC_CHALLAN: 'EPF & ESIC Wage Challan',
  BOCW_LABOUR_LICENSE: 'CLRA / BOCW Labour License',
  CAR_WC_INSURANCE: 'WC / CAR Insurance Policy',
  MSME_UDYAM: 'MSME Udyam (Sec 43B(h))',
  SAFETY_TEST_CERT: 'Material / Crane Test Certificate',
};

export const VENDOR_ROLE_LABELS: Readonly<Record<'CONTRACTOR' | 'MATERIAL_SUPPLIER' | 'CONSULTANT', string>> = {
  CONTRACTOR: 'Works Contractor',
  MATERIAL_SUPPLIER: 'Material Supplier',
  CONSULTANT: 'Technical Consultant',
};

export const VENDOR_TIER_META: Readonly<
  Record<VendorRatingTier, { label: string; className: string }>
> = {
  PREFERRED: { label: 'Preferred (A+)', className: 'text-emerald-700 font-medium' },
  APPROVED: { label: 'Approved (A)', className: 'text-sky-800 font-medium' },
  WATCHLIST: { label: 'Watchlist (B)', className: 'text-amber-800 font-medium' },
  RESTRICTED: { label: 'Restricted (C)', className: 'text-red-700 font-medium' },
  UNRATED: { label: 'Unrated', className: 'text-slate-500' },
};

export function isValidComplianceStatus(status: unknown): status is ComplianceItemStatus {
  return status === 'PENDING' || status === 'COMPLIANT';
}
