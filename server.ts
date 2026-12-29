import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import 'dotenv/config';
import {
  DEFAULT_TARGET_DOMAIN,
  analyzeSmsWithAiGuard,
  normalizeTargetDomain,
} from './src/lib/aiGuard.ts';
import {
  EphemeralOtpStore,
  OTP_TTL_MS,
  OTP_TTL_SECONDS,
  extractBearerToken,
  extractSmsMessageBody,
  getRemainingTtlSeconds,
  parseHujiOtp,
} from './src/lib/otpLogic.ts';
import { buildZipArchive, type ZipEntry } from './src/utils/zipBuilder.ts';

const PORT = 3000;
const ROOT_DIR = process.cwd();
const DELIVERABLES_DIR = path.resolve(ROOT_DIR, 'deliverables');

const otpStore = new EphemeralOtpStore();

// Lightweight per-IP rate limit map for relay endpoints (60 req / minute)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string, limit: number = 90): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= limit) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function setSecurityHeaders(req: Request, res: Response): void {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Strict CORS: allow explicit chrome-extension:// origins only (never wildcard '*' on auth routes)
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.startsWith('chrome-extension://')) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Vary', 'Origin');
  }
}

interface DeliverableDescriptor {
  id: string;
  relativePath: string;
  archivePath: string;
  group: 'chrome-extension' | 'cloudflare-worker' | 'docs';
  language: string;
  binary?: boolean;
}

const DELIVERABLE_FILES: DeliverableDescriptor[] = [
  {
    id: 'ext-manifest',
    relativePath: 'deliverables/chrome-extension/manifest.json',
    archivePath: 'chrome-extension/manifest.json',
    group: 'chrome-extension',
    language: 'json',
  },
  {
    id: 'ext-background',
    relativePath: 'deliverables/chrome-extension/background.js',
    archivePath: 'chrome-extension/background.js',
    group: 'chrome-extension',
    language: 'javascript',
  },
  {
    id: 'ext-content',
    relativePath: 'deliverables/chrome-extension/content.js',
    archivePath: 'chrome-extension/content.js',
    group: 'chrome-extension',
    language: 'javascript',
  },
  {
    id: 'ext-popup-html',
    relativePath: 'deliverables/chrome-extension/popup.html',
    archivePath: 'chrome-extension/popup.html',
    group: 'chrome-extension',
    language: 'html',
  },
  {
    id: 'ext-popup-js',
    relativePath: 'deliverables/chrome-extension/popup.js',
    archivePath: 'chrome-extension/popup.js',
    group: 'chrome-extension',
    language: 'javascript',
  },
  {
    id: 'ext-popup-css',
    relativePath: 'deliverables/chrome-extension/popup.css',
    archivePath: 'chrome-extension/popup.css',
    group: 'chrome-extension',
    language: 'css',
  },
  {
    id: 'ext-onboarding-html',
    relativePath: 'deliverables/chrome-extension/onboarding.html',
    archivePath: 'chrome-extension/onboarding.html',
    group: 'chrome-extension',
    language: 'html',
  },
  {
    id: 'ext-onboarding-js',
    relativePath: 'deliverables/chrome-extension/onboarding.js',
    archivePath: 'chrome-extension/onboarding.js',
    group: 'chrome-extension',
    language: 'javascript',
  },
  {
    id: 'ext-onboarding-css',
    relativePath: 'deliverables/chrome-extension/onboarding.css',
    archivePath: 'chrome-extension/onboarding.css',
    group: 'chrome-extension',
    language: 'css',
  },
  {
    id: 'ext-qrcode',
    relativePath: 'deliverables/chrome-extension/qrcode.js',
    archivePath: 'chrome-extension/qrcode.js',
    group: 'chrome-extension',
    language: 'javascript',
  },
  {
    id: 'worker-index',
    relativePath: 'deliverables/cloudflare-worker/src/index.ts',
    archivePath: 'cloudflare-worker/src/index.ts',
    group: 'cloudflare-worker',
    language: 'typescript',
  },
  {
    id: 'worker-ai-guard',
    relativePath: 'deliverables/cloudflare-worker/src/aiGuard.ts',
    archivePath: 'cloudflare-worker/src/aiGuard.ts',
    group: 'cloudflare-worker',
    language: 'typescript',
  },
  {
    id: 'worker-wrangler',
    relativePath: 'deliverables/cloudflare-worker/wrangler.toml',
    archivePath: 'cloudflare-worker/wrangler.toml',
    group: 'cloudflare-worker',
    language: 'toml',
  },
  {
    id: 'worker-package',
    relativePath: 'deliverables/cloudflare-worker/package.json',
    archivePath: 'cloudflare-worker/package.json',
    group: 'cloudflare-worker',
    language: 'json',
  },
  {
    id: 'worker-tsconfig',
    relativePath: 'deliverables/cloudflare-worker/tsconfig.json',
    archivePath: 'cloudflare-worker/tsconfig.json',
    group: 'cloudflare-worker',
    language: 'json',
  },
  {
    id: 'readme',
    relativePath: 'README.md',
    archivePath: 'README.md',
    group: 'docs',
    language: 'markdown',
  },
];

