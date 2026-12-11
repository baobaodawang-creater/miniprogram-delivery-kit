import path from 'node:path';
import fs from 'fs-extra';

export async function resolveMiniProgramLayout(projectPathInput) {
  const projectPath = path.resolve(projectPathInput);
  if (!fs.existsSync(projectPath)) {
    throw new Error(`小程序项目目录不存在：${projectPath}`);
  }

  const projectConfigPath = path.join(projectPath, 'project.config.json');
  if (!fs.existsSync(projectConfigPath)) {
    throw new Error(`project.config.json 不存在：${projectConfigPath}`);
  }

  let projectConfig;
  try {
    projectConfig = await fs.readJson(projectConfigPath);
  } catch (error) {
    throw new Error(`project.config.json 无法读取：${projectConfigPath}（${error.message}）`);
  }

  const miniprogramRoot = typeof projectConfig?.miniprogramRoot === 'string'
    ? projectConfig.miniprogramRoot.trim()
    : '';
  const miniprogramPath = path.resolve(projectPath, miniprogramRoot || '.');
  const relativeMiniProgramPath = path.relative(projectPath, miniprogramPath);
  if (relativeMiniProgramPath === '..' || relativeMiniProgramPath.startsWith(`..${path.sep}`) || path.isAbsolute(miniprogramRoot)) {
    throw new Error(`project.config.json 的 miniprogramRoot 指向项目目录之外：${miniprogramRoot}`);
  }

  const appJsonPath = path.join(miniprogramPath, 'app.json');
  if (!fs.existsSync(appJsonPath)) {
    throw new Error(`app.json 不存在：${appJsonPath}。请核对 project.config.json.miniprogramRoot。`);
  }

  return {
    projectPath,
    projectConfigPath,
    projectConfig,
    miniprogramRoot,
    miniprogramPath,
    appJsonPath,
  };
}
