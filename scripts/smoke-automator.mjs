import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'fs-extra';
import dotenv from 'dotenv';
import minimist from 'minimist';
import { Launcher } from '@weapp-vite/miniprogram-automator';
import { resolveMiniProgramLayout } from './project-layout.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = minimist(process.argv.slice(2), {
  boolean: ['keep-open'],
  string: ['project', 'route', 'cli', 'screenshot', 'timeout', 'wait-data', 'scroll-to'],
  alias: { p: 'project' },
  default: { timeout: '30000' },
});

export function parseWaitData(value = '') {
  const values = Array.isArray(value) ? value : [value];
  return [...new Set(values
    .flatMap((item) => String(item || '').split(','))
    .map((item) => item.trim())
    .filter(Boolean))];
}

function dataValueReady(value) {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') return value.trim().length > 0;
  if (value && typeof value === 'object') return Object.keys(value).length > 0;
  return value !== undefined && value !== null;
}

export async function waitForPageData(page, keys, options = {}) {
  const required = parseWaitData(keys);
  const timeout = Number(options.timeout ?? 30000);
  const interval = Number(options.interval ?? 200);
  const now = options.now || Date.now;
  const sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const startedAt = now();
  let data = {};

  while (true) {
    data = typeof page.data === 'function' ? await page.data() : {};
    const missing = required.filter((key) => !dataValueReady(data?.[key]));
    if (missing.length === 0) return data;
    if (now() - startedAt >= timeout) {
      throw new Error(`等待页面数据超时：${missing.join(', ')}`);
    }
    await sleep(interval);
  }
}

export async function scrollPageToSelector(miniProgram, page, selector, options = {}) {
  if (!selector) return null;
  const element = await page.$(selector);
  if (!element) throw new Error(`未找到滚动目标：${selector}`);
  const offset = await element.offset();
  const top = Number(offset?.top);
  if (!Number.isFinite(top)) throw new Error(`无法读取滚动目标位置：${selector}`);
  const scrollTop = Math.max(0, top - Number(options.padding ?? 24));
  await miniProgram.pageScrollTo(scrollTop);
  if (typeof page.waitFor === 'function') await page.waitFor(Number(options.settle ?? 250));
  return { selector, scrollTop };
}

function loadEnv() {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return {};
  return dotenv.parse(fs.readFileSync(envPath));
}

function resolveFromRoot(value) {
  if (!value) return '';
  return path.isAbsolute(value) ? value : path.resolve(rootDir, value);
}

function findDevtoolsCli() {
  const candidates = [
    '/Applications/wechatwebdevtools.app/Contents/MacOS/cli',
    '/Applications/微信开发者工具.app/Contents/MacOS/cli',
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

export async function resolveSmokeRoute(projectPath, routeInput = '') {
  if (routeInput) return routeInput.startsWith('/') ? routeInput : `/${routeInput}`;
  const layout = await resolveMiniProgramLayout(projectPath);
  const appJson = await fs.readJson(layout.appJsonPath);
  const firstPage = Array.isArray(appJson?.pages) ? appJson.pages[0] : '';
  if (typeof firstPage !== 'string' || firstPage.trim() === '') {
    throw new Error('app.json pages[0] 缺失，无法确定默认冒烟页面。');
  }
  return firstPage.startsWith('/') ? firstPage : `/${firstPage}`;
}

export async function main() {
  const env = loadEnv();
  const projectInput = argv.project || env.MP_PROJECT_PATH || './workspace/demo-mini';
  const projectPath = resolveFromRoot(projectInput);
  const cliPath = argv.cli ? resolveFromRoot(argv.cli) : findDevtoolsCli();
  const timeout = Number(argv.timeout || 30000);
  const waitData = parseWaitData(argv['wait-data']);
  const scrollTo = argv['scroll-to'] || '';

  const layout = await resolveMiniProgramLayout(projectPath);
  const route = await resolveSmokeRoute(projectPath, argv.route);
  if (!cliPath) throw new Error('未找到微信开发者工具 CLI。可用 --cli 指定 /Applications/.../cli');

  console.log('\n启动小程序自动化冒烟\n');
  console.log(`项目目录：${projectPath}`);
  console.log(`小程序目录：${layout.miniprogramPath}`);
  console.log(`CLI：${cliPath}`);
  console.log(`目标页面：${route}`);
  if (waitData.length) console.log(`等待数据：${waitData.join(', ')}`);
  if (scrollTo) console.log(`滚动目标：${scrollTo}`);

  const launcher = new Launcher();
  const miniProgram = await launcher.launch({
    platform: 'wechat',
    projectPath,
    cliPath,
    timeout,
    trustProject: true,
  });

  try {
    if (typeof miniProgram.waitForAppReady === 'function') {
      await miniProgram.waitForAppReady(timeout);
    }
    await miniProgram.reLaunch(route);
    const page = await miniProgram.currentPage({ timeout });
    const data = await waitForPageData(page, waitData, { timeout });
    const scrollResult = await scrollPageToSelector(miniProgram, page, scrollTo);
    const stack = typeof miniProgram.pageStack === 'function' ? await miniProgram.pageStack() : [];

    console.log('\n冒烟结果');
    console.log(`[OK] 当前页面：${page.path || '(unknown)'}`);
    console.log(`[OK] 页面栈长度：${Array.isArray(stack) ? stack.length : '(unknown)'}`);
    console.log(`[OK] 页面 data keys：${Object.keys(data || {}).slice(0, 20).join(', ') || '(empty)'}`);
    if (waitData.length) console.log(`[OK] 页面数据已就绪：${waitData.join(', ')}`);
    if (scrollResult) console.log(`[OK] 已滚动到：${scrollResult.selector}（${scrollResult.scrollTop}px）`);

    if (argv.screenshot) {
      const screenshotPath = resolveFromRoot(argv.screenshot);
      await fs.ensureDir(path.dirname(screenshotPath));
      await miniProgram.screenshot({ path: screenshotPath, timeout });
      console.log(`[OK] 截图：${screenshotPath}`);
    }
  } finally {
    if (!argv['keep-open'] && typeof miniProgram.close === 'function') {
      await miniProgram.close();
    }
  }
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
