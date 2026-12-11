import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import fs from 'fs-extra';
import dotenv from 'dotenv';
import minimist from 'minimist';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 按项目名查找时的搜索根目录；默认是 kit 所在目录的上一级（kit 与各项目并排放置）。
const projectsDir = process.env.MP_PROJECTS_DIR
  ? path.resolve(process.env.MP_PROJECTS_DIR)
  : path.dirname(rootDir);
const argv = minimist(process.argv.slice(2), {
  boolean: ['json', 'skip-devtools'],
  string: ['project', 'out', 'appid'],
  alias: { p: 'project' },
  default: { out: './wechat-status-report.json' },
});

function loadEnv() {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return {};
  return dotenv.parse(fs.readFileSync(envPath));
}

export function resolveCiAppid({ argumentAppid = '', envAppid = '', explicitProject = false }) {
  const explicit = argumentAppid.trim();
  if (explicit) return explicit;
  return explicitProject ? '' : envAppid.trim();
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

function findDevtoolsCli() {
  const candidates = [
    '/Applications/wechatwebdevtools.app/Contents/MacOS/cli',
    '/Applications/微信开发者工具.app/Contents/MacOS/cli',
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

function isMiniProject(dir) {
  const configPath = path.join(dir, 'project.config.json');
  if (!fs.existsSync(configPath)) return false;
  try {
    const config = fs.readJsonSync(configPath);
    const miniprogramRoot = typeof config?.miniprogramRoot === 'string' ? config.miniprogramRoot : '';
    return fs.existsSync(path.join(dir, miniprogramRoot, 'app.json'));
  } catch {
    return false;
  }
}

function projectCandidates(input) {
  if (!input) {
    const env = loadEnv();
    return [resolveFromRoot(env.MP_PROJECT_PATH || './workspace/demo-mini')];
  }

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
  return projectCandidates(input)[0];
}

async function safeReadJson(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return await fs.readJson(filePath);
  } catch {
    return null;
  }
}

function findStatusFile(projectPath) {
  const candidates = [
    path.join(projectPath, 'docs', 'STATUS.md'),
    path.join(path.dirname(projectPath), 'docs', 'STATUS.md'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

function readStatusSummary(statusFile) {
  if (!statusFile) return { phaseLine: '', updatedLine: '', unfinished: [], phaseBody: '', evidenceText: '' };
  const text = fs.readFileSync(statusFile, 'utf8');
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const pendingPattern = /待|未|没有|仍需|尚无|需确认|需核|卡|阻塞|白名单|失败|错误|缺失|缺少|不可用|不能|不等于|TODO/i;
  const explicitPendingPattern = /待|没有|仍需|尚未|仍未|未部署|未接通|未取得|未收到|尚无|需确认|需核|卡点|阻塞|缺失|缺少|不可用|不能|TODO/i;
  const resolvedPattern = /(?:已|均已|已经)[^。；;]{0,40}(?:完成|实现|通过|收口|齐备|接收|核验)/;
  const isPendingLine = (line) => (
    pendingPattern.test(line)
    && !(resolvedPattern.test(line) && !explicitPendingPattern.test(line))
  );
  const updatedLine = lines.find((line) => /更新时间|最后改动|Updated/.test(line)) || '';
  const currentLines = [];
  const followupLines = [];
  const currentFollowupLines = [];
  let section = '';
  let authoritativeCurrentSection = '';
  let currentWindowOpen = false;
  let currentFollowupSection = '';

  for (const line of lines) {
    const header = line.match(/^##\s+(.+)/);
    if (header) {
      section = header[1];
      if (!authoritativeCurrentSection && /当前阶段|当前状态|当前结论/.test(section)) {
        authoritativeCurrentSection = section;
        currentWindowOpen = true;
        currentFollowupSection = '';
      } else if (currentWindowOpen && /当前限制|下一步|待办|卡点|限制|尚未|未部署|未接通/.test(section)) {
        currentFollowupSection = section;
      } else if (currentWindowOpen) {
        currentWindowOpen = false;
        currentFollowupSection = '';
      }
      continue;
    }

    if (authoritativeCurrentSection && section === authoritativeCurrentSection) currentLines.push(line);
    if (currentFollowupSection && section === currentFollowupSection) currentFollowupLines.push(line);
    if (/当前限制|下一步|待办|卡点|限制|尚未|未部署|未接通/.test(section)) followupLines.push(line);
  }

  const phaseBody = currentLines.find((line) => !/^[-*]\s/.test(line)) || '';
  const phaseLine = phaseBody || lines.find((line) => /阶段|当前状态|当前阶段/.test(line)) || '';
  const currentPending = currentLines.filter((line) => /^[-*]\s/.test(line) && isPendingLine(line));
  const followupPending = followupLines.filter((line) => /^([-*]\s|\d+\.\s)/.test(line) && isPendingLine(line));
  const currentFollowupPending = currentFollowupLines.filter((line) => /^([-*]\s|\d+\.\s)/.test(line) && isPendingLine(line));
  // An explicit current section is authoritative. Do not let old dated
  // "待办/卡点" sections resurrect blockers that later entries resolved.
  const unfinished = (authoritativeCurrentSection
    ? [...currentPending, ...currentFollowupPending]
    : followupPending).slice(0, 12);
  return {
    phaseLine,
    updatedLine,
    unfinished,
    phaseBody,
    currentEvidenceText: currentLines.join('\n'),
    evidenceText: text,
  };
}

const VERSION_PATTERN = '(\\d+(?:\\.\\d+){1,3})';

function uniqueVersions(versions) {
  return Array.from(new Set(versions.filter(Boolean)));
}

function compareVersions(left, right) {
  const leftParts = left.split('.').map(Number);
  const rightParts = right.split('.').map(Number);
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const delta = (leftParts[index] || 0) - (rightParts[index] || 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

function firstVersionMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1];
  }
  return '';
}

export function extractStatusVersions(statusText) {
  const text = statusText || '';
  const latestDevelopmentVersion = firstVersionMatch(text, [
    new RegExp(`最新(?:已)?(?:上传)?开发(?:版本|版)(?:上传)?[*_\u0060]*\\s*[：:]\\s*[\u0060]?'?${VERSION_PATTERN}`),
    new RegExp(`开发(?:版本|版)\\s*[\u0060]?'?${VERSION_PATTERN}[\u0060]?'?\\s*已上传(?:为)?(?:本轮)?最新`),
    new RegExp(`[\u0060]?'?${VERSION_PATTERN}[\u0060]?'?\\s*为(?:本轮)?最新(?:修复)?开发版`),
  ]);

  const experienceVersions = [];
  const experiencePatterns = [
    new RegExp(`当前体验版(?:仍)?(?:为|是)?[*_\u0060]*\\s*[：:]?\\s*[\u0060]?'?${VERSION_PATTERN}`, 'g'),
    new RegExp(`[\u0060]?'?${VERSION_PATTERN}[\u0060]?'?[*_\\s]{0,6}(?:已设为|已设置为)体验版`, 'g'),
    new RegExp(`体验版状态[^。；;\\n]{0,24}(?:已打开|已设置|已生效)[^0-9。；;\\n]{0,12}[\u0060]?'?${VERSION_PATTERN}`, 'g'),
    new RegExp(`(?:已打开|已取得)[^0-9。；;\\n]{0,12}[\u0060]?'?${VERSION_PATTERN}[\u0060]?'?[^。；;\\n]{0,12}体验版二维码`, 'g'),
  ];
  for (const pattern of experiencePatterns) {
    for (const match of text.matchAll(pattern)) {
      const lineStart = text.lastIndexOf('\n', match.index) + 1;
      const prefix = text.slice(lineStart, match.index);
      if (/(?:是否|能否|不能|无法|尚不能|未能|未取得|没有|无)[^。；;\n]{0,40}(?:证明|确认|证据)?[^。；;\n]{0,12}$/.test(prefix)) continue;
      experienceVersions.push(match[1]);
    }
  }

  const reviewedVersions = [];
  const reviewPatterns = [
    new RegExp(`[\u0060]?'?${VERSION_PATTERN}[\u0060]?'?\\s*(?:代码)?审核已通过`, 'g'),
    new RegExp(`[\u0060]?'?${VERSION_PATTERN}[\u0060]?'?\\s*已(?:代码)?审核通过`, 'g'),
    new RegExp(`[\u0060]?'?${VERSION_PATTERN}[\u0060]?'?\\s*已[^。；;\\n]{0,48}通过审核`, 'g'),
    new RegExp(`(?:代码)?审核(?:已)?通过(?:的)?(?:开发版|版本)?\\s*[\u0060]?'?${VERSION_PATTERN}`, 'g'),
  ];
  for (const pattern of reviewPatterns) {
    for (const match of text.matchAll(pattern)) reviewedVersions.push(match[1]);
  }

  const publishedVersions = [];
  const publishPatterns = [
    new RegExp(`正式线上版本[*_\u0060]*\\s*[：:]\\s*[\u0060]?'?${VERSION_PATTERN}`, 'g'),
    new RegExp(`[\u0060]?'?${VERSION_PATTERN}[\u0060]?'?\\s*(?:已)?正式发布`, 'g'),
    new RegExp(`[\u0060]?'?${VERSION_PATTERN}[\u0060]?'?[^。；;\\n]{0,24}发布成功`, 'g'),
    new RegExp(`正式(?:线上)?(?:版本|版)?[^0-9。；;\\n]{0,20}[\u0060]?'?${VERSION_PATTERN}[\u0060]?'?[^。；;\\n]{0,16}(?:已发布|在线)`, 'g'),
  ];
  for (const pattern of publishPatterns) {
    for (const match of text.matchAll(pattern)) publishedVersions.push(match[1]);
  }

  return {
    latestDevelopmentVersion,
    experienceVersions: uniqueVersions(experienceVersions).sort(compareVersions),
    reviewedVersions: uniqueVersions(reviewedVersions).sort(compareVersions),
    publishedVersions: uniqueVersions(publishedVersions).sort(compareVersions),
  };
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

export async function readArtifactEvidence(filePath, expectedMode) {
  if (!filePath) return null;
  const data = await safeReadJson(filePath);
  const legacy = {
    path: filePath,
    format: 'legacy',
    machineConfirmed: false,
    note: '存在人工记录/无法机器确认',
  };
  if (!data || typeof data !== 'object') return legacy;

  const hasRequiredShape = (
    typeof data.mode === 'string'
    && typeof data.success === 'boolean'
    && typeof data.version === 'string'
    && data.version.trim() !== ''
    && typeof data.desc === 'string'
    && data.desc.trim() !== ''
  );
  if (!hasRequiredShape) return legacy;

  const modeMatches = data.mode === expectedMode;
  return {
    path: filePath,
    format: 'structured',
    machineConfirmed: modeMatches && data.success === true,
    mode: data.mode,
    success: data.success,
    version: data.version.trim(),
    desc: data.desc.trim(),
    appid: maskAppid(String(data.appid || '')),
    timestamp: typeof data.timestamp === 'string' ? data.timestamp : '',
    packageSize: data.packageSize ?? null,
    note: modeMatches
      ? (data.success ? '结构化证据已确认' : '结构化记录显示失败')
      : `记录模式为 ${data.mode}，不是 ${expectedMode}`,
  };
}

async function rootArtifactCandidate(fileName, projectPath, expectedMode) {
  const filePath = path.join(rootDir, fileName);
  if (!fs.existsSync(filePath)) return null;
  const data = await safeReadJson(filePath);
  if (
    data?.mode !== expectedMode
    || !data?.projectPath
    || path.resolve(data.projectPath) !== path.resolve(projectPath)
  ) return null;
  return { path: filePath, mtimeMs: fs.statSync(filePath).mtimeMs };
}

async function latestArtifacts(projectPath) {
  const allHits = [];
  const hits = await walkFiles(projectPath, (filePath) => {
    const name = path.basename(filePath).toLowerCase();
    return /preview|upload|qrcode/.test(name) && /\.(png|jpg|jpeg|json)$/.test(name);
  });
  allHits.push(...hits);
  allHits.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const latestPreviewImage = allHits.find((hit) => /preview|qrcode/.test(path.basename(hit.path).toLowerCase()) && /\.(png|jpg|jpeg)$/.test(hit.path));
  const previewCandidates = allHits.filter((hit) => /preview/.test(path.basename(hit.path).toLowerCase()) && /\.json$/.test(hit.path));
  const uploadCandidates = allHits.filter((hit) => /upload/.test(path.basename(hit.path).toLowerCase()) && /\.json$/.test(hit.path));
  const rootPreviewInfo = await rootArtifactCandidate('preview-report.json', projectPath, 'preview');
  const rootUploadInfo = await rootArtifactCandidate('upload-report.json', projectPath, 'upload');
  if (rootPreviewInfo) previewCandidates.push(rootPreviewInfo);
  if (rootUploadInfo) uploadCandidates.push(rootUploadInfo);
  previewCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  uploadCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const latestPreviewInfo = previewCandidates[0];
  const latestUploadInfo = uploadCandidates[0];
  const latestPreviewEvidence = await readArtifactEvidence(latestPreviewInfo?.path || '', 'preview');
  const latestUploadEvidence = await readArtifactEvidence(latestUploadInfo?.path || '', 'upload');

  return {
    latestPreviewImage: latestPreviewImage?.path || '',
    latestPreviewInfo: latestPreviewInfo?.path || '',
    latestUploadInfo: latestUploadInfo?.path || '',
    latestPreviewEvidence,
    latestUploadEvidence,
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

export function hasPreviewEvidence(artifacts = {}, phaseText = '') {
  if (artifacts.latestPreviewImage) return true;

  return phaseText
    .split(/[\n。；;]/)
    .map((statement) => statement.trim())
    .filter(Boolean)
    .some((statement) => {
      const explicitlyAbsent = /(?:无|没有|未找到|未生成|未取得|尚无|仍无)[^，、：:]{0,8}(?:预览码|二维码)|(?:预览码|二维码)[^，、：:]{0,8}(?:无|没有|未找到|未生成|未取得|尚无|仍无)/.test(statement);
      if (explicitlyAbsent) return false;

      return /(?:预览码|二维码)[^，、。；;\n]{0,40}(?:已生成|已取得|已产出|已更新|路径|最新)|(?:已生成|已取得|已产出|最新)[^，、。；;\n]{0,20}(?:预览码|二维码)/.test(statement);
    });
}

function hasDevUploadEvidence(artifacts, versionState, phaseText) {
  return Boolean(artifacts.latestUploadEvidence?.machineConfirmed)
    || Boolean(versionState.latestDevelopmentVersion)
    || /开发版.*(已上传|上传成功|已传)|已上传.*开发版|DevTools CLI.*上传/.test(phaseText);
}

function hasVersionSpecificExperienceRecord(phaseText, version) {
  if (!version) return false;
  const escaped = version.replaceAll('.', '\\.');
  return new RegExp(`${escaped}[^。；;\\n]{0,32}(?:已设为|已设置为)体验版|体验版[^。；;\\n]{0,20}${escaped}[^。；;\\n]{0,20}(?:已设置|已生效)`).test(phaseText);
}

export function classifyExperience(phaseText, versionState) {
  const latestVersion = versionState.latestDevelopmentVersion;
  if (latestVersion && versionState.publishedVersions?.includes(latestVersion)) {
    return `最新版本 ${latestVersion} 已正式发布（体验版状态不再阻塞）`;
  }
  const currentExperience = versionState.experienceVersions?.sort(compareVersions).at(-1) || '';
  if (latestVersion && currentExperience && currentExperience !== latestVersion) {
    return `当前体验版 ${currentExperience}；最新开发版 ${latestVersion} 未确认设为体验版`;
  }
  if (latestVersion && (currentExperience === latestVersion || hasVersionSpecificExperienceRecord(phaseText, latestVersion))) {
    return `最新版本 ${latestVersion} 有体验版记录，需按后台核实`;
  }
  if (latestVersion) {
    return `最新版本 ${latestVersion} 未确认设为体验版`;
  }
  if (/待客户.*体验版|设置为体验版|切换体验版|体验成员|体验版.*(未设置|待设置|需设置)/.test(phaseText)) return '待客户/后台设置体验版';
  if (/体验版已|已设.*体验版|已设置.*体验版/.test(phaseText)) return '已有体验版记录，需按后台核实';
  return '未确认';
}

export function classifyAudit(phaseText, versionState) {
  const { latestDevelopmentVersion, reviewedVersions, publishedVersions = [] } = versionState;
  if (latestDevelopmentVersion) {
    if (publishedVersions.includes(latestDevelopmentVersion)) {
      return `最新版本 ${latestDevelopmentVersion} 已正式发布（审核链已完成）`;
    }
    if (reviewedVersions.includes(latestDevelopmentVersion)) {
      return `最新版本 ${latestDevelopmentVersion} 有审核通过记录，需按后台确认`;
    }
    const olderReviewed = reviewedVersions
      .filter((version) => version !== latestDevelopmentVersion)
      .sort(compareVersions)
      .at(-1);
    if (olderReviewed) {
      return `旧版本 ${olderReviewed} 审核通过；最新版本 ${latestDevelopmentVersion} 未确认审核`;
    }
    return `最新版本 ${latestDevelopmentVersion} 未确认审核`;
  }
  if (reviewedVersions.length > 0) {
    return `版本 ${reviewedVersions.at(-1)} 有审核通过记录；最新开发版未确认`;
  }
  if (/审核已通过|已审核通过|审核通过待发布|代码审核已通过|审核通过/.test(phaseText)) return '审核通过记录，需确认是否已发布';
  if (/审核.*驳回|驳回|未提交.*审核|待.*审核|提交审核/.test(phaseText)) return '待提交/未提交审核或有审核卡点';
  return '未确认';
}

export function classifyRelease(phaseText, versionState) {
  const latestVersion = versionState.latestDevelopmentVersion;
  const currentPublished = versionState.publishedVersions?.sort(compareVersions).at(-1) || '';
  if (latestVersion && versionState.publishedVersions?.includes(latestVersion)) {
    return `最新版本 ${latestVersion} 有正式发布记录`;
  }
  if (latestVersion && !versionState.reviewedVersions.includes(latestVersion)) {
    return currentPublished
      ? `正式线上记录 ${currentPublished}；最新版本 ${latestVersion} 未确认审核/发布`
      : `最新版本 ${latestVersion} 未确认审核/发布；旧版本状态不代表最新需求已上线`;
  }
  if (/未.*(正式.*发布|发布上线|上线)|仍未确认.*发布|未确认.*发布|待.*发布|审核通过待发布|正式版仍未/.test(phaseText)) return '未正式发布/待发布';
  if (/(正式版|正式).*?(已发布|发布成功)|已上线|official release published/i.test(phaseText)) return '有正式发布记录，需核版本';
  return '未确认';
}

export function deriveBlockers({ projectConfig, ciAppid, devtools, artifacts, statusSummary, versionState, phaseText }) {
  const blockers = [];
  const projectAppid = (projectConfig?.appid || '').trim();
  if (!projectConfig) blockers.push('project.config.json 缺失或不可读');
  if (!projectAppid) blockers.push('AppID 未配置');
  if (projectAppid === 'touristappid') blockers.push('仍是 touristappid，只能静态开发');
  if (ciAppid && projectAppid && ciAppid !== projectAppid) blockers.push('CI AppID 与项目 AppID 不一致');
  if (devtools.checked && !devtools.ok) blockers.push(`DevTools 登录/可用性未通过：${devtools.detail}`);
  if (!hasPreviewEvidence(artifacts, phaseText)) blockers.push('未找到最新预览二维码');
  if (!hasDevUploadEvidence(artifacts, versionState, phaseText)) blockers.push('未找到开发版上传记录');
  if (artifacts.latestUploadEvidence?.format === 'legacy' && !versionState.latestDevelopmentVersion) {
    blockers.push('开发版上传仅有人工记录，无法机器确认版本或结果');
  }
  const statusBlockers = statusSummary.unfinished
    .map((line) => line.replace(/^[-*]\s*/, ''))
    .map((line, index) => ({
      line,
      index,
      priority: /(?:当前|唯一|生产)[^。；;]{0,24}硬门|硬阻断/.test(line) ? 0 : 1,
    }))
    .sort((left, right) => left.priority - right.priority || left.index - right.index)
    .map(({ line }) => line);
  blockers.push(...statusBlockers);
  return Array.from(new Set(blockers)).slice(0, 10);
}

export function nextAction(blockers, versionState = {}) {
  const text = blockers.join('\n');
  if (/touristappid|AppID 未配置|AppID 与项目 AppID 不一致/.test(text)) return '先修 AppID / .env / project.config.json 对齐，再预览或上传。';
  if (/登录用户不是该小程序的开发者|DevTools/.test(text)) return '先确认微信开发者工具登录态和项目成员/开发者权限。';
  if (/白名单|invalid ip/.test(text)) return '先处理微信后台代码上传 IP 白名单，或换固定出口/客户授权环境。';
  if (/专用服务器|正式域名|远程后端|后端没有部署到公网/.test(text)) {
    return '先按项目 docs/STATUS.md 部署专用 HTTPS 后端并接通远程后端，再做客户可见端到端验证。';
  }
  if (/商户.*证书.*(?:待|缺|尚未|未收到|未归档)|证书文件夹|merchant-cert\.pem|merchant-private-key\.pem/.test(text)) {
    return '先取得原证书工具导出的完整商户证书文件夹，核对证书与配对私钥后，再进入支付部署。';
  }
  if (/(?:生产\s*)?MySQL[^\n]*(?:快照|备份)|(?:快照|备份)[^\n]*(?:BackupId|schema|迁移|生产)/i.test(text)) {
    return '先取得生产 MySQL 迁移前快照，核对 BackupId、provider success、完成时间、非零大小并绑定不可变候选 SHA，再部署云端服务。';
  }
  if (/发货信息上报|SHIPPING_REPORT_NOT_CONFIGURED/.test(text)) {
    return '先完成微信支付订单发货信息上报并让生产 readiness 通过，再切前端或上传新开发版。';
  }
  if (/callContainer|前端.*(?:local|远程)|本地数据模式/.test(text)) {
    return '先完成前端异步适配和真实 callContainer 端到端验证，再上传新的开发版。';
  }
  if (
    versionState.latestDevelopmentVersion
    && versionState.publishedVersions?.includes(versionState.latestDevelopmentVersion)
  ) {
    return `最新版本 ${versionState.latestDevelopmentVersion} 已正式发布；按项目 docs/STATUS.md 推进发布后验收和运营待办。`;
  }
  if (
    versionState.latestDevelopmentVersion
    && !versionState.publishedVersions?.includes(versionState.latestDevelopmentVersion)
    && !versionState.reviewedVersions?.includes(versionState.latestDevelopmentVersion)
  ) {
    const version = versionState.latestDevelopmentVersion;
    return `先将最新开发版 ${version} 设为体验版并复测，确认后提交 ${version} 审核；不要发布旧审核版来覆盖最新需求。`;
  }
  if (/备案.*(?:仍需|待|未)|(?:仍需|待|未).*备案/.test(text)) {
    return '先确认微信公众平台备案状态已同步，再在版本管理里发布已审核通过版本。';
  }
  if (/正式版尚未|正式发布仍需|待.*发布|发布上线/.test(text)) {
    return '按项目 docs/STATUS.md 核对合法域名和后端门禁，再在版本管理里发布已审核通过版本。';
  }
  if (/设置为体验版|切换体验版|体验成员|体验版.*(未设置|待设置|需设置)/.test(text)) return '先让客户在微信公众平台把最新开发版设置为体验版并添加体验成员。';
  if (/审核|发布/.test(text)) return '先确认开发版、体验版和后台资料，再进入审核/发布链路。';
  if (/预览二维码/.test(text)) return '先生成新的预览二维码并记录路径。';
  if (/上传记录/.test(text)) return '先上传开发版或确认现有开发版记录。';
  return '按项目 docs/STATUS.md 的当前卡点推进。';
}

function formatUploadEvidence(artifacts, versionState) {
  const evidence = artifacts.latestUploadEvidence;
  if (evidence?.machineConfirmed) {
    const packageText = evidence.packageSize !== null ? `；包体 ${evidence.packageSize}` : '';
    return `${evidence.version} 上传成功（结构化证据：${evidence.path}；说明 ${evidence.desc}${packageText}）`;
  }
  if (evidence?.format === 'structured') {
    return `最近上传记录未确认成功：${evidence.version || '版本未知'}（${evidence.note}；${evidence.path}）`;
  }
  if (evidence || versionState.latestDevelopmentVersion) {
    const versionText = versionState.latestDevelopmentVersion
      ? `STATUS 记载最新开发版 ${versionState.latestDevelopmentVersion}`
      : '版本未知';
    const pathText = evidence?.path ? `；${evidence.path}` : '';
    return `存在人工记录/无法机器确认：${versionText}${pathText}`;
  }
  return '未找到';
}

function printStatus(report) {
  console.log('\n微信小程序项目前哨站\n');
  console.log(`项目目录：${report.projectPath}`);
  console.log(`状态文件：${report.statusFile || '未找到'}`);
  console.log(`体检时间：${report.checkedAt}`);
  console.log('');
  console.log(`本地代码：${report.localCode}`);
  console.log(`DevTools：${report.devtools}`);
  console.log(`AppID：${report.appid}`);
  console.log(`上传私钥：${report.uploadPrivateKey}`);
  console.log(`预览码：${report.previewQr}`);
  console.log(`开发版上传：${report.devUpload}`);
  console.log(`体验版：${report.experienceVersion}`);
  console.log(`审核：${report.audit}`);
  console.log(`正式发布：${report.release}`);
  console.log(`当前卡点：${report.currentBlocker}`);
  console.log(`下一步：${report.nextAction}`);
}

export async function main() {
  const env = loadEnv();
  const projectPath = resolveProjectPath(argv.project || env.MP_PROJECT_PATH || '');
  const outPath = resolveFromRoot(argv.out);
  const projectConfig = await safeReadJson(path.join(projectPath, 'project.config.json'));
  const miniprogramRoot = typeof projectConfig?.miniprogramRoot === 'string' ? projectConfig.miniprogramRoot : '';
  const miniprogramPath = path.resolve(projectPath, miniprogramRoot || '.');
  const appJson = await safeReadJson(path.join(miniprogramPath, 'app.json'));
  const ciAppid = resolveCiAppid({
    argumentAppid: argv.appid || '',
    envAppid: env.MP_APPID || '',
    explicitProject: Boolean(argv.project),
  });
  const projectAppid = (projectConfig?.appid || '').trim();
  const keyInput = env.MP_PRIVATE_KEY_PATH || './secrets/private.key';
  const keyExists = fs.existsSync(resolveFromRoot(keyInput));
  const statusFile = findStatusFile(projectPath);
  const statusSummary = readStatusSummary(statusFile);
  const artifacts = await latestArtifacts(projectPath);
  const statusVersions = extractStatusVersions(statusSummary.evidenceText);
  const confirmedArtifactVersion = artifacts.latestUploadEvidence?.machineConfirmed
    ? artifacts.latestUploadEvidence.version
    : '';
  const latestDevelopmentVersion = uniqueVersions([
    statusVersions.latestDevelopmentVersion,
    confirmedArtifactVersion,
  ]).sort(compareVersions).at(-1) || '';
  const versionState = {
    latestDevelopmentVersion,
    experienceVersions: statusVersions.experienceVersions,
    reviewedVersions: statusVersions.reviewedVersions,
    publishedVersions: statusVersions.publishedVersions,
    latestVersionMachineConfirmed: confirmedArtifactVersion === latestDevelopmentVersion,
    sources: {
      status: statusVersions.latestDevelopmentVersion,
      structuredUpload: confirmedArtifactVersion,
    },
  };
  const cliPath = findDevtoolsCli();
  const devtools = readDevtoolsLogin(cliPath, projectPath, argv['skip-devtools']);
  const phaseText = `${statusSummary.currentEvidenceText || statusSummary.phaseBody || statusSummary.phaseLine} ${statusSummary.unfinished.join(' ')}`;
  const blockers = deriveBlockers({ projectConfig, ciAppid, devtools, artifacts, statusSummary, versionState, phaseText });
  const previewEvidence = hasPreviewEvidence(artifacts, phaseText);
  const { evidenceText: _statusEvidenceText, ...statusSummaryForReport } = statusSummary;

  const report = {
    checkedAt: new Date().toISOString(),
    generatedBy: 'miniprogram-delivery-kit/status:wechat',
    projectPath,
    miniprogramRoot,
    miniprogramPath,
    statusFile,
    projectName: projectConfig?.projectname || path.basename(projectPath),
    raw: {
      projectAppid: maskAppid(projectAppid),
      ciAppid: maskAppid(ciAppid),
      pageCount: Array.isArray(appJson?.pages) ? appJson.pages.length : 0,
      devtools,
      artifacts,
      versionState,
      uploadPrivateKeyAvailable: keyExists,
      statusSummary: statusSummaryForReport,
    },
    localCode: projectConfig && appJson ? `可读，页面 ${Array.isArray(appJson.pages) ? appJson.pages.length : 0} 个` : '未确认，配置缺失',
    devtools: devtools.checked
      ? (devtools.ok ? 'CLI islogin 返回 true（仍需排除游客模式误报）' : `未通过：${devtools.detail}`)
      : `未检查：${devtools.detail}`,
    appid: projectAppid ? `${maskAppid(projectAppid)}${ciAppid && ciAppid !== projectAppid ? `，CI 为 ${maskAppid(ciAppid)}，不一致` : ''}` : '未配置',
    uploadPrivateKey: keyExists ? `可用：${keyInput}` : '未配置；只影响 miniprogram-ci，不等于 DevTools CLI 不可用',
    previewQr: artifacts.latestPreviewImage || (previewEvidence ? 'STATUS 记载已有预览码，需核路径' : '未找到'),
    devUpload: formatUploadEvidence(artifacts, versionState),
    latestDevelopmentVersion: versionState.latestDevelopmentVersion || '未确认',
    reviewedVersions: versionState.reviewedVersions,
    experienceVersion: classifyExperience(phaseText, versionState),
    audit: classifyAudit(phaseText, versionState),
    release: classifyRelease(phaseText, versionState),
    currentBlocker: blockers[0] || '未发现明显卡点',
    blockers,
    nextAction: nextAction(blockers, versionState),
  };

  await fs.writeJson(outPath, report, { spaces: 2 });
  if (argv.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printStatus(report);
    console.log(`\nJSON 报告：${outPath}`);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) await main();
