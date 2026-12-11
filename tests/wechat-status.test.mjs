import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  extractStatusVersions,
  hasPreviewEvidence,
  nextAction,
  readArtifactEvidence,
  resolveCiAppid,
} from '../scripts/wechat-status.mjs';

const kitRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('preview evidence does not cross from an explicit no-preview statement into later completed work', () => {
  const phaseText = [
    '- 当前客户可见状态：无预览码、无开发版、无体验版、未提审、未发布。',
    '- 客户已提供正式名称、Logo、品牌简介、电话、营业时间和地址。',
  ].join('\n');

  assert.equal(hasPreviewEvidence({}, phaseText), false);
  assert.equal(hasPreviewEvidence({}, '- 预览码：已生成，路径：docs/evidence/preview.png。'), true);
  assert.equal(hasPreviewEvidence({ latestPreviewImage: '/tmp/preview.png' }, ''), true);
});

test('status versions keep an older reviewed build separate from the latest development build', () => {
  const statusText = [
    '- **最新开发版上传**：`6.7.9`',
    '- 6.7.5 已针对订单中心和隐私授权通过审核。',
    '- 6.7.9 已上传为最新开发版，尚需设体验版、提交审核并在审核通过后发布。',
  ].join('\n');

  assert.deepEqual(extractStatusVersions(statusText), {
    latestDevelopmentVersion: '6.7.9',
    experienceVersions: [],
    reviewedVersions: ['6.7.5'],
    publishedVersions: [],
  });
});

test('status versions recognize the latest formally published build', () => {
  const statusText = [
    '- **最新上传开发版本**：`1.0.21`',
    '- **正式线上版本**：`1.0.21`（负责人确认已发布）',
    '- 负责人已确认 `1.0.21` 正式发布。',
    '- `1.0.20` 已审核通过但禁止发布。',
  ].join('\n');

  assert.deepEqual(extractStatusVersions(statusText), {
    latestDevelopmentVersion: '1.0.21',
    experienceVersions: [],
    reviewedVersions: ['1.0.20'],
    publishedVersions: ['1.0.21'],
  });
});

test('status versions parse alternate wording for dev, experience, and official versions', () => {
  const statusText = [
    '- **最新已上传开发版本**：`1.0.24`',
    '- 体验版状态：已打开 `1.0.23` 体验版二维码。',
    '- 正式版 `1.0.3` 已发布。',
    '- `1.0.24` 尚未设体验版、尚未提审、尚未发布。',
  ].join('\n');

  assert.deepEqual(extractStatusVersions(statusText), {
    latestDevelopmentVersion: '1.0.24',
    experienceVersions: ['1.0.23'],
    reviewedVersions: [],
    publishedVersions: ['1.0.3'],
  });
});

test('status versions do not treat an uncertain experience-version sentence as evidence', () => {
  const statusText = [
    '- **最新已上传开发版本**：`0.2.9`',
    '- 当前体验版仍为 `0.2.3`，未取得 0.2.8 已设体验版的平台证据。',
    '- 0.2.8 是否已设为体验版、客户是否实际加载，尚未取得证据。',
    '- 无法确认 0.2.9 已设置为体验版。',
    '- 也没有公众平台证据证明 0.2.7 已设为体验版。',
  ].join('\n');

  assert.deepEqual(extractStatusVersions(statusText), {
    latestDevelopmentVersion: '0.2.9',
    experienceVersions: ['0.2.3'],
    reviewedVersions: [],
    publishedVersions: [],
  });
});

test('explicit project status does not inherit another project AppID from the kit env', () => {
  assert.equal(resolveCiAppid({
    argumentAppid: '',
    envAppid: 'wx-env-project',
    explicitProject: true,
  }), '');
  assert.equal(resolveCiAppid({
    argumentAppid: 'wx-explicit-project',
    envAppid: 'wx-env-project',
    explicitProject: true,
  }), 'wx-explicit-project');
  assert.equal(resolveCiAppid({
    argumentAppid: '',
    envAppid: 'wx-env-project',
    explicitProject: false,
  }), 'wx-env-project');
});

test('pending publish does not invent a filing blocker', () => {
  const action = nextAction([
    '取得正式版证明前仍按“审核通过、待发布”记录。',
  ], {
    latestDevelopmentVersion: '0.2.9',
    reviewedVersions: ['0.2.9'],
  });

  assert.match(action, /核对合法域名和后端门禁/);
  assert.match(action, /发布已审核通过版本/);
  assert.doesNotMatch(action, /备案/);
});

test('published latest build routes to post-release work', () => {
  const action = nextAction([
    '待正式入口完成双设备验收。',
  ], {
    latestDevelopmentVersion: '1.0.21',
    reviewedVersions: [],
    publishedVersions: ['1.0.21'],
  });

  assert.match(action, /1\.0\.21 已正式发布/);
  assert.match(action, /发布后验收/);
  assert.doesNotMatch(action, /提交.*审核|发布已审核通过版本/);
});

