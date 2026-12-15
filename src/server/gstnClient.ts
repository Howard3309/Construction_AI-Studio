import {
  buildGstnApiUri,
  buildGstnHeaders,
  describeGstnHttpStatus,
  normalizeGstnTaxpayerPayload,
  parseGstnResponseEnvelope,
} from '../domain/gstnProtocol.ts';
import type { GstLiveProvider, GstnGatewayStatus, GstnLiveLookupResult } from '../domain/types.ts';
import { getAppyflowConfigStatus, verifyGstViaAppyflow } from './appyflowClient.ts';

const REQUIRED_GSTN_ENV_VARS = [
  'GSTN_API_BASE_URL',
  'GSTN_CLIENT_ID',
  'GSTN_CLIENT_SECRET',
  'GSTN_USERNAME',
  'GSTN_AUTH_TOKEN',
] as const;

const DEFAULT_GSTN_VERSION = 'v0.1';
const DEFAULT_GSTN_TIMEOUT_MS = 15_000; // Per GSTN HTTP 408 15-second processing window

interface GstnRuntimeConfig {
  baseUrl: string;
  version: string;
  clientId: string;
  clientSecret: string;
  username: string;
  authToken: string;
  ekKey?: Buffer;
  invalidEkConfig?: boolean;
  timeoutMs: number;
  missingEnvVars: string[];
}

