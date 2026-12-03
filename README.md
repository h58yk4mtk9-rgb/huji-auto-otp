# HUJI Auto-OTP (Chrome Extension + iPhone & Android SMS Relay)

Automatically captures 2FA SMS verification codes sent by the Hebrew University of Jerusalem (`HUJI-OTP`) on your **iPhone** or **Android** phone, autofills them into HUJI SSO login pages (`*.huji.ac.il` — Moodle, Personal Information / מידע אישי, and university portals) in Google Chrome, and clicks Sign In automatically.

## Directory Structure

```text
deliverables/
├── cloudflare-worker/
│   ├── src/index.ts        # Multi-user HTTPS relay (POST/GET /api/otp, POST/GET /api/test)
│   ├── wrangler.toml       # Cloudflare Worker & KV namespace config
│   ├── package.json
│   └── tsconfig.json
└── chrome-extension/
    ├── manifest.json       # Manifest V3 (least-privilege permissions)
    ├── background.js       # Service worker: token generation, 800ms keep-alive polling
    ├── content.js          # MutationObserver OTP detector, autofill + 150ms auto-submit
    ├── popup.html / js / css
    ├── onboarding.html / js / css
    └── icons/
        ├── icon16.png
        ├── icon48.png
        └── icon128.png
```

## 1. For Friends: Load the Chrome Extension (No Cloudflare Account Needed)

The Chrome Extension is pre-configured to use the shared relay at `https://huji-otp-relay.personal-relay.workers.dev`, and every user gets their own private 256-bit Bearer token so codes are strictly isolated per user.

1. Unzip the bundle and open Google Chrome to `chrome://extensions`.
2. Turn on **Developer mode** (top-right switch).
3. Click **Load unpacked** and choose the `chrome-extension/` folder.
4. The **Phone Setup Guide** opens automatically with your private **Endpoint URL** and **Authorization Header** and step-by-step tabs for **iPhone (Apple Shortcuts)** and **Android (MacroDroid)**.
5. Click **Test Connection** to verify your phone setup before logging into Moodle.

> **Multi-device sync:** To use the same phone setup on a second laptop or Chrome profile, expand **Advanced (Multi-device token sync / Custom Relay)** at the bottom of the setup page and paste your existing Bearer token.

## 2. For Host / Maintainer: Deploy the Cloudflare Worker Relay

1. Install dependencies inside `cloudflare-worker`:
   ```bash
   cd cloudflare-worker
   npm install
   ```
2. Authenticate with Cloudflare and create the KV namespace:
   ```bash
   npx wrangler login
   npx wrangler kv namespace create OTP_STORE
   ```
3. Paste the returned KV `id` into `cloudflare-worker/wrangler.toml`.
4. Deploy the worker:
   ```bash
   npm run deploy
   ```

## Security & Privacy Architecture

- **Zero Persistence**: Codes live exclusively in ephemeral KV memory with a strict 120-second TTL and are deleted immediately upon first `GET /api/otp` retrieval (one-time read).
- **Strict Multi-User Isolation**: Every user's OTP is keyed by the SHA-256 digest of their unique 256-bit Bearer token.
- **iOS Resilience**: The relay reads the `authorization` header case-insensitively and accepts both lowercase `message` and capitalized `Message` JSON keys.
- **Least Privilege**: Extension host permissions are scoped strictly to `*://*.huji.ac.il/*` and the relay origin—never `<all_urls>`.
