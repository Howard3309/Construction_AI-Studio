import crypto from 'node:crypto';
import type { GstnLiveTaxpayerProfile } from './types.ts';

/**
 * Official GSTN Public API HTTP Status Code descriptions per GST Developer Portal specification.
 */
export const GSTN_HTTP_STATUS_MESSAGES: Readonly<Record<number, string>> = {
  200: 'Successful response from GST System.',
  202: 'Request accepted for asynchronous GST System processing (token returned).',
  400: 'Bad Request — GST System rejected the input parameters or payload.',
  401: 'Unauthorized — GSTN access denied by role-based access control or GSTIN scope.',
  403: 'Forbidden — GSTN auth-token is expired or invalid.',
  404: 'Not Found — Requested GSTIN taxpayer or GST API endpoint was not found.',
  405: 'Method Not Allowed — Requested HTTP method is not supported by GST System.',
  408: 'Request Timeout — GST System exceeded the 15-second processing window.',
  412: 'Precondition Failed — One or more mandatory GSTN request headers are missing.',
  415: 'Unsupported Media Type — Document MIME type or Content-Type is not allowed by GSTN.',
  500: 'GST System Internal Exception — Upstream GSTN service failed to process the request.',
  503: 'Service Unavailable — GST System is under maintenance or overloaded.',
};

export const GSTN_ALLOWED_FILE_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;

export type GstnAllowedFileMimeType = (typeof GSTN_ALLOWED_FILE_MIME_TYPES)[number];

export type GstnHttpMethod = 'GET' | 'POST' | 'PUT';

export interface GstnHeaderCredentials {
  clientId: string;
  clientSecret: string;
  username: string;
  authToken: string;
}

export interface GstnEncryptedPayloadReq2 {
  action: string;
  data: string;
  hmac: string;
}

export interface GstnFilePayloadReq3 {
  action: string;
  doc_ty: string;
  doc_ct: GstnAllowedFileMimeType;
  hash: string;
  data: string;
}

export interface GstnParsedEnvelope<T = Record<string, unknown>> {
  ok: boolean;
  statusCode: string;
  payload?: T;
  rek?: string;
  hmac?: string;
  hmacVerified?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

const VERSION_REGEX = /^v[0-9]+\.[0-9]+$/;
const MODULE_REGEX = /^[a-z][a-z0-9-]{1,40}$/;

function isPrivateIpv4Octets(a: number, b: number): boolean {
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // Carrier-Grade NAT (RFC 6598)
  if (a === 169 && b === 254) return true; // Link-local / Cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '::' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  // Standard dotted-quad IPv4
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    return isPrivateIpv4Octets(Number(ipv4Match[1]), Number(ipv4Match[2]));
  }

  // IPv4-mapped IPv6 in dotted form (e.g. ::ffff:127.0.0.1) or canonical hex form (e.g. ::ffff:7f00:1)
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice('::ffff:'.length);
    const mappedDot = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tail);
    if (mappedDot) {
      return isPrivateIpv4Octets(Number(mappedDot[1]), Number(mappedDot[2]));
    }
    const mappedHex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      return isPrivateIpv4Octets(a, b);
    }
    return true; // Reject malformed ::ffff: forms conservatively
  }

  // IPv6 Unique Local (fc00::/7 -> fc.. / fd..) and Link-Local (fe80::/10 -> fe80..febf)
  if (lower.includes(':')) {
    const firstGroup = lower.split(':')[0] ?? '';
    if (/^f[cd][0-9a-f]{2}$/.test(firstGroup)) return true;
    if (/^fe[89ab][0-9a-f]$/.test(firstGroup)) return true;
  }

  return false;
}

/**
 * Builds a specification-compliant GSTN Public API URI:
 *   https://{domain-name}/v{X.Y}/{mod-name}?action={action}&...
 *
 * Enforces HTTPS in production, lowercase version (`vX.Y`), lowercase module noun,
 * disallows DELETE, and blocks loopback/private/link-local metadata addresses.
 */
