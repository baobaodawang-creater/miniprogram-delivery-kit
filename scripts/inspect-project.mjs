import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import fs from 'fs-extra';
import dotenv from 'dotenv';
import minimist from 'minimist';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = minimist(process.argv.slice(2), {
  boolean: ['json', 'skip-devtools'],
  string: ['project', 'appid', 'out'],
  alias: { p: 'project' },
  default: { out: './pipeline-report.json' },
});

const ignoredSizeDirs = new Set(['node_modules', '.git', 'miniprogram_npm']);
const checks = [];
let hardFailures = 0;

function loadEnv() {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return {};
  return dotenv.parse(fs.readFileSync(envPath));
}

export function resolveInspectionCiAppid({ argumentAppid = '', envAppid = '', explicitProject = false }) {
  const explicit = argumentAppid.trim();
  if (explicit) return explicit;
  return explicitProject ? '' : envAppid.trim();
}

function resolveFromRoot(value) {
  if (!value) return '';
  return path.isAbsolute(value) ? value : path.resolve(rootDir, value);
}

function rel(filePath) {
  return path.relative(rootDir, filePath) || '.';
}

function maskAppid(appid) {
  if (!appid) return '';
  if (appid.length <= 8) return `${appid.slice(0, 2)}****${appid.slice(-2)}`;
  return `${appid.slice(0, 4)}****${appid.slice(-4)}`;
}

function add(status, label, detail = '') {
  checks.push({ status, label, detail });
  if (status === 'fail') hardFailures += 1;
}

