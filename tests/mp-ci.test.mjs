import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assertProjectStructure,
  buildReport,
  extractPackageSize,
  redactSensitiveText,
  reportFileName,
  reportPathForConfig,
  requireExplicitCandidateMetadata,
  resolveMpCiAppid,
  resolveProjectScopedValue,
} from '../scripts/mp-ci.mjs';

const config = {
  mode: 'upload',
  appid: 'wx0000000000000000',
  projectPath: '/tmp/customer-project',
  privateKeyPath: '/tmp/secret/private.key',
  privateKeyPathInput: './secret/private.key',
  version: '6.7.9',
  desc: 'mine-page-clean-layout',
  robot: 1,
};

test('preview/upload report contains the required structured fields without raw AppID', () => {
  const report = buildReport(config, true, { packageSize: 1941661 });

  assert.equal(report.mode, 'upload');
  assert.equal(report.success, true);
  assert.equal(report.version, '6.7.9');
  assert.equal(report.desc, 'mine-page-clean-layout');
  assert.equal(report.appid, 'wx00****0000');
  assert.equal(report.packageSize, 1941661);
  assert.equal(Number.isNaN(Date.parse(report.timestamp)), false);
  assert.equal(JSON.stringify(report).includes(config.appid), false);
  assert.equal(JSON.stringify(report).includes(config.privateKeyPath), false);
});

test('package size uses the full package entry and falls back to summing packages', () => {
  assert.equal(extractPackageSize({
    subPackageInfo: [
      { name: '__APP__', size: 100 },
      { name: '__FULL__', size: 175 },
      { name: 'sub', size: 75 },
    ],
  }), 175);
  assert.equal(extractPackageSize({
    subPackageInfo: [
      { name: '__APP__', size: 100 },
      { name: 'sub', size: 75 },
    ],
  }), 175);
  assert.equal(extractPackageSize({}), null);
});

test('report paths stay mode-specific so dry runs cannot overwrite upload evidence', () => {
  assert.equal(reportFileName('dry'), 'dry-report.json');
  assert.equal(reportFileName('preview'), 'preview-report.json');
  assert.equal(reportFileName('upload'), 'upload-report.json');
});

test('error text redacts AppID and private-key paths', () => {
  const redacted = redactSensitiveText(
    `failed for ${config.appid} with ${config.privateKeyPath} (${config.privateKeyPathInput})`,
    config,
  );
  assert.equal(redacted.includes(config.appid), false);
  assert.equal(redacted.includes(config.privateKeyPath), false);
  assert.equal(redacted.includes(config.privateKeyPathInput), false);
  assert.match(redacted, /wx00\*{4}0000/);
  assert.match(redacted, /\[private-key-path\]/);
});

test('mp-ci accepts a standard project.config miniprogramRoot layout', async (t) => {
  const projectPath = await mkdtemp(path.join(os.tmpdir(), 'wx-mp-ci-nested-'));
  t.after(() => rm(projectPath, { recursive: true, force: true }));
  await mkdir(path.join(projectPath, 'miniprogram'), { recursive: true });
  await writeFile(path.join(projectPath, 'project.config.json'), JSON.stringify({
    appid: 'wx0000000000000000',
    miniprogramRoot: 'miniprogram/',
  }));
  await writeFile(path.join(projectPath, 'miniprogram', 'app.json'), JSON.stringify({
    pages: ['pages/home/index'],
  }));

  const layout = await assertProjectStructure({
    projectPath,
    projectPathInput: projectPath,
  });
  assert.equal(layout.miniprogramRoot, 'miniprogram/');
  assert.equal(layout.appJsonPath, path.join(projectPath, 'miniprogram', 'app.json'));
});

test('explicit project uses its own AppID instead of the kit root env AppID', () => {
  assert.equal(resolveMpCiAppid({
    argumentAppid: '',
    envAppid: 'wx-old-customer',
    explicitProject: true,
    projectAppid: 'wx-current-customer',
  }), 'wx-current-customer');
  assert.equal(resolveMpCiAppid({
    argumentAppid: 'wx-command',
    envAppid: 'wx-old-customer',
    explicitProject: true,
    projectAppid: 'wx-current-customer',
  }), 'wx-command');
});

test('explicit-project preview/upload requires explicit version and description', () => {
  assert.throws(() => requireExplicitCandidateMetadata({
    mode: 'upload',
    explicitProject: true,
    versionProvided: false,
    descProvided: true,
  }), /--version/);
  assert.throws(() => requireExplicitCandidateMetadata({
    mode: 'upload',
    explicitProject: true,
    versionProvided: true,
    descProvided: false,
  }), /--desc/);
  assert.throws(() => requireExplicitCandidateMetadata({
    mode: 'preview',
    explicitProject: true,
    versionProvided: false,
    descProvided: false,
  }), /--version/);
  assert.doesNotThrow(() => requireExplicitCandidateMetadata({
    mode: 'upload',
    explicitProject: true,
    versionProvided: true,
    descProvided: true,
  }));
});

test('explicit project ignores kit-root env metadata and private-key paths', () => {
  assert.equal(resolveProjectScopedValue({
    argumentValue: '',
    envValue: 'old-customer-value',
    explicitProject: true,
    fallback: 'project-preflight',
  }), 'project-preflight');
  assert.equal(resolveProjectScopedValue({
    argumentValue: 'explicit-value',
    envValue: 'old-customer-value',
    explicitProject: true,
    fallback: 'project-preflight',
  }), 'explicit-value');
});

test('explicit project reports are written under project evidence', () => {
  assert.equal(reportPathForConfig({
    mode: 'upload',
    explicitProject: true,
    projectPath: '/tmp/customer-a',
    version: '1.2.3',
  }), '/tmp/customer-a/docs/evidence/1.2.3/upload-report.json');
});
