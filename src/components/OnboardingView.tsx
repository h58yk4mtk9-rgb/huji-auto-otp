import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Radio,
  Send,
} from 'lucide-react';
import { generateQrMatrix } from '../utils/qrCode';
import { maskUserToken } from '../utils/tokenGenerator';

const DEFAULT_RELAY_URL = 'https://huji-otp-relay.personal-relay.workers.dev';
const SHORTCUT_ICLOUD_URL = 'https://www.icloud.com/shortcuts/REPLACE_WITH_YOUR_SHORTCUT_ID';

interface OnboardingViewProps {
  userToken: string;
  relayUrl: string;
  onChangeRelayUrl: (url: string) => void;
  onSyncToken: (token: string) => void;
  isConfigured: boolean;
  onMarkConfigured: (verifiedAt: number) => void;
}

export function OnboardingView({
  userToken,
  relayUrl,
  onChangeRelayUrl,
  onSyncToken,
  isConfigured,
  onMarkConfigured,
}: OnboardingViewProps) {
  const [qrMode, setQrMode] = useState<'handoff' | 'token'>('handoff');
  const [phoneTab, setPhoneTab] = useState<'iphone' | 'android'>('iphone');
  const [showFullToken, setShowFullToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [listening, setListening] = useState(false);
  const [verifiedAt, setVerifiedAt] = useState<number | null>(null);
  const [simulatingPing, setSimulatingPing] = useState(false);

  // Collapsed Advanced section state
  const [syncTokenDraft, setSyncTokenDraft] = useState('');
  const [syncTokenMessage, setSyncTokenMessage] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);
  const [urlDraft, setUrlDraft] = useState(relayUrl);
  const [urlMessage, setUrlMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const pollDeadlineRef = useRef<number>(0);

  useEffect(() => {
    setUrlDraft(relayUrl);
  }, [relayUrl]);

  const cleanRelayUrl = relayUrl.replace(/\/+$/, '');
  const otpEndpointUrl = `${cleanRelayUrl}/api/otp`;
  const testEndpointUrl = `${cleanRelayUrl}/api/test`;
  const authHeaderValue = `Bearer ${userToken}`;

  const qrPayload = useMemo(() => {
    if (qrMode === 'token') {
      return authHeaderValue;
    }
    return `${cleanRelayUrl}/setup#token=${encodeURIComponent(userToken)}`;
  }, [authHeaderValue, cleanRelayUrl, qrMode, userToken]);

  const qrMatrix = useMemo(() => generateQrMatrix(qrPayload), [qrPayload]);

  const stopListening = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setListening(false);
  }, []);

  useEffect(() => {
    return () => stopListening();
  }, [stopListening]);

  const checkTestPingOnce = useCallback(async () => {
    if (Date.now() > pollDeadlineRef.current) {
      stopListening();
      return;
    }
    try {
      const response = await fetch('/api/test', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${userToken}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      });
      if (response.ok) {
        const data = (await response.json()) as { verified?: boolean; receivedAt?: number };
        if (data.verified) {
          stopListening();
          const ts = data.receivedAt || Date.now();
          setVerifiedAt(ts);
          onMarkConfigured(ts);
        }
      }
    } catch {
      // Keep polling on transient network errors
    }
  }, [onMarkConfigured, stopListening, userToken]);

  const handleToggleListen = () => {
    if (listening) {
      stopListening();
      return;
    }
    pollDeadlineRef.current = Date.now() + 120_000;
    setListening(true);
    void checkTestPingOnce();
    pollTimerRef.current = window.setInterval(() => {
      void checkTestPingOnce();
    }, 1200);
  };

  const handleSimulatePhonePing = async () => {
    setSimulatingPing(true);
    try {
      const response = await fetch('/api/test', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source: 'iPhone Shortcut Test Ping',
        }),
      });
      if (response.ok) {
        if (!listening) {
          pollDeadlineRef.current = Date.now() + 120_000;
        }
        await checkTestPingOnce();
      }
    } finally {
      setSimulatingPing(false);
    }
  };

  const handleSyncToken = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = syncTokenDraft.trim().replace(/^Bearer\s+/i, '').trim();
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(cleaned)) {
      setSyncTokenMessage({
        text: 'Please paste a valid token (32–128 characters, letters, numbers, - or _).',
        isError: true,
      });
      return;
    }
    onSyncToken(cleaned);
    setSyncTokenDraft('');
    setSyncTokenMessage({
      text: 'Token synced! This Chrome profile now shares your phone setup.',
      isError: false,
    });
  };

  const handleSaveRelayUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlDraft.trim().replace(/\/+$/, '');
    try {
      const parsed = new URL(trimmed);
      const isHttps = parsed.protocol === 'https:';
      const isLocal =
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (!isHttps && !isLocal) {
        setUrlMessage({ text: 'Relay URL must use HTTPS for transport security.', isError: true });
        return;
      }
      onChangeRelayUrl(parsed.origin);
      setUrlMessage({ text: 'Custom Relay URL saved.', isError: false });
    } catch {
      setUrlMessage({
        text: 'Enter a valid URL such as https://huji-otp-relay.personal-relay.workers.dev',
        isError: true,
      });
    }
  };

  const handleResetDefaultRelay = () => {
    onChangeRelayUrl(DEFAULT_RELAY_URL);
    setUrlDraft(DEFAULT_RELAY_URL);
    setUrlMessage({ text: 'Reset to default shared relay URL.', isError: false });
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      setCopiedKey(null);
    }
  };

  const qrQuietZone = 4;
  const qrViewSize = qrMatrix.size + qrQuietZone * 2;

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Connect Your iPhone in 3 Steps
        </h1>
        <p className="mt-1 text-sm text-slate-600 max-w-2xl">
          Interactive preview of <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">onboarding.html</code> featuring a local, zero-tracking QR code handoff and a 1-tap pre-built Apple Shortcut.
        </p>
      </div>

      {/* Step 1: Scan QR Code & Add Shortcut */}
      <section
        aria-labelledby="onboarding-step1"
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
      >
        <div className="flex items-start gap-3.5">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#8B1D2C] text-xs font-bold text-white mt-0.5"
          >
            1
          </span>
          <div>
            <h2 id="onboarding-step1" className="text-base font-bold text-slate-900">
              Scan QR Code on iPhone &amp; Tap &ldquo;Add Shortcut&rdquo;
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Generated locally in your browser with zero external QR APIs. The{' '}
              <code className="text-[11px] bg-slate-100 px-1 py-0.5 rounded">#token=</code> fragment
              stays on your iPhone so you can copy it in one tap and paste it when adding the
              pre-built Shortcut.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[232px_1fr] gap-6 items-start">
          {/* Local SVG QR Code Card */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-col items-center gap-3">
            <div className="rounded-lg border border-slate-200 bg-white p-2">
              <svg
                viewBox={`0 0 ${qrViewSize} ${qrViewSize}`}
                width={176}
                height={176}
                role="img"
                aria-label="Local setup QR code"
                shapeRendering="crispEdges"
                className="block"
              >
                <rect width={qrViewSize} height={qrViewSize} fill="#FFFFFF" />
                {qrMatrix.modules.map((row, r) =>
                  row.map((dark, c) =>
                    dark ? (
                      <rect
                        key={`${r}-${c}`}
                        x={c + qrQuietZone}
                        y={r + qrQuietZone}
                        width={1}
                        height={1}
                        fill="#0F172A"
                      />
                    ) : null
                  )
                )}
              </svg>
            </div>

            <div
              role="tablist"
              aria-label="QR code format"
              className="grid grid-cols-2 gap-1 rounded-lg bg-slate-200/80 p-1 w-full"
            >
              <button
                type="button"
                role="tab"
                aria-selected={qrMode === 'handoff'}
                onClick={() => setQrMode('handoff')}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  qrMode === 'handoff'
                    ? 'bg-white text-[#8B1D2C] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Mobile Setup
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={qrMode === 'token'}
                onClick={() => setQrMode('token')}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  qrMode === 'token'
                    ? 'bg-white text-[#8B1D2C] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Raw Token
              </button>
            </div>

            <p className="text-[11px] text-slate-500 text-center leading-snug">
              {qrMode === 'handoff'
                ? 'Opens /setup#token=... on your iPhone with 1-tap copy & Shortcut install.'
                : 'Encodes your raw Bearer header directly for clipboard paste.'}
            </p>
          </div>

          {/* Shortcut Action + Private Bearer Token */}
          <div className="space-y-5 min-w-0">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Pre-Built Apple Shortcut (&ldquo;Forward HUJI OTP&rdquo;)
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <a
                  href={SHORTCUT_ICLOUD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#8B1D2C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#731623] transition-colors whitespace-nowrap"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  Add Shortcut on iPhone
                </a>
                <button
                  type="button"
                  onClick={() => handleCopy('shortcut-url', SHORTCUT_ICLOUD_URL)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  {copiedKey === 'shortcut-url' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                      Copied Link
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy Shortcut Link
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-slate-500">
                Configure your published iCloud link via <code className="text-[11px] bg-slate-100 px-1 py-0.5 rounded">SHORTCUT_ICLOUD_URL</code> in <code className="text-[11px] bg-slate-100 px-1 py-0.5 rounded">onboarding.js</code> and <code className="text-[11px] bg-slate-100 px-1 py-0.5 rounded">wrangler.toml</code>.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-slate-700">
                  Your Private Authorization Header
                </span>
                <button
                  type="button"
                  onClick={() => setShowFullToken((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  {showFullToken ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      Hide Token
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Reveal Token
                    </>
                  )}
                </button>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <code className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-900 overflow-x-auto whitespace-nowrap">
                  {showFullToken ? authHeaderValue : `Bearer ${maskUserToken(userToken)}`}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy('auth-header', authHeaderValue)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#8B1D2C] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#731623] transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'auth-header' ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy Token
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Step 2: 1-Minute iOS Trigger */}
      <section
        aria-labelledby="onboarding-step2"
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
      >
        <div className="flex items-start gap-3.5">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#8B1D2C] text-xs font-bold text-white mt-0.5"
          >
            2
          </span>
          <div>
            <h2 id="onboarding-step2" className="text-base font-bold text-slate-900">
              Create the 1-Minute iOS Trigger
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Connect incoming <code className="text-[11px] bg-slate-100 px-1 py-0.5 rounded">HUJI-OTP</code> texts to the pre-built Shortcut.
            </p>
          </div>
        </div>

        <ol className="space-y-2.5 text-sm text-slate-700 list-decimal pl-9 leading-relaxed">
          <li>
            Open Apple <strong className="text-slate-900">Shortcuts</strong> &rarr; tap{' '}
            <strong className="text-slate-900">Automation</strong> (bottom tab) &rarr; tap{' '}
            <strong className="text-slate-900">+</strong> &rarr; choose{' '}
            <strong className="text-slate-900">Message</strong>.
          </li>
          <li>
            Set <strong className="text-slate-900">Sender</strong> to{' '}
            <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">HUJI-OTP</code> (or{' '}
            <strong className="text-slate-900">Message Contains</strong>:{' '}
            <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">Please use the following code:</code>).
          </li>
          <li>
            Select <strong className="text-slate-900">Run Immediately</strong>, turn OFF{' '}
            <em>Notify When Run</em>, and tap <strong className="text-slate-900">Next</strong>.
          </li>
          <li>
            Choose <strong className="text-slate-900">Run Shortcut</strong> &rarr; select{' '}
            <strong className="text-slate-900">Forward HUJI OTP</strong>, pass{' '}
            <strong className="text-slate-900">Shortcut Input</strong>, and tap{' '}
            <strong className="text-slate-900">Done</strong>.
          </li>
        </ol>
      </section>

      {/* Step 3: Live Connection Test */}
      <section
        aria-labelledby="onboarding-step3"
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
      >
        <div className="flex items-start gap-3.5">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#8B1D2C] text-xs font-bold text-white mt-0.5"
          >
            3
          </span>
          <div>
            <h2 id="onboarding-step3" className="text-base font-bold text-slate-900">
              Live Connection Test
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Verify your phone link before logging into Moodle. Listen for a ping on{' '}
              <code className="text-[11px] bg-slate-100 px-1 py-0.5 rounded">{testEndpointUrl}</code>,
              or simulate a phone test ping right here.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleToggleListen}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              listening
                ? 'border border-blue-300 bg-blue-50 text-blue-800'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            <Radio className="h-4 w-4" aria-hidden="true" />
            {listening ? 'Stop Listening' : 'Test Connection'}
          </button>

          <button
            type="button"
            onClick={() => handleCopy('test-url', testEndpointUrl)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            {copiedKey === 'test-url' ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                Copied Test URL
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy Test URL
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleSimulatePhonePing}
            disabled={simulatingPing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#8B1D2C]/30 bg-[#8B1D2C]/5 px-3.5 py-2 text-xs font-semibold text-[#8B1D2C] hover:bg-[#8B1D2C]/10 disabled:opacity-60 whitespace-nowrap"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            {simulatingPing ? 'Sending Ping...' : 'Simulate Phone Test Ping'}
          </button>
        </div>

        <div
          role="status"
          aria-live="polite"
          className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm ${
            isConfigured
              ? 'border-[#15803D]/30 bg-[#F0FDF4] text-[#15803D] font-semibold'
              : listening
                ? 'border-blue-200 bg-blue-50 text-blue-900'
                : 'border-slate-200 bg-slate-50 text-slate-600'
          }`}
        >
          {isConfigured ? (
            <>
              <CheckCircle2 className="h-5 w-5 shrink-0 text-[#15803D]" aria-hidden="true" />
              <span>
                Phone connection verified
                {verifiedAt ? ` at ${new Date(verifiedAt).toLocaleTimeString('en-GB')}` : ''}.
                Extension status updated to Configured.
              </span>
            </>
          ) : listening ? (
            <span>Listening for incoming test ping on GET /api/test (up to 2 minutes)...</span>
          ) : (
            <span>Not verified yet. Click &ldquo;Test Connection&rdquo; or run a simulated ping above.</span>
          )}
        </div>
      </section>

      {/* Collapsed Manual Setup Fallback (iPhone + Android) */}
      <details className="group rounded-xl border border-slate-200 bg-white overflow-hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between px-6 py-4 text-sm font-semibold text-slate-700 hover:bg-slate-50/70">
          <span>Manual Setup (Build iPhone Shortcut Manually or Connect Android MacroDroid)</span>
          <ChevronDown
            className="h-4 w-4 text-slate-400 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>

        <div className="border-t border-slate-200 px-6 py-5 space-y-5">
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-1.5">
              Relay Endpoint URL (POST)
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <code className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 overflow-x-auto whitespace-nowrap">
                {otpEndpointUrl}
              </code>
              <button
                type="button"
                onClick={() => handleCopy('otp-url', otpEndpointUrl)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                {copiedKey === 'otp-url' ? 'Copied!' : 'Copy URL'}
              </button>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Choose your phone platform"
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={phoneTab === 'iphone'}
              onClick={() => setPhoneTab('iphone')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                phoneTab === 'iphone'
                  ? 'bg-white text-[#8B1D2C] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              iPhone (Manual Shortcuts)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={phoneTab === 'android'}
              onClick={() => setPhoneTab('android')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                phoneTab === 'android'
                  ? 'bg-white text-[#8B1D2C] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Android (MacroDroid)
            </button>
          </div>

          {phoneTab === 'iphone' ? (
            <ol className="space-y-2.5 text-sm text-slate-700 list-decimal pl-5 leading-relaxed">
              <li>
                Open <strong className="text-slate-900">Shortcuts</strong> &rarr;{' '}
                <strong className="text-slate-900">Automation</strong> &rarr;{' '}
                <strong className="text-slate-900">+</strong> &rarr;{' '}
                <strong className="text-slate-900">Message</strong>.
              </li>
              <li>
                Set <strong className="text-slate-900">Message Contains</strong> to{' '}
                <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">Please use the following code:</code>{' '}
                (or Sender <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">HUJI-OTP</code>),
                select <strong className="text-slate-900">Run Immediately</strong>, and tap{' '}
                <strong className="text-slate-900">Next</strong> &rarr;{' '}
                <strong className="text-slate-900">New Blank Automation</strong>.
              </li>
              <li>
                Add action <strong className="text-slate-900">Text</strong> and insert{' '}
                <strong className="text-slate-900">Shortcut Input</strong>.
              </li>
              <li>
                Add action <strong className="text-slate-900">Get Contents of URL</strong>: paste
                the <strong className="text-slate-900">Relay Endpoint URL</strong> and set Method to{' '}
                <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">POST</code>.
              </li>
              <li>
                Add header <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">Authorization</code>{' '}
                with your private Bearer token, set JSON body field{' '}
                <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">message</code> = the{' '}
                <strong className="text-slate-900">Text</strong> variable, and tap{' '}
                <strong className="text-slate-900">Done</strong>.
              </li>
            </ol>
          ) : (
            <ol className="space-y-2.5 text-sm text-slate-700 list-decimal pl-5 leading-relaxed">
              <li>
                Install <strong className="text-slate-900">MacroDroid</strong> (free on Google Play)
                and tap <strong className="text-slate-900">Add Macro</strong>.
              </li>
              <li>
                <strong className="text-slate-900">Triggers (+):</strong> Choose{' '}
                <strong className="text-slate-900">Call/SMS &rarr; SMS Received</strong> &rarr;
                Sender <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">HUJI-OTP</code>.
              </li>
              <li>
                <strong className="text-slate-900">Actions (+):</strong> Choose{' '}
                <strong className="text-slate-900">Web Interactions &rarr; HTTP Request</strong> &rarr;
                Method <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">POST</code> &rarr;
                paste the <strong className="text-slate-900">Relay Endpoint URL</strong>.
              </li>
              <li>
                In <strong className="text-slate-900">Header Params</strong>, add{' '}
                <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">Authorization</code> =
                your private Bearer token.
              </li>
              <li>
                In <strong className="text-slate-900">Content Body</strong>, set{' '}
                <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">application/json</code>{' '}
                and body{' '}
                <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                  &#123;&quot;message&quot;: &quot;&#123;sms_message&#125;&quot;&#125;
                </code>
                . Save the macro.
              </li>
            </ol>
          )}
        </div>
      </details>

      {/* Collapsed Advanced Section */}
      <details className="group rounded-xl border border-slate-200 bg-white overflow-hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between px-6 py-4 text-sm font-semibold text-slate-700 hover:bg-slate-50/70">
          <span>Advanced (Multi-device token sync / Custom Relay)</span>
          <ChevronDown
            className="h-4 w-4 text-slate-400 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>

        <div className="border-t border-slate-200 px-6 py-5 space-y-5">
          <form onSubmit={handleSyncToken} className="space-y-1.5">
            <label htmlFor="sync-token-field" className="block text-xs font-semibold text-slate-700">
              Sync Existing Bearer Token (use the same phone setup across Chrome profiles)
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="sync-token-field"
                type="text"
                value={syncTokenDraft}
                onChange={(e) => setSyncTokenDraft(e.target.value)}
                placeholder="Paste an existing token or Bearer <token> here"
                className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#8B1D2C] focus:outline-none focus:ring-2 focus:ring-[#8B1D2C]/20"
              />
              <button
                type="submit"
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Save Token
              </button>
            </div>
            {syncTokenMessage && (
              <p
                role="status"
                className={`text-xs font-medium ${
                  syncTokenMessage.isError ? 'text-[#DC2626]' : 'text-[#15803D]'
                }`}
              >
                {syncTokenMessage.text}
              </p>
            )}
          </form>

          <div className="h-px bg-slate-100" />

          <form onSubmit={handleSaveRelayUrl} className="space-y-1.5">
            <label htmlFor="relay-url-field" className="block text-xs font-semibold text-slate-700">
              Custom Relay Base URL (optional — leave default unless hosting your own Cloudflare Worker)
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="relay-url-field"
                type="url"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                placeholder={DEFAULT_RELAY_URL}
                className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#8B1D2C] focus:outline-none focus:ring-2 focus:ring-[#8B1D2C]/20"
              />
              <button
                type="submit"
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Save URL
              </button>
              <button
                type="button"
                onClick={handleResetDefaultRelay}
                className="rounded-lg border border-slate-200 bg-transparent px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Reset Default
              </button>
            </div>
            {urlMessage && (
              <p
                role="status"
                className={`text-xs font-medium ${urlMessage.isError ? 'text-[#DC2626]' : 'text-[#15803D]'}`}
              >
                {urlMessage.text}
              </p>
            )}
          </form>
        </div>
      </details>
    </div>
  );
}
