# CrewCut Desktop Plugin Release Security Procedure

## 1. Current OTA Posture
- Silent self-rewrite is **disabled by default** in `client/lib/loader.js` (`OTA_PUBLIC_KEY_PEM = ''`). The panel checks `version.json` with `redirect: 'error'` and prompts users to install a signed release.
- Re-enable silent OTA **only after** completing offline Ed25519 key provisioning and verifying the release signing pipeline end-to-end.

## 2. Offline Ed25519 Key Provisioning & Storage
1. Generate an Ed25519 keypair **offline** on a trusted workstation or HSM (never inside CI logs or git):
   - Export **SPKI public key PEM** and pin it verbatim into `OTA_PUBLIC_KEY_PEM` in `client/lib/loader.js`.
   - Store the **PKCS#8 private key PEM** offline (hardware-encrypted backup / password-protected secret vault). Never commit it, print it, or share it in chat.
2. Rotate by shipping a signed installer containing the new pinned public key (and bumping `minLoaderVersion` in `version.json` so older loaders prompt reinstall).

## 3. Release Signing & Anti-Rollback
1. Bump `package.json`, `CSXS/manifest.xml`, and `client/version.json` monotonically (semver).
2. Run:
   ```powershell
   $env:CREWCUT_OTA_PRIVATE_KEY_FILE = 'D:\secure\crewcut-ota-ed25519.pem'
   node scripts/sign-ota-manifest.mjs client
   ```
   This recomputes `sha256['app.js']` and `sha256['styles.css']`, signs:
   ```
   <version>\n<minLoaderVersion>\n<app.js sha256>\n<styles.css sha256>
   ```
   and writes `signature` (Base64 Ed25519) into `client/version.json`.
3. `loader.js` rejects updates when:
   - `compareVersions(remote.version, currentVersion) <= 0` (anti-rollback),
   - `remote.minLoaderVersion > LOCAL_VERSION` (prompts reinstall),
   - SHA-256 mismatch or bundle size `<= 500` bytes,
   - Ed25519 signature invalid or missing,
   - HTTP redirect attempted (`redirect: 'error'`).
4. Interrupted-update recovery: `writeFilesAtomic()` stages `.tmp` files first, snapshots previous contents, renames sequentially, and rolls back already-renamed files if any rename fails.

## 4. Packaging, `.debug` Removal & Existing-Install Migration
- Production installers (`install.bat`, `scripts/install-dev.ps1 -Copy`) **do not** copy `.debug` and wipe the existing `%APPDATA%\Adobe\CEP\extensions\in.crewcut.nle` directory before copying, removing legacy `.debug` files on reinstall.
- `.debug` remains in the git repo solely for local developer junction installs (`scripts/install-dev.ps1`).
- **Existing installed plugins** still running an older `loader.js` without signature enforcement will not gain signature verification via OTA (old `loader.js` only overwrites `app.js`/`styles.css`/`version.json`). Users must reinstall the new package (`.zxp` / `install.bat`) once. Publish release notes instructing existing users to uninstall the legacy preview and reinstall.
- Legacy OTA-only installs also do not receive `client/index.html` or `client/lib/` updates, so they must reinstall the full package to get `<dialog id="render-settings-dialog">` and updated host bridges.

## 5. Runtime Compatibility Floor (`CSXS 9.0` vs Ed25519 / `tus-js-client` Node 18)
- `CSXS/manifest.xml` targets **CSXS 9.0+** (`PPRO [13.0,99.9]`, `AEFT [16.0,99.9]`, CC 2019–2026+) to maximize editor reach while silent OTA remains disabled (`OTA_PUBLIC_KEY_PEM = ''`).
- `loader.js` fails closed (`typeof crypto.verify !== 'function' -> false`) on CSXS 9–10 (Node < 12) when silent OTA is ever enabled, prompting reinstall rather than bypassing signature verification.
- Note: `tus-js-client@4.3.1` declares `"engines": { "node": ">=18" }` (shipped in CSXS 12 / CC 2025+). Automated inspection of `node_modules/tus-js-client/lib.es5/node/` shows ES5-transpiled code using `http`, `https`, `fs`, and `url.parse`, **but CSXS 9–11 (CC 2019–2024) remain unverified locally** — only Premiere Pro 26.3.2 & After Effects 26.3 (CSXS 12) are verified here.
- **DaVinci Resolve Studio (`in.crewcut.resolve`):** Uses sandboxed Electron (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`) with Blackmagic's `WorkflowIntegration.node`. Targets Resolve Studio 19.0.2–21.x (best-effort 17–19.0.1); Free edition is blocked by Blackmagic.

## 6. Approved Credential-Bearing Transport
- `api.js` and `cepBridge.js` accept only `https://` (or loopback `http://` for local dev) and `api.js` sends `redirect: 'error'` with `x-crewcut-api-key`.
- `cepBridge.js` never forwards `x-crewcut-api-key` to Bunny upload gateways, and Node `http`/`https` rejects non-2xx redirects without following them.
- `integrations/davinci/CrewCut.py` enforces `_validate_upload_url` and `_SafeRedirectHandler` (blocks `https -> http` / `file://` downgrades and strips `x-crewcut-api-key`, `authorization`, `accesskey`, and `cookie` on cross-origin redirects).

## 7. Manual Desktop Acceptance Checklist (UNVERIFIED locally)
- **Adobe Premiere Pro 22–25 (Windows/macOS):**
  - Fresh install removes old `.debug` (confirm DevTools ports `8088`/`8089` closed).
  - Link `cc_live_` key -> verify timeline In/Out range renders accurately (string `getInPoint()`/`getOutPoint()`).
  - Upload a >5 GB cut via TUS; pause/resume and verify progress + Instant Playback link.
  - Switch/unlink mid-upload; confirm active upload cancels and workspace state clears.
  - Sync timestamped comments + voice note markers (confirm `https:` voice URL check and no overlapping audio).
- **Adobe After Effects 22–25:**
  - Verify multiple comments at identical timestamps merge cleanly into one marker without overwriting.
  - Verify AME fallback render timeout & `.avi` output path preservation.
- **DaVinci Resolve Studio (Windows):**
  - Confirm `on_worker_signal` exception unlocks all buttons.
  - Confirm TUS `409`/`423` recovers via `HEAD` offset without skipping bytes or aborting multi-GB uploads.
  - Confirm reply text stays on failure and clears on success.
