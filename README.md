# Pulse — Paid Audio Call Prototype (Assessment KNV-ENG-2026-001)

Compact full-stack prototype implementing per-minute wallet-billed audio calls with server-authoritative billing.

- **Chosen Track:** React Native (Expo) + Node.js / TypeScript + SQLite

## Seeded Accounts
- **Caller:** `+910000000001` (starts at `₹0` balance)
- **Listener:** `Asha` (`listener-1`, auto-accepts calls)
- **Mock OTP:** Returned in the API response (`dev_otp: "1234"`) and printed to the backend console.

## 1. Run the Backend
```bash
cd backend
npm install
npm run dev
```
The server starts on `http://0.0.0.0:3000` and initializes `pulse.db` automatically.

## 2. Run Automated Tests
```bash
cd backend
npm test
```
Verifies:
1. Duplicate heartbeats within the same started minute bill only once (`₹1`).
2. Crossing 60 seconds bills the second started minute (`61s` = `₹2`).
3. Reaching `₹0` balance auto-ends the call cleanly with zero extra debit.
4. Double-tap protection on `POST /calls`.

## 3. Run the Mobile Client
```bash
cd mobile
npm install
npx expo start
```
- Press `a` for Android emulator (`10.0.2.2:3000`), `i` for iOS simulator (`localhost:3000`), or `w` for Web.
- If using Expo Go on a physical phone, update the **Backend URL** input on the login screen to `http://<YOUR_LAN_IP>:3000`.

## 4. How to Test End-to-End Flow
1. Tap **Request OTP** for `+910000000001` and tap **Verify & Login**.
2. Tap **+ ₹2** or **+ ₹5** on the Wallet screen to credit the wallet.
3. Tap **Call Asha**. Minute 1 (`₹1`) is debited immediately on connect.
4. Observe the elapsed timer and server-returned balance updating on every 15-second heartbeat until hang-up or auto-end at `₹0`.
5. For quick verification during screen recording, use the dev-only **+30s** / **+61s** fast-forward buttons (`POST /dev/advance-time`) on the active call screen.
