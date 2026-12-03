/**
 * HUJI Auto-OTP — Onboarding Page Controller
 */

const DEFAULT_RELAY_URL = 'https://huji-otp-relay.personal-relay.workers.dev';

const endpointOtpUrl = document.getElementById('endpoint-otp-url');
const endpointTestUrl = document.getElementById('endpoint-test-url');
const authHeaderValue = document.getElementById('auth-header-value');

const tabIphone = document.getElementById('tab-iphone');
const tabAndroid = document.getElementById('tab-android');
const panelIphone = document.getElementById('panel-iphone');
const panelAndroid = document.getElementById('panel-android');

const btnStartTest = document.getElementById('btn-start-test');
const btnCopyTestUrl = document.getElementById('btn-copy-test-url');
const testStatus = document.getElementById('test-status');
const testStatusIcon = document.getElementById('test-status-icon');
const testStatusText = document.getElementById('test-status-text');

const syncTokenInput = document.getElementById('sync-token-input');
const btnSyncToken = document.getElementById('btn-sync-token');
const tokenSyncStatus = document.getElementById('token-sync-status');

const relayUrlInput = document.getElementById('relay-url-input');
const btnSaveRelay = document.getElementById('btn-save-relay');
const btnResetRelay = document.getElementById('btn-reset-relay');
const relaySaveStatus = document.getElementById('relay-save-status');

let pollTimerId = null;
let pollDeadline = 0;

function renderEndpoints(relayUrl, userToken) {
  const cleanUrl = (relayUrl || DEFAULT_RELAY_URL).replace(/\/+$/, '');
  const otpEndpoint = `${cleanUrl}/api/otp`;
  const testEndpoint = `${cleanUrl}/api/test`;

  endpointOtpUrl.textContent = otpEndpoint;
  endpointTestUrl.textContent = testEndpoint;
  authHeaderValue.textContent = `Bearer ${userToken}`;
  relayUrlInput.value = cleanUrl;
}

function selectPhoneTab(platform) {
  const isIphone = platform === 'iphone';
  tabIphone.classList.toggle('active', isIphone);
  tabIphone.setAttribute('aria-selected', String(isIphone));
  panelIphone.hidden = !isIphone;

  tabAndroid.classList.toggle('active', !isIphone);
  tabAndroid.setAttribute('aria-selected', String(!isIphone));
  panelAndroid.hidden = isIphone;
}

async function copyText(text, buttonEl) {
  const originalLabel = buttonEl.textContent;
  try {
    await navigator.clipboard.writeText(text);
    buttonEl.textContent = 'Copied!';
  } catch {
    buttonEl.textContent = 'Copy Failed';
  }
  setTimeout(() => {
    buttonEl.textContent = originalLabel;
  }, 1600);
}

async function loadInitialState() {
  const data = await chrome.storage.local.get(['relayUrl', 'userToken', 'configured']);
  const relayUrl = data.relayUrl || DEFAULT_RELAY_URL;
  const userToken = data.userToken || '';
  renderEndpoints(relayUrl, userToken);

  if (data.configured === true) {
    setTestState('verified', 'Your phone connection is verified and ready.');
  }
}

function setTestState(state, text) {
  testStatus.dataset.state = state;
  testStatusText.textContent = text;
  if (state === 'verified') {
    testStatusIcon.textContent = '✓';
  } else if (state === 'listening') {
    testStatusIcon.textContent = '…';
  } else {
    testStatusIcon.textContent = '';
  }
}

function stopTestPolling() {
  if (pollTimerId !== null) {
    clearTimeout(pollTimerId);
    pollTimerId = null;
  }
  btnStartTest.textContent = 'Test Connection';
}

