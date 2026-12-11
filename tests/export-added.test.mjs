// Tests added when this kit was extracted for publication. They cover pure logic that
// the original suite exercised only indirectly: delivery-state layering, the 12-hour
// report freshness gate, AppID checks, evidence-folder pack ignores, package-size
// estimation and the DevTools version allowlist. None of them start WeChat DevTools.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  classifyAudit,
  classifyExperience,
  classifyRelease,
  deriveBlockers,
  nextAction,
} from '../scripts/wechat-status.mjs';
import { assertFresh, customerAction, MAX_REPORT_AGE_MS } from '../scripts/wechat-message.mjs';
import { dirSize, isPackIgnored } from '../scripts/inspect-project.mjs';
import { reportPathForConfig } from '../scripts/mp-ci.mjs';
import {
  extractToolVersionFromAsarText,
  isPinnedVersion,
  resolvePinnedVersions,
} from '../scripts/devtools-guard.mjs';

const kitRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const templateDir = path.join(kitRoot, 'templates', 'native-static');

// ---------- delivery-state layering ----------

test('an uploaded dev build is not reported as experience, reviewed or released', () => {
  const versionState = {
    latestDevelopmentVersion: '1.2.0',
    experienceVersions: [],
    reviewedVersions: [],
    publishedVersions: [],
  };
  assert.equal(classifyExperience('', versionState), '最新版本 1.2.0 未确认设为体验版');
  assert.equal(classifyAudit('', versionState), '最新版本 1.2.0 未确认审核');
  assert.match(classifyRelease('', versionState), /最新版本 1\.2\.0 未确认审核\/发布/);
});

test('an older experience/reviewed/published build never stands in for the latest dev build', () => {
  const versionState = {
    latestDevelopmentVersion: '1.3.0',
    experienceVersions: ['1.2.0'],
    reviewedVersions: ['1.2.0'],
    publishedVersions: ['1.1.0'],
  };
  assert.equal(classifyExperience('', versionState), '当前体验版 1.2.0；最新开发版 1.3.0 未确认设为体验版');
  assert.equal(classifyAudit('', versionState), '旧版本 1.2.0 审核通过；最新版本 1.3.0 未确认审核');
  assert.equal(classifyRelease('', versionState), '正式线上记录 1.1.0；最新版本 1.3.0 未确认审核/发布');
});

test('a published latest build closes every layer', () => {
  const versionState = {
    latestDevelopmentVersion: '2.0.0',
    experienceVersions: ['2.0.0'],
    reviewedVersions: ['2.0.0'],
    publishedVersions: ['2.0.0'],
  };
  assert.match(classifyExperience('', versionState), /已正式发布/);
  assert.match(classifyAudit('', versionState), /已正式发布（审核链已完成）/);
  assert.equal(classifyRelease('', versionState), '最新版本 2.0.0 有正式发布记录');
});

test('with no version evidence every layer stays unconfirmed instead of guessing', () => {
  const versionState = { latestDevelopmentVersion: '', experienceVersions: [], reviewedVersions: [], publishedVersions: [] };
  assert.equal(classifyExperience('', versionState), '未确认');
  assert.equal(classifyAudit('', versionState), '未确认');
  assert.equal(classifyRelease('', versionState), '未确认');
});

// ---------- AppID checks ----------

function blockersFor(projectConfig, ciAppid = '') {
  return deriveBlockers({
    projectConfig,
    ciAppid,
    devtools: { checked: false, ok: false, detail: 'skipped' },
    artifacts: { latestPreviewImage: '/tmp/x-preview.png', latestUploadEvidence: { machineConfirmed: true } },
    statusSummary: { unfinished: [] },
    versionState: { latestDevelopmentVersion: '', experienceVersions: [], reviewedVersions: [], publishedVersions: [] },
    phaseText: '',
  });
}

test('tourist, missing and mismatched AppIDs are blockers and route to the AppID fix first', () => {
  assert.ok(blockersFor({ appid: 'touristappid' }).includes('仍是 touristappid，只能静态开发'));
  assert.ok(blockersFor({ appid: '' }).includes('AppID 未配置'));
  assert.ok(blockersFor({ appid: 'wx0000000000000000' }, 'wx1111111111111111').includes('CI AppID 与项目 AppID 不一致'));
  assert.deepEqual(blockersFor({ appid: 'wx0000000000000000' }, 'wx0000000000000000'), []);
  assert.match(nextAction(blockersFor({ appid: 'touristappid' })), /先修 AppID/);
});

