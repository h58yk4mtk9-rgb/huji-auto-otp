/**
 * HUJI Auto-OTP — Cloudflare Worker Serverless Relay
 *
 * Security & Privacy Properties:
 * - Zero persistence: OTPs live in KV for at most 120 seconds (expirationTtl: 120)
 *   and are deleted immediately upon first GET /api/otp retrieval (one-time read).
 * - Raw user tokens are SHA-256 hashed before forming KV keys.
 * - No console logging of tokens, SMS bodies, or OTP codes.
 * - Strict CORS: only reflects chrome-extension:// origins (or explicit ALLOWED_ORIGIN),
 *   never wildcard '*' on authenticated endpoints.
 */

export interface Env {
  OTP_STORE: KVNamespace;
  ALLOWED_ORIGIN?: string;
}

const HUJI_SENDER_ID = 'HUJI-OTP';
const OTP_TTL_SECONDS = 120;
const OTP_TTL_MS = 120_000;
const PRIMARY_OTP_REGEX = /Please use the following code:\s*(\d{6})/i;
const FALLBACK_OTP_REGEX = /\b(\d{6})\b/;
const TOKEN_REGEX = /^[A-Za-z0-9_-]{32,128}$/;

interface StoredOtp {
  code: string;
  createdAt: number;
}

interface StoredTestPing {
  receivedAt: number;
  source: string;
}

function getCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin');
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
  };

  if (
    origin &&
    (origin.startsWith('chrome-extension://') ||
      (env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN))
  ) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Max-Age'] = '600';
  }

  return headers;
}

function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get('authorization');
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return TOKEN_REGEX.test(token) ? token : null;
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function parseHujiOtp(
  message: string,
  sender?: string,
  contextVerified?: boolean
): string | null {
  const trimmed = message.trim();
  if (!trimmed) return null;

  const primary = trimmed.match(PRIMARY_OTP_REGEX);
  if (primary && primary[1]) {
    return primary[1];
  }

  const isVerifiedSender =
    (typeof sender === 'string' && sender.trim().toUpperCase() === HUJI_SENDER_ID) ||
    contextVerified === true;

  if (isVerifiedSender) {
    const fallback = trimmed.match(FALLBACK_OTP_REGEX);
    if (fallback && fallback[1]) {
      return fallback[1];
    }
  }

  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const corsHeaders = getCorsHeaders(request, env);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse({ ok: true }, 200, corsHeaders);
    }

    const token = extractBearerToken(request);
    if (!token) {
      return jsonResponse(
        { error: 'Missing or invalid Authorization Bearer token.' },
        401,
        corsHeaders
      );
    }

    // Strict multi-user isolation: key every stored OTP by the user's unique Bearer token (SHA-256 digest)
    const tokenHash = await sha256Hex(token);
    const otpKey = `otp:${tokenHash}`;
    const testKey = `test:${tokenHash}`;

    // Endpoint 1: POST /api/otp (iPhone Shortcuts / Android MacroDroid -> Relay)
    if (url.pathname === '/api/otp' && request.method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON payload.' }, 400, corsHeaders);
      }

      if (body.test === true) {
        const ping: StoredTestPing = {
          receivedAt: Date.now(),
          source: typeof body.source === 'string' ? body.source.slice(0, 64) : 'Phone Relay',
        };
        await env.OTP_STORE.put(testKey, JSON.stringify(ping), {
          expirationTtl: OTP_TTL_SECONDS,
        });
        return jsonResponse({ ok: true, mode: 'test', ttlSeconds: OTP_TTL_SECONDS }, 200, corsHeaders);
      }

      // Accept both lowercase "message" and capitalized "Message" (iOS auto-capitalization resilience)
      const rawMessage = body.message ?? body.Message;
      if (typeof rawMessage !== 'string' || rawMessage.length > 2000) {
        return jsonResponse(
          { error: 'Payload must include a string "message" field.' },
          400,
          corsHeaders
        );
      }

      const code = parseHujiOtp(
        rawMessage,
        typeof body.sender === 'string' ? body.sender : undefined,
        body.contextVerified === true
      );

      if (!code) {
        return jsonResponse(
          { error: 'No valid 6-digit HUJI-OTP code found in message.' },
          422,
          corsHeaders
        );
      }

      const record: StoredOtp = {
        code,
        createdAt: Date.now(),
      };

      await env.OTP_STORE.put(otpKey, JSON.stringify(record), {
        expirationTtl: OTP_TTL_SECONDS,
      });

      return jsonResponse({ ok: true, ttlSeconds: OTP_TTL_SECONDS }, 200, corsHeaders);
    }

    // Endpoint 2: GET /api/otp (Chrome Extension -> One-time read & immediate delete)
    if (url.pathname === '/api/otp' && request.method === 'GET') {
      const raw = await env.OTP_STORE.get(otpKey);
      if (!raw) {
        return new Response(null, { status: 204, headers: corsHeaders });
      }

      // Immediately delete upon retrieval (strict one-time read)
      await env.OTP_STORE.delete(otpKey);

      let record: StoredOtp;
      try {
        record = JSON.parse(raw) as StoredOtp;
      } catch {
        return new Response(null, { status: 204, headers: corsHeaders });
      }

      const ageMs = Date.now() - record.createdAt;
      if (!record.code || !/^\d{6}$/.test(record.code) || ageMs < 0 || ageMs > OTP_TTL_MS) {
        return new Response(null, { status: 204, headers: corsHeaders });
      }

      return jsonResponse(
        {
          code: record.code,
          createdAt: record.createdAt,
          remainingSeconds: Math.max(0, Math.ceil((OTP_TTL_MS - ageMs) / 1000)),
        },
        200,
        corsHeaders
      );
    }

    // Endpoint 3: POST /api/test (iPhone Shortcut Onboarding Verification Ping)
    if (url.pathname === '/api/test' && request.method === 'POST') {
      const ping: StoredTestPing = {
        receivedAt: Date.now(),
        source: 'iOS Shortcut',
      };
      await env.OTP_STORE.put(testKey, JSON.stringify(ping), {
        expirationTtl: OTP_TTL_SECONDS,
      });
      return jsonResponse({ ok: true, verified: true, ttlSeconds: OTP_TTL_SECONDS }, 200, corsHeaders);
    }

    // Endpoint 4: GET /api/test (Onboarding page polling for test ping)
    if (url.pathname === '/api/test' && request.method === 'GET') {
      const raw = await env.OTP_STORE.get(testKey);
      if (!raw) {
        return jsonResponse({ verified: false }, 200, corsHeaders);
      }
      await env.OTP_STORE.delete(testKey);
      const ping = JSON.parse(raw) as StoredTestPing;
      return jsonResponse(
        { verified: true, receivedAt: ping.receivedAt, source: ping.source },
        200,
        corsHeaders
      );
    }

    return jsonResponse({ error: 'Not found.' }, 404, corsHeaders);
  },
};
