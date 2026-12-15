import {
  isPrivateOrLocalHostname,
  normalizeGstnTaxpayerPayload,
} from './gstnProtocol.ts';
import type {
  GstnLiveTaxpayerProfile,
  GstrFilingRecord,
  GstrQuarterFrequency,
  HsnCodeDetails,
} from './types.ts';

export const APPYFLOW_DEFAULT_BASE_URL = 'https://appyflow.in';

export const APPYFLOW_ENDPOINTS = {
  verifyGst: '/api/verifyGST',
  filingDetails: '/api/GST/filing-details',
  filingFrequency: '/api/GST/filing-frequency',
  hsnCodeDetails: '/api/hsn_code_details',
} as const;

const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * Validates the Appyflow API base URL, enforcing HTTPS and blocking local/private targets.
 */
export function buildAppyflowEndpointUrl(
  baseUrl: string,
  endpointPath: (typeof APPYFLOW_ENDPOINTS)[keyof typeof APPYFLOW_ENDPOINTS],
): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    throw new Error('APPYFLOW_API_BASE_URL must be a valid absolute HTTPS URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Appyflow GST API requires HTTPS.');
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error('APPYFLOW_API_BASE_URL cannot target loopback, private, or link-local hosts.');
  }

  const normalizedBasePath = parsed.pathname
    .replace(/\/api(?:\/.*)?$/i, '')
    .replace(/\/+$/, '');
  parsed.pathname = `${normalizedBasePath}${endpointPath}`;
  parsed.search = '';
  return parsed.toString();
}

/**
 * Validates Indian GST Financial Year format: YYYY-YY (e.g. 2019-20, 2025-26),
 * requiring the two-digit end year to be consecutive with the start year.
 */
export function isValidIndianFinancialYear(rawYear: string): boolean {
  const trimmed = rawYear.trim();
  const match = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (!match) return false;
  const startYear = Number(match[1]);
  const endTwoDigit = Number(match[2]);
  if (startYear < 2017 || startYear > 2099) return false; // GST launched July 2017
  return (startYear + 1) % 100 === endTwoDigit;
}

/**
 * Validates an Indian HSN (goods) or SAC (services) code: 2 to 8 numeric digits.
 */
export function isValidHsnOrSacCode(rawCode: string): boolean {
  return /^[0-9]{2,8}$/.test(rawCode.trim());
}

/**
 * Formats GSTN MMYYYY return period strings (e.g. "012020" -> "Jan 2020").
 */
export function formatGstrReturnPeriod(retPrd: string): string {
  const cleaned = retPrd.trim();
  const match = /^(\d{2})(\d{4})$/.exec(cleaned);
  if (!match) return cleaned || '—';
  const monthIdx = Number(match[1]) - 1;
  const year = match[2];
  if (monthIdx < 0 || monthIdx > 11) return cleaned;
  return `${MONTH_ABBR[monthIdx]} ${year}`;
}

function readOptionalMessage(obj: Record<string, unknown>): string | undefined {
  const msg = obj.message ?? obj.Message ?? obj.msg;
  if (typeof msg === 'string' && msg.trim()) {
    return msg.trim();
  }
  return undefined;
}

function readErrorMessage(obj: Record<string, unknown>, fallback: string): string {
  return readOptionalMessage(obj) ?? fallback;
}

export function isAppyflowSandboxMessage(message?: string): boolean {
  if (!message) return false;
  return /sandbox|free\s+credits|paid\s+credits|buy-credits/i.test(message);
}

/**
 * Parses Appyflow `/api/verifyGST` JSON response into a typed taxpayer profile.
 * Also detects free-tier sandbox responses and GSTIN mismatches so sample records
 * (e.g. AppyFlow Technologies 03DOXPM4071K1ZE) are never misattributed to another GSTIN.
 */