function findDevtoolsCli() {
  const candidates = [
    '/Applications/wechatwebdevtools.app/Contents/MacOS/cli',
    '/Applications/微信开发者工具.app/Contents/MacOS/cli',
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

function findStatusFile(projectPath) {
  const candidates = [
    path.join(projectPath, 'docs', 'STATUS.md'),
    path.join(path.dirname(projectPath), 'docs', 'STATUS.md'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

async function walkFiles(root, matcher, maxDepth = 5) {
  const hits = [];
  async function walk(current, depth) {
    if (depth > maxDepth || !fs.existsSync(current)) return;
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (['node_modules', '.git', 'miniprogram_npm'].includes(entry.name)) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1);
      } else if (entry.isFile() && matcher(fullPath)) {
        const stat = await fs.stat(fullPath);
        hits.push({ path: fullPath, mtimeMs: stat.mtimeMs });
      }
    }
  }
  await walk(root, 0);
  return hits.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

async function latestArtifacts(projectPath) {
  // 证据只在目标项目内部查找，不能把相邻客户项目的二维码/上传记录算进来。
  const hits = await walkFiles(projectPath, (filePath) => {
    const name = path.basename(filePath).toLowerCase();
    return /preview|upload|qrcode/.test(name) && /\.(png|jpg|jpeg|json)$/.test(name);
  });
  return {
    latestPreviewImage: hits.find((hit) => /preview|qrcode/.test(path.basename(hit.path).toLowerCase()) && /\.(png|jpg|jpeg)$/.test(hit.path))?.path || '',
    latestUploadInfo: hits.find((hit) => /upload/.test(path.basename(hit.path).toLowerCase()) && /\.json$/.test(hit.path))?.path || '',
  };
}

function readDevtoolsLogin(cliPath, projectPath, skip) {
  if (skip) return { checked: false, ok: false, detail: 'skipped' };
  if (!cliPath) return { checked: false, ok: false, detail: '微信开发者工具 CLI 未找到' };
  const result = spawnSync(cliPath, ['islogin', '--project', projectPath], {
    encoding: 'utf8',
    timeout: 10000,
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
  if (result.error) return { checked: true, ok: false, detail: result.error.message };
  let ok = false;
  try {
    ok = JSON.parse(output).login === true;
  } catch {
    ok = /"login"\s*:\s*true|login:\s*true/.test(output);
  }
  return { checked: true, ok, detail: output || `exit ${result.status}` };
}

async function safeReadJson(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return await fs.readJson(filePath);
  } catch (error) {
    add('fail', `${rel(filePath)} JSON 读取失败`, error.message);
    return null;
  }
}

export function isPackIgnored(relativePath, isDirectory, ignoreRules = []) {
  const normalized = relativePath.split(path.sep).join('/').replace(/^\.\//, '');
  return ignoreRules.some((rule) => {
    if (!rule || typeof rule.value !== 'string') return false;
    const value = rule.value.replace(/^\.\//, '').replace(/\/$/, '');
    if (!value) return false;
    if (rule.type === 'folder') {
      return normalized === value || normalized.startsWith(`${value}/`);
    }
    if (isDirectory) return false;
    if (rule.type === 'file') return normalized === value;
    if (rule.type === 'suffix') return normalized.endsWith(value);
    return false;
  });
}

export async function dirSize(filePath, ignoreRules = []) {
  let total = 0;
  async function walk(current) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (ignoredSizeDirs.has(entry.name)) continue;
      const next = path.join(current, entry.name);
      const relativePath = path.relative(filePath, next);
      if (isPackIgnored(relativePath, entry.isDirectory(), ignoreRules)) continue;
      if (entry.isDirectory()) {
        await walk(next);
      } else if (entry.isFile()) {
        const stat = await fs.stat(next);
        total += stat.size;
      }
    }
  }

  if (fs.existsSync(filePath)) await walk(filePath);
  return total;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function printHuman(report) {
  const marks = { pass: '[OK]', warn: '[WARN]', fail: '[FAIL]' };

  console.log('\n小程序管道体检\n');
  console.log(`项目目录：${report.projectPath}`);
  console.log(`体检时间：${report.checkedAt}`);
  console.log('');
  for (const check of report.checks) {
    const suffix = check.detail ? ` - ${check.detail}` : '';
    console.log(`${marks[check.status]} ${check.label}${suffix}`);
  }

  console.log('\n状态拆分');
  console.log(`local code complete：${report.state.localProjectReadable ? '可读' : '未确认'}`);
  console.log(`real wx AppID configured：${report.state.realAppidConfigured ? '是' : '否/未确认'}`);
  console.log(`project AppID equals CI AppID：${report.state.appidMatched ? '是' : '否/未配置'}`);
  console.log(`miniprogram-ci 私钥：${report.state.credentialsReady ? '可用' : '未配置/不匹配'}`);
  console.log(`DevTools CLI 登录：${report.devtools.ok ? 'islogin 返回 true（仍需排除游客模式误报）；最终引擎由 project:enter 选择' : '未确认'}`);
  console.log('official release published：本脚本不判断');
}

async function main() {
  const env = loadEnv();
  const projectInput = argv.project || env.MP_PROJECT_PATH || './workspace/demo-mini';
  const projectPath = resolveFromRoot(projectInput);
  const outPath = resolveFromRoot(argv.out);
  const projectConfigPath = path.join(projectPath, 'project.config.json');
  const statusFile = findStatusFile(projectPath);
  const keyInput = env.MP_PRIVATE_KEY_PATH || './secrets/private.key';
  const privateKeyPath = resolveFromRoot(keyInput);
  const ciAppid = resolveInspectionCiAppid({
    argumentAppid: argv.appid || '',
    envAppid: env.MP_APPID || '',
    explicitProject: Boolean(argv.project),
  });
  const projectExists = fs.existsSync(projectPath);
  add(projectExists ? 'pass' : 'fail', '小程序项目目录', projectExists ? projectPath : `${projectInput} 不存在`);

  const projectConfig = await safeReadJson(projectConfigPath);
  add(projectConfig ? 'pass' : 'fail', 'project.config.json', projectConfig ? rel(projectConfigPath) : '缺失或不可读');

  const miniprogramRoot = typeof projectConfig?.miniprogramRoot === 'string' ? projectConfig.miniprogramRoot : '';
  const miniprogramPath = path.resolve(projectPath, miniprogramRoot || '.');
  const appJsonPath = path.join(miniprogramPath, 'app.json');
  const appJson = await safeReadJson(appJsonPath);
  add(appJson ? 'pass' : 'fail', 'app.json', appJson ? rel(appJsonPath) : '缺失或不可读');
  const artifacts = await latestArtifacts(projectPath);
  const devtools = readDevtoolsLogin(findDevtoolsCli(), projectPath, argv['skip-devtools']);

  const projectAppid = (projectConfig?.appid || '').trim();
  if (!projectAppid) {
    add('warn', 'project.config.json AppID 为空', '真实预览/上传需要 wx... AppID');
  } else if (projectAppid === 'touristappid') {
    add('warn', 'project.config.json 使用 touristappid', '只能静态开发，不能真实上传');
  } else if (/^wx[a-zA-Z0-9]{10,}$/.test(projectAppid)) {
    add('pass', 'project.config.json AppID', maskAppid(projectAppid));
  } else {
    add('warn', 'project.config.json AppID 格式可疑', projectAppid);
  }

  if (!ciAppid) {
    add('warn', 'CI AppID 未配置', 'MP_APPID 或 --appid 为空');
  } else if (ciAppid === projectAppid) {
    add('pass', 'CI AppID 与项目 AppID 一致', maskAppid(ciAppid));
  } else {
    add('warn', 'CI AppID 与项目 AppID 不一致', `${maskAppid(ciAppid)} != ${maskAppid(projectAppid)}`);
  }

  const pages = Array.isArray(appJson?.pages) ? appJson.pages : [];
  if (pages.length > 0) {
    add('pass', 'app.json pages', `${pages.length} 个页面，首页 ${pages[0]}`);
  } else {
    add('fail', 'app.json pages 为空', '审核和预览都需要可访问页面');
  }

  const tabList = Array.isArray(appJson?.tabBar?.list) ? appJson.tabBar.list : [];
  if (tabList.length > 0) {
    add('pass', 'tabBar', `${tabList.length} 个入口`);
  } else {
    add('warn', 'tabBar 未配置', '工具型/单页项目可接受，多入口项目需复查');
  }

  if (Array.isArray(appJson?.requiredPrivateInfos) && appJson.requiredPrivateInfos.length > 0) {
    add('warn', 'requiredPrivateInfos 已声明', appJson.requiredPrivateInfos.join(', '));
  } else {
    add('pass', 'requiredPrivateInfos', '未声明敏感接口');
  }

  if (projectExists) {
    const size = await dirSize(miniprogramPath, projectConfig?.packOptions?.ignore || []);
    add(size < 2 * 1024 * 1024 ? 'pass' : 'warn', '按 packOptions 估算包体', formatBytes(size));
  }

  if (fs.existsSync(privateKeyPath)) {
    add('pass', '上传私钥路径存在', keyInput);
  } else {
    add('warn', '上传私钥路径不存在', 'miniprogram-ci 不可用；已登录 DevTools 时仍可由 project:enter 选择 DevTools CLI 封装');
  }

  if (statusFile) {
    add('pass', 'docs/STATUS.md 存在', statusFile);
  } else {
    add('warn', 'docs/STATUS.md 未找到', '新项目需要补状态账本；旧项目先确认真实项目根目录');
  }

  if (artifacts.latestPreviewImage) {
    add('pass', '最新预览码迹象', artifacts.latestPreviewImage);
  } else {
    add('warn', '未找到预览二维码迹象', '需要生成或确认客户是否应使用体验版二维码');
  }

  if (artifacts.latestUploadInfo) {
    add('pass', '最新上传记录迹象', artifacts.latestUploadInfo);
  } else {
    add('warn', '未找到上传记录迹象', '如果已上传，检查输出路径或 docs/STATUS.md');
  }

  if (devtools.checked) {
    add(devtools.ok ? 'pass' : 'warn', '微信开发者工具登录态', devtools.detail);
  } else {
    add('warn', '微信开发者工具登录态未检查', devtools.detail);
  }

  const realAppidConfigured = /^wx[a-zA-Z0-9]{10,}$/.test(projectAppid);
  const appidMatched = Boolean(ciAppid && projectAppid && ciAppid === projectAppid);
  const credentialsReady = realAppidConfigured && appidMatched && fs.existsSync(privateKeyPath);
  const report = {
    checkedAt: new Date().toISOString(),
    projectPath,
    miniprogramRoot,
    miniprogramPath,
    projectName: projectConfig?.projectname || '',
    projectAppid: maskAppid(projectAppid),
    ciAppid: maskAppid(ciAppid),
    pages,
    tabBarItems: tabList.map((item) => ({
      pagePath: item.pagePath,
      text: item.text,
    })),
    statusFile,
    artifacts,
    devtools,
    state: {
      localProjectReadable: projectExists && Boolean(projectConfig) && Boolean(appJson),
      realAppidConfigured,
      appidMatched,
      credentialsReady,
    },
    checks,
  };

  await fs.writeJson(outPath, report, { spaces: 2 });
  report.reportPath = outPath;

  if (argv.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printHuman(report);
    console.log(`\nJSON 报告：${outPath}`);
  }

  if (hardFailures > 0) process.exit(1);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) await main();
