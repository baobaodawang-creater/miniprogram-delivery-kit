import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'fs-extra';
import dotenv from 'dotenv';
import minimist from 'minimist';
import { resolveMiniProgramLayout } from './project-layout.mjs';

const require = createRequire(import.meta.url);
const ci = require('miniprogram-ci');

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2];
const argv = minimist(process.argv.slice(3), {
  string: ['project', 'appid', 'key', 'version', 'desc', 'qrcode'],
  alias: {
    p: 'project',
    v: 'version',
  },
});

const validModes = new Set(['dry', 'preview', 'upload']);
const ignores = ['node_modules/**', '.git/**', 'secrets/**', '*.log', '.env'];

function loadEnv() {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return {};
  return dotenv.parse(fs.readFileSync(envPath));
}

function resolveFromRoot(value) {
  if (!value) return '';
  return path.isAbsolute(value) ? value : path.resolve(rootDir, value);
}

function maskAppid(appid) {
  if (!appid) return '';
  if (appid.includes('*')) return appid;
  if (appid.length <= 8) return `${appid.slice(0, 2)}****${appid.slice(-2)}`;
  return `${appid.slice(0, 4)}****${appid.slice(-4)}`;
}

function nowIso() {
  return new Date().toISOString();
}

export function extractPackageSize(result) {
  const packages = Array.isArray(result?.subPackageInfo) ? result.subPackageInfo : [];
  const fullPackage = packages.find((item) => ['__FULL__', 'TOTAL'].includes(item?.name));
  if (Number.isFinite(fullPackage?.size)) return fullPackage.size;
  const sizes = packages.map((item) => item?.size).filter(Number.isFinite);
  return sizes.length > 0 ? sizes.reduce((total, size) => total + size, 0) : null;
}

export function reportFileName(reportMode) {
  if (reportMode === 'preview') return 'preview-report.json';
  if (reportMode === 'upload') return 'upload-report.json';
  return 'dry-report.json';
}

export function redactSensitiveText(value, config) {
  let text = String(value || '');
  const replacements = [
    [config?.privateKeyPath, '[private-key-path]'],
    [config?.privateKeyPathInput, '[private-key-path]'],
    [config?.appid, maskAppid(config?.appid || '')],
  ];
  for (const [sensitive, replacement] of replacements) {
    if (sensitive) text = text.split(sensitive).join(replacement);
  }
  return text;
}

export function buildReport(config, success, extra = {}) {
  return {
    schemaVersion: 1,
    engine: 'miniprogram-ci',
    ...extra,
    appid: maskAppid(config.appid),
    projectPath: config.projectPath,
    version: config.version,
    desc: config.desc,
    robot: config.robot,
    timestamp: nowIso(),
    mode: config.mode,
    success,
    packageSize: extra.packageSize ?? null,
  };
}

export function resolveMpCiAppid({ argumentAppid, envAppid, explicitProject, projectAppid }) {
  if (argumentAppid) return argumentAppid;
  if (explicitProject) return projectAppid || '';
  return envAppid || '';
}

export function resolveProjectScopedValue({ argumentValue, envValue, explicitProject, fallback = '' }) {
  if (argumentValue) return argumentValue;
  if (explicitProject) return fallback;
  return envValue || fallback;
}

export function requireExplicitCandidateMetadata({ mode: reportMode, explicitProject, versionProvided, descProvided }) {
  if (!['preview', 'upload'].includes(reportMode) || !explicitProject) return;
  if (!versionProvided) throw new Error('显式 --project 预览/上传时必须同时显式传入 --version。');
  if (!descProvided) throw new Error('显式 --project 预览/上传时必须同时显式传入 --desc。');
}

export function reportPathForConfig(config) {
  if (config.explicitProject) {
    return path.join(
      config.projectPath,
      'docs',
      'evidence',
      config.version || 'preflight',
      reportFileName(config.mode),
    );
  }
  return path.join(rootDir, reportFileName(config.mode));
}

async function writeReport(config, success, extra = {}) {
  const reportPath = reportPathForConfig(config);
  const report = buildReport(config, success, extra);
  await fs.ensureDir(path.dirname(reportPath));
  await fs.writeJson(reportPath, report, { spaces: 2 });
  console.log(`报告已写入：${reportPath}`);
  return report;
}

function normalizeRobot(value) {
  const robot = Number(value || 1);
  if (!Number.isInteger(robot) || robot < 1 || robot > 30) {
    throw new Error('MP_ROBOT 必须是 1-30 的整数。');
  }
  return robot;
}

