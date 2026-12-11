import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'fs-extra';
import minimist from 'minimist';
import { resolveMiniProgramLayout } from './project-layout.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2];
const argv = minimist(process.argv.slice(3), {
  string: ['project', 'key', 'evidence-dir', 'cli'],
  alias: { p: 'project' },
});

function maskAppid(appid) {
  if (!appid) return '';
  if (appid.length <= 8) return `${appid.slice(0, 2)}****${appid.slice(-2)}`;
  return `${appid.slice(0, 4)}****${appid.slice(-4)}`;
}

function findDevtoolsCli() {
  const candidates = [
    argv.cli,
    '/Applications/wechatwebdevtools.app/Contents/MacOS/cli',
    '/Applications/微信开发者工具.app/Contents/MacOS/cli',
  ].filter(Boolean).map((candidate) => path.resolve(candidate));
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

export function selectPreviewEngine({ privateKeyExists, devtoolsLoggedIn }) {
  if (privateKeyExists) return 'miniprogram-ci';
  if (devtoolsLoggedIn) return 'devtools-cli';
  return null;
}

export function buildEntryReport(input) {
  const engine = selectPreviewEngine(input);
  const blockedBy = [];
  if (!engine) blockedBy.push('没有显式上传私钥，且 DevTools CLI 未确认登录');
  return {
    schemaVersion: 1,
    mode: 'enter',
    success: true,
    projectPath: input.projectPath,
    miniprogramRoot: input.miniprogramRoot || '',
    appid: maskAppid(input.appid),
    statusReportPath: input.statusReportPath,
    inspectReportPath: input.inspectReportPath,
    privateKeyConfigured: Boolean(input.privateKeyExists),
    devtoolsLoggedIn: Boolean(input.devtoolsLoggedIn),
    engine,
    readyForPreviewUpload: Boolean(engine),
    blockedBy,
    generatedAt: new Date().toISOString(),
  };
}

function runNodeGate(label, scriptName, args = []) {
  console.log(`\n${label}\n`);
  const result = spawnSync(process.execPath, [path.join(rootDir, 'scripts', scriptName), ...args], {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0) throw new Error(`${label}失败，退出码 ${result.status ?? 'unknown'}。`);
}

function checkDevtoolsLogin(cliPath, projectPath) {
  if (!cliPath) return false;
  const result = spawnSync(cliPath, ['islogin', '--project', projectPath], {
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024,
  });
  return result.status === 0 && /"login"\s*:\s*true/.test(`${result.stdout || ''}\n${result.stderr || ''}`);
}

export async function main() {
  if (mode !== 'enter') throw new Error('当前统一入口仅支持 enter。');
  if (!argv.project) throw new Error('必须显式传入 --project。');

  const layout = await resolveMiniProgramLayout(argv.project);
  const appid = String(layout.projectConfig?.appid || '').trim();
  const evidenceDir = path.resolve(argv['evidence-dir'] || path.join(layout.projectPath, 'docs', 'evidence', 'preflight'));
  const statusReportPath = path.join(evidenceDir, 'wechat-status-report.json');
  const inspectReportPath = path.join(evidenceDir, 'pipeline-inspect-report.json');
  const entryReportPath = path.join(evidenceDir, 'delivery-entry-report.json');
  await fs.ensureDir(evidenceDir);

  // 这一闸必须在最前面：先确认在跟哪个开发者工具实例说话，再谈项目状态。
  // 双实例/被 translocate 的情况下，后面所有检查的结论都不可信。
  runNodeGate('开发者工具环境闸', 'devtools-guard.mjs', ['--project', layout.projectPath]);
  runNodeGate('工具健康检查', 'doctor.mjs');
  runNodeGate('项目状态切片', 'wechat-status.mjs', [
    '--project', layout.projectPath,
    '--appid', appid,
    '--out', statusReportPath,
  ]);
  runNodeGate('项目只读体检', 'inspect-project.mjs', [
    '--project', layout.projectPath,
    '--appid', appid,
    '--out', inspectReportPath,
  ]);

  const privateKeyPath = argv.key ? path.resolve(argv.key) : '';
  const privateKeyExists = Boolean(privateKeyPath && fs.existsSync(privateKeyPath));
  const devtoolsCliPath = findDevtoolsCli();
  const devtoolsLoggedIn = checkDevtoolsLogin(devtoolsCliPath, layout.projectPath);
  const report = buildEntryReport({
    projectPath: layout.projectPath,
    miniprogramRoot: layout.miniprogramRoot,
    appid,
    privateKeyExists,
    devtoolsLoggedIn,
    statusReportPath,
    inspectReportPath,
  });
  await fs.writeJson(entryReportPath, report, { spaces: 2 });

  console.log('\n统一入口结果\n');
  console.log(`项目：${layout.projectPath}`);
  console.log(`AppID：${maskAppid(appid)}`);
  console.log(`预览/上传引擎：${report.engine || '未就绪'}`);
  console.log(`入口报告：${entryReportPath}`);
  if (!report.readyForPreviewUpload) {
    console.log(`[WARN] ${report.blockedBy.join('；')}`);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  try {
    await main();
  } catch (error) {
    console.error(`错误：${error.message || error}`);
    process.exit(1);
  }
}
