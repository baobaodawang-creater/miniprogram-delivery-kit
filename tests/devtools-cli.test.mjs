import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDevtoolsArgs,
  buildDevtoolsReport,
  detectDevtoolsCliFailure,
  extractDevtoolsPackageSize,
} from '../scripts/devtools-cli.mjs';

const config = {
  mode: 'preview',
  projectPath: '/tmp/customer-project',
  appid: 'wx0000000000000000',
  version: '1.2.3',
  desc: 'customer-preview',
  nativeInfoPath: '/tmp/evidence/preview-info.native.json',
  qrcodePath: '/tmp/evidence/preview-qr.png',
};

test('preview command uses project root and absolute evidence outputs', () => {
  assert.deepEqual(buildDevtoolsArgs(config), [
    'preview',
    '--project', '/tmp/customer-project',
    '--qr-format', 'image',
    '--qr-output', '/tmp/evidence/preview-qr.png',
    '--info-output', '/tmp/evidence/preview-info.native.json',
  ]);
});

test('upload command requires version and description in the native CLI call', () => {
  assert.deepEqual(buildDevtoolsArgs({ ...config, mode: 'upload' }), [
    'upload',
    '--project', '/tmp/customer-project',
    '--version', '1.2.3',
    '--desc', 'customer-preview',
    '--info-output', '/tmp/evidence/preview-info.native.json',
  ]);
});

test('normalized report masks AppID and binds engine, mode, version, and project', () => {
  const report = buildDevtoolsReport(config, true, {
    startedAt: '2026-07-17T00:00:00.000Z',
    finishedAt: '2026-07-17T00:00:02.000Z',
    packageSize: 380304,
  });
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.engine, 'devtools-cli');
  assert.equal(report.mode, 'preview');
  assert.equal(report.projectPath, config.projectPath);
  assert.equal(report.appid, 'wx00****0000');
  assert.equal(report.version, '1.2.3');
  assert.equal(report.packageSize, 380304);
  assert.equal(JSON.stringify(report).includes(config.appid), false);
});

test('native DevTools info package size is normalized', () => {
  assert.equal(extractDevtoolsPackageSize({ size: { total: 380304 } }), 380304);
  assert.equal(extractDevtoolsPackageSize({ size: { packages: [{ name: 'TOTAL', size: 123 }] } }), 123);
  assert.equal(extractDevtoolsPackageSize({}), null);
});

test('DevTools returning exit code 0 with an error payload is still a failure', () => {
  const failure = detectDevtoolsCliFailure({
    status: 0,
    stdout: '[error] { code: 10, message: "系统错误，错误码：41002,appid missing" }',
    stderr: '✖ Uploading',
  });
  assert.match(failure, /失败标记/);
});

test('clean DevTools output with exit code 0 is accepted', () => {
  assert.equal(detectDevtoolsCliFailure({
    status: 0,
    stdout: '✔ Using AppID: wx123\n✔ Uploading',
    stderr: '',
  }), '');
});
