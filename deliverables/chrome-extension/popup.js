/**
 * HUJI Auto-OTP — Popup Controller
 */

const toggleEnabled = document.getElementById('toggle-enabled');
const enabledHint = document.getElementById('enabled-hint');
const connectionStatus = document.getElementById('connection-status');
const tokenPreview = document.getElementById('token-preview');
const btnOnboarding = document.getElementById('btn-onboarding');
const btnRegen = document.getElementById('btn-regen');
const regenConfirm = document.getElementById('regen-confirm');
const btnRegenConfirm = document.getElementById('btn-regen-confirm');
const btnRegenCancel = document.getElementById('btn-regen-cancel');
const feedback = document.getElementById('feedback');

function maskToken(token) {
  if (typeof token !== 'string' || token.length < 12) return 'Not generated';
  return `${token.slice(0, 8)}••••••••••••${token.slice(-6)}`;
}

function renderState(state) {
  const isEnabled = state.enabled !== false;
  const isConfigured = state.configured === true;

  toggleEnabled.checked = isEnabled;
  enabledHint.textContent = isEnabled
    ? 'Listening on *.huji.ac.il login pages'
    : 'Paused — autofill disabled';

  connectionStatus.textContent = isConfigured ? 'Configured' : 'Not Configured';
  connectionStatus.classList.toggle('configured', isConfigured);

  tokenPreview.textContent = maskToken(state.userToken);
}

async function loadState() {
  const state = await chrome.storage.local.get(['enabled', 'configured', 'userToken']);
  renderState(state);
}

toggleEnabled.addEventListener('change', async () => {
  const enabled = toggleEnabled.checked;
  await chrome.storage.local.set({ enabled });
  enabledHint.textContent = enabled
    ? 'Listening on *.huji.ac.il login pages'
    : 'Paused — autofill disabled';
  feedback.textContent = enabled ? 'Autofill enabled.' : 'Autofill paused.';
});

btnOnboarding.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('onboarding.html') });
});

btnRegen.addEventListener('click', () => {
  regenConfirm.hidden = false;
});

btnRegenCancel.addEventListener('click', () => {
  regenConfirm.hidden = true;
});

btnRegenConfirm.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'REGENERATE_TOKEN' }, (response) => {
    regenConfirm.hidden = true;
    if (response && response.userToken) {
      renderState({
        enabled: toggleEnabled.checked,
        configured: false,
        userToken: response.userToken,
      });
      feedback.textContent = 'New token generated. Update your iPhone Shortcut header.';
    } else {
      feedback.textContent = 'Unable to regenerate token.';
    }
  });
});

void loadState();