export function parseAppyflowVerifyGstResponse(
  rawBody: unknown,
  requestedGstin?: string,
): {
  ok: boolean;
  errorMessage?: string;
  providerMessage?: string;
  isSandboxSample?: boolean;
  gstinMismatch?: boolean;
  returnedGstin?: string;
  taxpayer?: GstnLiveTaxpayerProfile;
} {
  if (!rawBody || typeof rawBody !== 'object') {
    return {
      ok: false,
      errorMessage: 'Appyflow GST API returned an empty or non-JSON response.',
    };
  }

  const body = rawBody as Record<string, unknown>;
  const providerMessage = readOptionalMessage(body);
  if (body.error === true) {
    return {
      ok: false,
      providerMessage,
      errorMessage: readErrorMessage(body, 'Appyflow GST verification failed.'),
    };
  }

  const info = body.taxpayerInfo;
  if (!info || typeof info !== 'object') {
    return {
      ok: false,
      providerMessage,
      errorMessage: readErrorMessage(body, 'Taxpayer details were not present in Appyflow response.'),
    };
  }

  const infoObj = info as Record<string, unknown>;
  const normalized = normalizeGstnTaxpayerPayload(infoObj);
  if (typeof infoObj.lstupdt === 'string' && infoObj.lstupdt.trim()) {
    normalized.lastUpdated = infoObj.lstupdt.trim();
  }

  if (body.compliance && typeof body.compliance === 'object') {
    const comp = body.compliance as Record<string, unknown>;
    if (typeof comp.filingFrequency === 'string' && comp.filingFrequency.trim()) {
      normalized.complianceFilingFrequency = comp.filingFrequency.trim();
    } else {
      normalized.complianceFilingFrequency = null;
    }
  }

  if (Array.isArray(body.filing) && body.filing.length > 0) {
    normalized.embeddedFilings = body.filing
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
      .map((entry) => {
        const retPrd = typeof entry.ret_prd === 'string' ? entry.ret_prd.trim() : '';
        return {
          arn: typeof entry.arn === 'string' ? entry.arn.trim() : '—',
          dateOfFiling: typeof entry.dof === 'string' ? entry.dof.trim() : '—',
          modeOfFiling: typeof entry.mof === 'string' ? entry.mof.trim() : 'ONLINE',
          returnPeriod: retPrd,
          returnPeriodLabel: formatGstrReturnPeriod(retPrd),
          returnType: typeof entry.rtntype === 'string' ? entry.rtntype.trim() : 'GSTR',
          status: typeof entry.status === 'string' ? entry.status.trim() : 'Filed',
          valid: typeof entry.valid === 'string' ? entry.valid.trim() : undefined,
        };
      });
  }

  const cleanedRequested = requestedGstin?.trim().toUpperCase();
  const returnedGstin = normalized.gstin?.trim().toUpperCase() || undefined;
  const gstinMismatch = Boolean(
    cleanedRequested && returnedGstin && returnedGstin !== cleanedRequested,
  );
  const isSandboxSample = isAppyflowSandboxMessage(providerMessage) || gstinMismatch;

  return {
    ok: true,
    providerMessage,
    isSandboxSample,
    gstinMismatch,
    returnedGstin,
    taxpayer: normalized,
  };
}

/**
 * Parses Appyflow `/api/GST/filing-details` JSON response (`EFiledlist`).
 */
export function parseAppyflowFilingDetailsResponse(rawBody: unknown): {
  ok: boolean;
  errorMessage?: string;
  filings: GstrFilingRecord[];
} {
  if (!rawBody || typeof rawBody !== 'object') {
    return {
      ok: false,
      errorMessage: 'Appyflow GSTR Filing Details API returned an empty or non-JSON response.',
      filings: [],
    };
  }

  const body = rawBody as Record<string, unknown>;
  if (body.error === true) {
    return {
      ok: false,
      errorMessage: readErrorMessage(body, 'Unable to fetch GSTR filing details.'),
      filings: [],
    };
  }

  const rawList = Array.isArray(body.EFiledlist)
    ? body.EFiledlist
    : Array.isArray(body.efiledlist)
      ? body.efiledlist
      : body.data && typeof body.data === 'object' && Array.isArray((body.data as Record<string, unknown>).EFiledlist)
        ? ((body.data as Record<string, unknown>).EFiledlist as unknown[])
        : null;

  if (!rawList) {
    return {
      ok: false,
      errorMessage: readErrorMessage(body, 'No EFiledlist filing records were returned.'),
      filings: [],
    };
  }

  const filings: GstrFilingRecord[] = rawList
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry) => {
      const retPrd = typeof entry.ret_prd === 'string' ? entry.ret_prd.trim() : '';
      return {
        arn: typeof entry.arn === 'string' ? entry.arn.trim() : '—',
        dateOfFiling: typeof entry.dof === 'string' ? entry.dof.trim() : '—',
        modeOfFiling: typeof entry.mof === 'string' ? entry.mof.trim() : 'ONLINE',
        returnPeriod: retPrd,
        returnPeriodLabel: formatGstrReturnPeriod(retPrd),
        returnType: typeof entry.rtntype === 'string' ? entry.rtntype.trim() : 'GSTR',
        status: typeof entry.status === 'string' ? entry.status.trim() : 'Filed',
        valid: typeof entry.valid === 'string' ? entry.valid.trim() : undefined,
      };
    });

  return {
    ok: true,
    filings,
  };
}

