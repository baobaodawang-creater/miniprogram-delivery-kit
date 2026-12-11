import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import fs from 'fs-extra';
import dotenv from 'dotenv';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const requiredScriptFiles = [
  'scripts/doctor.mjs',
  'scripts/create-native-project.mjs',
  'scripts/delivery.mjs',
  'scripts/devtools-cli.mjs',
  'scripts/inspect-project.mjs',
  'scripts/wechat-status.mjs',
  'scripts/wechat-message.mjs',
  'scripts/mp-ci.mjs',
  'scripts/project-layout.mjs',
  'scripts/smoke-automator.mjs',
  'scripts/print-handoff.mjs',
];

const checks = [];
let hardFailures = 0;

function rel(filePath) {
  return path.relative(rootDir, filePath) || '.';
}

function resolveFromRoot(value) {
  if (!value) return '';
  return path.isAbsolute(value) ? value : path.resolve(rootDir, value);
}

function add(status, label, detail = '') {
  checks.push({ status, label, detail });
  if (status === 'fail') hardFailures += 1;
}

function readEnv() {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return {};
  return dotenv.parse(fs.readFileSync(envPath));
}

function printChecks() {
  const marks = {
    pass: '[OK]',
    warn: '[WARN]',
    fail: '[FAIL]',
  };

  for (const item of checks) {
    const suffix = item.detail ? ` - ${item.detail}` : '';
    console.log(`${marks[item.status]} ${item.label}${suffix}`);
  }
}

const packageJsonPath = path.join(rootDir, 'package.json');
const nodeModulesPath = path.join(rootDir, 'node_modules');
const envPath = path.join(rootDir, '.env');
const gitignorePath = path.join(rootDir, '.gitignore');

add('pass', 'Node 版本', process.version);

const npmCheck = spawnSync('npm', ['--version'], { encoding: 'utf8' });
if (npmCheck.status === 0) {
  add('pass', 'npm 可用', npmCheck.stdout.trim());
} else {
  add('warn', 'npm 不可用', '请确认 npm 已安装并在 PATH 中');
}

if (fs.existsSync(packageJsonPath)) {
  add('pass', 'package.json 存在', rel(packageJsonPath));
} else {
  add('fail', 'package.json 缺失', rel(packageJsonPath));
}

for (const scriptFile of requiredScriptFiles) {
  const fullPath = path.join(rootDir, scriptFile);
  if (fs.existsSync(fullPath)) {
    add('pass', `${scriptFile} 存在`);
  } else {
    add('fail', `${scriptFile} 缺失`);
  }
}

if (fs.existsSync(nodeModulesPath)) {
  add('pass', 'node_modules 存在', rel(nodeModulesPath));
} else {
  add('warn', 'node_modules 不存在', '执行 npm install');
}

try {
  const ciPkg = require('miniprogram-ci/package.json');
  add('pass', 'miniprogram-ci 已安装', `version ${ciPkg.version}`);
} catch {
  add('warn', 'miniprogram-ci 未安装', '执行 npm install');
}

try {
  const automatorPkg = require('@weapp-vite/miniprogram-automator/package.json');
  add('pass', '@weapp-vite/miniprogram-automator 已安装', `version ${automatorPkg.version}`);
} catch {
  add('warn', '@weapp-vite/miniprogram-automator 未安装', '只影响可选 mp:smoke 冒烟');
}

const devtoolsCandidates = [
  '/Applications/wechatwebdevtools.app',
  '/Applications/微信开发者工具.app',
];
const devtoolsPath = devtoolsCandidates.find((candidate) => fs.existsSync(candidate));
if (devtoolsPath) {
  add('pass', '微信开发者工具存在', devtoolsPath);
} else {
  add('warn', '微信开发者工具未找到', '未安装也不影响脚本自检；导入项目时需要安装');
}

const env = readEnv();
if (fs.existsSync(envPath)) {
  add('pass', '.env 存在', rel(envPath));
} else {
  add('warn', '.env 不存在', '执行 cp .env.example .env；静态模板开发可先不配真实 AppID');
}

const appid = (env.MP_APPID || '').trim();
if (appid) {
  if (appid === 'touristappid') {
    add('warn', 'MP_APPID 为 touristappid', '仅可静态开发，preview/upload 需要客户真实 AppID');
  } else {
    add('pass', 'MP_APPID 已配置', `${appid.slice(0, 4)}****${appid.slice(-4)}`);
  }
} else {
  add('warn', 'MP_APPID 为空', '真实 preview/upload 必填；静态开发可先留空');
}

const projectPathValue = env.MP_PROJECT_PATH || './workspace/demo-mini';
const projectPath = resolveFromRoot(projectPathValue);
if (fs.existsSync(projectPath)) {
  add('pass', 'MP_PROJECT_PATH 存在', `${projectPathValue} -> ${projectPath}`);
} else {
  add('warn', 'MP_PROJECT_PATH 不存在', `${projectPathValue}；先执行 npm run new -- --name my-demo`);
}

const projectConfigPath = path.join(projectPath, 'project.config.json');
if (fs.existsSync(projectConfigPath)) {
  add('pass', 'project.config.json 存在', rel(projectConfigPath));
} else {
  add('warn', 'project.config.json 不存在', `检查 MP_PROJECT_PATH 是否指向小程序项目目录`);
}

const privateKeyValue = env.MP_PRIVATE_KEY_PATH || './secrets/private.key';
const privateKeyPath = resolveFromRoot(privateKeyValue);
if (fs.existsSync(privateKeyPath)) {
  add('pass', 'MP_PRIVATE_KEY_PATH 存在', privateKeyValue);
} else {
  add('warn', 'MP_PRIVATE_KEY_PATH 不存在', '只有 miniprogram-ci 预览/上传需要；DevTools CLI 封装不需要');
}

if (fs.existsSync(gitignorePath)) {
  const gitignore = fs.readFileSync(gitignorePath, 'utf8');
  const ignoresSecrets = gitignore.includes('secrets/*') && gitignore.includes('!secrets/README.md');
  if (ignoresSecrets) {
    add('pass', 'secrets 已被 .gitignore 忽略', '保留 secrets/README.md');
  } else {
    add('warn', 'secrets 忽略规则不完整', '需要 secrets/* 和 !secrets/README.md');
  }
} else {
  add('warn', '.gitignore 不存在', '无法确认 secrets 是否被忽略');
}

console.log('\nminiprogram-delivery-kit doctor\n');
printChecks();

console.log('\n摘要');
if (hardFailures > 0) {
  console.log(`发现 ${hardFailures} 个硬错误：package.json 或脚本文件缺失。`);
  process.exit(1);
}

console.log('自检完成。kit 根配置缺少真实 AppID/private key 不影响静态开发；私钥只限制 miniprogram-ci，project:enter 仍会检查 DevTools CLI 路径。');