function readGstnRuntimeConfig(): GstnRuntimeConfig {
  const baseUrl = process.env.GSTN_API_BASE_URL?.trim() ?? '';
  const version = process.env.GSTN_API_VERSION?.trim() || DEFAULT_GSTN_VERSION;
  const clientId = process.env.GSTN_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.GSTN_CLIENT_SECRET?.trim() ?? '';
  const username = process.env.GSTN_USERNAME?.trim() ?? '';
  const authToken = process.env.GSTN_AUTH_TOKEN?.trim() ?? '';

  const missingEnvVars: string[] = [];
  if (!baseUrl) missingEnvVars.push('GSTN_API_BASE_URL');
  if (!clientId) missingEnvVars.push('GSTN_CLIENT_ID');
  if (!clientSecret) missingEnvVars.push('GSTN_CLIENT_SECRET');
  if (!username) missingEnvVars.push('GSTN_USERNAME');
  if (!authToken) missingEnvVars.push('GSTN_AUTH_TOKEN');

  let ekKey: Buffer | undefined;
  let invalidEkConfig = false;
  const rawEk = process.env.GSTN_SESSION_EK?.trim();
  if (rawEk) {
    const decoded = Buffer.from(rawEk, 'base64');
    if (decoded.length === 32) {
      ekKey = decoded;
    } else {
      invalidEkConfig = true;
    }
  }

  const parsedTimeout = Number(process.env.GSTN_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 1000 && parsedTimeout <= 30_000
      ? parsedTimeout
      : DEFAULT_GSTN_TIMEOUT_MS;

  return {
    baseUrl,
    version,
    clientId,
    clientSecret,
    username,
    authToken,
    ekKey,
    invalidEkConfig,
    timeoutMs,
    missingEnvVars,
  };
}

/**
 * Returns non-sensitive GST gateway readiness metadata (Appyflow + Direct GSTN) for authenticated clients.
 * Never returns client secrets, auth tokens, or session encryption keys.
 */
export function getGstnGatewayStatus(): GstnGatewayStatus {
  const cfg = readGstnRuntimeConfig();
  const appyflow = getAppyflowConfigStatus();
  let endpointHost: string | undefined;
  if (cfg.baseUrl) {
    try {
      endpointHost = new URL(cfg.baseUrl).host;
    } catch {
      endpointHost = undefined;
    }
  }

  const gstnDirectConfigured = cfg.missingEnvVars.length === 0;
  const activeProvider: GstLiveProvider = appyflow.configured
    ? 'APPYFLOW'
    : gstnDirectConfigured
      ? 'GSTN_DIRECT'
      : 'NONE';

  return {
    configured: appyflow.configured || gstnDirectConfigured,
    activeProvider,
    appyflowConfigured: appyflow.configured,
    appyflowHost: appyflow.endpointHost,
    gstnDirectConfigured,
    protocolVersion: cfg.version,
    endpointHost: appyflow.configured ? appyflow.endpointHost : endpointHost,
    missingEnvVars: appyflow.configured ? [] : ['APPYFLOW_KEY_SECRET', ...cfg.missingEnvVars],
  };
}

/**
 * Executes live taxpayer GSTIN verification using whichever server-configured provider is active:
 *   1. Appyflow GST Verification API (`POST https://appyflow.in/api/verifyGST`) when `APPYFLOW_KEY_SECRET` is set
 *   2. Direct GSTN Public API (`GET /{version}/search?action=TP&gstin={gstin}`) when `GSTN_*` vars are set
 *
 * When neither provider's credentials are configured, returns an honest NOT_CONFIGURED
 * result (HTTP 412 precondition) without fabricating any government portal data.
 */
export async function lookupTaxpayerByGstin(rawGstin: string): Promise<GstnLiveLookupResult> {
  const gstin = rawGstin.trim().toUpperCase();
  const checkedAtIso = new Date().toISOString();

  // Prefer Appyflow when APPYFLOW_KEY_SECRET is configured
  const appyflowStatus = getAppyflowConfigStatus();
  if (appyflowStatus.configured) {
    return verifyGstViaAppyflow(gstin);
  }

  const cfg = readGstnRuntimeConfig();
  const endpointPath = `/${cfg.version}/search?action=TP&gstin=${encodeURIComponent(gstin)}`;

  if (cfg.missingEnvVars.length > 0) {
    return {
      status: 'NOT_CONFIGURED',
      provider: 'NONE',
      httpStatus: 412,
      message:
        'Live GST verification credentials are not configured on the server. Add APPYFLOW_KEY_SECRET (Appyflow GST/HSN API) or direct GSTN/GSP gateway variables in Settings → Secrets.',
      endpointPath: `/api/verifyGST (Appyflow) | ${endpointPath} (GSTN)`,
      checkedAtIso,
      missingEnvVars: ['APPYFLOW_KEY_SECRET', ...cfg.missingEnvVars],
    };
  }

  if (cfg.invalidEkConfig) {
    return {
      status: 'GATEWAY_ERROR',
      provider: 'GSTN_DIRECT',
      httpStatus: 400,
      errorCode: 'INVALID_SESSION_EK',
      message: 'GSTN_SESSION_EK must decode to an exact 32-byte Base64 AES-256 key.',
      endpointPath,
      checkedAtIso,
    };
  }

  let targetUri: string;
  let headers: Record<string, string>;
  try {
    targetUri = buildGstnApiUri({
      baseUrl: cfg.baseUrl,
      version: cfg.version,
      moduleName: 'search',
      method: 'GET',
      queryParams: {
        action: 'TP',
        gstin,
      },
    });
    headers = buildGstnHeaders({
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      username: cfg.username,
      authToken: cfg.authToken,
    });
  } catch (err) {
    return {
      status: 'GATEWAY_ERROR',
      provider: 'GSTN_DIRECT',
      httpStatus: 400,
      errorCode: 'CONFIG_VALIDATION_ERROR',
      message:
        err instanceof Error
          ? err.message
          : 'Invalid GSTN Public API gateway URL or mandatory header configuration.',
      endpointPath,
      checkedAtIso,
    };
  }

  try {
    const response = await fetch(targetUri, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });

    const httpStatus = response.status;
    const rawText = await response.text();
    let parsedJson: unknown = null;
    if (rawText.trim()) {
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        parsedJson = null;
      }
    }

    const envelope = parseGstnResponseEnvelope<Record<string, unknown>>(parsedJson, {
      ekKey: cfg.ekKey,
    });

    if (response.ok && envelope.ok && envelope.payload) {
      const taxpayer = normalizeGstnTaxpayerPayload(envelope.payload);
      if (taxpayer.gstin && taxpayer.gstin.toUpperCase() !== gstin) {
        return {
          status: 'GATEWAY_ERROR',
          provider: 'GSTN_DIRECT',
          httpStatus,
          errorCode: 'GSTIN_MISMATCH',
          message: `GSTN gateway returned taxpayer record for ${taxpayer.gstin} instead of requested GSTIN ${gstin}.`,
          endpointPath,
          checkedAtIso,
        };
      }
      if (!taxpayer.gstin) {
        taxpayer.gstin = gstin;
      }
      return {
        status: 'LIVE_VERIFIED',
        provider: 'GSTN_DIRECT',
        httpStatus,
        message: describeGstnHttpStatus(httpStatus),
        endpointPath,
        checkedAtIso,
        taxpayer,
      };
    }

    const errorCode = envelope.errorCode ?? `HTTP_${httpStatus}`;
    const isNotFound =
      httpStatus === 404 ||
      errorCode === 'SWEB_9035' ||
      errorCode === 'RTN_24' ||
      (envelope.errorMessage ?? '').toLowerCase().includes('no records found');

    return {
      status: isNotFound ? 'NOT_FOUND' : 'GATEWAY_ERROR',
      provider: 'GSTN_DIRECT',
      httpStatus,
      errorCode,
      message: envelope.errorMessage ?? describeGstnHttpStatus(httpStatus),
      endpointPath,
      checkedAtIso,
    };
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    if (isTimeout) {
      return {
        status: 'GATEWAY_ERROR',
        provider: 'GSTN_DIRECT',
        httpStatus: 408,
        errorCode: 'TIMEOUT',
        message: describeGstnHttpStatus(408),
        endpointPath,
        checkedAtIso,
      };
    }

    return {
      status: 'GATEWAY_ERROR',
      provider: 'GSTN_DIRECT',
      httpStatus: 503,
      errorCode: 'NETWORK_ERROR',
      message:
        err instanceof Error
          ? `Unable to reach configured GSTN/GSP gateway: ${err.message}`
          : describeGstnHttpStatus(503),
      endpointPath,
      checkedAtIso,
    };
  }
}

export { REQUIRED_GSTN_ENV_VARS };
