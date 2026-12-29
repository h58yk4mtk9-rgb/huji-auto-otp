import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { RelayEventEntry } from '../types';
import { generateRandomSixDigitCode } from '../utils/tokenGenerator';

interface LiveRelayLabProps {
  userToken: string;
  extensionEnabled: boolean;
  onToggleEnabled: (next: boolean) => void;
  autoSubmit: boolean;
  onToggleAutoSubmit: (next: boolean) => void;
}

interface GuardSummary {
  status: 'valid' | 'missing_info' | 'blocked_injection' | 'blocked_phishing';
  otp: string | null;
  reason: string;
  confidence: number;
}

type PortalStep = 'credentials' | 'otp' | 'signed-in';

export function LiveRelayLab({
  userToken,
  extensionEnabled,
  onToggleEnabled,
  autoSubmit,
  onToggleAutoSubmit,
}: LiveRelayLabProps) {
  // Phone Shortcuts simulator state
  const [senderId, setSenderId] = useState('HUJI-OTP');
  const [smsCode, setSmsCode] = useState('210250');
  const [smsText, setSmsText] = useState(
    'Please use the following code: 210250, the code is valid for 2 minutes'
  );
  const [simulateExpired, setSimulateExpired] = useState(false);
  const [sendingSms, setSendingSms] = useState(false);
  const [smsError, setSmsError] = useState<string | null>(null);
  const [lastGuardVerdict, setLastGuardVerdict] = useState<GuardSummary | null>(null);

  // HUJI SSO portal simulation state
  const [portalApp, setPortalApp] = useState<'moodle' | 'personal'>('moodle');
  const [portalStep, setPortalStep] = useState<PortalStep>('credentials');
  const [simulateMissingField, setSimulateMissingField] = useState(false);
  const [otpInputValue, setOtpInputValue] = useState('');
  const [dispatchedEvents, setDispatchedEvents] = useState<string[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [fallbackNotification, setFallbackNotification] = useState<string | null>(null);
  const [wasAutoSubmitted, setWasAutoSubmitted] = useState(false);

  // MutationObserver + active polling state
  const [observerDetected, setObserverDetected] = useState(false);
  const [isPolling, setIsPolling] = useState(false);
  const [pollSecondsLeft, setPollSecondsLeft] = useState(0);
  const [events, setEvents] = useState<RelayEventEntry[]>([]);

  const portalContainerRef = useRef<HTMLDivElement | null>(null);
  const otpInputRef = useRef<HTMLInputElement | null>(null);
  const submitButtonRef = useRef<HTMLButtonElement | null>(null);
  const pollIntervalRef = useRef<number | null>(null);
  const countdownIntervalRef = useRef<number | null>(null);
  const pollDeadlineRef = useRef<number>(0);

  const appendEvent = useCallback(
    (
      method: RelayEventEntry['method'],
      endpoint: string,
      summary: string,
      outcome: RelayEventEntry['outcome']
    ) => {
      const now = new Date();
      const timestamp = now.toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setEvents((prev) => [
        {
          id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp,
          method,
          endpoint,
          summary,
          outcome,
        },
        ...prev.slice(0, 11),
      ]);
    },
    []
  );

  const stopPolling = useCallback(() => {
    if (pollIntervalRef.current !== null) {
      window.clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    if (countdownIntervalRef.current !== null) {
      window.clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    setIsPolling(false);
    setPollSecondsLeft(0);
  }, []);

  const injectOtpIntoInput = useCallback(
    async (code: string) => {
      const target = otpInputRef.current;
      if (!target || simulateMissingField) {
        let copied = false;
        try {
          await navigator.clipboard.writeText(code);
          copied = true;
        } catch {
          copied = false;
        }
        const notice = copied
          ? `OTP ${code} copied to clipboard. Paste it into the HUJI verification field.`
          : `OTP ${code} received, but no input field was located on the page.`;
        setFallbackNotification(notice);
        appendEvent(
          'FALLBACK',
          'navigator.clipboard',
          'OTP field unavailable — copied code and triggered browser notification',
          'warning'
        );
        return;
      }

      // Native value setter + input/change/blur event dispatch
      const recorded: string[] = [];
      const onInput = () => recorded.push('input');
      const onChange = () => recorded.push('change');
      const onBlur = () => recorded.push('blur');

      target.addEventListener('input', onInput, { once: true });
      target.addEventListener('change', onChange, { once: true });
      target.addEventListener('blur', onBlur, { once: true });

      target.focus();
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )?.set;
      if (setter) {
        setter.call(target, code);
      } else {
        target.value = code;
      }
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      target.dispatchEvent(new FocusEvent('blur', { bubbles: true }));

      setOtpInputValue(code);
      setDispatchedEvents(recorded);
      setFallbackNotification(null);

      if (!autoSubmit) {
        const message = 'HUJI OTP autofilled — click Sign In to continue';
        setToastMessage(message);
        setWasAutoSubmitted(false);
        appendEvent(
          'DOM',
          'content.js',
          `Autofilled 6-digit code (${recorded.join(', ')}) — awaiting manual Sign In click`,
          'success'
        );
        window.setTimeout(() => {
          setToastMessage((current) => (current === message ? null : current));
        }, 4500);
        return;
      }

      const message = 'HUJI OTP autofilled — signing in...';
      setToastMessage(message);
      setWasAutoSubmitted(true);
      appendEvent(
        'DOM',
        'content.js',
        `Autofilled 6-digit code (${recorded.join(', ')}) — Experimental Auto-Submit clicking Sign In after 150ms`,
        'success'
      );

      window.setTimeout(() => {
        const submitBtn = submitButtonRef.current;
        if (submitBtn && !submitBtn.disabled) {
          submitBtn.click();
        }
      }, 150);

      window.setTimeout(() => {
        setToastMessage((current) => (current === message ? null : current));
      }, 4200);
    },
    [appendEvent, autoSubmit, simulateMissingField]
  );

  const pollOnce = useCallback(async () => {
    if (!extensionEnabled) {
      stopPolling();
      return;
    }
    if (Date.now() > pollDeadlineRef.current) {
      stopPolling();
      appendEvent('GET', '/api/otp', 'Polling window reached 120s limit and stopped', 'info');
      return;
    }

    try {
      const response = await fetch('/api/otp', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${userToken}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      });

      if (response.status === 204) {
        return;
      }

      if (response.ok) {
        const data = (await response.json()) as {
          code: string;
          createdAt: number;
          remainingSeconds: number;
        };
        stopPolling();
        appendEvent(
          'GET',
          '/api/otp',
          `Retrieved OTP (${data.remainingSeconds}s TTL left) and immediately deleted from relay`,
          'success'
        );
        await injectOtpIntoInput(data.code);
      }
    } catch {
      appendEvent('GET', '/api/otp', 'Network error while polling relay', 'error');
    }
  }, [appendEvent, extensionEnabled, injectOtpIntoInput, stopPolling, userToken]);

  const startPolling = useCallback(() => {
    if (!extensionEnabled) return;
    stopPolling();
    pollDeadlineRef.current = Date.now() + 120_000;
    setIsPolling(true);
    setPollSecondsLeft(120);

    appendEvent(
      'GET',
      '/api/otp',
      'Background service worker listening for up to 120s',
      'info'
    );

    void pollOnce();
    pollIntervalRef.current = window.setInterval(() => {
      void pollOnce();
    }, 800);

    countdownIntervalRef.current = window.setInterval(() => {
      const secs = Math.max(0, Math.ceil((pollDeadlineRef.current - Date.now()) / 1000));
      setPollSecondsLeft(secs);
      if (secs <= 0) {
        stopPolling();
      }
    }, 500);
  }, [appendEvent, extensionEnabled, pollOnce, stopPolling]);

  // Authentic MutationObserver watching the simulated HUJI SSO DOM container
  useEffect(() => {
    const container = portalContainerRef.current;
    if (!container) return;

    const scanPortalDom = () => {
      const input = container.querySelector<HTMLInputElement>(
        'input[autocomplete="one-time-code"]'
      );
      if (input) {
        setObserverDetected(true);
        if (extensionEnabled && !pollIntervalRef.current && !otpInputValue) {
          appendEvent(
            'DOM',
            'MutationObserver',
            'Detected HUJI 2FA input field on *.huji.ac.il — signaled background worker',
            'info'
          );
          startPolling();
        }
      } else {
        setObserverDetected(false);
      }
    };

    const observer = new MutationObserver(scanPortalDom);
    observer.observe(container, { childList: true, subtree: true });
    scanPortalDom();

    return () => {
      observer.disconnect();
    };
  }, [appendEvent, extensionEnabled, otpInputValue, startPolling]);

  useEffect(() => {
    if (!extensionEnabled) {
      stopPolling();
    }
  }, [extensionEnabled, stopPolling]);

  useEffect(() => {
    return () => stopPolling();
  }, [stopPolling]);

  const handleGenerateRandomSms = () => {
    const freshCode = generateRandomSixDigitCode();
    setSmsCode(freshCode);
    setSmsText(
      `Please use the following code: ${freshCode}, the code is valid for 2 minutes`
    );
    setSmsError(null);
    setLastGuardVerdict(null);
  };

  const handleSendSimulatedSms = async () => {
    setSendingSms(true);
    setSmsError(null);
    setLastGuardVerdict(null);
    setFallbackNotification(null);

    try {
      const targetDomain =
        portalApp === 'moodle' ? 'moodle.cs.huji.ac.il' : 'www.huji.ac.il';
      const response = await fetch('/api/otp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: senderId,
          message: smsText,
          target_domain: targetDomain,
          simulateAgeSeconds: simulateExpired ? 135 : 0,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        error?: string;
        matchedBy?: string;
        ttlSeconds?: number;
        guard?: GuardSummary;
      };

      if (payload.guard) {
        setLastGuardVerdict(payload.guard);
      }

      if (!response.ok) {
        const message =
          payload.guard?.reason || payload.error || 'Relay rejected the SMS payload.';
        setSmsError(message);
        appendEvent(
          'POST',
          '/api/otp',
          payload.guard
            ? `AI Security Guard blocked (${payload.guard.status}): ${payload.guard.reason}`
            : message,
          'error'
        );
        return;
      }

      if (simulateExpired) {
        appendEvent(
          'POST',
          '/api/otp',
          'Simulated 135s-old SMS received — exceeds 120s TTL and will be discarded on read',
          'warning'
        );
      } else {
        appendEvent(
          'POST',
          '/api/otp',
          `Verified by ${payload.matchedBy === 'ai-guard' ? 'Gemini AI Guard' : payload.matchedBy || 'parser'} and stored with 120s TTL`,
          'success'
        );
      }

      // If simulating missing field while on OTP step, trigger an immediate poll so fallback executes
      if (extensionEnabled && portalStep === 'otp' && simulateMissingField) {
        pollDeadlineRef.current = Date.now() + 120_000;
        await pollOnce();
      } else if (extensionEnabled && isPolling) {
        await pollOnce();
      }
    } catch {
      setSmsError('Unable to reach local relay endpoint.');
    } finally {
      setSendingSms(false);
    }
  };

  const handleResetPortal = () => {
    stopPolling();
    setPortalStep('credentials');
    setOtpInputValue('');
    setDispatchedEvents([]);
    setToastMessage(null);
    setFallbackNotification(null);
    setWasAutoSubmitted(false);
  };

  const handleProceedTo2FA = () => {
    setOtpInputValue('');
    setDispatchedEvents([]);
    setFallbackNotification(null);
    setWasAutoSubmitted(false);
    setPortalStep('otp');
  };

  const handleSubmitOtpForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (/^\d{6}$/.test(otpInputValue.trim())) {
      stopPolling();
      setPortalStep('signed-in');
      appendEvent(
        'DOM',
        'HUJI SSO',
        wasAutoSubmitted
          ? 'Sign In clicked via Experimental Auto-Submit (150ms) — authentication complete'
          : 'User clicked Sign In (human-in-the-loop) — authentication complete',
        'success'
      );
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Live Relay &amp; Autofill Lab
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Test the real HTTP relay (<code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">POST /api/otp</code> protected by the Gemini AI Security Guard &amp; one-time <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">GET /api/otp</code>) alongside a live <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">MutationObserver</code> on HUJI SSO.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            role="switch"
            aria-checked={extensionEnabled}
            onClick={() => onToggleEnabled(!extensionEnabled)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              extensionEnabled
                ? 'border-[#15803D]/30 bg-[#F0FDF4] text-[#15803D]'
                : 'border-slate-300 bg-white text-slate-600'
            }`}
          >
            {extensionEnabled ? 'Autofill Active' : 'Autofill Paused'}
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={autoSubmit}
            onClick={() => onToggleAutoSubmit(!autoSubmit)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              autoSubmit
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : 'border-slate-200 bg-white text-slate-700'
            }`}
          >
            {autoSubmit ? 'Auto-Submit: On (Experimental)' : 'Sign-In: Manual (Default)'}
          </button>
        </div>
      </div>

      {/* Primary Two-Column Interactive Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Left Column: iPhone Shortcuts Automation Simulator */}
        <section
          aria-labelledby="iphone-sim-heading"
          className="xl:col-span-5 flex flex-col rounded-xl border border-slate-200 bg-white p-6"
        >
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <Smartphone className="h-5 w-5 text-[#8B1D2C] shrink-0" aria-hidden="true" />
              <div>
                <h2 id="iphone-sim-heading" className="text-base font-bold text-slate-900">
                  1. Phone Automation (iPhone / Android)
                </h2>
                <p className="text-xs text-slate-500">
                  Sends HTTPS POST to /api/otp with Bearer token &amp; AI Guard check
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleGenerateRandomSms}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              New Code
            </button>
          </div>

          <div className="mt-4 space-y-4 flex-1">
            <div>
              <label htmlFor="sms-sender" className="block text-xs font-semibold text-slate-700">
                SMS Sender ID
              </label>
              <input
                id="sms-sender"
                type="text"
                value={senderId}
                onChange={(e) => setSenderId(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#8B1D2C] focus:outline-none focus:ring-2 focus:ring-[#8B1D2C]/20"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="sms-payload" className="block text-xs font-semibold text-slate-700">
                  Raw SMS Message Body
                </label>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  Sample: {smsCode}
                </span>
              </div>
              <textarea
                id="sms-payload"
                rows={3}
                value={smsText}
                onChange={(e) => setSmsText(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#8B1D2C] focus:outline-none focus:ring-2 focus:ring-[#8B1D2C]/20"
              />
              <p className="mt-1 text-xs text-slate-500">
                Analyzed by Gemini AI Security Guard before storing (blocks prompt injection &amp; phishing).
              </p>
            </div>

            <div className="pt-1 space-y-2.5">
              <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={simulateExpired}
                  onChange={(e) => setSimulateExpired(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#8B1D2C]"
                />
                <span>
                  <span className="font-semibold text-slate-900">Simulate expired SMS (135s old)</span>
                  <span className="block text-slate-500">
                    Verifies codes older than 120 seconds are automatically discarded and never autofilled.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={simulateMissingField}
                  onChange={(e) => setSimulateMissingField(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#8B1D2C]"
                />
                <span>
                  <span className="font-semibold text-slate-900">Simulate missing OTP input (Clipboard fallback)</span>
                  <span className="block text-slate-500">
                    Verifies code is copied to clipboard and a notification prompts the user to paste.
                  </span>
                </span>
              </label>
            </div>

            {lastGuardVerdict && (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                  lastGuardVerdict.status === 'valid'
                    ? 'border-[#15803D]/30 bg-[#F0FDF4] text-[#166534]'
                    : lastGuardVerdict.status === 'missing_info'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-red-200 bg-red-50 text-red-900'
                }`}
              >
                {lastGuardVerdict.status === 'valid' ? (
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div>
                  <div className="font-semibold">
                    AI Guard: {lastGuardVerdict.status} ({Math.round(lastGuardVerdict.confidence * 100)}%)
                  </div>
                  <div className="mt-0.5">{lastGuardVerdict.reason}</div>
                </div>
              </div>
            )}

            {smsError && !lastGuardVerdict && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{smsError}</span>
              </div>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={handleSendSimulatedSms}
              disabled={sendingSms}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#8B1D2C] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#731623] disabled:opacity-60 transition-colors"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {sendingSms ? 'Analyzing & Forwarding...' : 'Send HUJI-OTP SMS to Relay'}
            </button>
          </div>
        </section>

        {/* Right Column: Simulated HUJI SSO Portal with real MutationObserver */}
        <section
          aria-labelledby="huji-portal-heading"
          className="xl:col-span-7 flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden relative"
        >
          {/* Simulated Chrome Address Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="h-4 w-4 text-[#15803D] shrink-0" aria-hidden="true" />
              <span className="font-mono text-xs text-slate-700 truncate">
                {portalApp === 'moodle'
                  ? 'https://moodle.cs.huji.ac.il/sso/login'
                  : 'https://www.huji.ac.il/dataj/controller/ihoker'}
              </span>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5">
              <button
                type="button"
                onClick={() => setPortalApp('moodle')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  portalApp === 'moodle'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Moodle SSO
              </button>
              <button
                type="button"
                onClick={() => setPortalApp('personal')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  portalApp === 'personal'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Personal Info
              </button>
            </div>
          </div>

          {/* Live Portal DOM Container observed by MutationObserver */}
          <div ref={portalContainerRef} className="p-6 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-slate-100">
                <div>
                  <h2 id="huji-portal-heading" className="text-base font-bold text-slate-900">
                    2. Hebrew University of Jerusalem — Single Sign-On
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {portalApp === 'moodle'
                      ? 'HUJI Moodle Academic Portal · *.huji.ac.il'
                      : 'HUJI Personal Information Portal · *.huji.ac.il'}
                  </p>
                </div>

                <div className="text-xs font-medium tabular-nums text-slate-600">
                  {isPolling ? (
                    <span className="text-[#1D4ED8] font-semibold">
                      Polling Relay ({pollSecondsLeft}s left)
                    </span>
                  ) : observerDetected ? (
                    <span className="text-[#15803D] font-semibold">OTP Field Detected</span>
                  ) : (
                    <span>Waiting for 2FA step</span>
                  )}
                </div>
              </div>

              {portalStep === 'credentials' && (
                <div className="mt-6 max-w-md space-y-4">
                  <p className="text-sm text-slate-600">
                    Advance to Step 2 to dynamically mount the 2FA verification input. The content script&apos;s{' '}
                    <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">MutationObserver</code>{' '}
                    will detect the input automatically and start polling the relay.
                  </p>
                  <div className="space-y-3">
                    <div>
                      <label htmlFor="huji-id" className="block text-xs font-semibold text-slate-700">
                        HUJI Username
                      </label>
                      <input
                        id="huji-id"
                        type="text"
                        defaultValue="student.huji@mail.huji.ac.il"
                        readOnly
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleProceedTo2FA}
                      className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition-colors"
                    >
                      Proceed to 2FA Verification
                    </button>
                  </div>
                </div>
              )}

              {portalStep === 'otp' && (
                <form onSubmit={handleSubmitOtpForm} className="mt-6 max-w-md space-y-4">
                  <p className="text-sm text-slate-700">
                    Waiting for the 6-digit SMS code from <strong>HUJI-OTP</strong>.{' '}
                    {autoSubmit ? (
                      <>
                        Experimental Auto-Submit is ON — the extension will click{' '}
                        <strong>Sign In</strong> after 150ms.
                      </>
                    ) : (
                      <>
                        Human-in-the-loop mode is active — the extension autofills your code and
                        lets you click <strong>Sign In</strong> manually.
                      </>
                    )}
                  </p>

                  {!simulateMissingField ? (
                    <div>
                      <label
                        htmlFor="huji-otp-code"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        One-Time Verification Code (6 digits)
                      </label>
                      <input
                        ref={otpInputRef}
                        id="huji-otp-code"
                        name="otp_code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        placeholder="000000"
                        value={otpInputValue}
                        onChange={(e) => setOtpInputValue(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-mono text-xl tracking-[0.28em] text-slate-900 tabular-nums focus:border-[#8B1D2C] focus:outline-none focus:ring-2 focus:ring-[#8B1D2C]/20"
                      />
                      {dispatchedEvents.length > 0 && (
                        <p className="mt-1.5 text-xs text-[#15803D] font-medium">
                          Dispatched DOM events: {dispatchedEvents.join(', ')} ·{' '}
                          {autoSubmit
                            ? 'Experimental Auto-Submit triggered (150ms)'
                            : 'Ready — click Sign In to continue'}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                      OTP input field intentionally omitted to test the Clipboard &amp; Notification fallback path.
                    </div>
                  )}

                  {fallbackNotification && (
                    <div
                      role="status"
                      className="flex items-start gap-2.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-3 text-xs text-blue-900"
                    >
                      <ClipboardCopy className="h-4 w-4 shrink-0 mt-0.5 text-blue-700" aria-hidden="true" />
                      <div>
                        <div className="font-semibold">Chrome Notification (Fallback)</div>
                        <div className="mt-0.5">{fallbackNotification}</div>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      ref={submitButtonRef}
                      type="submit"
                      disabled={!/^\d{6}$/.test(otpInputValue.trim())}
                      className="rounded-lg bg-[#8B1D2C] px-4 py-2 text-sm font-semibold text-white hover:bg-[#731623] disabled:opacity-45 transition-colors whitespace-nowrap"
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={handleResetPortal}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      Reset Flow
                    </button>
                  </div>
                </form>
              )}

              {portalStep === 'signed-in' && (
                <div className="mt-6 max-w-md space-y-4">
                  <div className="flex items-start gap-3 rounded-lg border border-[#15803D]/25 bg-[#F0FDF4] p-4">
                    <CheckCircle2 className="h-5 w-5 text-[#15803D] shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <h3 className="text-sm font-bold text-[#15803D]">
                        Authenticated to HUJI Portal
                      </h3>
                      <p className="mt-1 text-xs text-slate-700">
                        Code <code className="font-mono font-semibold">{otpInputValue}</code> was autofilled and{' '}
                        {wasAutoSubmitted
                          ? 'submitted via Experimental Auto-Submit.'
                          : 'confirmed by your manual Sign In click.'}{' '}
                        The relay copy was already purged on first read.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleResetPortal}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    Run Another Login Test
                  </button>
                </div>
              )}
            </div>

            {/* Subtle Shadow-DOM-equivalent Toast Notification */}
            {toastMessage && (
              <div
                role="status"
                aria-live="polite"
                className="mt-6 self-end inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white shadow-md"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>{toastMessage}</span>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Ephemeral Exchange Ledger (real session trace, never persisted) */}
      <section
        aria-labelledby="exchange-trace-heading"
        className="rounded-xl border border-slate-200 bg-white"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 id="exchange-trace-heading" className="text-sm font-bold text-slate-900">
              Live Relay &amp; Extension Event Trace
            </h2>
            <p className="text-xs text-slate-500">
              In-memory session trace showing real HTTP calls and DOM triggers (OTP values are never logged or persisted).
            </p>
          </div>
          {events.length > 0 && (
            <button
              type="button"
              onClick={() => setEvents([])}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              Clear Trace
            </button>
          )}
        </div>

        {events.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-slate-500">
            Click <strong>Proceed to 2FA Verification</strong> and then{' '}
            <strong>Send HUJI-OTP SMS to Relay</strong> to observe the full AI-guarded exchange.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 pl-6 pr-4 font-semibold w-28">Time</th>
                  <th className="py-2.5 px-4 font-semibold w-24">Action</th>
                  <th className="py-2.5 px-4 font-semibold w-44">Target</th>
                  <th className="py-2.5 pl-4 pr-6 font-semibold">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {events.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/60">
                    <td className="py-2.5 pl-6 pr-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {ev.timestamp}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {ev.method}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                      {ev.endpoint}
                    </td>
                    <td
                      className={`py-2.5 pl-4 pr-6 font-medium ${
                        ev.outcome === 'success'
                          ? 'text-[#15803D]'
                          : ev.outcome === 'error'
                            ? 'text-[#DC2626]'
                            : ev.outcome === 'warning'
                              ? 'text-[#B45309]'
                              : 'text-slate-700'
                      }`}
                    >
                      {ev.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
