import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;
let cachedProjectId: string | null | undefined = undefined;

export interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

function getConfiguredFirebaseProjectId(): string | null {
  if (cachedProjectId !== undefined) return cachedProjectId;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: unknown };
    cachedProjectId =
      typeof parsed.projectId === 'string' && parsed.projectId.trim()
        ? parsed.projectId.trim()
        : null;
  } catch {
    cachedProjectId = null;
  }
  return cachedProjectId;
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && now < certCache.expiresAtMs) {
    return certCache.certs;
  }

  const response = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
    method: 'GET',
    redirect: 'error',
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch Firebase public signing certificates (${response.status}).`);
  }

  const certs = (await response.json()) as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), 86400) : 3600;

  certCache = {
    certs,
    expiresAtMs: now + Math.max(60, maxAgeSeconds) * 1000,
  };
  return certs;
}

function base64UrlDecodeToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padding = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padding), 'base64');
}

/**
 * Verifies a Firebase Auth ID token (RS256 JWT) using Google's public x509 certificates.
 * Requires zero firebase-admin IAM permissions and runs natively via node:crypto.
 */
export async function verifyFirebaseIdToken(
  idToken: string,
): Promise<VerifiedFirebaseToken | null> {
  const projectId = getConfiguredFirebaseProjectId();
  if (!projectId) return null;

  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  let header: { alg?: unknown; kid?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(base64UrlDecodeToBuffer(headerB64).toString('utf8')) as {
      alg?: unknown;
      kid?: unknown;
    };
    payload = JSON.parse(base64UrlDecodeToBuffer(payloadB64).toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.iss !== expectedIssuer || payload.aud !== projectId) {
    return null;
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) {
    return null;
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSeconds + 300) {
    return null;
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    return null;
  }
  if (payload.email_verified !== true || typeof payload.email !== 'string' || !payload.email) {
    return null;
  }

  let certs: Record<string, string>;
  try {
    certs = await fetchGooglePublicCerts();
  } catch {
    return null;
  }

  const pem = certs[header.kid];
  if (!pem) return null;

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = base64UrlDecodeToBuffer(sigB64);
    if (!verifier.verify(pem, signature)) {
      return null;
    }
  } catch {
    return null;
  }

  return {
    uid: payload.sub,
    email: payload.email,
    name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : payload.email,
    emailVerified: true,
  };
}