async function makeConfig() {
  const env = loadEnv();
  const projectPathValue = argv.project || env.MP_PROJECT_PATH || './workspace/demo-mini';
  const projectPath = resolveFromRoot(projectPathValue);
  const explicitProject = Boolean(argv.project);
  let projectAppid = '';
  if (explicitProject) {
    const layout = await resolveMiniProgramLayout(projectPath);
    projectAppid = String(layout.projectConfig?.appid || '').trim();
  }
  requireExplicitCandidateMetadata({
    mode,
    explicitProject,
    versionProvided: Boolean(argv.version),
    descProvided: Boolean(argv.desc),
  });
  const version = resolveProjectScopedValue({
    argumentValue: argv.version,
    envValue: env.MP_VERSION,
    explicitProject,
    fallback: 'preflight',
  });
  const desc = resolveProjectScopedValue({
    argumentValue: argv.desc,
    envValue: env.MP_DESC,
    explicitProject,
    fallback: 'project preflight',
  });
  const keyPathValue = resolveProjectScopedValue({
    argumentValue: argv.key,
    envValue: env.MP_PRIVATE_KEY_PATH,
    explicitProject,
    fallback: '',
  });
  const qrcodeInput = resolveProjectScopedValue({
    argumentValue: argv.qrcode,
    envValue: env.MP_QRCODE_OUTPUT,
    explicitProject,
    fallback: path.join(projectPath, 'docs', 'evidence', version, 'preview-qr.jpg'),
  });
  return {
    mode,
    explicitProject,
    appid: resolveMpCiAppid({
      argumentAppid: (argv.appid || '').trim(),
      envAppid: (env.MP_APPID || '').trim(),
      explicitProject,
      projectAppid,
    }),
    projectPath,
    projectPathInput: projectPathValue,
    privateKeyPath: resolveFromRoot(keyPathValue),
    privateKeyPathInput: keyPathValue || '--key 未显式提供',
    robot: normalizeRobot(argv.robot || env.MP_ROBOT || 1),
    version,
    desc,
    qrcodeOutputDest: resolveFromRoot(qrcodeInput),
  };
}

export async function assertProjectStructure(config) {
  try {
    return await resolveMiniProgramLayout(config.projectPath);
  } catch (error) {
    const projectLabel = config.projectPathInput || config.projectPath;
    throw new Error(`${error.message}（项目参数：${projectLabel}）`);
  }
}

async function readProjectConfig(config) {
  const projectConfigPath = path.join(config.projectPath, 'project.config.json');
  return fs.readJson(projectConfigPath);
}

async function assertAppidMatchesProject(config) {
  const projectConfig = await readProjectConfig(config);
  const projectAppid = (projectConfig.appid || '').trim();

  if (!projectAppid) {
    throw new Error('project.config.json 里没有 appid。真实 preview/upload 前必须先写入客户小程序 AppID。');
  }

  if (projectAppid === 'touristappid') {
    throw new Error('project.config.json 仍是 touristappid。真实 preview/upload 前必须换成客户小程序 AppID。');
  }

  if (config.appid !== projectAppid) {
    throw new Error(`AppID 不一致：命令/环境为 ${maskAppid(config.appid)}，project.config.json 为 ${maskAppid(projectAppid)}。停止 preview/upload，避免传到错客户账号。`);
  }
}

function credentialWarnings(config) {
  const warnings = [];
  if (!config.appid) {
    warnings.push('MP_APPID 为空：无法 preview/upload；静态开发和微信开发者工具导入不受影响。');
  } else if (config.appid === 'touristappid') {
    warnings.push('MP_APPID 是 touristappid：只能用于静态练手，无法真实 preview/upload。');
  }

  if (!fs.existsSync(config.privateKeyPath)) {
    warnings.push(`MP_PRIVATE_KEY_PATH 不存在：${config.privateKeyPathInput}。只有 miniprogram-ci preview/upload 需要；DevTools CLI 封装不需要。`);
  }

  return warnings;
}

function assertCredentials(config) {
  if (!config.appid) {
    throw new Error('MP_APPID 为空。真实 preview/upload 必须配置客户小程序 AppID，或用 --appid 覆盖。');
  }

  if (config.appid === 'touristappid') {
    throw new Error('当前 AppID 是 touristappid。它只能用于静态开发，真实 preview/upload 需要客户小程序 AppID。');
  }

  if (!fs.existsSync(config.privateKeyPath)) {
    throw new Error(`上传密钥不存在：${config.privateKeyPathInput}。请把微信公众平台下载的代码上传密钥放到 secrets/private.key，或用 --key 指定路径。`);
  }
}