test('shipping reporting blocker takes precedence over a still-local frontend', () => {
  const action = nextAction([
    '发货信息上报尚未实现，SHIPPING_REPORT_NOT_CONFIGURED。',
    '前端仍为 local，尚未切 callContainer。',
  ]);
  assert.match(action, /发货信息上报/);
  assert.match(action, /readiness/);
  assert.doesNotMatch(action, /先完成前端异步适配/);
});

test('merchant certificate intake precedes shipping reporting and frontend cutover', () => {
  const action = nextAction([
    '商户 API 证书已签发，完整证书文件夹和配对私钥尚未收到。',
    '发货信息上报尚未实现，SHIPPING_REPORT_NOT_CONFIGURED。',
    '前端仍为 local，尚未切 callContainer。',
  ]);
  assert.match(action, /完整商户证书文件夹/);
  assert.match(action, /配对私钥/);
  assert.doesNotMatch(action, /先完成微信支付订单发货信息上报|先完成前端异步适配/);
});

test('production MySQL snapshot precedes shipping wording and frontend cutover', () => {
  const action = nextAction([
    '当前唯一生产硬门是 MySQL 快照；尚无 BackupId。',
    '发货信息上报已在本地实现，失败时会自动核对。',
    '前端仍为 local，尚未切 callContainer。',
  ]);
  assert.match(action, /生产 MySQL 迁移前快照/);
  assert.match(action, /BackupId/);
  assert.match(action, /provider success/);
  assert.doesNotMatch(action, /finished/);
  assert.doesNotMatch(action, /先完成微信支付订单发货信息上报|先完成前端异步适配/);
});

test('legacy upload JSON is not machine-confirmed', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'wx-status-artifact-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  const artifactPath = path.join(tempDir, 'upload-info.json');
  await writeFile(artifactPath, JSON.stringify({ size: { total: 1941661 } }));

  const evidence = await readArtifactEvidence(artifactPath, 'upload');
  assert.equal(evidence.format, 'legacy');
  assert.equal(evidence.machineConfirmed, false);
  assert.equal(evidence.note, '存在人工记录/无法机器确认');
});

test('structured upload JSON requires mode, success, version, and desc', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'wx-status-structured-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  const artifactPath = path.join(tempDir, 'upload-info.json');
  await writeFile(artifactPath, JSON.stringify({
    mode: 'upload',
    success: true,
    version: '6.7.9',
    desc: 'mine-page-clean-layout',
    appid: 'wx0000000000000000',
    timestamp: '2026-07-09T12:00:00.000Z',
    packageSize: 1941661,
  }));

  const evidence = await readArtifactEvidence(artifactPath, 'upload');
  assert.equal(evidence.format, 'structured');
  assert.equal(evidence.machineConfirmed, true);
  assert.equal(evidence.version, '6.7.9');
  assert.equal(evidence.desc, 'mine-page-clean-layout');
  assert.equal(evidence.appid, 'wx00****0000');
  assert.equal(evidence.packageSize, 1941661);
});

test('status CLI reports old review and routes the next action to the latest build', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'wx-status-project-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  await mkdir(path.join(tempDir, 'docs'), { recursive: true });
  await writeFile(path.join(tempDir, 'project.config.json'), JSON.stringify({
    appid: 'wx0000000000000000',
    projectname: 'status-regression-fixture',
  }));
  await writeFile(path.join(tempDir, 'app.json'), JSON.stringify({ pages: ['pages/home/index'] }));
  await writeFile(path.join(tempDir, 'latest-preview-qrcode.png'), 'fixture');
  await writeFile(path.join(tempDir, 'upload-info-latest.json'), JSON.stringify({
    size: { total: 1941661 },
  }));
  await writeFile(path.join(tempDir, 'docs', 'STATUS.md'), [
    '# fixture',
    '',
    '## 当前阶段',
    '',
    '最新修复已完成；6.7.5 已审核通过，6.7.9 为本轮最新开发版，尚未确认设为体验版或提交审核。',
    '',
    '- 最新开发版上传：`6.7.9`',
    '- 审核状态：6.7.5 已审核通过；6.7.9 尚未确认提交审核。',
    '',
    '## 下一步',
    '',
    '1. 把开发版 6.7.9 设置为体验版复测。',
    '2. 客户确认后提交 6.7.9 审核；审核通过后再发布。',
  ].join('\n'));

  const outputPath = path.join(tempDir, 'report.json');
  const result = spawnSync(process.execPath, [
    path.join(kitRoot, 'scripts', 'wechat-status.mjs'),
    '--project', tempDir,
    '--appid', 'wx0000000000000000',
    '--skip-devtools',
    '--json',
    '--out', outputPath,
  ], {
    cwd: kitRoot,
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.latestDevelopmentVersion, '6.7.9');
  assert.deepEqual(report.reviewedVersions, ['6.7.5']);
  assert.equal(report.audit, '旧版本 6.7.5 审核通过；最新版本 6.7.9 未确认审核');
  assert.match(report.devUpload, /存在人工记录\/无法机器确认/);
  assert.equal(report.raw.artifacts.latestUploadEvidence.machineConfirmed, false);
  assert.match(report.nextAction, /最新开发版 6\.7\.9 设为体验版并复测/);
  assert.match(report.nextAction, /提交 6\.7\.9 审核/);
  assert.doesNotMatch(report.nextAction, /发布已审核通过版本/);
});

