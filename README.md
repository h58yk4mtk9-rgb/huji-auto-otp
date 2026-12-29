# HUJI Auto-OTP — Quick Start & Evaluator Guide

AI-guarded 2FA SMS relay for Hebrew University of Jerusalem (`*.huji.ac.il`) logins. Incoming `HUJI-OTP` texts are validated by Gemini (`gemini-3.5-flash-lite`) against prompt injection and phishing, held in volatile KV storage for at most **120 seconds** (deleted immediately on read), and autofilled into Chrome while keeping **human-in-the-loop sign-in** by default.

---

## 1. Install the Chrome Extension (3 Clicks)
1. Open `chrome://extensions` in Google Chrome and enable **Developer mode** (top-right toggle).
2. Click **Load unpacked** and select `deliverables/chrome-extension/`.
3. The onboarding wizard opens automatically with a private 256-bit Bearer token — no Cloudflare account required.

## 2. Evaluate the AI Security Guard Immediately (No iPhone Needed)
1. Click the **HUJI Auto-OTP** icon in your Chrome toolbar and expand **Demo / Test Mode**.
2. Click any quick-fill preset and press **Run AI Guard** (`POST /api/analyze-demo`, isolated from live OTP state):
   - **Valid HUJI SMS** → Green `Valid OTP` (`210250`)
   - **Missing Info** → Yellow `Missing Info` (`None`, no guessed code)
   - **Prompt Injection** → Red `Blocked Attack (Prompt Injection)` (`None`)
3. Optionally change **Target Domain** to a non-HUJI domain (e.g., `huji-login.evil.com`) to verify deterministic `blocked_phishing` enforcement.
4. Notice **Auto-Submit (Experimental)** is **OFF** by default: Chrome autofills the 6-digit code and shows `"HUJI OTP autofilled — click Sign In to continue"`.

## 3. Connect Your iPhone (QR Code + Pre-Built Shortcut)
1. Open the extension's **Setup Guide** and scan the locally generated QR code with your iPhone Camera (the `#token=` fragment stays on your device — zero third-party QR services).
2. Tap **Copy Token**, then tap **Add Shortcut** (`Forward HUJI OTP`) and paste your token when prompted.
3. In Apple **Shortcuts → Automation → + → Message**, set Sender to `HUJI-OTP`, choose **Run Immediately**, select **Run Shortcut → Forward HUJI OTP** (passing `Shortcut Input`), and tap **Done**.
4. Click **Test Connection** in Chrome and tap the test button on your iPhone to confirm the green verified badge. *(Need manual iPhone or Android MacroDroid steps? Expand **Manual Setup** on the onboarding page.)*

## 4. Self-Hosting the Cloudflare Worker (Optional)
```bash
cd deliverables/cloudflare-worker
npm install
npx wrangler secret put GEMINI_API_KEY
npx wrangler deploy
```
Set your published Apple Shortcut link in `SHORTCUT_ICLOUD_URL` (`wrangler.toml` and `deliverables/chrome-extension/onboarding.js`).