/**
 * Parses Appyflow `/api/GST/filing-frequency` JSON response (`response: [{ preference, quarter }]`).
 */
export function parseAppyflowFilingFrequencyResponse(rawBody: unknown): {
  ok: boolean;
  errorMessage?: string;
  quarters: GstrQuarterFrequency[];
} {
  if (!rawBody || typeof rawBody !== 'object') {
    return {
      ok: false,
      errorMessage: 'Appyflow Filing Frequency API returned an empty or non-JSON response.',
      quarters: [],
    };
  }

  const body = rawBody as Record<string, unknown>;
  if (body.error === true) {
    return {
      ok: false,
      errorMessage: readErrorMessage(body, 'Unable to fetch GSTR filing frequency.'),
      quarters: [],
    };
  }

  const list = Array.isArray(body.response) ? body.response : null;
  if (!list) {
    return {
      ok: false,
      errorMessage: readErrorMessage(body, 'No quarterly filing frequency records were returned.'),
      quarters: [],
    };
  }

  const quarters: GstrQuarterFrequency[] = list
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry) => {
      const pref = typeof entry.preference === 'string' ? entry.preference.trim().toUpperCase() : '';
      const quarter = typeof entry.quarter === 'string' ? entry.quarter.trim().toUpperCase() : '—';
      const preferenceLabel =
        pref === 'M' ? 'Monthly (M)' : pref === 'Q' ? 'Quarterly (QRMP)' : pref || 'Unknown';
      return {
        quarter,
        preference: pref,
        preferenceLabel,
      };
    });

  return {
    ok: true,
    quarters,
  };
}

/**
 * Parses Appyflow `/api/hsn_code_details` JSON response into typed HSN/SAC details.
 */
export function parseAppyflowHsnResponse(rawBody: unknown): {
  ok: boolean;
  errorMessage?: string;
  details?: HsnCodeDetails;
} {
  if (!rawBody || typeof rawBody !== 'object') {
    return {
      ok: false,
      errorMessage: 'Appyflow HSN Code API returned an empty or non-JSON response.',
    };
  }

  const body = rawBody as Record<string, unknown>;
  if (body.error === true) {
    return {
      ok: false,
      errorMessage: readErrorMessage(body, 'HSN / SAC code not found.'),
    };
  }

  const hsnCode = typeof body.hsn_code === 'string' ? body.hsn_code.trim() : '';
  if (!hsnCode) {
    return {
      ok: false,
      errorMessage: readErrorMessage(body, 'HSN / SAC details were missing in response.'),
    };
  }

  const rateStr = typeof body.rate === 'string' ? body.rate.trim() : '';
  const parsedRatesPercent = rateStr
    .split(/[/,\s]+/)
    .map((token) => Number(token.replace('%', '').trim()))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 100);

  const chapterRaw = body.chapter_number;
  const chapterNumber =
    typeof chapterRaw === 'number' && Number.isFinite(chapterRaw)
      ? chapterRaw
      : typeof chapterRaw === 'string' && /^\d+$/.test(chapterRaw.trim())
        ? Number(chapterRaw.trim())
        : null;

  return {
    ok: true,
    details: {
      hsnCode,
      codeType: typeof body.type === 'string' && body.type.trim() ? body.type.trim().toUpperCase() : 'HSN',
      chapterNumber,
      chapterName: typeof body.chapter_name === 'string' ? body.chapter_name.trim() : 'Not Provided',
      description: typeof body.description === 'string' ? body.description.trim() : 'Not Provided',
      rate: rateStr || 'Not Specified',
      rateRevision: typeof body.rate_revision === 'string' ? body.rate_revision.trim() : '',
      cess: typeof body.cess === 'string' && body.cess.trim() ? body.cess.trim() : 'Nil',
      effectiveDate: typeof body.effective_date === 'string' ? body.effective_date.trim() : '—',
      parsedRatesPercent,
    },
  };
}
