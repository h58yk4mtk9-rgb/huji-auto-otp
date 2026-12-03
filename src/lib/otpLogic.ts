/**
 * Pure OTP parsing, TTL enforcement, token validation, and ephemeral relay store
 * shared across the backend relay server and unit tests.
 */

export const HUJI_SENDER_ID = 'HUJI-OTP';
export const OTP_TTL_MS = 120_000;
export const OTP_TTL_SECONDS = 120;

export const PRIMARY_OTP_REGEX = /Please use the following code:\s*(\d{6})/i;
export const FALLBACK_OTP_REGEX = /\b(\d{6})\b/;
export const TOKEN_FORMAT_REGEX = /^[A-Za-z0-9_-]{32,128}$/;

export interface ParsedOtpResult {
  code: string | null;
  matchedBy: 'primary' | 'fallback' | 'none';
  reason?: string;
}

export interface EphemeralOtpRecord {
  code: string;
  createdAt: number;
  expiresAt: number;
}

export interface EphemeralTestPing {
  receivedAt: number;
  expiresAt: number;
  source: string;
}

/**
 * Extracts a 6-digit HUJI OTP from an SMS message string.
 * Uses the exact HUJI template regex first, and only falls back to a standalone
 * 6-digit pattern when the sender/context is explicitly verified as HUJI-OTP.
 */
export function parseHujiOtp(
  message: string,
  options: { sender?: string; contextVerified?: boolean } = {}
): ParsedOtpResult {
  if (typeof message !== 'string') {
    return { code: null, matchedBy: 'none', reason: 'Message must be a string' };
  }

  const normalized = message.trim();
  if (!normalized) {
    return { code: null, matchedBy: 'none', reason: 'Empty message' };
  }

  const primaryMatch = normalized.match(PRIMARY_OTP_REGEX);
  if (primaryMatch && primaryMatch[1]) {
    return { code: primaryMatch[1], matchedBy: 'primary' };
  }

  const senderMatches =
    typeof options.sender === 'string' &&
    options.sender.trim().toUpperCase() === HUJI_SENDER_ID;

  if (senderMatches || options.contextVerified === true) {
    const fallbackMatch = normalized.match(FALLBACK_OTP_REGEX);
    if (fallbackMatch && fallbackMatch[1]) {
      return { code: fallbackMatch[1], matchedBy: 'fallback' };
    }
    return {
      code: null,
      matchedBy: 'none',
      reason: 'No 6-digit code found in verified sender message',
    };
  }

  return {
    code: null,
    matchedBy: 'none',
    reason: 'Message did not match HUJI-OTP template and sender was not verified',
  };
}

/**
 * Checks whether an OTP record is strictly within the 120-second TTL window.
 */
export function isOtpFresh(createdAt: number, now: number = Date.now()): boolean {
  if (!Number.isFinite(createdAt) || !Number.isFinite(now)) {
    return false;
  }
  const ageMs = now - createdAt;
  return ageMs >= 0 && ageMs <= OTP_TTL_MS;
}

/**
 * Computes remaining TTL in whole seconds (clamped to [0, 120]).
 */
export function getRemainingTtlSeconds(
  createdAt: number,
  now: number = Date.now()
): number {
  const remainingMs = OTP_TTL_MS - (now - createdAt);
  if (remainingMs <= 0) return 0;
  return Math.min(OTP_TTL_SECONDS, Math.ceil(remainingMs / 1000));
}

/**
 * Validates the format of a user-generated Bearer token.
 */
export function isValidUserToken(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_FORMAT_REGEX.test(token);
}

/**
 * Extracts the SMS message text from a JSON payload, supporting both lowercase
 * `message` and capitalized `Message` (to prevent iOS auto-capitalization bugs).
 */
export function extractSmsMessageBody(body: Record<string, unknown> | undefined): string | null {
  if (!body || typeof body !== 'object') return null;
  const candidate = body.message ?? body.Message;
  if (typeof candidate !== 'string' || candidate.length > 2000) {
    return null;
  }
  return candidate;
}

/**
 * Extracts and validates the Bearer token from an Authorization header.
 */
export function extractBearerToken(authHeader: string | undefined): string | null {
  if (typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) return null;
  const candidate = match[1].trim();
  return isValidUserToken(candidate) ? candidate : null;
}

/**
 * In-memory zero-persistence ephemeral OTP & test-ping store.
 * Keys must be pre-hashed token digests so raw user tokens are never held as map keys.
 */
export class EphemeralOtpStore {
  private readonly otps = new Map<string, EphemeralOtpRecord>();
  private readonly testPings = new Map<string, EphemeralTestPing>();

  setOtp(tokenHash: string, code: string, now: number = Date.now()): EphemeralOtpRecord {
    this.sweepExpired(now);
    const record: EphemeralOtpRecord = {
      code,
      createdAt: now,
      expiresAt: now + OTP_TTL_MS,
    };
    this.otps.set(tokenHash, record);
    return record;
  }

  /**
   * Retrieves the latest valid OTP and IMMEDIATELY deletes it (one-time read).
   * Returns null if missing or older than 120 seconds.
   */
  consumeOtp(tokenHash: string, now: number = Date.now()): EphemeralOtpRecord | null {
    const existing = this.otps.get(tokenHash);
    if (!existing) {
      return null;
    }
    this.otps.delete(tokenHash);
    if (!isOtpFresh(existing.createdAt, now)) {
      return null;
    }
    return existing;
  }

  /**
   * Non-destructive check for remaining TTL metadata (never exposes the code).
   */
  hasFreshOtp(tokenHash: string, now: number = Date.now()): boolean {
    const existing = this.otps.get(tokenHash);
    if (!existing) return false;
    if (!isOtpFresh(existing.createdAt, now)) {
      this.otps.delete(tokenHash);
      return false;
    }
    return true;
  }

  recordTestPing(
    tokenHash: string,
    source: string = 'iOS Shortcut',
    now: number = Date.now()
  ): EphemeralTestPing {
    this.sweepExpired(now);
    const ping: EphemeralTestPing = {
      receivedAt: now,
      expiresAt: now + OTP_TTL_MS,
      source: source.slice(0, 64),
    };
    this.testPings.set(tokenHash, ping);
    return ping;
  }

  consumeTestPing(tokenHash: string, now: number = Date.now()): EphemeralTestPing | null {
    const existing = this.testPings.get(tokenHash);
    if (!existing) return null;
    this.testPings.delete(tokenHash);
    if (now > existing.expiresAt) {
      return null;
    }
    return existing;
  }

  sweepExpired(now: number = Date.now()): void {
    for (const [key, record] of this.otps.entries()) {
      if (!isOtpFresh(record.createdAt, now)) {
        this.otps.delete(key);
      }
    }
    for (const [key, ping] of this.testPings.entries()) {
      if (now > ping.expiresAt) {
        this.testPings.delete(key);
      }
    }
  }
}
