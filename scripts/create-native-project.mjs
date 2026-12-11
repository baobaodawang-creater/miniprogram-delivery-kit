import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'fs-extra';
import minimist from 'minimist';
import dotenv from 'dotenv';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = minimist(process.argv.slice(2), {
  string: ['name', 'appid'],
  alias: { n: 'name' },
  default: { appid: 'touristappid' },
});

function exitWithMessage(message) {
  console.error(`错误：${message}`);
  process.exit(1);
}

function ensureSafeName(name) {
  if (!name) exitWithMessage('缺少项目名称。示例：npm run new -- --name my-demo');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) {
    exitWithMessage('项目名称只允许字母、数字、短横线和下划线，且必须以字母或数字开头。');
  }
}

function setEnvValue(content, key, value) {
  const line = `${key}=${value}`;
  const pattern = new RegExp(`^${key}=.*$`, 'm');
  if (pattern.test(content)) return content.replace(pattern, line);
  const prefix = content.endsWith('\n') ? content : `${content}\n`;
  return `${prefix}${line}\n`;
}

function updateEnvProjectPath(projectName) {
  const envPath = path.join(rootDir, '.env');
  const examplePath = path.join(rootDir, '.env.example');
  const nextProjectPath = `./workspace/${projectName}`;
  let content = '';
  let action = '';

  if (fs.existsSync(envPath)) {
    content = fs.readFileSync(envPath, 'utf8');
    action = `.env 已更新：MP_PROJECT_PATH=${nextProjectPath}`;
  } else if (fs.existsSync(examplePath)) {
    content = fs.readFileSync(examplePath, 'utf8');
    action = `.env 不存在，已从 .env.example 创建并设置 MP_PROJECT_PATH=${nextProjectPath}`;
  } else {
    content = '';
    action = `.env.example 不存在，已创建最小 .env 并设置 MP_PROJECT_PATH=${nextProjectPath}`;
  }

  content = setEnvValue(content, 'MP_PROJECT_PATH', nextProjectPath);
  fs.writeFileSync(envPath, content);
  return action;
}

const projectName = argv.name;
const appid = argv.appid || 'touristappid';
ensureSafeName(projectName);

const templateDir = path.join(rootDir, 'templates/native-static');
const workspaceDir = path.join(rootDir, 'workspace');
const targetDir = path.join(workspaceDir, projectName);
const projectConfigPath = path.join(targetDir, 'project.config.json');

if (!fs.existsSync(templateDir)) {
  exitWithMessage(`模板目录不存在：${templateDir}`);
}

if (fs.existsSync(targetDir)) {
  exitWithMessage(`目标项目已存在，未覆盖：${targetDir}`);
}

await fs.ensureDir(workspaceDir);
await fs.copy(templateDir, targetDir, {
  errorOnExist: true,
  overwrite: false,
});

const projectConfig = await fs.readJson(projectConfigPath);
projectConfig.projectname = projectName;
projectConfig.appid = appid;
await fs.writeJson(projectConfigPath, projectConfig, { spaces: 2 });

const envMessage = updateEnvProjectPath(projectName);

console.log('\n小程序项目已创建\n');
console.log(`项目路径：${targetDir}`);
console.log(`微信开发者工具导入路径：${targetDir}`);
console.log(`project.config.json appid：${appid}`);
console.log(envMessage);
console.log('\n下一步命令：');
console.log(`npm run doctor`);
console.log(`npm run mp:dry -- --project ./workspace/${projectName}`);
console.log(`npm run handoff -- --project ./workspace/${projectName}`);
