import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import minimist from 'minimist';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 按项目名查找时的搜索根目录；默认是 kit 所在目录的上一级（kit 与各项目并排放置）。
const projectsDir = process.env.MP_PROJECTS_DIR
  ? path.resolve(process.env.MP_PROJECTS_DIR)
  : path.dirname(rootDir);
export const MAX_REPORT_AGE_MS = 12 * 60 * 60 * 1000;
const argv = minimist(process.argv.slice(2), {
  boolean: ['allow-stale'],
  string: ['report', 'project'],
  default: { report: './wechat-status-report.json' },
});

function resolveFromRoot(value) {
  return path.isAbsolute(value) ? value : path.resolve(rootDir, value);
}

function shortPath(filePath) {
  if (!filePath || filePath === '未找到') return '';
  const home = `${os.homedir()}${path.sep}`;
  return filePath.startsWith(home) ? `~/${filePath.slice(home.length)}` : filePath;
}

function isMiniProject(dir) {
  return fs.existsSync(path.join(dir, 'project.config.json')) && fs.existsSync(path.join(dir, 'app.json'));
}

function projectCandidates(input) {
  if (!input) return [];
  const raw = input.trim();
  const direct = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
  return [
    direct,
    path.join(direct, 'miniprogram'),
    path.join(projectsDir, raw),
    path.join(projectsDir, raw, 'miniprogram'),
    path.join(rootDir, 'workspace', raw),
    path.join(rootDir, 'workspace', raw, 'miniprogram'),
  ];
}

function resolveProjectPath(input) {
  for (const candidate of projectCandidates(input)) {
    if (isMiniProject(candidate)) return candidate;
  }
  return projectCandidates(input)[0] || '';
}

export function assertFresh(report, { allowStale = false, now = Date.now(), maxAgeMs = MAX_REPORT_AGE_MS } = {}) {
  if (allowStale) return;
  const checkedAt = Date.parse(report?.checkedAt || '');
  if (!Number.isFinite(checkedAt)) {
    throw new Error('状态报告缺少 checkedAt。先重新运行 npm run status:wechat。');
  }

  if (now - checkedAt > maxAgeMs) {
    throw new Error('状态报告超过 12 小时。为防串项目/旧版本，先重新运行 npm run status:wechat。');
  }
}

function assertProjectBound(report) {
  if (!argv.project) {
    throw new Error('为防串项目，请加 --project <项目路径或项目名>，或显式指定 --report <报告文件>。');
  }

  const expectedPath = resolveProjectPath(argv.project);
  if (!expectedPath) {
    throw new Error('无法解析 --project。请传小程序项目路径或 kit 的 workspace/ 下的项目名。');
  }

  if (path.resolve(report.projectPath || '') !== path.resolve(expectedPath)) {
    throw new Error(`状态报告项目不匹配：报告为 ${report.projectPath || '未知'}，命令为 ${expectedPath}。先重新运行 npm run status:wechat -- --project ${argv.project}`);
  }
}

export function customerAction(report) {
  const text = `${report.currentBlocker}\n${report.nextAction}\n${(report.blockers || []).join('\n')}`;
  if (/原证书工具|证书文件夹|merchant-cert\.pem|merchant-private-key\.pem/.test(text)) {
    return '请点“复制证书串”，回到刚才生成请求串的原证书工具粘贴并导出证书文件夹，再把整个文件夹压成 ZIP 发我；截图不能替代证书文件。';
  }
  if (/正式版尚未|正式发布仍需|待.*发布|发布上线|备案.*仍需/.test(text)) return '请在微信公众平台确认备案状态已同步，然后在版本管理里发布已审核通过的版本。';
  if (/设置为体验版|切换体验版|体验成员|体验版.*(未设置|待设置|需设置)/.test(text)) return '请在微信公众平台把最新开发版设置为体验版，并确认测试微信已加入体验成员。';
  if (/审核|发布/.test(text)) return '请在微信公众平台版本管理里确认当前版本状态；审核通过后再点击发布。';
  if (/开发者|权限|登录/.test(text)) return '请确认我这边的微信号仍在项目成员里，并有开发者权限。';
  if (/白名单|invalid ip/.test(text)) return '请在微信公众平台后台确认代码上传 IP 白名单，或改由已授权网络环境上传。';
  if (/AppID|touristappid/.test(text)) return '请确认真实小程序 AppID，避免继续使用测试 AppID。';
  return '请按当前版本进行体验测试，把截图或问题点发我，我继续处理。';
}

async function main() {
  const reportPath = resolveFromRoot(argv.report);
  if (!fs.existsSync(reportPath)) {
    console.error(`错误：未找到状态报告 ${reportPath}。先运行 npm run status:wechat。`);
    process.exit(1);
  }

  const report = await fs.readJson(reportPath);
  const usingDefaultReport = path.resolve(reportPath) === path.resolve(rootDir, 'wechat-status-report.json');
  if (usingDefaultReport) assertProjectBound(report);
  assertFresh(report, { allowStale: Boolean(argv['allow-stale']) });

  const lines = [
    `当前小程序这边我已经重新核过状态：${report.projectName || '未命名项目'}`,
    `核验时间：${report.checkedAt || '未记录'}`,
    '',
    `- 本地代码：${report.localCode}`,
    `- 预览码：${shortPath(report.previewQr) || report.previewQr}`,
    `- 开发版上传：${shortPath(report.devUpload) || report.devUpload}`,
    `- 体验版：${report.experienceVersion}`,
    `- 审核/发布：${report.audit}；${report.release}`,
    '',
    `目前下一步：${customerAction(report)}`,
  ];

  console.log(lines.join('\n'));
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  try {
    await main();
  } catch (error) {
    console.error(`错误：${error.message}`);
    process.exit(1);
  }
}
