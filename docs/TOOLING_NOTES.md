# Tooling Notes

Updated: 2026-07-07

Scope: this file records the tooling choices behind this kit, as checked on the date above. Versions and findings may be out of date.

## Installed

- `miniprogram-ci@2.1.31`
  - Status: keep as the main preview/upload engine.
  - Why: still the official CI package used for preview and development-version upload.
  - Boundary: it does not set experience version, submit audit, or publish the official release.

- `@weapp-vite/miniprogram-automator@1.2.5`
  - Status: installed for optional DevTools smoke tests.
  - Why: ESM-compatible alternative package exposing the automator API, with a smaller dependency tree than the original `miniprogram-automator` package.
  - Boundary: optional local smoke only. Real phone preview and customer experience-version testing still matter.

## Checked But Not Installed Globally

- `miniprogram-automator@0.12.1`
  - Finding: the original automator API. When tested locally on that date it pulled in older transitive dependencies with known vulnerabilities.
  - Decision: not installed by default; the package above covers the calls this kit uses.

- `tdesign-miniprogram`
  - Finding: Tencent UI component library for mini-programs.
  - Decision: use per new project only; do not inject into existing delivered projects.

- `weui-miniprogram`
  - Finding: WeUI component library with the native WeChat look.
  - Decision: use per new project only; do not inject into existing delivered projects.

- `mpflow`
  - Finding: can modernize native mini-program builds, but requires moving source into `src/` and changing build structure.
  - Decision: not applied to existing projects by default; the migration is too large for a delivery-time change.

- GitHub Actions wrappers around `miniprogram-ci`
  - Finding: useful as examples, but GitHub-hosted runners can collide with WeChat upload IP whitelists.
  - Decision: document only; do not enable by default.

## What This Kit Adds

- `npm run status:wechat` / `npm run project:enter`
  - Default project-entry gate before diagnosing a mini-program. It splits local code, DevTools/login, AppID, preview QR, dev upload, experience version, audit, official release, current blocker, and next action.
  - It only reads project/config/status/artifact evidence and writes a local ignored JSON report. It does not preview, upload, set experience version, submit audit, or publish.

- `npm run message:wechat -- --project <path-or-name>`
  - Drafts a WeChat-ready status update from `wechat-status-report.json`.
  - The default report must match the passed project and be less than 12 hours old, so a previous project's state is never reused.

- `npm run pipeline:inspect`
  - Read-only project checks for `project.config.json`, `app.json`, AppID mismatch, sensitive API declarations, rough package size, and credential readiness.

- `npm run mp:preview` / `npm run mp:upload`
  - Now hard-stop when the command/env AppID does not match `project.config.json.appid`, so a stale `.env` cannot upload the current package to the wrong customer account.

- `npm run mp:smoke`
  - Optional DevTools automation smoke test using `@weapp-vite/miniprogram-automator`.
  - This can open WeChat DevTools, so run it only when you intend to test a local project.

## Standing Pipeline Rule

Keep these states separate in every project note:

- local code complete
- local simulator/devtools verified
- real wx AppID configured
- developer/member authorization present
- upload private key available
- preview QR generated
- dev version uploaded
- experience version enabled
- audit submitted
- audit approved
- official release published
- cloud function/database ready
- customer/admin backend action pending