test('status CLI reads app.json through project.config miniprogramRoot', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'wx-status-nested-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  await mkdir(path.join(tempDir, 'miniprogram'), { recursive: true });
  await writeFile(path.join(tempDir, 'project.config.json'), JSON.stringify({
    appid: 'wx0000000000000000',
    projectname: 'nested-status',
    miniprogramRoot: 'miniprogram/',
  }));
  await writeFile(path.join(tempDir, 'miniprogram', 'app.json'), JSON.stringify({ pages: ['pages/home/index'] }));
  const outputPath = path.join(tempDir, 'report.json');
  const result = spawnSync(process.execPath, [
    path.join(kitRoot, 'scripts', 'wechat-status.mjs'),
    '--project', tempDir,
    '--appid', 'wx0000000000000000',
    '--skip-devtools',
    '--json',
    '--out', outputPath,
  ], { cwd: kitRoot, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.miniprogramRoot, 'miniprogram/');
  assert.equal(report.raw.pageCount, 1);
  assert.equal(report.localCode, '可读，页面 1 个');
});

test('status CLI surfaces explicit undeployed backend blockers from the project ledger', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'wx-status-backend-blocker-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  await mkdir(path.join(tempDir, 'docs'), { recursive: true });
  await writeFile(path.join(tempDir, 'project.config.json'), JSON.stringify({
    appid: 'wx0000000000000000',
    projectname: 'backend-blocker-fixture',
  }));
  await writeFile(path.join(tempDir, 'app.json'), JSON.stringify({ pages: ['pages/home/index'] }));
  await writeFile(path.join(tempDir, 'latest-preview-qrcode.png'), 'fixture');
  await writeFile(path.join(tempDir, 'upload-info-latest.json'), JSON.stringify({
    mode: 'upload',
    success: true,
    version: '6.8.0',
    desc: 'backend-blocker-fixture',
    projectPath: tempDir,
  }));
  await writeFile(path.join(tempDir, 'docs', 'STATUS.md'), [
    '# fixture',
    '',
    '## 当前结论',
    '',
    '- 当前微信开发版：`6.8.0`',
    '- 开发版上传：已成功。',
    '',
    '## 尚未部署/接通',
    '',
    '- 没有取得本项目专用服务器、正式域名或 DNS 权限。',
    '- 小程序前端仍处于本地数据模式，尚未连接远程后端。',
  ].join('\n'));

  const outputPath = path.join(tempDir, 'report.json');
  const result = spawnSync(process.execPath, [
    path.join(kitRoot, 'scripts', 'wechat-status.mjs'),
    '--project', tempDir,
    '--appid', 'wx0000000000000000',
    '--skip-devtools',
    '--json',
    '--out', outputPath,
  ], { cwd: kitRoot, encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.match(report.currentBlocker, /专用服务器.*正式域名/);
  assert.match(report.nextAction, /部署.*远程后端/);
  assert.doesNotMatch(report.currentBlocker, /未发现明显卡点/);
});

test('status CLI prefers an explicit production hard gate over resolved fail-closed wording', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'wx-status-production-gate-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  await mkdir(path.join(tempDir, 'docs'), { recursive: true });
  await writeFile(path.join(tempDir, 'project.config.json'), JSON.stringify({
    appid: 'wx0000000000000000',
    projectname: 'production-gate-fixture',
  }));
  await writeFile(path.join(tempDir, 'app.json'), JSON.stringify({ pages: ['pages/home/index'] }));
  await writeFile(path.join(tempDir, 'latest-preview-qrcode.png'), 'fixture');
  await writeFile(path.join(tempDir, 'upload-info-latest.json'), JSON.stringify({
    mode: 'upload',
    success: true,
    version: '6.8.0',
    desc: 'production-gate-fixture',
    projectPath: tempDir,
  }));
  await writeFile(path.join(tempDir, 'docs', 'STATUS.md'), [
    '# fixture',
    '',
    '## 当前阶段',
    '',
    '本地支付、退款和发货已经完成，生产尚未部署。',
    '',
    '- 发货信息上报已在本地实现；失败时失败关闭，不会重复上报。',
    '- 当前唯一生产硬门是 MySQL 快照；尚无 BackupId。',
    '- 前端仍为 local，尚未切 callContainer。',
  ].join('\n'));

  const outputPath = path.join(tempDir, 'report.json');
  const result = spawnSync(process.execPath, [
    path.join(kitRoot, 'scripts', 'wechat-status.mjs'),
    '--project', tempDir,
    '--appid', 'wx0000000000000000',
    '--skip-devtools',
    '--json',
    '--out', outputPath,
  ], { cwd: kitRoot, encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.match(report.currentBlocker, /唯一生产硬门.*MySQL 快照/);
  assert.match(report.nextAction, /生产 MySQL 迁移前快照/);
  assert.doesNotMatch(report.currentBlocker, /发货信息上报/);
});
