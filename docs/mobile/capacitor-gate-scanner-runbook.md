# Ozzyl School — Capacitor Mobile App & Zero-Hardware QR Gate Attendance Runbook

## 1. Architecture Overview
- **Web / PWA (`apps/platform-web`)**: React 19 + Vite 8 + IndexedDB v2 (`ozzyl_school_local_db`), deployed to Cloudflare Workers (`https://school.ozzyl.com`). Zero static Capacitor imports enter the web initial bundle.
- **Capacitor Shell (`apps/capacitor-shell`)**: Wraps `apps/platform-web/dist` for Android (and iOS-ready) under `appId: com.ozzyl.school.staff`, `server.androidScheme: https`, `server.hostname: app.school.ozzyl.local`.
- **Native Plugins**:
  - `@capacitor-mlkit/barcode-scanning` — sub-200ms hardware-accelerated QR decoding on budget Android phones
  - `@capacitor-community/text-to-speech` — native `bn-BD` / `en-US` voice announcements
  - `@capacitor-community/keep-awake` — prevents gate phone screen sleep
  - `@capacitor/preferences` — durable kiosk credential storage
  - `@capacitor/network` & `@capacitor/app` — instant reconnect & resume outbox flush
  - `KioskLockPlugin.java` — Android Screen Pinning (`startLockTask` / `stopLockTask`)
- **Database Migration**: `infra/database/post-integration-migrations/202612100001_BASIC-40_qr_gate_attendance.sql`
  - Tables: `attendance.basic_gate_campus_key`, `attendance.basic_gate_kiosk`, `attendance.basic_gate_scan` (all `ENABLE` + `FORCE ROW LEVEL SECURITY`, `REVOKE ALL FROM PUBLIC, app_runtime, app_production_runtime`, immutable trigger on scans).
  - Compact HMAC-SHA256 signed QR payload: `v1.<short_code>.<16-hex-sig>`.

## 2. Database Deployment
Apply the forward-only migration to Supabase / PostgreSQL:
```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f infra/database/post-integration-migrations/202612100001_BASIC-40_qr_gate_attendance.sql
```

## 3. Building & Syncing the Capacitor Android App
1. Build web assets & sync into Android:
   ```bash
   npm run mobile:cap:sync
   ```
2. Open in Android Studio (for signing / Play Store AAB or USB debugging):
   ```bash
   npm run mobile:cap:android
   ```
3. Build a debug APK from CLI (requires Android SDK + Java 17/21):
   ```bash
   npm run mobile:cap:build-debug
   ```
   Output APK: `apps/capacitor-shell/android/app/build/outputs/apk/debug/app-debug.apk`.

## 4. Setting Up a School Gate Scanner Phone (Zero Hardware)
1. **Admin Portal (`/admin/gate-kiosks`)**: Create a named gate (e.g., `প্রধান গেট`). Copy the one-time pairing URL (`https://school.ozzyl.com/gate-scanner#kiosk=<token>`) or display its pairing QR.
   - The kiosk credential is placed strictly in the URL hash fragment `#kiosk=...` so it is never logged by proxies or servers, and `/gate-scanner` immediately strips it from `window.location` after storing it in Preferences.
2. **Pair Gate Phone**: Open the pairing URL in the Ozzyl School Android app or Chrome PWA.
3. **Initial Roster Sync**: Keep internet enabled for the first 5 seconds while `/auth/v1/gate/roster` downloads the campus active roster into IndexedDB.
4. **Offline Gate Scanning**: Scan student/staff ID cards offline. Each scan matches locally in `<150ms`, enforces a 10s cooldown debounce and 5-minute duplicate badge, announces arrival + birthday greetings in Bengali/English, and queues to `gate_scans_outbox`.
5. **Auto-Sync & Teacher Confirmation**: Pending scans sync in batches of 1–100 via `POST /auth/v1/gate/scans` every 30s and immediately on reconnect. Teachers see `গেট স্ক্যান: HH:mm` pills inside Daily Attendance and can click **"গেট স্ক্যান থেকে উপস্থিতি নিন"** before finalizing attendance.
6. **Revoking a Lost/Compromised Phone**: Click **"বাতিল করুন"** in `/admin/gate-kiosks`. The kiosk credential is immediately rejected (`401/403`) on all gate endpoints.

## 5. GitHub Actions CI/CD & Direct Website Download
- **Workflow**: `.github/workflows/android-apk-release.yml`
- **Triggers**: Automatically runs on `push` to `main` (when `apps/platform-web/**` or `apps/capacitor-shell/**` changes) or manually via `workflow_dispatch` (with optional `version_name` and `release_tag`).
- **Direct Stable Download URL**:
  `https://github.com/rahmatullahboss/international-school-management-platform/releases/download/android-latest/ozzyl-school-android.apk`
  - Wired into the website's Landing Page (`marketing-landing.tsx`), Admin Gate Kiosk Manager (`basic-gate-kiosks.tsx`), and Browser Gate Scanner (`gate-scanner.tsx`) via `resolveAndroidApkDownloadUrl()` (overridable via `VITE_ANDROID_APK_URL`).
- **Release Signing (Optional GitHub Repository Secrets)**:
  - Without keystore secrets, CI builds an installable debug APK automatically so downloads work immediately.
  - To switch to signed release APKs, add these 4 repository secrets under **GitHub → Settings → Secrets and variables → Actions**:
    - `ANDROID_KEYSTORE_BASE64` (`base64 -w 0 release.keystore`)
    - `ANDROID_KEYSTORE_PASSWORD`
    - `ANDROID_KEY_ALIAS`
    - `ANDROID_KEY_PASSWORD`