const BINARY_ICON_FILES = [
  {
    relativePath: 'deliverables/chrome-extension/icons/icon16.png',
    archivePath: 'chrome-extension/icons/icon16.png',
  },
  {
    relativePath: 'deliverables/chrome-extension/icons/icon48.png',
    archivePath: 'chrome-extension/icons/icon48.png',
  },
  {
    relativePath: 'deliverables/chrome-extension/icons/icon128.png',
    archivePath: 'chrome-extension/icons/icon128.png',
  },
];

function safeReadAllowlistedFile(relativePath: string): Buffer | null {
  const resolved = path.resolve(ROOT_DIR, relativePath);
  const isInsideDeliverables = resolved.startsWith(DELIVERABLES_DIR + path.sep);
  const isRootReadme = resolved === path.resolve(ROOT_DIR, 'README.md');
  if (!isInsideDeliverables && !isRootReadme) {
    return null;
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }
  return fs.readFileSync(resolved);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8kb' }));

  app.options('/api/{*splat}', (req, res) => {
    setSecurityHeaders(req, res);
    res.status(204).end();
  });

  // Mobile-friendly QR Handoff page (mirrors Cloudflare Worker GET /setup; reads token from #hash client-side)
  app.get('/setup', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>HUJI Auto-OTP — iPhone Quick Setup</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #F8FAFC; color: #0F172A; padding: 20px; line-height: 1.5; }
    .card { max-width: 440px; margin: 0 auto; background: #FFF; border: 1px solid #E2E8F0; border-radius: 14px; padding: 22px; display: flex; flex-direction: column; gap: 16px; }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 17px; }
    .mark { width: 32px; height: 32px; border-radius: 8px; background: #8B1D2C; color: #FFF; display: inline-flex; align-items: center; justify-content: center; }
    h1 { font-size: 20px; font-weight: 700; }
    p { font-size: 14px; color: #475569; }
    .step { border: 1px solid #E2E8F0; border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
    .step-title { font-size: 14px; font-weight: 700; }
    code { display: block; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: #F1F5F9; padding: 10px; border-radius: 8px; word-break: break-all; }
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
      <a href="https://www.icloud.com/shortcuts/REPLACE_WITH_YOUR_SHORTCUT_ID" class="btn btn-dark">Add Shortcut on iPhone</a>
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
    document.getElementById('token-display').textContent = valid ? bearer : 'No valid token found in QR code link.';
    document.getElementById('btn-copy').addEventListener('click', async () => {
      if (!valid) return;
      try {
        await navigator.clipboard.writeText(bearer);
        document.getElementById('copy-status').textContent = 'Copied! Now tap Add Shortcut below.';
      } catch {
        document.getElementById('copy-status').textContent = 'Select and copy the token box above.';
      }
    });
    document.getElementById('btn-ping').addEventListener('click', async () => {
      if (!valid) return;
      const el = document.getElementById('ping-status');
      el.textContent = 'Sending test ping...';
      try {
        const res = await fetch('/api/test', {
          method: 'POST',
          headers: { Authorization: bearer, 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: 'iPhone QR Setup' }),
        });
        el.textContent = res.ok ? 'Test ping sent! Check Chrome for the green checkmark.' : 'Ping failed (' + res.status + ').';
      } catch {
        el.textContent = 'Network error sending test ping.';
      }
    });
  </script>
</body>
</html>`);
  });

  // Live Ephemeral Relay Endpoint 1: POST /api/otp (AI Security Guard + 120s TTL)
  app.post('/api/otp', async (req, res) => {
    setSecurityHeaders(req, res);
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Missing or invalid Authorization Bearer token.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Expected JSON object payload.' });
      return;
    }

    const tokenDigest = hashToken(token);

    if (body.test === true) {
      const source = typeof body.source === 'string' ? body.source : 'iOS Shortcut';
      const ping = otpStore.recordTestPing(tokenDigest, source);
      res.status(200).json({
        ok: true,
        mode: 'test',
        receivedAt: ping.receivedAt,
        ttlSeconds: OTP_TTL_SECONDS,
      });
      return;
    }

    const rawMessage = extractSmsMessageBody(body);
    if (!rawMessage) {
      res.status(400).json({ error: 'Payload must include a string "message" field.' });
      return;
    }

    const senderId =
      typeof body.sender_id === 'string'
        ? body.sender_id
        : typeof body.sender === 'string'
          ? body.sender
          : 'HUJI-OTP';
    const targetDomain = normalizeTargetDomain(body.target_domain ?? DEFAULT_TARGET_DOMAIN);

    let extractedCode: string | null = null;
    let guardVerdict: Awaited<ReturnType<typeof analyzeSmsWithAiGuard>> | null = null;
    let matchedBy = 'ai_guard';

    if (process.env.GEMINI_API_KEY) {
      try {
        guardVerdict = await analyzeSmsWithAiGuard(
          {
            sms_text: rawMessage,
            sender_id: senderId,
            target_domain: targetDomain,
          },
          process.env.GEMINI_API_KEY
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI Security Guard request failed.';
        res.status(502).json({ ok: false, error: msg });
        return;
      }

      if (guardVerdict.status !== 'valid' || !guardVerdict.otp) {
        res.status(422).json({
          ok: false,
          error: guardVerdict.reason,
          verdict: guardVerdict,
        });
        return;
      }
      extractedCode = guardVerdict.otp;
    } else {
      const parsed = parseHujiOtp(rawMessage, {
        sender: senderId,
        contextVerified: body.contextVerified === true,
      });
      if (!parsed.code) {
        res.status(422).json({
          ok: false,
          error: parsed.reason || 'Could not extract a 6-digit HUJI-OTP code from message.',
        });
        return;
      }
      extractedCode = parsed.code;
      matchedBy = parsed.matchedBy;
    }

    // Optional simulation override strictly clamped for workbench expiry testing
    let createdAt = Date.now();
    if (
      typeof body.simulateAgeSeconds === 'number' &&
      Number.isFinite(body.simulateAgeSeconds) &&
      body.simulateAgeSeconds > 0 &&
      body.simulateAgeSeconds <= 600
    ) {
      createdAt = Date.now() - Math.floor(body.simulateAgeSeconds * 1000);
    }

    const record = otpStore.setOtp(tokenDigest, extractedCode, createdAt);
    res.status(200).json({
      ok: true,
      matchedBy,
      createdAt: record.createdAt,
      ttlSeconds: getRemainingTtlSeconds(record.createdAt),
      verdict: guardVerdict
        ? {
            status: guardVerdict.status,
            reason: guardVerdict.reason,
            confidence: guardVerdict.confidence,
          }
        : undefined,
    });
  });

  // Live Evaluator Demo Endpoint: POST /api/analyze-demo (uses exact same AI Guard, never overwrites live OTP state)
  app.post('/api/analyze-demo', async (req, res) => {
    setSecurityHeaders(req, res);
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Missing or invalid Authorization Bearer token.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Expected JSON object payload.' });
      return;
    }

    const rawSms = body.sms_text ?? body.message ?? body.Message;
    if (typeof rawSms !== 'string' || !rawSms.trim() || rawSms.length > 2000) {
      res.status(400).json({ error: 'Please paste a non-empty SMS message to analyze.' });
      return;
    }

    const senderId =
      typeof body.sender_id === 'string' && body.sender_id.trim()
        ? body.sender_id.trim()
        : 'HUJI-OTP';
    const targetDomain = normalizeTargetDomain(body.target_domain ?? DEFAULT_TARGET_DOMAIN);

    try {
      const verdict = await analyzeSmsWithAiGuard(
        {
          sms_text: rawSms,
          sender_id: senderId,
          target_domain: targetDomain,
        },
        process.env.GEMINI_API_KEY
      );
      res.status(200).json(verdict);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI Security Guard request failed.';
      res.status(502).json({ error: msg });
    }
  });

  // Live Ephemeral Relay Endpoint 2: GET /api/otp (One-time read & immediate deletion)
  app.get('/api/otp', (req, res) => {
    setSecurityHeaders(req, res);
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Missing or invalid Authorization Bearer token.' });
      return;
    }

    const tokenDigest = hashToken(token);
    const record = otpStore.consumeOtp(tokenDigest);
    if (!record) {
      res.status(204).end();
      return;
    }

    const remainingSeconds = getRemainingTtlSeconds(record.createdAt);
    if (Date.now() - record.createdAt > OTP_TTL_MS) {
      res.status(204).end();
      return;
    }

    res.status(200).json({
      code: record.code,
      createdAt: record.createdAt,
      remainingSeconds,
      oneTimeDeleted: true,
    });
  });

  // Live Onboarding Test Ping: POST /api/test
  app.post('/api/test', (req, res) => {
    setSecurityHeaders(req, res);
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Missing or invalid Authorization Bearer token.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const source = typeof body.source === 'string' ? body.source : 'iOS Shortcut';
    const ping = otpStore.recordTestPing(hashToken(token), source);
    res.status(200).json({
      ok: true,
      verified: true,
      receivedAt: ping.receivedAt,
      ttlSeconds: OTP_TTL_SECONDS,
    });
  });

  // Live Onboarding Test Ping Polling: GET /api/test
  app.get('/api/test', (req, res) => {
    setSecurityHeaders(req, res);
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Missing or invalid Authorization Bearer token.' });
      return;
    }

    const ping = otpStore.consumeTestPing(hashToken(token));
    if (!ping) {
      res.status(200).json({ verified: false });
      return;
    }

    res.status(200).json({
      verified: true,
      receivedAt: ping.receivedAt,
      source: ping.source,
    });
  });

  // Read-only allowlisted source files for the Source & Deploy explorer
  app.get('/api/deliverables', (_req, res) => {
    const files = DELIVERABLE_FILES.map((file) => {
      const buf = safeReadAllowlistedFile(file.relativePath);
      return {
        id: file.id,
        path: file.archivePath,
        group: file.group,
        language: file.language,
        content: buf ? buf.toString('utf-8') : '',
      };
    });
    res.status(200).json({ files });
  });

  // Download complete production ZIP bundle (Chrome Extension + Cloudflare Worker + README)
  app.get('/api/deliverables/bundle.zip', (_req, res) => {
    const entries: ZipEntry[] = [];
    for (const file of DELIVERABLE_FILES) {
      const buf = safeReadAllowlistedFile(file.relativePath);
      if (buf) {
        entries.push({ path: file.archivePath, content: new Uint8Array(buf) });
      }
    }
    for (const icon of BINARY_ICON_FILES) {
      const buf = safeReadAllowlistedFile(icon.relativePath);
      if (buf) {
        entries.push({ path: icon.archivePath, content: new Uint8Array(buf) });
      }
    }

    const zipBytes = buildZipArchive(entries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="huji-auto-otp-bundle.zip"');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(Buffer.from(zipBytes));
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HUJI Auto-OTP Workbench & Ephemeral Relay listening on http://localhost:${PORT}`);
  });
}

void startServer();
