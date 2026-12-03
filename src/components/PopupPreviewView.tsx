import { useState } from 'react';
import { BookOpen, RefreshCw } from 'lucide-react';
import { maskUserToken } from '../utils/tokenGenerator';

interface PopupPreviewViewProps {
  extensionEnabled: boolean;
  onToggleEnabled: (next: boolean) => void;
  isConfigured: boolean;
  userToken: string;
  onOpenOnboarding: () => void;
  onRegenerateToken: () => void;
}

export function PopupPreviewView({
  extensionEnabled,
  onToggleEnabled,
  isConfigured,
  userToken,
  onOpenOnboarding,
  onRegenerateToken,
}: PopupPreviewViewProps) {
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleToggle = () => {
    const next = !extensionEnabled;
    onToggleEnabled(next);
    setFeedback(next ? 'Autofill enabled for *.huji.ac.il.' : 'Autofill paused.');
  };

  const handleConfirmRegen = () => {
    onRegenerateToken();
    setConfirmRegen(false);
    setFeedback('Fresh 256-bit USER_TOKEN generated. Update your iPhone Shortcut header.');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Chrome Extension Popup
        </h1>
        <p className="mt-1 text-sm text-slate-600 max-w-2xl">
          Interactive preview of <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">popup.html</code> wired directly to the workbench state. Toggling Enable/Disable or regenerating the token immediately updates the Live Relay Lab and Onboarding view.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-6 items-start">
        {/* Authentic 340px Chrome Extension Popup Frame */}
        <div className="flex justify-center lg:justify-start">
          <div className="w-full max-w-[340px] rounded-xl border border-slate-300 bg-[#F8FAFC] p-4 shadow-sm space-y-3.5">
            <div className="flex items-center gap-2.5">
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#8B1D2C] text-sm font-bold text-white"
                aria-hidden="true"
              >
                H
              </span>
              <div>
                <div className="font-display text-sm font-bold text-slate-900 leading-tight">
                  HUJI Auto-OTP
                </div>
                <div className="text-xs text-slate-500">iPhone &amp; Android SMS Relay for HUJI SSO</div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900">Auto-Fill &amp; Sign-In</div>
                  <div className="text-[11px] text-slate-500">
                    {extensionEnabled
                      ? 'Listening on *.huji.ac.il login pages'
                      : 'Paused — autofill disabled'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={extensionEnabled}
                  aria-label="Enable HUJI Auto-OTP"
                  onClick={handleToggle}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B1D2C] ${
                    extensionEnabled ? 'bg-[#8B1D2C]' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      extensionEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="h-px bg-slate-100" />

              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900">Phone Relay Status</span>
                <span
                  className={`font-semibold ${
                    isConfigured ? 'text-[#15803D]' : 'text-[#B45309]'
                  }`}
                >
                  {isConfigured ? 'Configured' : 'Not Configured'}
                </span>
              </div>

              <div className="h-px bg-slate-100" />

              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-900">Active Token</div>
                <code className="block rounded-md bg-slate-100 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 truncate">
                  {maskUserToken(userToken)}
                </code>
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={onOpenOnboarding}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#8B1D2C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#731623] transition-colors"
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Open Setup Guide
              </button>

              <button
                type="button"
                onClick={() => setConfirmRegen(true)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Regenerate User Token
              </button>

              {confirmRegen && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-2.5">
                  <p className="text-xs text-red-900">
                    Generating a new token invalidates your current iPhone Shortcut header until you paste the new one.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleConfirmRegen}
                      className="flex-1 rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      Confirm Regenerate
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRegen(false)}
                      className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            {feedback && (
              <p role="status" aria-live="polite" className="text-xs font-medium text-[#15803D]">
                {feedback}
              </p>
            )}
          </div>
        </div>

        {/* Manifest V3 Security & Permission Matrix */}
        <section
          aria-labelledby="popup-security-heading"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 id="popup-security-heading" className="text-sm font-bold text-slate-900">
              Manifest V3 Least-Privilege &amp; Privacy Specification
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Verified properties enforced across <code className="text-[11px]">manifest.json</code>, <code className="text-[11px]">background.js</code>, and <code className="text-[11px]">content.js</code>.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <th className="w-44 bg-slate-50 px-5 py-3 font-semibold text-slate-700">
                    Host Permissions
                  </th>
                  <td className="px-5 py-3 font-mono text-slate-900">
                    *://*.huji.ac.il/* · https://huji-otp-relay.personal-relay.workers.dev/*
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 px-5 py-3 font-semibold text-slate-700">
                    Active Polling
                  </th>
                  <td className="px-5 py-3 text-slate-700">
                    Polls every <code className="font-mono">800ms</code> with MV3 Service Worker keep-alive (<code className="font-mono">getPlatformInfo</code>) for up to 120 seconds.
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 px-5 py-3 font-semibold text-slate-700">
                    Code Persistence
                  </th>
                  <td className="px-5 py-3 text-slate-700">
                    Zero persistence &amp; strict multi-user isolation keyed per unique Bearer token (120s TTL, deleted immediately on GET).
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 px-5 py-3 font-semibold text-slate-700">
                    Auto-Fill &amp; Submit
                  </th>
                  <td className="px-5 py-3 text-slate-700">
                    Dispatches <code className="font-mono">input</code>, <code className="font-mono">change</code>, and <code className="font-mono">blur</code> events, then clicks Sign In automatically after 150ms.
                  </td>
                </tr>
                <tr>
                  <th className="bg-slate-50 px-5 py-3 font-semibold text-slate-700">
                    Token Rotation
                  </th>
                  <td className="px-5 py-3 text-slate-700">
                    Regenerating <code className="font-mono">USER_TOKEN</code> immediately stops active tab polls, resets status to Not Configured, and issues a fresh 256-bit Web Crypto token.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
