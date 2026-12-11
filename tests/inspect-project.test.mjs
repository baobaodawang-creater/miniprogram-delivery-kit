import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  dirSize,
  isPackIgnored,
  resolveInspectionCiAppid,
} from '../scripts/inspect-project.mjs';

const kitRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('explicit project inspection does not inherit another project AppID from the kit env', () => {
  assert.equal(resolveInspectionCiAppid({
    argumentAppid: '',
    envAppid: 'wx-env-project',
    explicitProject: true,
  }), '');
  assert.equal(resolveInspectionCiAppid({
    argumentAppid: 'wx-explicit-project',
    envAppid: 'wx-env-project',
    explicitProject: true,
  }), 'wx-explicit-project');
});

test('pack ignore matching respects folder, file, and suffix rules', () => {
  const rules = [
    { type: 'folder', value: 'docs' },
    { type: 'folder', value: 'pages/admin' },
    { type: 'file', value: 'latest-preview-qrcode.png' },
    { type: 'suffix', value: '.xlsx' },
  ];
  assert.equal(isPackIgnored('docs/review/home.png', false, rules), true);
  assert.equal(isPackIgnored('pages/admin', true, rules), true);
  assert.equal(isPackIgnored('pages/admin/index.js', false, rules), true);
  assert.equal(isPackIgnored('latest-preview-qrcode.png', false, rules), true);
  assert.equal(isPackIgnored('imports/products.xlsx', false, rules), true);
  assert.equal(isPackIgnored('assets/logo.png', false, rules), false);
});

test('package size excludes project.config pack ignores', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wx-pack-size-'));
  try {
    await mkdir(path.join(root, 'docs'), { recursive: true });
    await mkdir(path.join(root, 'assets'), { recursive: true });
    await mkdir(path.join(root, 'pages', 'admin'), { recursive: true });
    await writeFile(path.join(root, 'docs', 'large.png'), Buffer.alloc(1000));
    await writeFile(path.join(root, 'pages', 'admin', 'index.js'), Buffer.alloc(500));
    await writeFile(path.join(root, 'latest-preview-qrcode.png'), Buffer.alloc(300));
    await writeFile(path.join(root, 'assets', 'product.jpg'), Buffer.alloc(123));
    const size = await dirSize(root, [
      { type: 'folder', value: 'docs' },
      { type: 'folder', value: 'pages/admin' },
      { type: 'file', value: 'latest-preview-qrcode.png' },
    ]);
    assert.equal(size, 123);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('inspect resolves miniprogramRoot and keeps artifacts inside the target project', async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'wx-inspect-layout-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const project = path.join(parent, 'target');
  const sibling = path.join(parent, 'sibling');
  await mkdir(path.join(project, 'miniprogram'), { recursive: true });
  await mkdir(sibling, { recursive: true });
  await writeFile(path.join(project, 'project.config.json'), JSON.stringify({
    appid: 'wx0000000000000000',
    projectname: 'nested-root',
    miniprogramRoot: 'miniprogram/',
  }));
  await writeFile(path.join(project, 'miniprogram', 'app.json'), JSON.stringify({ pages: ['pages/home/index', 'pages/mine/index'] }));
  await writeFile(path.join(project, 'latest-preview-qrcode.png'), 'target');
  await writeFile(path.join(sibling, 'newer-preview-qrcode.png'), 'sibling');
  const out = path.join(parent, 'inspect.json');
  const result = spawnSync(process.execPath, [
    path.join(kitRoot, 'scripts', 'inspect-project.mjs'),
    '--project', project,
    '--appid', 'wx0000000000000000',
    '--skip-devtools',
    '--json',
    '--out', out,
  ], { cwd: kitRoot, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.miniprogramRoot, 'miniprogram/');
  assert.equal(report.pages.length, 2);
  assert.equal(report.state.localProjectReadable, true);
  assert.equal(report.artifacts.latestPreviewImage, path.join(project, 'latest-preview-qrcode.png'));
});
