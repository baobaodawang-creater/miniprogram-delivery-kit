// 微信开发者工具环境闸（devtools:guard）。
//
// 为什么有这个闸：一类常见的「玄学故障」（云开发控制台 41002 appid missing、
// 模拟器 simulator launch failed、CLI ETIMEDOUT、清缓存重开全没用），根因往往是
// /Applications 下同时装了两个开发者工具且同时在跑，CLI 打到 A 实例、
// 人在 GUI 里点的是 B 实例 —— 两边报告互相矛盾，但谁都没撒谎。
// 更隐蔽的是其中一个 .app 带着 com.apple.quarantine，被 macOS 用
// App Translocation 从 /private/var/folders/.../ 只读跑起来，
// 于是 CLI 按 /Applications 的路径去找 IDE 服务，永远找不到。
//
// 这类故障的共同点是**症状全在别处，根因在进程身份上**，靠读配置文件查不出来。
// 所以做成开工前的硬闸：先确认在跟哪个进程说话，再谈别的。
//
// 本脚本只读：读 Info.plist / app.asar 版本号、ps、xattr、本机 profile 目录；
// 不启动开发者工具，也不调用它的 CLI。

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import minimist from 'minimist';

const argv = minimist(process.argv.slice(2), { string: ['project'] });

const problems = [];
const notes = [];

// 交付机钉死的版本白名单。背景：某次开发者工具自动升级到 RC 2.02.2607171 后，
// 四类怪病连环出现（自动化协议挂死／游客态 islogin 误报／packOptions 不重扫／41002 假错），
// 回退稳定版后报错立刻变诚实。升级弹窗别点；要换版本先改这里（或设环境变量
// MP_DEVTOOLS_PINNED_VERSIONS，逗号分隔）再动机器。
// 名单里的每个版本都在作者本机实测过 open、页面自动化、preview 与 upload；
// 它只认证本机基础工具兼容性，不能替代登录、项目成员或云权限验证。
// 你的机器应该维护自己的名单。
const DEFAULT_PINNED_VERSIONS = ['2.01.2510290', '2.02.2608070', '2.02.2608080', '2.02.2611301'];

export function resolvePinnedVersions(envValue = '') {
  const fromEnv = String(envValue || '').split(',').map((item) => item.trim()).filter(Boolean);
  return fromEnv.length ? fromEnv : DEFAULT_PINNED_VERSIONS;
}

export function isPinnedVersion(version, pinned = DEFAULT_PINNED_VERSIONS) {
  return Boolean(version) && pinned.includes(version);
}

// Electron 打包的工具版本号藏在 app.asar 的 package.json 里，形如 "version":"2.02.2608080"。
export function extractToolVersionFromAsarText(text = '') {
  const hit = String(text).match(/"version":"(\d+\.\d{2}\.\d{6,})"/);
  return hit ? hit[1] : '';
}

const PINNED_VERSIONS = resolvePinnedVersions(process.env.MP_DEVTOOLS_PINNED_VERSIONS);

