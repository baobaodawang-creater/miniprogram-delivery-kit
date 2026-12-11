# miniprogram-delivery-kit

A small Node.js command-line kit for delivering WeChat Mini Programs (微信小程序) from a local machine: check a project before touching it, generate preview QR codes, upload development builds, run DevTools smoke tests, and report delivery status without mixing up what is actually done.

It was extracted from the author's own freelance delivery workflow, where it is used on every mini-program project. It is **not** an official WeChat / Tencent tool. Client project data, private configuration, upload keys and several one-off project scripts are not included.

Script output, error messages and the longer docs under `docs/` are in Chinese, because the people who use this tool work in the Chinese WeChat ecosystem. This README explains the design in English.

## The problem it solves

Delivering a mini program for someone else involves several systems that each report "success" in their own way: your local code, the WeChat DevTools IDE and its CLI, the upload key, the development build list, the experience (体验版) build, code review (审核) and the public release (发布). In day-to-day work the common failures were not coding mistakes but state mistakes:

- telling a client "it's live" when only a development build had been uploaded;
- uploading with a stale `.env` AppID into the wrong client's account;
- sending a status message built from yesterday's report, or from a different project;
- chasing "random" DevTools errors (41002 `appid missing`, `simulator launch failed`, CLI `ETIMEDOUT`) whose real cause was two DevTools installs running at once, or a DevTools auto-update.

The kit turns those lessons into gates that run before anything else.

## Design

**One entry point.** `npm run project:enter -- --project <path>` runs, in order: the DevTools environment gate, a tool health check, the status slice and a read-only project inspection. It then decides which preview/upload engine is usable and writes an entry report. The idea is that every session on a project starts from fresh, machine-checked facts rather than from memory.

**Layered delivery status.** `status:wechat` never collapses delivery into one "done" flag. It reports local code, DevTools login, AppID, upload key, preview QR, development upload, experience build, review and release as separate lines, each with its own evidence. An older reviewed or published version is never allowed to stand in for the latest development build. Upload evidence written by this kit is "machine-confirmed"; anything else (hand-written notes, legacy JSON) is labelled as unconfirmed.

**Two engines, chosen explicitly.** If an upload private key is supplied, `miniprogram-ci` is used. If not, but the DevTools CLI reports a logged-in session, the DevTools CLI wrapper is used. If neither, the entry report says so and blocks.

**AppID binding.** When `--project` is given, every command takes the AppID from that project's `project.config.json` and ignores the kit-level `.env`. Preview/upload stops if the AppID is empty, `touristappid`, or does not match. AppIDs are masked (`wx00****0000`) in the generated JSON reports and in preview/upload error messages.

**Evidence stays with the project.** Reports, QR codes and native CLI receipts go to `<project>/docs/evidence/<version>/`, not to a shared folder in the kit, so one project's state cannot leak into another's. The scaffold template adds `docs/` to `packOptions.ignore` so evidence is not shipped in the upload package (see "Known limitations" for existing projects).

**Freshness gate.** `message:wechat` turns a status report into a short client-facing progress message, but refuses a report older than 12 hours, and refuses the default report file if it was generated for a different project.

**DevTools version gate.** `devtools:guard` (macOS only) checks that exactly one DevTools copy is installed and running, that it is not quarantined / App-Translocated, that the project's base library is present, and that the DevTools version is on an allowlist of versions the author has tested. An auto-update to a release candidate once caused several unrelated-looking failures at the same time; the allowlist makes that visible immediately.

## Requirements

- Node.js 18.17 or newer, npm.
- For anything that talks to WeChat: macOS with WeChat DevTools installed at `/Applications/wechatwebdevtools.app` (other locations can be passed with `--cli`), a real AppID, and developer permission on that mini program.
- For `miniprogram-ci` preview/upload: the mini program's code upload key (下载自微信公众平台), and an IP allowlist entry if the account uses one.

## Install

```bash
npm ci
cp .env.example .env      # optional; only used when --project is not passed
npm run doctor
```

`doctor` only checks files and installed packages. Missing AppID, key or DevTools are reported as warnings, not failures.

## Commands

