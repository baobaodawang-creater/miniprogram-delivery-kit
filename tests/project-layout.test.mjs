import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveMiniProgramLayout } from '../scripts/project-layout.mjs';

test('layout resolves a root app.json', async (t) => {
  const projectPath = await mkdtemp(path.join(os.tmpdir(), 'wx-layout-root-'));
  t.after(() => rm(projectPath, { recursive: true, force: true }));
  await writeFile(path.join(projectPath, 'project.config.json'), JSON.stringify({ appid: 'wx123' }));
  await writeFile(path.join(projectPath, 'app.json'), JSON.stringify({ pages: ['pages/index/index'] }));

  const layout = await resolveMiniProgramLayout(projectPath);
  assert.equal(layout.miniprogramRoot, '');
  assert.equal(layout.miniprogramPath, projectPath);
  assert.equal(layout.appJsonPath, path.join(projectPath, 'app.json'));
});

test('layout resolves a nested miniprogramRoot without changing project root', async (t) => {
  const projectPath = await mkdtemp(path.join(os.tmpdir(), 'wx-layout-nested-'));
  t.after(() => rm(projectPath, { recursive: true, force: true }));
  await mkdir(path.join(projectPath, 'miniprogram'), { recursive: true });
  await writeFile(path.join(projectPath, 'project.config.json'), JSON.stringify({
    appid: 'wx123',
    miniprogramRoot: 'miniprogram/',
  }));
  await writeFile(path.join(projectPath, 'miniprogram', 'app.json'), JSON.stringify({ pages: [] }));

  const layout = await resolveMiniProgramLayout(projectPath);
  assert.equal(layout.projectPath, projectPath);
  assert.equal(layout.miniprogramRoot, 'miniprogram/');
  assert.equal(layout.miniprogramPath, path.join(projectPath, 'miniprogram'));
});

test('layout rejects miniprogramRoot paths that escape the project', async (t) => {
  const projectPath = await mkdtemp(path.join(os.tmpdir(), 'wx-layout-escape-'));
  t.after(() => rm(projectPath, { recursive: true, force: true }));
  await writeFile(path.join(projectPath, 'project.config.json'), JSON.stringify({
    appid: 'wx123',
    miniprogramRoot: '../outside',
  }));

  await assert.rejects(resolveMiniProgramLayout(projectPath), /miniprogramRoot.*项目目录之外/);
});
