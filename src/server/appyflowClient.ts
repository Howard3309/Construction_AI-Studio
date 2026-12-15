import {
  APPYFLOW_DEFAULT_BASE_URL,
  APPYFLOW_ENDPOINTS,
  buildAppyflowEndpointUrl,
  parseAppyflowFilingDetailsResponse,
  parseAppyflowFilingFrequencyResponse,
  parseAppyflowHsnResponse,
  parseAppyflowVerifyGstResponse,
} from '../domain/appyflowProtocol.ts';
import type {
  GstnLiveLookupResult,
  GstrFilingDetailsResult,
  GstrFilingFrequencyResult,
  HsnLookupResult,
} from '../domain/types.ts';

const DEFAULT_TIMEOUT_MS = 15_000;

interface AppyflowRuntimeConfig {
  baseUrl: string;
  keySecret: string;
  timeoutMs: number;
  missingEnvVars: string[];
}

function readAppyflowConfig(): AppyflowRuntimeConfig {
  const baseUrl = process.env.APPYFLOW_API_BASE_URL?.trim() || APPYFLOW_DEFAULT_BASE_URL;
  const keySecret = process.env.APPYFLOW_KEY_SECRET?.trim() ?? '';
  const missingEnvVars: string[] = [];
  if (!keySecret) {
    missingEnvVars.push('APPYFLOW_KEY_SECRET');
  }

  const parsedTimeout = Number(process.env.APPYFLOW_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 1000 && parsedTimeout <= 30_000
      ? parsedTimeout
      : DEFAULT_TIMEOUT_MS;

  return {
    baseUrl,
    keySecret,
    timeoutMs,
    missingEnvVars,
  };
}

export function getAppyflowConfigStatus(): {
  configured: boolean;
  endpointHost?: string;
  missingEnvVars: string[];
} {
  const cfg = readAppyflowConfig();
  let endpointHost: string | undefined;
  try {
    endpointHost = new URL(cfg.baseUrl).host;
  } catch {
    endpointHost = undefined;
  }
  return {
    configured: cfg.missingEnvVars.length === 0,
    endpointHost,
    missingEnvVars: cfg.missingEnvVars,
  };
}

async function postAppyflowJson(
  cfg: AppyflowRuntimeConfig,
  endpointPath: (typeof APPYFLOW_ENDPOINTS)[keyof typeof APPYFLOW_ENDPOINTS],
  payload: Record<string, string>,
): Promise<{
  ok: boolean;
  httpStatus?: number;
  json?: unknown;
  errorCode?: string;
  errorMessage?: string;
}> {
  let targetUrl: string;
  try {
    targetUrl = buildAppyflowEndpointUrl(cfg.baseUrl, endpointPath);
  } catch (err) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'CONFIG_VALIDATION_ERROR',
      errorMessage: err instanceof Error ? err.message : 'Invalid Appyflow API base URL.',
    };
  }

  try {
    // Always use POST JSON body so key_secret is never placed in URL query strings or proxy logs.
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      redirect: 'error',
      body: JSON.stringify({
        key_secret: cfg.keySecret,
        ...payload,
      }),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });

    const rawText = (await response.text()).replace(/^\uFEFF/, '');
    let parsedJson: unknown = null;
    if (rawText.trim()) {
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        parsedJson = null;
      }
    }

    if (parsedJson === null) {
      const ct = response.headers.get('content-type') ?? 'unknown';
      console.warn(
        `[Appyflow] Non-JSON response from ${targetUrl} (HTTP ${response.status}, CT=${ct}, len=${rawText.length})`,
      );
      return {
        ok: false,
        httpStatus: response.status,
        errorCode: 'NON_JSON_RESPONSE',
        errorMessage: `Appyflow GST API returned an unexpected non-JSON response (HTTP ${response.status}).`,
      };
    }

    return {
      ok: response.ok,
      httpStatus: response.status,
      json: parsedJson,
    };
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      httpStatus: isTimeout ? 408 : 503,
      errorCode: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
      errorMessage: isTimeout
        ? 'Appyflow GST API timed out after 15 seconds.'
        : err instanceof Error
          ? `Unable to reach Appyflow GST API: ${err.message}`
          : 'Unable to reach Appyflow GST API.',
    };
  }
}

/**
 * 1. Appyflow GST Verification: POST https://appyflow.in/api/verifyGST
 */
