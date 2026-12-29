/**
 * HUJI Auto-OTP — Cloudflare Worker Serverless Relay + AI Security Guard
 *
 * Preserves the full existing pipeline:
 * - POST /api/otp (now verified by Gemini AI Security Guard before storing)
 * - GET  /api/otp (one-time read with immediate KV deletion + 120s TTL)
 * - POST /api/test & GET /api/test (live onboarding connection test)
 * - POST /api/analyze-demo (Evaluator Demo Mode — isolated from live OTP state)
 * - GET  /setup (mobile-friendly iPhone QR handoff page; reads #token client-side only)
 */

import {
  DEFAULT_TARGET_DOMAIN,
  analyzeSmsWithAiGuard,
  normalizeTargetDomain,
} from './aiGuard';

export interface Env {
  OTP_STORE: KVNamespace;
  GEMINI_API_KEY: string;
  ALLOWED_ORIGIN?: string;
  SHORTCUT_ICLOUD_URL?: string;
}

const OTP_TTL_SECONDS = 120;
const OTP_TTL_MS = 120_000;
const TOKEN_REGEX = /^[A-Za-z0-9_-]{32,128}$/;
const DEFAULT_SHORTCUT_ICLOUD_URL =
  'https://www.icloud.com/shortcuts/REPLACE_WITH_YOUR_SHORTCUT_ID';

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

