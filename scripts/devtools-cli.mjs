import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'fs-extra';
import minimist from 'minimist';
import { resolveMiniProgramLayout } from './project-layout.mjs';

const mode = process.argv[2];
const argv = minimist(process.argv.slice(3), {
  string: ['project', 'version', 'desc', 'cli', 'evidence-dir', 'qrcode'],
  alias: { p: 'project', v: 'version', d: 'desc' },
});

function maskAppid(appid) {
  if (!appid) return '';
  if (appid.includes('*')) return appid;
  if (appid.length <= 8) return `${appid.slice(0, 2)}****${appid.slice(-2)}`;
  return `${appid.slice(0, 4)}****${appid.slice(-4)}`;
}

function findDevtoolsCli() {
  const candidates = [
    '/Applications/wechatwebdevtools.app/Contents/MacOS/cli',
    '/Applications/微信开发者工具.app/Contents/MacOS/cli',
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

export function buildDevtoolsArgs(config) {
  if (config.mode === 'preview') {
    return [
      'preview',
      '--project', config.projectPath,
      '--qr-format', 'image',
      '--qr-output', config.qrcodePath,
      '--info-output', config.nativeInfoPath,
    ];
  }
  if (config.mode === 'upload') {
    return [
      'upload',
      '--project', config.projectPath,
      '--version', config.version,
      '--desc', config.desc,
      '--info-output', config.nativeInfoPath,
    ];
  }
  throw new Error(`不支持的 DevTools CLI 模式：${config.mode}`);
}

export function extractDevtoolsPackageSize(info) {
  if (Number.isFinite(info?.size?.total)) return info.size.total;
  const packages = Array.isArray(info?.size?.packages) ? info.size.packages : [];
  const total = packages.find((item) => ['TOTAL', '__FULL__'].includes(item?.name));
  return Number.isFinite(total?.size) ? total.size : null;
}

export function detectDevtoolsCliFailure(result) {
  if (result?.error) return String(result.error.message || result.error);
  if (result?.status !== 0) {
    return `DevTools CLI 退出码 ${result?.status ?? 'unknown'}`;
  }
  const output = `${result?.stdout || ''}\n${result?.stderr || ''}`;
  if (/\[error\]\s*\{/i.test(output)
    || /系统错误，错误码：\d+/.test(output)
    || /✖\s*(?:Uploading|Preview|Upload)\b/i.test(output)) {
    return 'DevTools CLI 输出包含失败标记';
  }
  return '';
}

export function buildDevtoolsReport(config, success, extra = {}) {
  return {
    schemaVersion: 1,
    engine: 'devtools-cli',
    mode: config.mode,
    success,
    projectPath: config.projectPath,
    appid: maskAppid(config.appid),
    version: config.version,
    desc: config.desc,
    packageSize: extra.packageSize ?? null,
    startedAt: extra.startedAt || null,
    finishedAt: extra.finishedAt || new Date().toISOString(),
    nativeInfoPath: config.nativeInfoPath,
    qrcodePath: config.mode === 'preview' ? config.qrcodePath : null,
    ...(extra.error ? { error: extra.error } : {}),
  };
}

async function writeReport(config, success, extra = {}) {
  const report = buildDevtoolsReport(config, success, extra);
  await fs.ensureDir(path.dirname(config.reportPath));
  await fs.writeJson(config.reportPath, report, { spaces: 2 });
  console.log(`标准化报告：${config.reportPath}`);
  return report;
}

async function makeConfig() {
  if (!['preview', 'upload'].includes(mode)) throw new Error('模式必须是 preview 或 upload。');
  if (!argv.project) throw new Error('必须显式传入 --project，禁止从其他客户的全局环境猜项目。');
  if (!argv.version) throw new Error('必须显式传入 --version，用于绑定本次候选和证据。');
  if (!argv.desc) throw new Error('必须显式传入 --desc，用于绑定本次候选和证据。');

  const layout = await resolveMiniProgramLayout(argv.project);
  const appid = String(layout.projectConfig?.appid || '').trim();
  if (!appid || appid === 'touristappid') {
    throw new Error('DevTools preview/upload 必须使用 project.config.json 中的真实 AppID。');
  }

  const cliPath = argv.cli ? path.resolve(argv.cli) : findDevtoolsCli();
  if (!cliPath || !fs.existsSync(cliPath)) {
    throw new Error('未找到微信开发者工具 CLI。可用 --cli 指定 /Applications/.../cli。');
  }

  const evidenceDir = path.resolve(argv['evidence-dir'] || path.join(layout.projectPath, 'docs', 'evidence', argv.version));
  const nativeInfoPath = path.join(evidenceDir, `${mode}-info.native.json`);
  const qrcodePath = path.resolve(argv.qrcode || path.join(evidenceDir, 'preview-qr.png'));

  return {
    mode,
    projectPath: layout.projectPath,
    miniprogramRoot: layout.miniprogramRoot,
    appid,
    version: argv.version,
    desc: argv.desc,
    cliPath,
    evidenceDir,
    nativeInfoPath,
    qrcodePath,
    reportPath: path.join(evidenceDir, `${mode}-report.json`),
  };
}

export async function main() {
  let config;
  let startedAt;
  try {
    config = await makeConfig();
    await fs.ensureDir(config.evidenceDir);
    await fs.remove(config.nativeInfoPath);
    if (config.mode === 'preview') await fs.remove(config.qrcodePath);
    startedAt = new Date().toISOString();
    console.log(`DevTools CLI ${config.mode}：${config.projectPath}`);
    console.log(`候选版本：${config.version} · ${config.desc}`);

    const result = spawnSync(config.cliPath, buildDevtoolsArgs(config), {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    const cliFailure = detectDevtoolsCliFailure(result);
    if (cliFailure) throw new Error(`DevTools CLI ${config.mode} 失败：${cliFailure}。`);
    if (!fs.existsSync(config.nativeInfoPath) || (await fs.stat(config.nativeInfoPath)).size < 1) {
      throw new Error(`DevTools CLI ${config.mode} 未生成原生结果文件。`);
    }
    if (config.mode === 'preview'
      && (!fs.existsSync(config.qrcodePath) || (await fs.stat(config.qrcodePath)).size < 1)) {
      throw new Error('DevTools CLI preview 未生成预览二维码。');
    }

    const nativeInfo = await fs.readJson(config.nativeInfoPath);
    await writeReport(config, true, {
      startedAt,
      finishedAt: new Date().toISOString(),
      packageSize: extractDevtoolsPackageSize(nativeInfo),
    });
  } catch (error) {
    if (config) {
      const safeError = String(error.message || error).split(config.appid).join(maskAppid(config.appid));
      await writeReport(config, false, {
        startedAt: startedAt || new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        error: safeError,
      });
      console.error(`错误：${safeError}`);
    } else {
      console.error(`错误：${error.message || error}`);
    }
    process.exitCode = 1;
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) await main();
