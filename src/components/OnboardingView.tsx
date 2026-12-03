import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, ChevronDown, Copy, Eye, EyeOff, Radio, Send } from 'lucide-react';
import { maskUserToken } from '../utils/tokenGenerator';

const DEFAULT_RELAY_URL = 'https://huji-otp-relay.personal-relay.workers.dev';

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
  const [phoneTab, setPhoneTab] = useState<'iphone' | 'android'>('iphone');
  const [showFullToken, setShowFullToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [listening, setListening] = useState(false);
  const [verifiedAt, setVerifiedAt] = useState<number | null>(null);
  const [simulatingPing, setSimulatingPing] = useState(false);

  // Collapsed Advanced section state
  const [syncTokenDraft, setSyncTokenDraft] = useState('');
  const [syncTokenMessage, setSyncTokenMessage] = useState<{ text: string; isError: boolean } | null>(null);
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
          source: phoneTab === 'iphone' ? 'iPhone Shortcuts Test Ping' : 'Android MacroDroid Test Ping',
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

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Automatic HUJI Login Codes
        </h1>
        <p className="mt-1 text-sm text-slate-600 max-w-2xl">
          Interactive preview of <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">onboarding.html</code> designed for non-technical HUJI students on iPhone and Android—zero Cloudflare setup needed.
        </p>
      </div>

      {/* Step 1: Personal Connection Details */}
      <section
        aria-labelledby="onboarding-step1"
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
      >
        <div>
          <h2 id="onboarding-step1" className="text-base font-bold text-slate-900">
            1. Your Personal Connection Details
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Copy and paste these two values into your phone app in Step 2. Keep your Authorization Header private—it links your phone strictly to your browser.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-1.5">
              1. Endpoint URL
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <code className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-900 overflow-x-auto whitespace-nowrap">
                {otpEndpointUrl}
              </code>
              <button
                type="button"
                onClick={() => handleCopy('otp-url', otpEndpointUrl)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#8B1D2C] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#731623] transition-colors whitespace-nowrap shrink-0"
              >
                {copiedKey === 'otp-url' ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Copy URL
                  </>
                )}
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-700">
                2. Authorization Header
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
                    Copy Header
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Step 2: Phone Setup — 2 Minutes (iPhone & Android Tabs) */}
      <section
        aria-labelledby="onboarding-step2"
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="onboarding-step2" className="text-base font-bold text-slate-900">
              2. Phone Setup — 2 Minutes
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Choose your phone and follow the numbered steps.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Choose your phone platform"
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start sm:self-auto"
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
              iPhone (Apple Shortcuts)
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
        </div>

        {phoneTab === 'iphone' ? (
          <ol className="space-y-3 text-sm text-slate-700 list-decimal pl-5 leading-relaxed">
            <li>
              Open the built-in <strong className="text-slate-900">Shortcuts</strong> app &rarr; tap{' '}
              <strong className="text-slate-900">Automation</strong> (bottom tab) &rarr; tap{' '}
              <strong className="text-slate-900">+</strong> &rarr; choose{' '}
              <strong className="text-slate-900">Message</strong>.
            </li>
            <li>
              Under <strong className="text-slate-900">Message Contains</strong>, enter{' '}
              <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">Please use the following code:</code>{' '}
              (or set Sender to{' '}
              <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">HUJI-OTP</code>), select{' '}
              <strong className="text-slate-900">Run Immediately</strong> (turn OFF{' '}
              <em>Notify When Run</em>), and tap <strong className="text-slate-900">Next</strong>{' '}
              &rarr; <strong className="text-slate-900">New Blank Automation</strong>.
            </li>
            <li>
              Add action <strong className="text-slate-900">Text</strong> and tap the text box to
              insert <strong className="text-slate-900">Shortcut Input</strong> (this is required so
              iOS sends plain text).
            </li>
            <li>
              Add action <strong className="text-slate-900">Get Contents of URL</strong>: paste the{' '}
              <strong className="text-slate-900">Endpoint URL</strong> from Step 1, tap the arrow to
              expand options, and set <strong className="text-slate-900">Method</strong> to{' '}
              <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">POST</code>.
            </li>
            <li>
              Under <strong className="text-slate-900">Headers</strong>, add key{' '}
              <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">Authorization</code> and
              paste the <strong className="text-slate-900">Authorization Header</strong> from Step 1.
            </li>
            <li>
              Under <strong className="text-slate-900">Request Body</strong>, select{' '}
              <strong className="text-slate-900">JSON</strong>, tap{' '}
              <strong className="text-slate-900">Add new field &rarr; Text</strong>, set Key to{' '}
              <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">message</code> (lowercase)
              and Value to the <strong className="text-slate-900">Text</strong> variable from step 3.
              Tap <strong className="text-slate-900">Done</strong>.
            </li>
          </ol>
        ) : (
          <ol className="space-y-3 text-sm text-slate-700 list-decimal pl-5 leading-relaxed">
            <li>
              Install <strong className="text-slate-900">MacroDroid</strong> (free on Google Play)
              and tap <strong className="text-slate-900">Add Macro</strong>.
            </li>
            <li>
              <strong className="text-slate-900">Triggers (+):</strong> Select{' '}
              <strong className="text-slate-900">Call/SMS &rarr; SMS Received</strong> &rarr; choose
              Sender <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">HUJI-OTP</code> (or
              Content contains <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">code:</code>).
            </li>
            <li>
              <strong className="text-slate-900">Actions (+):</strong> Select{' '}
              <strong className="text-slate-900">Web Interactions &rarr; HTTP Request</strong> &rarr;
              set Method to <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">POST</code>{' '}
              and paste the <strong className="text-slate-900">Endpoint URL</strong> from Step 1.
            </li>
            <li>
              In the <strong className="text-slate-900">Header Params</strong> tab, add key{' '}
              <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">Authorization</code> and
              paste the <strong className="text-slate-900">Authorization Header</strong> from Step 1.
            </li>
            <li>
              In the <strong className="text-slate-900">Content Body</strong> tab, set Content Type
              to <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">application/json</code>{' '}
              and enter{' '}
              <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                &#123;&quot;message&quot;: &quot;&#123;sms_message&#125;&quot;&#125;
              </code>
              . Save and name the macro (e.g.,{' '}
              <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">HUJI OTP</code>).
            </li>
          </ol>
        )}
      </section>

      {/* Step 3: Live Test Connection */}
      <section
        aria-labelledby="onboarding-step3"
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
      >
        <div>
          <h2 id="onboarding-step3" className="text-base font-bold text-slate-900">
            3. Test Connection
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Verify your phone setup before logging into Moodle. Send a test POST to{' '}
            <code className="text-[11px] bg-slate-100 px-1 py-0.5 rounded">{testEndpointUrl}</code>{' '}
            with your Authorization Header, or simulate the phone test ping right here.
          </p>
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
                {verifiedAt
                  ? ` at ${new Date(verifiedAt).toLocaleTimeString('en-GB')}`
                  : ''}
                . Extension status updated to Configured.
              </span>
            </>
          ) : listening ? (
            <span>Listening for incoming test ping on GET /api/test (up to 2 minutes)...</span>
          ) : (
            <span>Not verified yet. Click &ldquo;Test Connection&rdquo; or run a simulated ping above.</span>
          )}
        </div>
      </section>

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
