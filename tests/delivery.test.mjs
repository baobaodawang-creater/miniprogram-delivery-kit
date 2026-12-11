import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEntryReport, selectPreviewEngine } from '../scripts/delivery.mjs';

test('engine selection prefers a matching private key and otherwise uses logged-in DevTools CLI', () => {
  assert.equal(selectPreviewEngine({ privateKeyExists: true, devtoolsLoggedIn: true }), 'miniprogram-ci');
  assert.equal(selectPreviewEngine({ privateKeyExists: false, devtoolsLoggedIn: true }), 'devtools-cli');
  assert.equal(selectPreviewEngine({ privateKeyExists: false, devtoolsLoggedIn: false }), null);
});

test('entry report binds project layout, masked AppID, gate reports, and engine', () => {
  const report = buildEntryReport({
    projectPath: '/tmp/customer-a',
    miniprogramRoot: 'miniprogram/',
    appid: 'wx0000000000000000',
    privateKeyExists: false,
    devtoolsLoggedIn: true,
    statusReportPath: '/tmp/customer-a/docs/evidence/preflight/wechat-status-report.json',
    inspectReportPath: '/tmp/customer-a/docs/evidence/preflight/pipeline-inspect-report.json',
  });
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.mode, 'enter');
  assert.equal(report.appid, 'wx00****0000');
  assert.equal(report.engine, 'devtools-cli');
  assert.equal(report.readyForPreviewUpload, true);
  assert.equal(JSON.stringify(report).includes('wx0000000000000000'), false);
});

test('entry report fails closed when neither preview engine is available', () => {
  const report = buildEntryReport({
    projectPath: '/tmp/customer-a',
    miniprogramRoot: '',
    appid: 'wx0000000000000000',
    privateKeyExists: false,
    devtoolsLoggedIn: false,
    statusReportPath: '/tmp/status.json',
    inspectReportPath: '/tmp/inspect.json',
  });
  assert.equal(report.engine, null);
  assert.equal(report.readyForPreviewUpload, false);
  assert.match(report.blockedBy.join(' '), /上传私钥.*DevTools CLI/);
});