function renderMobileSetupHtml(shortcutUrl: string): string {
  const safeShortcutUrl = shortcutUrl.startsWith('https://')
    ? shortcutUrl
    : DEFAULT_SHORTCUT_ICLOUD_URL;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>HUJI Auto-OTP — iPhone Setup</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #F8FAFC; color: #0F172A; padding: 20px; line-height: 1.5; }
    .card { max-width: 440px; margin: 0 auto; background: #FFF; border: 1px solid #E2E8F0; border-radius: 14px; padding: 22px; display: flex; flex-direction: column; gap: 16px; }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 17px; }
    .mark { width: 32px; height: 32px; border-radius: 8px; background: #8B1D2C; color: #FFF; display: inline-flex; align-items: center; justify-content: center; }
    h1 { font-size: 20px; font-weight: 700; }
    p { font-size: 14px; color: #475569; }
    .step { border: 1px solid #E2E8F0; border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
    .step-title { font-size: 14px; font-weight: 700; color: #0F172A; }
    code { display: block; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: #F1F5F9; padding: 10px; border-radius: 8px; word-break: break-all; color: #0F172A; }
    .btn { display: block; width: 100%; text-align: center; text-decoration: none; padding: 12px 16px; border-radius: 10px; font-size: 14px; font-weight: 600; border: none; cursor: pointer; }
    .btn-primary { background: #8B1D2C; color: #FFF; }
    .btn-dark { background: #0F172A; color: #FFF; }
    .btn-outline { background: #FFF; color: #0F172A; border: 1px solid #CBD5E1; }
    .status { font-size: 13px; color: #15803D; font-weight: 600; min-height: 18px; }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand"><span class="mark">H</span><span>HUJI Auto-OTP</span></div>
    <h1>iPhone Quick Setup</h1>
    <p>Copy your personal token below, then add the pre-built Apple Shortcut and paste it when asked.</p>
    <section class="step">
      <div class="step-title">Step 1: Copy Your Bearer Token</div>
      <code id="token-display">Reading token from QR code...</code>
      <button type="button" id="btn-copy" class="btn btn-primary">Copy Bearer Token</button>
      <div id="copy-status" class="status" role="status"></div>
    </section>
    <section class="step">
      <div class="step-title">Step 2: Add "Forward HUJI OTP" Shortcut</div>
      <p>Tap below to install the pre-built shortcut. Paste your copied token when iOS prompts you.</p>
      <a id="shortcut-link" href="${safeShortcutUrl}" class="btn btn-dark">Add Shortcut on iPhone</a>
    </section>
    <section class="step">
      <div class="step-title">Step 3: Send Connection Test Ping</div>
      <button type="button" id="btn-ping" class="btn btn-outline">Send Test Ping to Chrome</button>
      <div id="ping-status" class="status" role="status"></div>
    </section>
  </main>
  <script>
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const rawToken = (params.get('token') || '').trim();
    const valid = /^[A-Za-z0-9_-]{32,128}$/.test(rawToken);
    const bearer = valid ? 'Bearer ' + rawToken : '';
    const display = document.getElementById('token-display');
    const copyStatus = document.getElementById('copy-status');
    const pingStatus = document.getElementById('ping-status');
    display.textContent = valid ? bearer : 'No valid token found in QR code link.';
    document.getElementById('btn-copy').addEventListener('click', async () => {
      if (!valid) return;
      try {
        await navigator.clipboard.writeText(bearer);
        copyStatus.textContent = 'Copied! Now tap Add Shortcut below.';
      } catch {
        copyStatus.textContent = 'Select and copy the token box above.';
      }
    });
    document.getElementById('btn-ping').addEventListener('click', async () => {
      if (!valid) return;
      pingStatus.textContent = 'Sending test ping...';
      try {
        const res = await fetch('/api/test', {
          method: 'POST',
          headers: { Authorization: bearer, 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: 'iPhone QR Setup' }),
        });
        pingStatus.textContent = res.ok
          ? 'Test ping sent! Check Chrome for the green checkmark.'
          : 'Ping failed (' + res.status + ').';
      } catch {
        pingStatus.textContent = 'Network error sending test ping.';
      }
    });
  </script>
</body>
</html>`;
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

    // Mobile-friendly iPhone QR handoff view (token stays in URL #hash on device)
    if (url.pathname === '/setup' && request.method === 'GET') {
      return new Response(
        renderMobileSetupHtml(env.SHORTCUT_ICLOUD_URL || DEFAULT_SHORTCUT_ICLOUD_URL),
        {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store, max-age=0',
            'X-Content-Type-Options': 'nosniff',
          },
        }
      );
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

    // Endpoint 1: POST /api/otp (iPhone Shortcuts / Android MacroDroid -> AI Security Guard -> Relay)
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
      const rawMessage = body.message ?? body.Message ?? body.sms_text;
      if (typeof rawMessage !== 'string' || rawMessage.length > 2000) {
        return jsonResponse(
          { error: 'Payload must include a string "message" field.' },
          400,
          corsHeaders
        );
      }

      const senderId =
        typeof body.sender_id === 'string'
          ? body.sender_id
          : typeof body.sender === 'string'
            ? body.sender
            : 'HUJI-OTP';
      const targetDomain = normalizeTargetDomain(body.target_domain ?? DEFAULT_TARGET_DOMAIN);

      let verdict;
      try {
        verdict = await analyzeSmsWithAiGuard(
          {
            sms_text: rawMessage,
            sender_id: senderId,
            target_domain: targetDomain,
          },
          env.GEMINI_API_KEY
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI Security Guard request failed.';
        return jsonResponse({ ok: false, error: msg }, 502, corsHeaders);
      }

      // Strict gate: only store and deliver the OTP when status === "valid"
      if (verdict.status !== 'valid' || !verdict.otp || !/^\d{6}$/.test(verdict.otp)) {
        return jsonResponse(
          {
            ok: false,
            error: verdict.reason,
            verdict,
          },
          422,
          corsHeaders
        );
      }

      const record: StoredOtp = {
        code: verdict.otp,
        createdAt: Date.now(),
      };

      await env.OTP_STORE.put(otpKey, JSON.stringify(record), {
        expirationTtl: OTP_TTL_SECONDS,
      });

      return jsonResponse(
        {
          ok: true,
          ttlSeconds: OTP_TTL_SECONDS,
          verdict: {
            status: verdict.status,
            reason: verdict.reason,
            confidence: verdict.confidence,
          },
        },
        200,
        corsHeaders
      );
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

    // Endpoint 3: POST /api/analyze-demo (Evaluator Demo Mode — does NOT overwrite live OTP state)
    if (url.pathname === '/api/analyze-demo' && request.method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON payload.' }, 400, corsHeaders);
      }

      const smsText = body.sms_text ?? body.message ?? body.Message;
      if (typeof smsText !== 'string' || !smsText.trim() || smsText.length > 2000) {
        return jsonResponse(
          { error: 'Provide a non-empty "sms_text" string to analyze.' },
          400,
          corsHeaders
        );
      }

      const senderId =
        typeof body.sender_id === 'string' && body.sender_id.trim()
          ? body.sender_id.trim()
          : 'HUJI-OTP';
      const targetDomain = normalizeTargetDomain(body.target_domain ?? DEFAULT_TARGET_DOMAIN);

      try {
        const verdict = await analyzeSmsWithAiGuard(
          {
            sms_text: smsText,
            sender_id: senderId,
            target_domain: targetDomain,
          },
          env.GEMINI_API_KEY
        );
        return jsonResponse(verdict, 200, corsHeaders);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI Security Guard request failed.';
        return jsonResponse({ error: msg }, 502, corsHeaders);
      }
    }

    // Endpoint 4: POST /api/test (Phone Onboarding Verification Ping)
    if (url.pathname === '/api/test' && request.method === 'POST') {
      const ping: StoredTestPing = {
        receivedAt: Date.now(),
        source: 'Phone Relay',
      };
      await env.OTP_STORE.put(testKey, JSON.stringify(ping), {
        expirationTtl: OTP_TTL_SECONDS,
      });
      return jsonResponse({ ok: true, verified: true, ttlSeconds: OTP_TTL_SECONDS }, 200, corsHeaders);
    }

    // Endpoint 5: GET /api/test (Onboarding page polling for test ping)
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