export function buildGstnApiUri(params: {
  baseUrl: string;
  version: string;
  moduleName: string;
  method?: string;
  queryParams?: Record<string, string>;
  allowHttpInNonProd?: boolean;
}): string {
  const method = (params.method ?? 'GET').toUpperCase();
  if (method === 'DELETE' || (method !== 'GET' && method !== 'POST' && method !== 'PUT')) {
    throw new Error(`HTTP method '${method}' is not allowed by the GSTN Public API specification.`);
  }

  let parsed: URL;
  try {
    parsed = new URL(params.baseUrl.trim());
  } catch {
    throw new Error('GSTN_API_BASE_URL must be a valid absolute URL.');
  }

  const allowHttp = params.allowHttpInNonProd ?? process.env.NODE_ENV !== 'production';
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    throw new Error('GSTN Public API requires HTTPS in production environments.');
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error('GSTN_API_BASE_URL cannot target loopback, private, or link-local hosts.');
  }

  const version = params.version.trim();
  if (!VERSION_REGEX.test(version)) {
    throw new Error(`GSTN API version '${version}' must follow lowercase vX.Y format (e.g. v0.1).`);
  }

  const mod = params.moduleName.trim();
  if (!MODULE_REGEX.test(mod)) {
    throw new Error(`GSTN API module '${mod}' must be a lowercase noun (e.g. search, return).`);
  }

  const basePath = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = `${basePath}/${version}/${mod}`;
  parsed.search = '';

  if (params.queryParams) {
    for (const [key, val] of Object.entries(params.queryParams)) {
      parsed.searchParams.set(key, val);
    }
  }

  return parsed.toString();
}

/**
 * Constructs mandatory GSTN REST request headers per specification:
 * clientid, client-secret, username, auth-token (enforcing <= 8KB per field).
 */
export function buildGstnHeaders(
  creds: GstnHeaderCredentials,
  extraHeaders?: Record<string, string>,
): Record<string, string> {
  const required: Array<[keyof GstnHeaderCredentials, string]> = [
    ['clientId', 'clientid'],
    ['clientSecret', 'client-secret'],
    ['username', 'username'],
    ['authToken', 'auth-token'],
  ];

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  for (const [prop, headerName] of required) {
    const value = creds[prop]?.trim();
    if (!value) {
      throw new Error(`Missing mandatory GSTN request header '${headerName}' (HTTP 412).`);
    }
    headers[headerName] = value;
  }

  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers[k] = v;
    }
  }

  const entries = Object.entries(headers);
  if (entries.length > 100) {
    throw new Error('GSTN HTTP headers cannot exceed 100 fields per message.');
  }
  for (const [k, v] of entries) {
    if (Buffer.byteLength(v, 'utf8') > 8192) {
      throw new Error(`GSTN HTTP header '${k}' exceeds the 8kB field limit.`);
    }
  }

  return headers;
}

/**
 * Computes HMAC-SHA256 of Base64-encoded data using the 32-byte GSTN session EK.
 */
export function computeGstnHmac(base64Data: string, ekKey: Buffer): string {
  if (ekKey.length !== 32) {
    throw new Error('GSTN Encryption Key (EK) must be exactly 32 bytes (AES-256).');
  }
  return crypto.createHmac('sha256', ekKey).update(base64Data, 'utf8').digest('base64');
}

