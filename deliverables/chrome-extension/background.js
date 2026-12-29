/**
 * HUJI Auto-OTP — Background Service Worker (Manifest V3)
 *
 * Security & Privacy guarantees:
 * - Generates a 256-bit cryptographically random USER_TOKEN on first install.
 * - Never writes OTP codes or SMS history to chrome.storage, localStorage, or console logs.
 * - Strictly enforces the 120-second TTL window and stops polling once delivered or expired.
 */

const DEFAULT_RELAY_URL = 'https://huji-otp-relay.personal-relay.workers.dev';
const OTP_TTL_MS = 120_000;
const POLL_INTERVAL_MS = 800;
const POLL_CLEANUP_ALARM = 'huji-otp-poll-cleanup';

/** @type {Map<number, { startedAt: number, timerId: number | null, active: boolean }>} */
const activeTabPolls = new Map();

/**
 * Generates a cryptographically secure 256-bit URL-safe token.
 */
function generateSecureToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Validates that the configured relay URL uses HTTPS (or localhost for local dev testing).
 */
function normalizeRelayUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return DEFAULT_RELAY_URL;
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === 'https:';
    const isLocalDev =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalDev) {
      return DEFAULT_RELAY_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_RELAY_URL;
  }
}

async function getConfig() {
  const stored = await chrome.storage.local.get([
    'userToken',
    'relayUrl',
    'enabled',
    'configured',
    'autoSubmit',
  ]);

  let userToken = stored.userToken;
  if (typeof userToken !== 'string' || userToken.length < 32) {
    userToken = generateSecureToken();
    await chrome.storage.local.set({ userToken });
  }

  return {
    userToken,
    relayUrl: normalizeRelayUrl(stored.relayUrl || DEFAULT_RELAY_URL),
    enabled: stored.enabled !== false,
    configured: stored.configured === true,
    autoSubmit: stored.autoSubmit === true,
  };
}

chrome.runtime.onInstalled.addListener(async (details) => {
  const existing = await chrome.storage.local.get([
    'userToken',
    'relayUrl',
    'enabled',
    'configured',
    'autoSubmit',
  ]);
  const updates = {};

  if (typeof existing.userToken !== 'string' || existing.userToken.length < 32) {
    updates.userToken = generateSecureToken();
  }
  if (typeof existing.relayUrl !== 'string' || !existing.relayUrl) {
    updates.relayUrl = DEFAULT_RELAY_URL;
  }
  if (typeof existing.enabled !== 'boolean') {
    updates.enabled = true;
  }
  if (typeof existing.configured !== 'boolean') {
    updates.configured = false;
  }
  if (typeof existing.autoSubmit !== 'boolean') {
    updates.autoSubmit = false;
  }

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }

  if (details.reason === 'install') {
    await chrome.tabs.create({
      url: chrome.runtime.getURL('onboarding.html'),
    });
  }
});

function stopPollingForTab(tabId) {
  const existing = activeTabPolls.get(tabId);
  if (!existing) return;
  existing.active = false;
  if (existing.timerId !== null) {
    clearTimeout(existing.timerId);
  }
  activeTabPolls.delete(tabId);
}

async function pollRelayOnce(relayUrl, userToken) {
  const response = await fetch(`${relayUrl}/api/otp`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${userToken}`,
      Accept: 'application/json',
    },
    cache: 'no-store',
  });

  if (response.status === 204 || response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Relay responded with status ${response.status}`);
  }

  const payload = await response.json();
  if (
    !payload ||
    typeof payload.code !== 'string' ||
    !/^\d{6}$/.test(payload.code) ||
    typeof payload.createdAt !== 'number'
  ) {
    return null;
  }

  // Defense-in-depth: strictly enforce 120-second TTL on the client too
  const ageMs = Date.now() - payload.createdAt;
  if (ageMs < 0 || ageMs > OTP_TTL_MS) {
    return null;
  }

  return {
    code: payload.code,
    createdAt: payload.createdAt,
  };
}

async function startPollingForTab(tabId) {
  const config = await getConfig();
  if (!config.enabled) {
    return { started: false, reason: 'disabled' };
  }

  stopPollingForTab(tabId);

  const pollState = {
    startedAt: Date.now(),
    timerId: null,
    active: true,
  };
  activeTabPolls.set(tabId, pollState);

  // Schedule safety cleanup alarm in case the service worker suspends mid-poll
  chrome.alarms.create(POLL_CLEANUP_ALARM, { delayInMinutes: 2.1 });

  const tick = async () => {
    const current = activeTabPolls.get(tabId);
    if (!current || !current.active) return;

    if (Date.now() - current.startedAt >= OTP_TTL_MS) {
      stopPollingForTab(tabId);
      return;
    }

    await chrome.runtime.getPlatformInfo().catch(() => {});

    try {
      const latestConfig = await getConfig();
      if (!latestConfig.enabled) {
        stopPollingForTab(tabId);
        return;
      }

      const otp = await pollRelayOnce(latestConfig.relayUrl, latestConfig.userToken);
      if (otp && current.active) {
        stopPollingForTab(tabId);
        try {
          await chrome.tabs.sendMessage(tabId, {
            type: 'OTP_RECEIVED',
            code: otp.code,
            createdAt: otp.createdAt,
          });
        } catch {
          // Tab closed or content script unavailable; notify user safely without persisting code
          chrome.notifications.create({
            type: 'basic',
            iconUrl: chrome.runtime.getURL('icons/icon128.png'),
            title: 'HUJI Auto-OTP',
            message: 'A HUJI OTP arrived, but the login tab was no longer active.',
          });
        }
        return;
      }
    } catch {
      // Transient network error: keep polling until the 120s window expires
    }

    if (current.active) {
      current.timerId = setTimeout(tick, POLL_INTERVAL_MS);
    }
  };

  void tick();
  return { started: true };
}