export async function verifyGstViaAppyflow(rawGstin: string): Promise<GstnLiveLookupResult> {
  const gstin = rawGstin.trim().toUpperCase();
  const checkedAtIso = new Date().toISOString();
  const cfg = readAppyflowConfig();
  const endpointPath = APPYFLOW_ENDPOINTS.verifyGst;

  if (cfg.missingEnvVars.length > 0) {
    return {
      status: 'NOT_CONFIGURED',
      provider: 'APPYFLOW',
      httpStatus: 412,
      message:
        'Appyflow GST API key_secret is not configured on the server. Add APPYFLOW_KEY_SECRET in Settings → Secrets to enable live GST verification.',
      endpointPath,
      checkedAtIso,
      missingEnvVars: [...cfg.missingEnvVars],
    };
  }

  const res = await postAppyflowJson(cfg, endpointPath, { gstNo: gstin });
  if (res.errorCode) {
    return {
      status: 'GATEWAY_ERROR',
      provider: 'APPYFLOW',
      httpStatus: res.httpStatus,
      errorCode: res.errorCode,
      message: res.errorMessage ?? 'Appyflow GST verification failed.',
      endpointPath,
      checkedAtIso,
    };
  }

  const parsed = parseAppyflowVerifyGstResponse(res.json, gstin);
  if (res.ok && parsed.ok && parsed.taxpayer) {
    if (parsed.isSandboxSample || parsed.gstinMismatch) {
      const sampleLabel = parsed.returnedGstin
        ? `${parsed.returnedGstin} (${parsed.taxpayer.tradeName || parsed.taxpayer.legalName})`
        : parsed.taxpayer.tradeName || 'sandbox sample';
      return {
        status: 'SANDBOX_SAMPLE',
        provider: 'APPYFLOW',
        httpStatus: res.httpStatus,
        errorCode: parsed.gstinMismatch
          ? 'APPYFLOW_SANDBOX_GSTIN_MISMATCH'
          : 'APPYFLOW_SANDBOX_MODE',
        requestedGstin: gstin,
        returnedGstin: parsed.returnedGstin,
        providerMessage: parsed.providerMessage,
        message: parsed.gstinMismatch
          ? `Appyflow returned its fixed sandbox sample (${sampleLabel}) instead of ${gstin}. Free sandbox keys return the same sample company for every GSTIN; paid Appyflow credits are required for live taxpayer data.`
          : `Appyflow responded in free sandbox mode for ${gstin}. Paid Appyflow credits are required for production live GST taxpayer verification.`,
        endpointPath,
        checkedAtIso,
      };
    }

    if (!parsed.taxpayer.gstin) {
      parsed.taxpayer.gstin = gstin;
    }
    return {
      status: 'LIVE_VERIFIED',
      provider: 'APPYFLOW',
      httpStatus: res.httpStatus,
      requestedGstin: gstin,
      returnedGstin: parsed.taxpayer.gstin,
      providerMessage: parsed.providerMessage,
      message: 'Verified live via Appyflow GST Verification API.',
      endpointPath,
      checkedAtIso,
      taxpayer: parsed.taxpayer,
    };
  }

  const msg = parsed.errorMessage ?? `Appyflow returned HTTP ${res.httpStatus ?? 502}.`;
  const isNotFound =
    res.httpStatus === 404 ||
    msg.toLowerCase().includes('not found') ||
    msg.toLowerCase().includes('invalid gst');

  return {
    status: isNotFound ? 'NOT_FOUND' : 'GATEWAY_ERROR',
    provider: 'APPYFLOW',
    httpStatus: res.httpStatus,
    errorCode: `APPYFLOW_HTTP_${res.httpStatus ?? 502}`,
    message: msg,
    endpointPath,
    checkedAtIso,
  };
}

/**
 * 2. Appyflow GST Filing Details: POST https://appyflow.in/api/GST/filing-details
 */
export async function fetchGstrFilingDetailsViaAppyflow(
  rawGstin: string,
  financialYear: string,
): Promise<GstrFilingDetailsResult> {
  const gstin = rawGstin.trim().toUpperCase();
  const year = financialYear.trim();
  const checkedAtIso = new Date().toISOString();
  const cfg = readAppyflowConfig();
  const endpointPath = APPYFLOW_ENDPOINTS.filingDetails;

  if (cfg.missingEnvVars.length > 0) {
    return {
      status: 'NOT_CONFIGURED',
      provider: 'APPYFLOW',
      gstin,
      financialYear: year,
      endpointPath,
      httpStatus: 412,
      message:
        'Appyflow GSTR Filing Details API requires server secret APPYFLOW_KEY_SECRET in Settings → Secrets.',
      checkedAtIso,
      missingEnvVars: [...cfg.missingEnvVars],
      filings: [],
    };
  }

  const res = await postAppyflowJson(cfg, endpointPath, { gstNo: gstin, year });
  if (res.errorCode) {
    return {
      status: 'GATEWAY_ERROR',
      provider: 'APPYFLOW',
      gstin,
      financialYear: year,
      endpointPath,
      httpStatus: res.httpStatus,
      message: res.errorMessage ?? 'Unable to fetch GSTR filing details.',
      checkedAtIso,
      filings: [],
    };
  }

  const parsed = parseAppyflowFilingDetailsResponse(res.json);
  if (res.ok && parsed.ok) {
    return {
      status: 'LIVE_VERIFIED',
      provider: 'APPYFLOW',
      gstin,
      financialYear: year,
      endpointPath,
      httpStatus: res.httpStatus,
      message: `Loaded ${parsed.filings.length} GSTR filing record(s) for FY ${year}.`,
      checkedAtIso,
      filings: parsed.filings,
    };
  }

  const msg = parsed.errorMessage ?? `Appyflow returned HTTP ${res.httpStatus ?? 502}.`;
  return {
    status: res.httpStatus === 404 || msg.toLowerCase().includes('not found') ? 'NOT_FOUND' : 'GATEWAY_ERROR',
    provider: 'APPYFLOW',
    gstin,
    financialYear: year,
    endpointPath,
    httpStatus: res.httpStatus,
    message: msg,
    checkedAtIso,
    filings: [],
  };
}

