/**
 * HUJI Auto-OTP — Content Script (*://*.huji.ac.il/*)
 *
 * - Uses MutationObserver to detect 2FA / OTP input fields across HUJI SSO, Moodle,
 *   and Personal Information (מידע אישי), including SPA transitions and dynamic redirects.
 * - Signals background.js to poll the Relay for up to 120 seconds.
 * - Autofills the 6-digit code and dispatches input/change/blur events.
 * - Human-in-the-loop default (autoSubmit: false): displays
 *   "HUJI OTP autofilled — click Sign In to continue" and leaves form submission to the user.
 * - Optional experimental setting (autoSubmit: true): clicks Sign In after 150ms.
 * - Fallback: copies to clipboard and triggers a browser notification if the input field
 *   cannot be reliably located.
 */

(() => {
  const OTP_TTL_MS = 120_000;
  const OTP_KEYWORD_PATTERN =
    /\b(otp|totp|2fa|mfa|passcode|verification|verify|sms|token|code)\b|קוד|אימות|חד\s*פעמי/i;
  const EXCLUDED_FIELD_PATTERN =
    /\b(user|username|email|mail|pass|password|search|query|idnumber|teudat|tz)\b|תעודת|סיסמה|משתמש/i;

  let pollingStarted = false;
  let lastFilledCodeAt = 0;

  function isElementVisible(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getAssociatedLabelText(input) {
    const parts = [];
    if (input.labels) {
      for (const label of input.labels) {
        if (label.textContent) parts.push(label.textContent);
      }
    }
    const ariaLabelledBy = input.getAttribute('aria-labelledby');
    if (ariaLabelledBy) {
      for (const id of ariaLabelledBy.split(/\s+/)) {
        const ref = document.getElementById(id);
        if (ref && ref.textContent) parts.push(ref.textContent);
      }
    }
    return parts.join(' ');
  }

  function scoreOtpInput(input) {
    if (input.disabled || input.readOnly) return -1;
    const type = (input.type || 'text').toLowerCase();
    if (!['text', 'tel', 'number', 'password'].includes(type)) return -1;
    if (!isElementVisible(input)) return -1;

    const autocomplete = (input.getAttribute('autocomplete') || '').toLowerCase();
    const inputMode = (input.getAttribute('inputmode') || '').toLowerCase();
    const descriptor = [
      input.name,
      input.id,
      input.placeholder,
      input.getAttribute('aria-label') || '',
      getAssociatedLabelText(input),
    ].join(' ');

    if (autocomplete === 'one-time-code') {
      return 100;
    }

    if (type === 'password' && !OTP_KEYWORD_PATTERN.test(descriptor)) {
      return -1;
    }

    if (EXCLUDED_FIELD_PATTERN.test(descriptor) && !OTP_KEYWORD_PATTERN.test(descriptor)) {
      return -1;
    }

    let score = 0;
    if (OTP_KEYWORD_PATTERN.test(descriptor)) score += 60;
    if (inputMode === 'numeric' || inputMode === 'decimal') score += 20;
    if (input.maxLength === 6) score += 25;
    if (input.pattern && /\\d\{6\}|\[0-9\]\{6\}/.test(input.pattern)) score += 25;

    return score >= 50 ? score : -1;
  }

  /**
   * Detects either a single 6-digit OTP input OR a 6-box segmented OTP input group.
   */
  function findOtpTargets() {
    const inputs = Array.from(document.querySelectorAll('input'));

    // Check for 6-box segmented single-character OTP inputs
    const singleCharInputs = inputs.filter(
      (el) =>
        !el.disabled &&
        !el.readOnly &&
        isElementVisible(el) &&
        el.maxLength === 1 &&
        ['text', 'tel', 'number'].includes((el.type || 'text').toLowerCase())
    );
    if (singleCharInputs.length === 6) {
      return { mode: 'segmented', inputs: singleCharInputs };
    }

    let bestInput = null;
    let bestScore = -1;
    for (const input of inputs) {
      const score = scoreOtpInput(input);
      if (score > bestScore) {
        bestScore = score;
        bestInput = input;
      }
    }

    if (bestInput) {
      return { mode: 'single', inputs: [bestInput] };
    }

    return null;
  }

  const SUBMIT_LABEL_PATTERN =
    /\b(sign\s*in|log\s*in|login|submit|verify|continue|confirm|next|enter|ok)\b|כניסה|התחבר|אישור|אימות|המשך|שלח/i;
  const CANCEL_LABEL_PATTERN =
    /\b(cancel|back|resend|reset|clear|help|forgot)\b|ביטול|חזור|שלח\s*שוב|איפוס/i;

  function findSubmitButton(otpInput) {
    const scope = (otpInput && otpInput.closest('form')) || document;
    const candidates = Array.from(
      scope.querySelectorAll(
        'button[type="submit"], input[type="submit"], button:not([type]), button[type="button"], input[type="button"]'
      )
    ).filter((el) => !el.disabled && isElementVisible(el));

    // Prefer explicit submit controls that are not cancel/resend buttons
    const explicitSubmit = candidates.find((el) => {
      const type = (el.getAttribute('type') || '').toLowerCase();
      const label = (el.textContent || el.value || el.getAttribute('aria-label') || '').trim();
      if (CANCEL_LABEL_PATTERN.test(label)) return false;
      return type === 'submit';
    });
    if (explicitSubmit) return explicitSubmit;

    // Next prefer visible buttons whose text matches Sign In / Submit / Verify / כניסה / אישור
    const labeledButton = candidates.find((el) => {
      const label = (el.textContent || el.value || el.getAttribute('aria-label') || '').trim();
      return !CANCEL_LABEL_PATTERN.test(label) && SUBMIT_LABEL_PATTERN.test(label);
    });
    if (labeledButton) return labeledButton;

    // Fallback to the first enabled non-cancel button inside the same form
    if (scope !== document && candidates.length > 0) {
      return (
        candidates.find((el) => {
          const label = (el.textContent || el.value || el.getAttribute('aria-label') || '').trim();
          return !CANCEL_LABEL_PATTERN.test(label);
        }) || null
      );
    }

    return null;
  }

  function setNativeInputValue(input, value) {
    const prototype = Object.getPrototypeOf(input);
    const descriptor =
      Object.getOwnPropertyDescriptor(prototype, 'value') ||
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');

    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(input, value);
    } else {
      input.value = value;
    }

    input.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    input.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    input.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
  }

  function showToast(messageText) {
    const existingHost = document.getElementById('huji-auto-otp-toast-host');
    if (existingHost) existingHost.remove();

    const host = document.createElement('div');
    host.id = 'huji-auto-otp-toast-host';
    host.style.position = 'fixed';
    host.style.right = '20px';
    host.style.bottom = '20px';
    host.style.zIndex = '2147483647';
    host.style.pointerEvents = 'none';

    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      .toast {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 16px;
        background: #0F172A;
        color: #F8FAFC;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 10px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        font-size: 13px;
        font-weight: 500;
        box-shadow: 0 10px 25px rgba(15, 23, 42, 0.22);
        opacity: 0;
        transform: translateY(8px);
        transition: opacity 180ms ease, transform 180ms ease;
      }
      .toast.visible {
        opacity: 1;
        transform: translateY(0);
      }
      .check {
        width: 16px;
        height: 16px;
        color: #4ADE80;
        flex-shrink: 0;
      }
    `;

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('class', 'check');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'M5 10.5L8.5 14L15.5 6.5');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);

    const text = document.createElement('span');
    text.textContent = messageText;

    toast.appendChild(svg);
    toast.appendChild(text);
    shadow.appendChild(style);
    shadow.appendChild(toast);
    document.body.appendChild(host);

    requestAnimationFrame(() => {
      toast.classList.add('visible');
    });

    setTimeout(() => {
      toast.classList.remove('visible');
      setTimeout(() => host.remove(), 220);
    }, 3800);
  }

  async function handleClipboardFallback(code) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
    } catch {
      copied = false;
    }
    chrome.runtime.sendMessage({ type: 'OTP_FALLBACK_NOTIFY', copied });
  }

  async function autofillOtp(code, createdAt) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return;
    if (typeof createdAt === 'number' && Date.now() - createdAt > OTP_TTL_MS) {
      return;
    }

    const targets = findOtpTargets();
    if (!targets) {
      await handleClipboardFallback(code);
      return;
    }

    let primaryInput = null;
    if (targets.mode === 'segmented') {
      targets.inputs.forEach((input, idx) => {
        input.focus();
        setNativeInputValue(input, code[idx] || '');
      });
      primaryInput = targets.inputs[targets.inputs.length - 1] || targets.inputs[0];
    } else {
      const input = targets.inputs[0];
      input.focus();
      setNativeInputValue(input, code);
      primaryInput = input;
    }

    let autoSubmit = false;
    try {
      const stored = await chrome.storage.local.get(['autoSubmit']);
      autoSubmit = stored.autoSubmit === true;
    } catch {
      autoSubmit = false;
    }

    lastFilledCodeAt = Date.now();
    pollingStarted = false;

    if (!autoSubmit) {
      showToast('HUJI OTP autofilled — click Sign In to continue');
      return;
    }

    showToast('HUJI OTP autofilled — signing in...');

    // Experimental opt-in: locate and click the Sign In / Submit button after 150ms
    window.setTimeout(() => {
      const submitBtn = findSubmitButton(primaryInput);
      if (submitBtn && !submitBtn.disabled) {
        submitBtn.click();
        return;
      }
      const form = primaryInput && primaryInput.closest('form');
      if (form && typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      }
    }, 150);
  }

  function scanAndStartPolling() {
    if (pollingStarted) return;
    if (Date.now() - lastFilledCodeAt < 5_000) return;

    const targets = findOtpTargets();
    if (!targets) return;

    pollingStarted = true;
    chrome.runtime.sendMessage({ type: 'START_OTP_POLL' }, (response) => {
      if (chrome.runtime.lastError || !response?.started) {
        pollingStarted = false;
      }
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'OTP_RECEIVED') {
      autofillOtp(message.code, message.createdAt)
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    return false;
  });

  // Initial scan + MutationObserver for SPA/dynamic HUJI SSO redirects
  scanAndStartPolling();

  let scanDebounceTimer = null;
  const observer = new MutationObserver(() => {
    if (scanDebounceTimer !== null) return;
    scanDebounceTimer = window.setTimeout(() => {
      scanDebounceTimer = null;
      scanAndStartPolling();
    }, 250);
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class', 'hidden', 'disabled'],
  });

  window.addEventListener('beforeunload', () => {
    observer.disconnect();
    if (pollingStarted) {
      chrome.runtime.sendMessage({ type: 'STOP_OTP_POLL' });
    }
  });
})();