chrome.tabs.onRemoved.addListener((tabId) => {
  stopPollingForTab(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    stopPollingForTab(tabId);
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === POLL_CLEANUP_ALARM) {
    const now = Date.now();
    for (const [tabId, state] of activeTabPolls.entries()) {
      if (now - state.startedAt >= OTP_TTL_MS) {
        stopPollingForTab(tabId);
      }
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  if (message.type === 'START_OTP_POLL') {
    const tabId = sender.tab?.id;
    if (typeof tabId !== 'number') {
      sendResponse({ started: false, reason: 'missing_tab' });
      return false;
    }
    startPollingForTab(tabId)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ started: false, reason: 'error' }));
    return true;
  }

  if (message.type === 'STOP_OTP_POLL') {
    const tabId = sender.tab?.id;
    if (typeof tabId === 'number') {
      stopPollingForTab(tabId);
    }
    sendResponse({ stopped: true });
    return false;
  }

  if (message.type === 'OTP_FALLBACK_NOTIFY') {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: 'HUJI Auto-OTP — Ready to Paste',
      message: message.copied
        ? 'Your 6-digit HUJI code was copied to your clipboard. Paste it into the verification box.'
        : 'A HUJI OTP was received, but the input field could not be detected.',
    });
    sendResponse({ notified: true });
    return false;
  }

  if (message.type === 'CHECK_TEST_PING') {
    getConfig()
      .then(async (config) => {
        const res = await fetch(`${config.relayUrl}/api/test`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${config.userToken}`,
            Accept: 'application/json',
          },
          cache: 'no-store',
        });
        if (res.status === 200) {
          const data = await res.json();
          if (data && data.verified === true) {
            await chrome.storage.local.set({ configured: true });
            sendResponse({ verified: true, receivedAt: data.receivedAt });
            return;
          }
        }
        sendResponse({ verified: false });
      })
      .catch(() => sendResponse({ verified: false, error: 'network_error' }));
    return true;
  }

  if (message.type === 'REGENERATE_TOKEN') {
    const nextToken = generateSecureToken();
    for (const tabId of activeTabPolls.keys()) {
      stopPollingForTab(tabId);
    }
    chrome.storage.local
      .set({ userToken: nextToken, configured: false })
      .then(() => sendResponse({ userToken: nextToken }))
      .catch(() => sendResponse({ error: 'storage_error' }));
    return true;
  }

  if (message.type === 'SET_USER_TOKEN') {
    const raw = typeof message.userToken === 'string' ? message.userToken.trim() : '';
    const cleaned = raw.replace(/^Bearer\s+/i, '').trim();
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(cleaned)) {
      sendResponse({ error: 'invalid_token' });
      return false;
    }
    for (const tabId of activeTabPolls.keys()) {
      stopPollingForTab(tabId);
    }
    chrome.storage.local
      .set({ userToken: cleaned })
      .then(() => sendResponse({ userToken: cleaned }))
      .catch(() => sendResponse({ error: 'storage_error' }));
    return true;
  }

  if (message.type === 'ANALYZE_DEMO') {
    const smsText = typeof message.sms_text === 'string' ? message.sms_text : '';
    const senderId =
      typeof message.sender_id === 'string' && message.sender_id.trim()
        ? message.sender_id.trim()
        : 'HUJI-OTP';
    const targetDomain =
      typeof message.target_domain === 'string' && message.target_domain.trim()
        ? message.target_domain.trim()
        : 'sso.huji.ac.il';

    getConfig()
      .then(async (config) => {
        const res = await fetch(`${config.relayUrl}/api/analyze-demo`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.userToken}`,
            Accept: 'application/json',
          },
          body: JSON.stringify({
            sms_text: smsText,
            sender_id: senderId,
            target_domain: targetDomain,
          }),
          cache: 'no-store',
        });

        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          sendResponse({
            ok: false,
            error:
              (payload && typeof payload.error === 'string' && payload.error) ||
              `Relay returned HTTP ${res.status}.`,
          });
          return;
        }

        sendResponse({ ok: true, result: payload });
      })
      .catch(() => {
        sendResponse({
          ok: false,
          error: 'Could not reach the relay server. Check your internet connection or custom relay URL.',
        });
      });
    return true;
  }

  return false;
});