function createProject(config) {
  return new ci.Project({
    appid: config.appid,
    type: 'miniProgram',
    projectPath: config.projectPath,
    privateKeyPath: config.privateKeyPath,
    ignores,
  });
}

function logProgress(task) {
  if (!task) return;
  if (typeof task === 'string') {
    console.log(task);
    return;
  }
  if (task.message) {
    console.log(task.message);
    return;
  }
  if (task.status || task.progress !== undefined) {
    const progress = task.progress !== undefined ? ` ${task.progress}%` : '';
    console.log(`${task.status || 'progress'}${progress}`);
  }
}

async function runDry(config) {
  const layout = await assertProjectStructure(config);
  const warnings = credentialWarnings(config);
  const projectConfig = await readProjectConfig(config);
  const projectAppid = (projectConfig.appid || '').trim();
  if (config.appid && projectAppid && config.appid !== projectAppid) {
    warnings.push(`MP_APPID 与 project.config.json 不一致：${maskAppid(config.appid)} vs ${maskAppid(projectAppid)}。preview/upload 会被阻止。`);
  }

  console.log('\ndry-run 配置检查\n');
  console.log(`[OK] 项目目录：${config.projectPath}`);
  console.log(`[OK] project.config.json：${path.join(config.projectPath, 'project.config.json')}`);
  console.log(`[OK] app.json：${layout.appJsonPath}`);
  console.log(`[OK] miniprogramRoot：${layout.miniprogramRoot || '(project root)'}`);
  console.log(`[OK] robot：${config.robot}`);
  console.log(`[OK] version：${config.version}`);
  console.log(`[OK] desc：${config.desc}`);
  console.log(`[OK] ignores：${ignores.join(', ')}`);

  if (warnings.length > 0) {
    console.log('\npreview/upload 当前不可执行：');
    for (const warning of warnings) console.log(`[WARN] ${warning}`);
  } else {
    console.log('\n[OK] preview/upload 所需 AppID 和 private key 已就绪。');
  }

  await writeReport(config, true, { warnings });
  console.log('\ndry-run 通过：项目结构有效；未执行真实预览或上传。');
}

async function runPreview(config) {
  await assertProjectStructure(config);
  await assertAppidMatchesProject(config);
  assertCredentials(config);
  await fs.ensureDir(path.dirname(config.qrcodeOutputDest));

  const project = createProject(config);
  console.log('\n开始生成预览二维码\n');
  const result = await ci.preview({
    project,
    desc: config.desc,
    setting: {
      useProjectConfig: true,
    },
    robot: config.robot,
    qrcodeFormat: 'image',
    qrcodeOutputDest: config.qrcodeOutputDest,
    onProgressUpdate: logProgress,
  });

  await writeReport(config, true, {
    packageSize: extractPackageSize(result),
    qrcodeOutputDest: config.qrcodeOutputDest,
  });
  console.log(`预览二维码已生成：${config.qrcodeOutputDest}`);
}

async function runUpload(config) {
  await assertProjectStructure(config);
  await assertAppidMatchesProject(config);
  assertCredentials(config);

  const project = createProject(config);
  console.log('\n开始上传开发版本\n');
  const result = await ci.upload({
    project,
    version: config.version,
    desc: config.desc,
    setting: {
      useProjectConfig: true,
    },
    robot: config.robot,
    onProgressUpdate: logProgress,
  });

  await writeReport(config, true, { packageSize: extractPackageSize(result) });
  console.log('开发版本上传完成。请到客户微信公众平台后台查看开发版本。');
}

export async function main() {
  if (!validModes.has(mode)) {
    console.error('错误：模式必须是 dry、preview 或 upload。示例：node scripts/mp-ci.mjs dry');
    process.exit(1);
  }

  let config;
  try {
    config = await makeConfig();
    if (mode === 'dry') await runDry(config);
    if (mode === 'preview') await runPreview(config);
    if (mode === 'upload') await runUpload(config);
  } catch (error) {
    const safeMessage = config ? redactSensitiveText(error.message, config) : String(error.message || error);
    if (config) {
      await writeReport(config, false, { error: safeMessage });
    }
    console.error(`错误：${safeMessage}`);
    process.exit(1);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) await main();
