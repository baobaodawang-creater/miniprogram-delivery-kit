import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'fs-extra';
import dotenv from 'dotenv';
import minimist from 'minimist';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = minimist(process.argv.slice(2), {
  string: ['project'],
  alias: { p: 'project' },
});

function resolveFromRoot(value) {
  if (!value) return '';
  return path.isAbsolute(value) ? value : path.resolve(rootDir, value);
}

function loadEnv() {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return {};
  return dotenv.parse(fs.readFileSync(envPath));
}

const env = loadEnv();
const projectInput = argv.project || env.MP_PROJECT_PATH || './workspace/demo-mini';
const projectPath = resolveFromRoot(projectInput);
const projectConfigPath = path.join(projectPath, 'project.config.json');
let projectConfig = {};

if (fs.existsSync(projectConfigPath)) {
  projectConfig = await fs.readJson(projectConfigPath);
}

console.log('\n小程序交付交接单\n');
console.log(`项目目录：${projectPath}`);
console.log(`微信开发者工具导入路径：${projectPath}`);
console.log(`projectname：${projectConfig.projectname || '(未读取到)'}`);
console.log(`project.config appid：${projectConfig.appid || '(未读取到)'}`);
console.log(`上传上下文：${argv.project ? '显式项目模式，以 project.config.json AppID 为准' : 'kit .env 默认项目'}`);
console.log(`上传密钥：${argv.project ? '必须显式传 --key；未提供时改走 DevTools CLI 封装' : (env.MP_PRIVATE_KEY_PATH || './secrets/private.key')}（不打印密钥内容）`);
console.log('\n常用命令：');
console.log(`npm run doctor`);
console.log(`npm run project:enter -- --project ${projectInput}`);
console.log(`npm run mp:dry -- --project ${projectInput}`);
console.log(`npm run mp:preview -- --project ${projectInput} --version <version> --desc "<desc>" --key <private-key-path>`);
console.log(`npm run mp:upload -- --project ${projectInput} --version <version> --desc "<desc>" --key <private-key-path>`);
console.log(`npm run mp:preview:devtools -- --project ${projectInput} --version <version> --desc "<desc>"`);
console.log(`npm run mp:upload:devtools -- --project ${projectInput} --version <version> --desc "<desc>"`);
console.log('\n提醒：体验版、审核、发布需要客户登录微信公众平台后台完成。');