/**
 * 3. Appyflow GST Filing Frequency (M/Q): POST https://appyflow.in/api/GST/filing-frequency
 */
export async function fetchGstrFilingFrequencyViaAppyflow(
  rawGstin: string,
  financialYear: string,
): Promise<GstrFilingFrequencyResult> {
  const gstin = rawGstin.trim().toUpperCase();
  const year = financialYear.trim();
  const checkedAtIso = new Date().toISOString();
  const cfg = readAppyflowConfig();
  const endpointPath = APPYFLOW_ENDPOINTS.filingFrequency;

  if (cfg.missingEnvVars.length > 0) {
    return {
      status: 'NOT_CONFIGURED',
      provider: 'APPYFLOW',
      gstin,
      financialYear: year,
      endpointPath,
      httpStatus: 412,
      message:
        'Appyflow GSTR Filing Frequency (M/Q) API requires server secret APPYFLOW_KEY_SECRET in Settings → Secrets.',
      checkedAtIso,
      missingEnvVars: [...cfg.missingEnvVars],
      quarters: [],
    };
  }

  const res = await postAppyflowJson(cfg, endpointPath, { gstNo: gstin, year });
  if (res.errorCode) {
    return {
      status: 'GATEWAY_ERROR',
      provider: 'APPYFLOW',
      gstin,
      financialYear: year,
      endpointPath,
      httpStatus: res.httpStatus,
      message: res.errorMessage ?? 'Unable to fetch GSTR filing frequency.',
      checkedAtIso,
      quarters: [],
    };
  }

  const parsed = parseAppyflowFilingFrequencyResponse(res.json);
  if (res.ok && parsed.ok) {
    return {
      status: 'LIVE_VERIFIED',
      provider: 'APPYFLOW',
      gstin,
      financialYear: year,
      endpointPath,
      httpStatus: res.httpStatus,
      message: `Loaded quarterly M/Q filing preferences for FY ${year}.`,
      checkedAtIso,
      quarters: parsed.quarters,
    };
  }

  const msg = parsed.errorMessage ?? `Appyflow returned HTTP ${res.httpStatus ?? 502}.`;
  return {
    status: res.httpStatus === 404 || msg.toLowerCase().includes('not found') ? 'NOT_FOUND' : 'GATEWAY_ERROR',
    provider: 'APPYFLOW',
    gstin,
    financialYear: year,
    endpointPath,
    httpStatus: res.httpStatus,
    message: msg,
    checkedAtIso,
    quarters: [],
  };
}

/**
 * 4. Appyflow HSN / SAC Code Details: POST https://appyflow.in/api/hsn_code_details
 */
export async function lookupHsnCodeViaAppyflow(rawHsnCode: string): Promise<HsnLookupResult> {
  const hsnCode = rawHsnCode.trim();
  const checkedAtIso = new Date().toISOString();
  const cfg = readAppyflowConfig();
  const endpointPath = APPYFLOW_ENDPOINTS.hsnCodeDetails;

  if (cfg.missingEnvVars.length > 0) {
    return {
      status: 'NOT_CONFIGURED',
      provider: 'APPYFLOW',
      hsnCode,
      endpointPath,
      httpStatus: 412,
      message:
        'Appyflow HSN / SAC Code API requires server secret APPYFLOW_KEY_SECRET in Settings → Secrets.',
      checkedAtIso,
      missingEnvVars: [...cfg.missingEnvVars],
    };
  }

  const res = await postAppyflowJson(cfg, endpointPath, { hsn_code: hsnCode });
  if (res.errorCode) {
    return {
      status: 'GATEWAY_ERROR',
      provider: 'APPYFLOW',
      hsnCode,
      endpointPath,
      httpStatus: res.httpStatus,
      message: res.errorMessage ?? 'Unable to fetch HSN / SAC details.',
      checkedAtIso,
    };
  }

  const parsed = parseAppyflowHsnResponse(res.json);
  if (res.ok && parsed.ok && parsed.details) {
    return {
      status: 'LIVE_VERIFIED',
      provider: 'APPYFLOW',
      hsnCode: parsed.details.hsnCode,
      endpointPath,
      httpStatus: res.httpStatus,
      message: `Loaded live ${parsed.details.codeType} tax rate details for code ${parsed.details.hsnCode}.`,
      checkedAtIso,
      details: parsed.details,
    };
  }

  const msg = parsed.errorMessage ?? `Appyflow returned HTTP ${res.httpStatus ?? 502}.`;
  return {
    status: res.httpStatus === 404 || msg.toLowerCase().includes('not found') ? 'NOT_FOUND' : 'GATEWAY_ERROR',
    provider: 'APPYFLOW',
    hsnCode,
    endpointPath,
    httpStatus: res.httpStatus,
    message: msg,
    checkedAtIso,
  };
}