test('pipeline:inspect flags a touristappid project and never reports it as upload-ready', async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'wx-export-tourist-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const project = path.join(parent, 'demo');
  await cp(templateDir, project, { recursive: true });
  const out = path.join(parent, 'inspect.json');
  const result = spawnSync(process.execPath, [
    path.join(kitRoot, 'scripts', 'inspect-project.mjs'),
    '--project', project,
    '--skip-devtools',
    '--json',
    '--out', out,
  ], { cwd: kitRoot, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.state.localProjectReadable, true);
  assert.equal(report.state.realAppidConfigured, false);
  assert.equal(report.state.credentialsReady, false);
  assert.ok(report.checks.some((check) => check.status === 'warn' && /touristappid/.test(check.label)));
});

// ---------- 12-hour freshness gate ----------

test('status reports older than 12 hours are refused unless explicitly allowed', () => {
  const checkedAt = '2026-01-01T00:00:00.000Z';
  const base = Date.parse(checkedAt);
  assert.equal(MAX_REPORT_AGE_MS, 12 * 60 * 60 * 1000);
  assert.doesNotThrow(() => assertFresh({ checkedAt }, { now: base + MAX_REPORT_AGE_MS - 1000 }));
  assert.doesNotThrow(() => assertFresh({ checkedAt }, { now: base + MAX_REPORT_AGE_MS }));
  assert.throws(() => assertFresh({ checkedAt }, { now: base + MAX_REPORT_AGE_MS + 1000 }), /超过 12 小时/);
  assert.throws(() => assertFresh({}, { now: base }), /缺少 checkedAt/);
  assert.doesNotThrow(() => assertFresh({ checkedAt }, { now: base + 10 * MAX_REPORT_AGE_MS, allowStale: true }));
});

test('client message asks for the experience-version step when that is the blocker', () => {
  const action = customerAction({
    currentBlocker: '最新开发版待设置为体验版',
    nextAction: '',
    blockers: [],
  });
  assert.match(action, /设置为体验版/);
  assert.match(action, /体验成员/);
});

// ---------- evidence folder and package size ----------

test('evidence reports land under the project docs/evidence folder', () => {
  const reportPath = reportPathForConfig({
    mode: 'preview',
    explicitProject: true,
    projectPath: '/path/to/your-miniprogram',
    version: '0.3.1',
  });
  assert.equal(reportPath, path.join('/path/to/your-miniprogram', 'docs', 'evidence', '0.3.1', 'preview-report.json'));
});

test('the scaffold template ignores docs/ so evidence never ships in the package', async () => {
  const config = JSON.parse(await readFile(path.join(templateDir, 'project.config.json'), 'utf8'));
  const rules = config.packOptions.ignore;
  assert.equal(config.appid, 'touristappid');
  assert.equal(isPackIgnored('docs', true, rules), true);
  assert.equal(isPackIgnored('docs/evidence/0.3.1/preview-qr.png', false, rules), true);
  assert.equal(isPackIgnored('secrets/private.key', false, rules), true);
  assert.equal(isPackIgnored('pages/index/index.js', false, rules), false);
});

test('package size estimate is unchanged by evidence files and counts real page files', async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'wx-export-size-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const project = path.join(parent, 'demo');
  await cp(templateDir, project, { recursive: true });
  const rules = JSON.parse(await readFile(path.join(project, 'project.config.json'), 'utf8')).packOptions.ignore;

  const before = await dirSize(project, rules);
  assert.ok(before > 0);

  await mkdir(path.join(project, 'docs', 'evidence', '0.3.1'), { recursive: true });
  await writeFile(path.join(project, 'docs', 'evidence', '0.3.1', 'preview-qr.png'), Buffer.alloc(50_000));
  await mkdir(path.join(project, 'node_modules', 'x'), { recursive: true });
  await writeFile(path.join(project, 'node_modules', 'x', 'index.js'), Buffer.alloc(10_000));
  assert.equal(await dirSize(project, rules), before);

  await writeFile(path.join(project, 'pages', 'index', 'extra.js'), Buffer.alloc(777));
  assert.equal(await dirSize(project, rules), before + 777);
});

// ---------- DevTools version allowlist ----------

test('DevTools version allowlist accepts pinned versions only, and can be overridden', () => {
  const defaults = resolvePinnedVersions('');
  assert.ok(defaults.length > 0);
  assert.equal(isPinnedVersion(defaults[0], defaults), true);
  assert.equal(isPinnedVersion('2.02.2607171', defaults), false);
  assert.equal(isPinnedVersion('', defaults), false);
  const custom = resolvePinnedVersions(' 2.02.1111111 , 2.02.2222222 ');
  assert.deepEqual(custom, ['2.02.1111111', '2.02.2222222']);
  assert.equal(isPinnedVersion(defaults[0], custom), false);
});

test('the real tool version is read from app.asar text, not the Electron version', () => {
  const asarText = '..."name":"electron","version":"36.6.0"...{"name":"wechatdevtools","version":"2.02.2608080"}...';
  assert.equal(extractToolVersionFromAsarText(asarText), '2.02.2608080');
  assert.equal(extractToolVersionFromAsarText('"version":"36.6.0"'), '');
});