export function verifyGstnHmac(base64Data: string, expectedHmacBase64: string, ekKey: Buffer): boolean {
  const computed = computeGstnHmac(base64Data, ekKey);
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(expectedHmacBase64.trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * REQ2: Encrypts a JSON payload per GSTN specification:
 *   1. Base64-encode UTF-8 JSON string
 *   2. Compute HMAC-SHA256 of the Base64 string using EK
 *   3. Encrypt the Base64 string using AES-256-ECB (PKCS5/PKCS7 padding) with EK
 */
export function encryptGstnPayloadReq2(
  action: string,
  payloadObj: Record<string, unknown>,
  ekKey: Buffer,
): GstnEncryptedPayloadReq2 {
  if (ekKey.length !== 32) {
    throw new Error('GSTN Encryption Key (EK) must be exactly 32 bytes for AES-256.');
  }
  const jsonText = JSON.stringify(payloadObj);
  const base64Json = Buffer.from(jsonText, 'utf8').toString('base64');
  const hmac = computeGstnHmac(base64Json, ekKey);

  const cipher = crypto.createCipheriv('aes-256-ecb', ekKey, null);
  cipher.setAutoPadding(true);
  const encrypted = Buffer.concat([cipher.update(base64Json, 'utf8'), cipher.final()]).toString(
    'base64',
  );

  return {
    action: action.trim(),
    data: encrypted,
    hmac,
  };
}

/**
 * Decrypts a GSTN AES-256-ECB encrypted Base64 payload string using EK and optionally verifies HMAC.
 */
export function decryptGstnPayload<T = Record<string, unknown>>(
  encryptedBase64: string,
  ekKey: Buffer,
  expectedHmac?: string,
): T {
  if (ekKey.length !== 32) {
    throw new Error('GSTN Encryption Key (EK) must be exactly 32 bytes for AES-256.');
  }
  const decipher = crypto.createDecipheriv('aes-256-ecb', ekKey, null);
  decipher.setAutoPadding(true);
  const base64Json = Buffer.concat([
    decipher.update(Buffer.from(encryptedBase64, 'base64')),
    decipher.final(),
  ]).toString('utf8');

  if (expectedHmac && !verifyGstnHmac(base64Json, expectedHmac, ekKey)) {
    throw new Error('GSTN payload HMAC-SHA256 integrity verification failed.');
  }

  const jsonText = Buffer.from(base64Json, 'base64').toString('utf8');
  return JSON.parse(jsonText) as T;
}

/**
 * REQ3: Constructs an unencrypted GSTN document upload payload (preserves GSTN anti-virus inspection):
 *   Base64-encodes file -> computes SHA-256 hash of Base64 data -> validates allowed MIME type.
 */
export function buildGstnFilePayloadReq3(input: {
  action: string;
  docType: string;
  contentType: string;
  fileBytes: Buffer;
}): GstnFilePayloadReq3 {
  if (!GSTN_ALLOWED_FILE_MIME_TYPES.includes(input.contentType as GstnAllowedFileMimeType)) {
    throw new Error(
      `Unsupported GSTN document MIME type '${input.contentType}' (HTTP 415). Allowed: ${GSTN_ALLOWED_FILE_MIME_TYPES.join(', ')}.`,
    );
  }
  const base64Data = input.fileBytes.toString('base64');
  const hash = crypto.createHash('sha256').update(base64Data, 'utf8').digest('hex');

  return {
    action: input.action.trim(),
    doc_ty: input.docType.trim().toUpperCase(),
    doc_ct: input.contentType as GstnAllowedFileMimeType,
    hash,
    data: base64Data,
  };
}

/**
 * Parses GSTN Public API response envelopes:
 * - RES3 Error Payload: { status_cd: "0", error: { error_cd, message } }
 * - RES7 Base64 Payload: { status_cd: "1", data: "<base64 JSON>", rek, hmac }
 */
export function parseGstnResponseEnvelope<T = Record<string, unknown>>(
  rawBody: unknown,
  options?: { ekKey?: Buffer },
): GstnParsedEnvelope<T> {
  if (!rawBody || typeof rawBody !== 'object') {
    return {
      ok: false,
      statusCode: '0',
      errorCode: 'INVALID_ENVELOPE',
      errorMessage: 'GST System returned a non-JSON or empty response body.',
    };
  }

  const body = rawBody as Record<string, unknown>;
  const statusCode = String(body.status_cd ?? '').trim();

  // RES3 Error Envelope
  if (statusCode === '0' || body.error) {
    const errObj =
      body.error && typeof body.error === 'object'
        ? (body.error as Record<string, unknown>)
        : undefined;
    return {
      ok: false,
      statusCode: statusCode || '0',
      errorCode: typeof errObj?.error_cd === 'string' ? errObj.error_cd : 'GSTN_ERROR',
      errorMessage:
        typeof errObj?.message === 'string'
          ? errObj.message
          : 'GST System returned an unspecified error response.',
    };
  }

  // RES7 Base64-Encoded Data Envelope
  const rawData = typeof body.data === 'string' ? body.data.trim() : '';
  if (!rawData) {
    return {
      ok: false,
      statusCode: statusCode || '0',
      errorCode: 'EMPTY_DATA',
      errorMessage: 'GST System response did not include a Base64 data payload.',
    };
  }

  const rek = typeof body.rek === 'string' ? body.rek : undefined;
  const hmac = typeof body.hmac === 'string' && body.hmac.trim() ? body.hmac.trim() : undefined;
  let hmacVerified: boolean | undefined;

  if (options?.ekKey) {
    if (!hmac) {
      return {
        ok: false,
        statusCode: '0',
        errorCode: 'MISSING_HMAC',
        errorMessage: 'GST System response omitted required HMAC-SHA256 signature.',
        hmacVerified: false,
      };
    }
    hmacVerified = verifyGstnHmac(rawData, hmac, options.ekKey);
    if (!hmacVerified) {
      return {
        ok: false,
        statusCode: '0',
        errorCode: 'HMAC_MISMATCH',
        errorMessage: 'GST System response HMAC-SHA256 signature verification failed.',
        hmacVerified: false,
      };
    }
  }

  try {
    // Support both Base64-encoded JSON (RES7 spec) and direct JSON string fallback
    const decodedText = rawData.startsWith('{')
      ? rawData
      : Buffer.from(rawData, 'base64').toString('utf8');
    const parsed = JSON.parse(decodedText) as T;
    return {
      ok: true,
      statusCode: statusCode || '1',
      payload: parsed,
      rek,
      hmac,
      hmacVerified,
    };
  } catch {
    return {
      ok: false,
      statusCode: '0',
      errorCode: 'DECODE_FAILED',
      errorMessage: 'Unable to Base64-decode and parse GST System response payload JSON.',
    };
  }
}

function formatAddressObj(addr: Record<string, unknown>): {
  formatted?: string;
  parts: NonNullable<GstnLiveTaxpayerProfile['principalAddressParts']>;
} {
  const pick = (k: string): string | undefined => {
    const v = addr[k];
    return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined;
  };

  const parts = {
    buildingNo: pick('bno'),
    floorNo: pick('flno'),
    buildingName: pick('bnm'),
    street: pick('st'),
    locality: pick('loc'),
    city: pick('city'),
    district: pick('dst'),
    state: pick('stcd'),
    pincode: pick('pncd'),
    latitude: pick('lt'),
    longitude: pick('lg'),
  };

  const ordered = [
    parts.buildingNo,
    parts.floorNo,
    parts.buildingName,
    parts.street,
    parts.locality,
    parts.city,
    parts.district,
    parts.state,
    parts.pincode,
  ].filter((p): p is string => Boolean(p));

  return {
    formatted: ordered.length > 0 ? ordered.join(', ') : undefined,
    parts,
  };
}

/**
 * Maps a decoded GSTN Public Search / Appyflow Taxpayer payload into our full typed domain profile.
 */
export function normalizeGstnTaxpayerPayload(
  raw: Record<string, unknown>,
): GstnLiveTaxpayerProfile {
  const str = (key: string): string | undefined => {
    const v = raw[key];
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
  };

  let principalPlaceNature: string | undefined;
  let principalAddress: string | undefined;
  let principalAddressParts: GstnLiveTaxpayerProfile['principalAddressParts'];

  const pradr = raw.pradr;
  if (pradr && typeof pradr === 'object') {
    const pradrObj = pradr as Record<string, unknown>;
    if (typeof pradrObj.ntr === 'string' && pradrObj.ntr.trim()) {
      principalPlaceNature = pradrObj.ntr.trim();
    }
    const addr = pradrObj.addr;
    if (addr && typeof addr === 'object') {
      const parsedAddr = formatAddressObj(addr as Record<string, unknown>);
      principalAddress = parsedAddr.formatted;
      principalAddressParts = parsedAddr.parts;
    }
  }

  const additionalPlaces: GstnLiveTaxpayerProfile['additionalPlaces'] = [];
  if (Array.isArray(raw.adadr)) {
    for (const entry of raw.adadr) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const nature = typeof e.ntr === 'string' && e.ntr.trim() ? e.ntr.trim() : undefined;
      const addrObj = e.addr && typeof e.addr === 'object' ? (e.addr as Record<string, unknown>) : null;
      const parsed = addrObj ? formatAddressObj(addrObj).formatted : undefined;
      if (parsed) {
        additionalPlaces.push({ nature, address: parsed });
      }
    }
  }

  const rawStatus = (str('sts') ?? 'Unknown').toUpperCase();
  const registrationStatus: GstnLiveTaxpayerProfile['registrationStatus'] =
    rawStatus.includes('ACTIVE')
      ? 'ACTIVE'
      : rawStatus.includes('CANCEL')
        ? 'CANCELLED'
        : rawStatus.includes('SUSPEND')
          ? 'SUSPENDED'
          : 'UNKNOWN';

  const nba = Array.isArray(raw.nba)
    ? raw.nba.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  return {
    gstin: str('gstin') ?? '',
    legalName: str('lgnm') ?? 'Not Provided',
    tradeName: str('tradeNam') ?? str('lgnm') ?? 'Not Provided',
    panNumber: str('panNo'),
    registrationStatus,
    registrationStatusRaw: str('sts') ?? 'Unknown',
    constitution: str('ctb') ?? 'Not Provided',
    taxpayerType: str('dty') ?? 'Regular',
    registrationDate: str('rgdt'),
    cancellationDate: str('cxdt'),
    lastUpdated: str('lstupdt'),
    stateJurisdiction: str('stj'),
    stateJurisdictionCode: str('stjCd'),
    centralJurisdiction: str('ctj'),
    centralJurisdictionCode: str('ctjCd'),
    principalPlaceNature,
    principalAddress,
    principalAddressParts,
    additionalPlaces,
    natureOfBusiness: nba,
  };
}

export function describeGstnHttpStatus(httpStatus: number): string {
  return (
    GSTN_HTTP_STATUS_MESSAGES[httpStatus] ??
    `GST System returned HTTP status ${httpStatus}.`
  );
}