function pollForTestPing() {
  if (Date.now() > pollDeadline) {
    stopTestPolling();
    setTestState('idle', 'No ping received after 2 minutes. Click "Test Connection" to try again.');
    return;
  }

  chrome.runtime.sendMessage({ type: 'CHECK_TEST_PING' }, (response) => {
    if (response && response.verified) {
      stopTestPolling();
      setTestState('verified', 'Connection verified! Your phone is linked to Chrome.');
      return;
    }
    pollTimerId = window.setTimeout(pollForTestPing, 1200);
  });
}

tabIphone.addEventListener('click', () => selectPhoneTab('iphone'));
tabAndroid.addEventListener('click', () => selectPhoneTab('android'));

document.querySelectorAll('.btn-copy').forEach((btn) => {
  btn.addEventListener('click', () => {
    const targetId = btn.getAttribute('data-copy-target');
    const target = targetId ? document.getElementById(targetId) : null;
    if (target && target.textContent) {
      void copyText(target.textContent, btn);
    }
  });
});

btnCopyTestUrl.addEventListener('click', () => {
  if (endpointTestUrl.textContent) {
    void copyText(endpointTestUrl.textContent, btnCopyTestUrl);
  }
});

btnStartTest.addEventListener('click', () => {
  if (pollTimerId !== null) {
    stopTestPolling();
    setTestState('idle', 'Stopped listening.');
    return;
  }
  pollDeadline = Date.now() + 120_000;
  btnStartTest.textContent = 'Stop Listening';
  setTestState('listening', 'Listening for a test ping from your phone (up to 2 minutes)...');
  pollForTestPing();
});

btnSyncToken.addEventListener('click', () => {
  const raw = syncTokenInput.value.trim();
  const cleaned = raw.replace(/^Bearer\s+/i, '').trim();
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(cleaned)) {
    tokenSyncStatus.style.color = '#DC2626';
    tokenSyncStatus.textContent = 'Please paste a valid token (32–128 characters, letters/numbers/-/_).';
    return;
  }

  chrome.runtime.sendMessage({ type: 'SET_USER_TOKEN', userToken: cleaned }, async (response) => {
    if (response && response.userToken) {
      const stored = await chrome.storage.local.get(['relayUrl']);
      renderEndpoints(stored.relayUrl || DEFAULT_RELAY_URL, response.userToken);
      syncTokenInput.value = '';
      tokenSyncStatus.style.color = '#15803D';
      tokenSyncStatus.textContent = 'Token synced! This Chrome profile now shares your phone setup.';
    } else {
      tokenSyncStatus.style.color = '#DC2626';
      tokenSyncStatus.textContent = 'Could not save token. Please check the format and try again.';
    }
  });
});

btnSaveRelay.addEventListener('click', async () => {
  const raw = relayUrlInput.value.trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    relaySaveStatus.style.color = '#DC2626';
    relaySaveStatus.textContent = 'Please enter a valid HTTPS URL.';
    return;
  }

  if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
    relaySaveStatus.style.color = '#DC2626';
    relaySaveStatus.textContent = 'Relay URL must use HTTPS for transport security.';
    return;
  }

  const originPattern = `${parsed.origin}/*`;
  if (chrome.permissions && chrome.permissions.request) {
    try {
      await chrome.permissions.request({ origins: [originPattern] });
    } catch {
      // Already granted or cancelled
    }
  }

  await chrome.storage.local.set({ relayUrl: parsed.origin });
  const stored = await chrome.storage.local.get(['userToken']);
  renderEndpoints(parsed.origin, stored.userToken || '');
  relaySaveStatus.style.color = '#15803D';
  relaySaveStatus.textContent = 'Custom Relay URL saved.';
});

btnResetRelay.addEventListener('click', async () => {
  await chrome.storage.local.set({ relayUrl: DEFAULT_RELAY_URL });
  const stored = await chrome.storage.local.get(['userToken']);
  renderEndpoints(DEFAULT_RELAY_URL, stored.userToken || '');
  relaySaveStatus.style.color = '#15803D';
  relaySaveStatus.textContent = 'Reset to default shared relay URL.';
});

void loadInitialState();