function ps() {
  const result = spawnSync('ps', ['axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  return (result.stdout || '')
    .split('\n')
    .filter((line) => /wechatwebdevtools|wechatdevtools/i.test(line) && !/devtools-guard/.test(line));
}

// 0. 版本白名单 —— RC/beta 自动更新是一整批玄学故障的总根因
function checkVersion() {
  const target = '/Applications/wechatwebdevtools.app';
  if (!fs.existsSync(target)) return;
  const result = spawnSync('defaults', ['read', path.join(target, 'Contents', 'Info.plist'), 'CFBundleShortVersionString'], { encoding: 'utf8' });
  let version = (result.stdout || '').trim();

  // 工具从 nwjs 换成 Electron 打包之后，Info.plist 的 CFBundleShortVersionString
  // 写的是 **Electron 自己的版本号**（实测 `36.6.0`），不再是工具版本。照原样读会把
  // 「2.02.2608031」误显示成「36.6.0」，白名单判断跟着失真。
  // 判据：Electron 包的 Contents/Resources 下有 app.asar（nwjs 包是 package.nw）。
  const asar = path.join(target, 'Contents', 'Resources', 'app.asar');
  if (fs.existsSync(asar)) {
    let real = '';
    try {
      const buf = fs.readFileSync(asar);
      real = extractToolVersionFromAsarText(buf.toString('latin1'));
    } catch (e) { /* 读不到就退回下面的 unknown 分支 */ }
    notes.push(`包结构=Electron（app.asar）；Info.plist 的 ${version || '(空)'} 是 Electron 版本号，不是工具版本`);
    version = real || '';
    if (!version) {
      problems.push({
        title: 'Electron 包但抠不出工具版本号',
        why: 'Info.plist 里的版本号已经不代表工具版本，又没能从 app.asar 里读到真版本——此时任何版本判断都是瞎猜。',
        fix: '手动确认：strings -a <app>/Contents/Resources/app.asar | grep -oE \'"version":"[0-9]+\\.[0-9]{2}\\.[0-9]{6,}"\'',
      });
      return;
    }
  }

  if (!version) {
    notes.push('读不到 Info.plist 版本号（不拦，但值得人工看一眼）');
    return;
  }
  if (!isPinnedVersion(version, PINNED_VERSIONS)) {
    problems.push({
      title: `开发者工具版本 ${version} 不在钉死名单（${PINNED_VERSIONS.join('、')}）内`,
      why: 'RC 2.02.2607171 实测会同时引发：页面级自动化协议挂死、游客态 islogin 误报 true、packOptions.ignore 改后不重扫、41002 连环假错。未核验版本需逐项确认，不能用旧版故障推定新版同样损坏。',
      fix: `先核验当前版本的项目开启、自动化与预览／上传；保留现有安装。若经确认需回退旧版，可参考：osascript -e 'quit app "wechatwebdevtools"'；pkill -f wechatwebdevtools；brew reinstall --cask --force wechatwebdevtools；然后 cli login -f image 重扫。`,
    });
  } else {
    notes.push(`版本 ${version} 在钉死名单内`);
  }
}

// 1. /Applications 下装了几个
function checkInstalledCopies() {
  const apps = fs.readdirSync('/Applications')
    .filter((name) => /^wechatwebdevtools.*\.app$/i.test(name) || /^微信开发者工具.*\.app$/.test(name));
  if (apps.length > 1) {
    problems.push({
      title: `/Applications 下有 ${apps.length} 个开发者工具：${apps.join('、')}`,
      why: '多个版本并存会各占一个 profile 目录，抢基础库与插件缓存；CLI 和 GUI 很容易落在不同实例上。',
      fix: '只保留 /Applications/wechatwebdevtools.app，其余移出 /Applications（例：~/Applications-disabled/）。',
    });
  } else {
    notes.push(`已安装：${apps[0] || '（未找到）'}`);
  }
}

// 2. 隔离属性 —— 有它就会被 App Translocation 从随机只读路径跑，CLI 必然连不上
function checkQuarantine() {
  const target = '/Applications/wechatwebdevtools.app';
  if (!fs.existsSync(target)) return;
  const result = spawnSync('xattr', ['-l', target], { encoding: 'utf8' });
  if (/com\.apple\.quarantine/.test(result.stdout || '')) {
    problems.push({
      title: `${target} 带 com.apple.quarantine`,
      why: 'macOS 会用 App Translocation 从 /private/var/folders/.../ 只读运行它，IDE 服务端口落在那个随机路径下，CLI 按原路径找不到 → ETIMEDOUT。',
      fix: `xattr -dr com.apple.quarantine ${target}  然后退干净所有实例重开`,
    });
  }
}

// 3. 正在跑的实例：有没有被 translocate、是不是来自多个不同 .app
function checkRunningInstances() {
  const lines = ps();
  if (!lines.length) {
    notes.push('开发者工具当前未运行（CLI 会在需要时自行拉起）');
    return;
  }
  if (lines.some((line) => /AppTranslocation/.test(line))) {
    problems.push({
      title: '有实例正在以 App Translocation 方式运行',
      why: '它的 IDE 服务端口和状态文件都在随机只读路径下，/Applications 路径下的 cli 打不到它。',
      fix: 'pkill -f wechatwebdevtools，去掉 quarantine 后再重开（见上一条）。',
    });
  }
  const bundles = new Set();
  for (const line of lines) {
    const match = line.match(/(\/[^\s]*?\.app)\/Contents\//);
    if (match) bundles.add(match[1]);
  }
  if (bundles.size > 1) {
    problems.push({
      title: `同时有 ${bundles.size} 个不同的开发者工具实例在跑：${[...bundles].join('、')}`,
      why: 'CLI 与 GUI 会落在不同实例上，出现「CLI 说一切正常、GUI 一切不正常」且两边都没撒谎的局面。',
      fix: 'pkill -f wechatwebdevtools，然后只打开一个。',
    });
  } else if (bundles.size === 1) {
    notes.push(`运行中实例：${[...bundles][0]}`);
  }
}

// 4. 活跃 profile 里有没有项目 pin 的基础库 —— 缺了模拟器起不来，
//    连带云开发控制台取不到 appid 而报 41002
function checkBaseLibrary() {
  if (!argv.project) return;
  const configPath = path.join(path.resolve(argv.project), 'project.config.json');
  if (!fs.existsSync(configPath)) return;
  let libVersion = '';
  try {
    libVersion = String(JSON.parse(fs.readFileSync(configPath, 'utf8')).libVersion || '').trim();
  } catch {
    return;
  }
  if (!libVersion) return;

  const supportRoot = path.join(os.homedir(), 'Library', 'Application Support', '微信开发者工具');
  if (!fs.existsSync(supportRoot)) return;

  // 取最近活动的 profile 当作「当前生效」的那个
  const profiles = fs.readdirSync(supportRoot)
    .map((name) => path.join(supportRoot, name))
    .filter((full) => {
      try { return fs.statSync(full).isDirectory() && fs.existsSync(path.join(full, 'WeappVendor')); }
      catch { return false; }
    })
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (!profiles.length) return;

  const active = profiles[0];
  const vendors = fs.readdirSync(path.join(active, 'WeappVendor'));
  const has = vendors.includes(`${libVersion}.wxvpkg`);
  if (!has) {
    problems.push({
      title: `当前 profile 里没有项目指定的基础库 ${libVersion}`,
      why: '模拟器会报 simulator launch failed，页面路径空白；没有小程序运行时上下文，云开发控制台就取不到 appid，报 41002 appid missing。',
      fix: `在开发者工具「详情 → 本地设置 → 调试基础库」里选一个本机有的版本（当前有：${vendors.filter((v) => v.endsWith('.wxvpkg')).map((v) => v.replace('.wxvpkg', '')).join('、') || '无'}），或让工具重新下载 ${libVersion}。注意改 project.config.json 的 libVersion 会影响上传版本，属于要单独拍板的事。`,
    });
  } else {
    notes.push(`基础库 ${libVersion} 在当前 profile 中就位`);
  }
  notes.push(`当前 profile：${path.basename(active)}`);
}

function main() {
  console.log('\n开发者工具环境闸\n');

  if (process.platform !== 'darwin') {
    console.log('[SKIP] 非 macOS，跳过（App Translocation 是 macOS 特有机制）');
    process.exit(0);
  }

  checkVersion();
  checkInstalledCopies();
  checkQuarantine();
  checkRunningInstances();
  checkBaseLibrary();

  for (const note of notes) console.log(`[OK] ${note}`);

  if (!problems.length) {
    console.log('\n环境干净：单实例、未被 translocate、无隔离属性。');
    process.exit(0);
  }

  console.log('');
  for (const problem of problems) {
    console.log(`[BLOCK] ${problem.title}`);
    console.log(`        为什么要紧：${problem.why}`);
    console.log(`        怎么修：${problem.fix}\n`);
  }
  console.log('详见 docs/TROUBLESHOOTING.md「玄学故障总入口」一节。');
  process.exit(1);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) main();
