import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { UserRole } from '../domain/types.ts';

const scryptAsync = promisify(crypto.scrypt);
const SCRYPT_KEY_LENGTH = 64;
const SESSION_TTL_MS = 1000 * 60 * 60 * 8; // 8 hours
const MAX_REVOKED_ENTRIES = 20_000;

const DUMMY_SALT = '00112233445566778899aabbccddeeff';
const VALID_SALT_REGEX = /^[0-9a-f]{32}$/i;
const VALID_HASH_REGEX = /^[0-9a-f]{128}$/i;

function resolveSessionSigningKey(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 32) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'SESSION_SECRET environment variable (minimum 32 characters) is required in production.',
    );
  }
  return crypto.randomBytes(32).toString('hex');
}

const SESSION_SIGNING_KEY = resolveSessionSigningKey();

// Maps revoked token JTI -> expiry timestamp (epoch ms) so expired entries are evicted.
const revokedTokenExpiries = new Map<string, number>();

function pruneExpiredRevocations(nowMs: number = Date.now()): void {
  for (const [jti, exp] of revokedTokenExpiries.entries()) {
    if (exp <= nowMs) {
      revokedTokenExpiries.delete(jti);
    }
  }
  // Hard safety ceiling against abnormal churn
  if (revokedTokenExpiries.size > MAX_REVOKED_ENTRIES) {
    const overflow = revokedTokenExpiries.size - MAX_REVOKED_ENTRIES;
    let removed = 0;
    for (const jti of revokedTokenExpiries.keys()) {
      revokedTokenExpiries.delete(jti);
      removed++;
      if (removed >= overflow) break;
    }
  }
}

export interface SessionTokenPayload {
  jti: string;
  userId: string;
  companyId: string;
  role: UserRole;
  authMode: 'PASSWORD' | 'SANDBOX_DEMO';
  exp: number;
}

export async function hashPassword(plainPassword: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(plainPassword, salt, SCRYPT_KEY_LENGTH)) as Buffer;
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(
  plainPassword: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hashHex] = parts;
  // Strictly validate salt & 64-byte hex digest so malformed hashes can never produce 0-byte Buffers
  if (!salt || !hashHex || !VALID_SALT_REGEX.test(salt) || !VALID_HASH_REGEX.test(hashHex)) {
    return false;
  }
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== SCRYPT_KEY_LENGTH) {
    return false;
  }
  const actual = (await scryptAsync(plainPassword, salt, SCRYPT_KEY_LENGTH)) as Buffer;
  if (actual.length !== SCRYPT_KEY_LENGTH) {
    return false;
  }
  return crypto.timingSafeEqual(expected, actual);
}

/**
 * Performs an equivalent async scrypt derivation for unknown/unclaimed accounts
 * to reduce login response timing side-channels without blocking the event loop.
 */
export async function burnLoginWorkFactor(plainPassword: string): Promise<void> {
  await scryptAsync(plainPassword || 'dummy', DUMMY_SALT, SCRYPT_KEY_LENGTH);
}

export function signSessionToken(params: {
  userId: string;
  companyId: string;
  role: UserRole;
  authMode: 'PASSWORD' | 'SANDBOX_DEMO';
}): string {
  const payload: SessionTokenPayload = {
    jti: crypto.randomUUID(),
    userId: params.userId,
    companyId: params.companyId,
    role: params.role,
    authMode: params.authMode,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encodedPayload)
    .digest('base64url');

  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as SessionTokenPayload;
    if (!parsed.jti || !parsed.userId || !parsed.companyId || !parsed.exp) {
      return null;
    }
    const now = Date.now();
    if (now > parsed.exp) {
      revokedTokenExpiries.delete(parsed.jti);
      return null;
    }
    const revokedExp = revokedTokenExpiries.get(parsed.jti);
    if (revokedExp !== undefined) {
      if (revokedExp <= now) {
        revokedTokenExpiries.delete(parsed.jti);
      } else {
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  const parsed = verifySessionToken(token);
  if (parsed?.jti) {
    pruneExpiredRevocations();
    revokedTokenExpiries.set(parsed.jti, parsed.exp);
  }
}

export function getRevokedTokenCountForTest(): number {
  pruneExpiredRevocations();
  return revokedTokenExpiries.size;
}