| Command | What it does | Needs DevTools / real AppID / key / network? |
|---|---|---|
| `npm test` | Unit and CLI tests (`node --test`) | No |
| `npm run doctor` | Tool health check | No |
| `npm run new -- --name my-demo` | Scaffold a static demo project into `workspace/my-demo` (AppID `touristappid`) | No |
| `npm run pipeline:inspect -- --project <p> --skip-devtools` | Read-only check: config, pages, tabBar, AppID, key, package size estimate, evidence | No (without `--skip-devtools` it calls DevTools CLI `islogin`) |
| `npm run mp:dry -- --project <p>` | Validate layout and credentials for `miniprogram-ci`, write `dry-report.json`; no upload | No |
| `npm run status:wechat -- --project <p> --skip-devtools` | Layered delivery status from config, `docs/STATUS.md` and evidence | No (without `--skip-devtools` it calls DevTools CLI `islogin`) |
| `npm run message:wechat -- --project <p>` | Client progress message from a fresh status report | No |
| `npm run handoff -- --project <p>` | Print a handoff summary and the next commands | No |
| `npm run devtools:guard -- --project <p>` | DevTools environment and version gate (macOS) | Reads the installed DevTools app and process list; does not start it |
| `npm run project:enter -- --project <p>` | Entry gate: guard, doctor, status, inspect, engine choice | DevTools CLI (`islogin`) |
| `npm run mp:preview -- --project <p> --version <v> --desc <d> --key <k>` | Preview QR via `miniprogram-ci` | Real AppID, upload key, network |
| `npm run mp:upload -- --project <p> --version <v> --desc <d> --key <k>` | Upload a development build via `miniprogram-ci` | Real AppID, upload key, network |
| `npm run mp:preview:devtools -- --project <p> --version <v> --desc <d>` | Preview QR via the DevTools CLI | DevTools logged in, real AppID, network |
| `npm run mp:upload:devtools -- --project <p> --version <v> --desc <d>` | Upload via the DevTools CLI | DevTools logged in, real AppID, network |
| `npm run mp:smoke -- --project <p> --route /pages/x/x [--wait-data a,b] [--scroll-to .sel] [--screenshot out.png]` | Launch DevTools via automation, open a page, wait until named `data` fields are non-empty, optionally scroll and screenshot | Opens WeChat DevTools |

## Try it without WeChat DevTools

```bash
npm ci
npm run new -- --name my-demo
npm run pipeline:inspect -- --project ./workspace/my-demo --skip-devtools
npm run mp:dry -- --project ./workspace/my-demo
npm run status:wechat -- --project ./workspace/my-demo --skip-devtools
npm run message:wechat -- --project ./workspace/my-demo
```

With the tourist AppID you should see warnings that preview/upload are not possible, and `status:wechat` will list `touristappid` as the current blocker. That is the intended behaviour.

## Tests

`npm test` runs 63 tests: 50 in the 7 test files from the original kit, plus 13 in `tests/export-added.test.mjs`, which was written during this export to cover pure logic directly: delivery-state layering, the 12-hour freshness gate, AppID checks, evidence-folder pack ignores, package-size estimation and the DevTools version allowlist. No test starts WeChat DevTools or calls its CLI; CLI tests use temporary fixture projects with `--skip-devtools`.

The commands that need DevTools, a real AppID, an upload key or network access were not run for this export.

## Out of scope

This kit stops at the development build. It does not, and cannot, do any of the platform-side steps that the mini program's owner performs in the WeChat admin console: setting the experience build, submitting for review, publishing, ICP filing (备案), service categories, WeChat verification, WeChat Pay merchant setup, or anything involving the owner's business documents. It does not deploy cloud functions or backends.

## Known limitations

- DevTools paths are macOS defaults; `devtools:guard` skips itself on other platforms.
- The DevTools version allowlist reflects the author's machine. Set `MP_DEVTOOLS_PINNED_VERSIONS` (comma-separated) or edit the default list for your own.
- `status:wechat` parses a project's `docs/STATUS.md` with Chinese-language patterns (e.g. `最新开发版上传：1.2.0`). Other wording is reported as unconfirmed rather than guessed.
- The package size from `pipeline:inspect` is a raw byte count of files not excluded by `packOptions.ignore`; the real compiled package size comes from the upload result.
- Evidence under `<project>/docs/evidence/` is only kept out of the upload package if `docs/` is outside `miniprogramRoot` or listed in `packOptions.ignore`. Projects not created from the template need that rule added by hand.
- DevTools `islogin` can return `true` in tourist mode on some versions; the reports say so rather than trusting it.

## What was removed for publication

Client project folders, upload keys, generated reports and QR codes, one-off diagnostic scripts written for specific client projects, two cloud-environment probe scripts, an rsync deploy helper unrelated to mini programs, internal planning and handoff notes, and a client-side operations knowledge base. Real AppIDs and client names in comments, tests and docs were replaced with placeholders (`wx0000000000000000`, `touristappid`, `/path/to/your-miniprogram`) or generic wording. The hard-coded projects folder used to look projects up by name is now `MP_PROJECTS_DIR` (default: the parent folder of the kit).

Built with AI coding agents in the loop; design, review and acceptance by the author.

## License

MIT, see [LICENSE](LICENSE).
